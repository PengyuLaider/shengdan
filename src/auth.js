import { PublicClientApplication } from "@azure/msal-node";
import { hash, problem } from "./store.js";
import { defaultClientId, validClientId } from "../docs/registration.js";

const scopes = ["https://graph.microsoft.com/Tasks.ReadWrite"];
export function auth(store, env = process.env) {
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
    const account = appId() && store.get(key() + ":account");
    return account ? hash(JSON.stringify([key(), account])) : null;
  }
  const identity = {
    ready: () => Boolean(owner()),
    owner,
    configured: () => Boolean(appId()),
    loginError: () => loginError,
    loginPending: () => Boolean(challenge),
    configure(id) {
      if (!validClientId(id))
        throw problem("请输入有效的应用程序（客户端）ID。");
      if (env.SHENGDAN_CLIENT_ID && id !== env.SHENGDAN_CLIENT_ID)
        throw problem("本地服务已指定另一个应用 ID。");
      store.set("app:clientId", id);
    },
    async login(notify) {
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
      challenge = new Promise((resolve, reject) => {
        identity
          .login((_message, info) => resolve(info))
          .catch((error) => {
            loginError = error.message;
            reject(error);
          })
          .finally(() => {
            challenge = null;
          });
      });
      return challenge;
    },
    logout() {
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
