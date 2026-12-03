import { PublicClientApplication } from "@azure/msal-node";
import { hash, problem } from "./store.js";
import { defaultClientId, validClientId } from "../docs/registration.js";
import { PowerShellGraph, runGraphPowerShell } from "./graph-powershell.js";

const scopes = ["https://graph.microsoft.com/Tasks.ReadWrite"];
export function auth(
  store,
  env = process.env,
  runPowerShell = runGraphPowerShell,
) {
  const appId = () =>
    env.SHENGDAN_CLIENT_ID || store.get("app:clientId") || defaultClientId;
  const tenant = env.SHENGDAN_TENANT || "common";
  const key = () => "msal:" + tenant + ":" + appId();
  function client(cacheKey) {
    const clientId = appId();
    if (!clientId)
      throw problem(
        "请在连接面板填写声单的应用程序（客户端）ID，或运行 shengdan login --client-id <ID>。",
        401,
      );
    if (!/^[\w.-]+$/.test(tenant)) throw problem("微软租户 ID 格式无效。");
    return new PublicClientApplication({
      auth: {
        clientId,
        authority: "https://login.microsoftonline.com/" + tenant,
      },
      cache: {
        cachePlugin: {
          beforeCacheAccess: async (ctx) => {
            const cache = store.get(cacheKey);
            if (cache) ctx.tokenCache.deserialize(cache);
          },
          afterCacheAccess: async (ctx) => {
            if (ctx.cacheHasChanged)
              store.set(cacheKey, ctx.tokenCache.serialize());
          },
        },
      },
    });
  }
  let challenge = null;
  let loginError = "";
  let loginPhase = "";
  const bindingKey = "app:graphPowerShell";
  function powerShell() {
    if (env.SHENGDAN_ACCESS_TOKEN || env.SHENGDAN_CLIENT_ID) return null;
    const setting = store.get(bindingKey);
    return setting ? JSON.parse(setting) : null;
  }
  async function verifyPowerShell(binding) {
    if (binding.owner) {
      const graph = new PowerShellGraph(binding, undefined, runPowerShell);
      await graph.target();
    }
  }
  function owner() {
    if (env.SHENGDAN_ACCESS_TOKEN) {
      let identity;
      try {
        const claims = JSON.parse(
          Buffer.from(
            env.SHENGDAN_ACCESS_TOKEN.split(".")[1],
            "base64url",
          ).toString("utf8"),
        );
        if (claims.tid && claims.oid) identity = [claims.tid, claims.oid];
      } catch {}
      return hash(
        JSON.stringify(identity || ["token", env.SHENGDAN_ACCESS_TOKEN]),
      );
    }
    const binding = powerShell();
    if (binding) return binding.owner;
    const account = appId() && store.get(key() + ":account");
    return account ? hash(JSON.stringify([key(), account])) : null;
  }
  const identity = {
    ready: () => Boolean(owner()),
    owner,
    powerShell,
    configured: () => Boolean(powerShell() || appId()),
    loginError: () => loginError,
    loginPending: () => Boolean(challenge),
    loginPhase: () => loginPhase,
    pendingLogin: () => challenge,
    configure(id) {
      if (!validClientId(id))
        throw problem("请输入有效的应用程序（客户端）ID。");
      if (env.SHENGDAN_CLIENT_ID && id !== env.SHENGDAN_CLIENT_ID)
        throw problem("本地服务已指定另一个应用 ID。");
      store.set("app:clientId", id);
      store.set(bindingKey, null);
    },
    async usePowerShell(
      executable = "pwsh",
      method = powerShell()?.method || "device",
    ) {
      if (env.SHENGDAN_ACCESS_TOKEN || env.SHENGDAN_CLIENT_ID)
        throw problem("当前进程已通过环境变量指定微软登录方式。");
      const prior = store.get(bindingKey);
      if (!["windows", "device"].includes(method))
        throw problem("未知的微软登录方式。");
      const binding = {
        ...(await runPowerShell(executable, { operation: "inspect", method })),
        method,
      };
      const previousOwner = prior && JSON.parse(prior).owner;
      if (previousOwner && previousOwner !== binding.owner)
        throw problem(
          "请先在声单中登出原账户，再切换 Graph PowerShell 账户。",
          409,
        );
      await verifyPowerShell(binding);
      if (store.get(bindingKey) !== prior)
        throw problem("登录配置已更改，请重试。", 409);
      store.set(bindingKey, JSON.stringify(binding));
      return Boolean(binding.owner);
    },
    async login(notify, verifying = () => {}) {
      const binding = powerShell();
      if (binding) {
        const snapshot = store.get(bindingKey);
        const method = binding.method || "device";
        if (method === "windows")
          notify?.("请在微软的 Windows 账户选择器中确认。", {
            method,
            expiresAt: Date.now() + 120000,
          });
        const next = {
          ...(await runPowerShell(
            binding.executable,
            { operation: "connect", owner: binding.owner, method },
            notify,
          )),
          method,
        };
        if (!next.owner) throw problem("微软登录未完成。", 401);
        verifying();
        await verifyPowerShell(next);
        if (store.get(bindingKey) !== snapshot)
          throw problem("登录配置已更改，请重试。", 409);
        store.set(bindingKey, JSON.stringify(next));
        return;
      }
      const cacheKey = key();
      const app = client(cacheKey);
      const result = await app.acquireTokenByDeviceCode({
        scopes,
        deviceCodeCallback: (data) =>
          notify(data.message, {
            url: data.verificationUri,
            code: data.userCode,
            expiresAt: Date.now() + data.expiresIn * 1000,
          }),
      });
      if (!result?.account?.homeAccountId)
        throw problem("微软登录未完成。", 401);
      store.set(cacheKey + ":account", result.account.homeAccountId);
    },
    beginLogin(id) {
      if (challenge) return challenge;
      if (id) identity.configure(id);
      loginError = "";
      loginPhase = "starting";
      challenge = new Promise((resolve, reject) => {
        identity
          .login(
            (_message, info) => {
              loginPhase = "awaiting_user";
              resolve(info);
            },
            () => {
              loginPhase = "verifying";
            },
          )
          .then(() => resolve({ connected: true }))
          .catch((error) => {
            loginError = error.message;
            reject(error);
          })
          .finally(() => {
            challenge = null;
            loginPhase = "";
          });
      });
      return challenge;
    },
    logout() {
      const binding = powerShell();
      if (binding) {
        store.set(bindingKey, JSON.stringify({ ...binding, owner: null }));
        return;
      }
      const cacheKey = key();
      store.set(cacheKey, null);
      store.set(cacheKey + ":account", null);
    },
    async token() {
      if (env.SHENGDAN_ACCESS_TOKEN) return env.SHENGDAN_ACCESS_TOKEN;
      const cacheKey = key();
      const app = client(cacheKey);
      const id = store.get(cacheKey + ":account");
      const account = id && (await app.getTokenCache().getAccountByHomeId(id));
      if (!account) throw problem("请先在终端运行 shengdan login。", 401);
      try {
        return (await app.acquireTokenSilent({ account, scopes })).accessToken;
      } catch (error) {
        if (error.name === "InteractionRequiredAuthError")
          throw problem("微软授权需要更新，请运行 shengdan login。", 401);
        throw problem("无法取得微软访问令牌，请检查网络或重新登录。", 503);
      }
    },
  };
  return identity;
}
