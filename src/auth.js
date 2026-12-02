import { PublicClientApplication } from "@azure/msal-node";
import { problem } from "./store.js";

const scopes = ["https://graph.microsoft.com/Tasks.ReadWrite"];
export function auth(store, env = process.env) {
  const clientId = env.SHENGDAN_CLIENT_ID;
  const tenant = env.SHENGDAN_TENANT || "common";
  const cacheKey = "msal:" + tenant + ":" + clientId;
  function client() {
    if (!clientId)
      throw problem("请配置 SHENGDAN_CLIENT_ID 并运行 shengdan login。", 401);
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
  return {
    ready: () =>
      Boolean(
        env.SHENGDAN_ACCESS_TOKEN ||
        (clientId && store.get(cacheKey + ":account")),
      ),
    async login(notify) {
      const app = client();
      const result = await app.acquireTokenByDeviceCode({
        scopes,
        deviceCodeCallback: (data) => notify(data.message),
      });
      if (!result?.account?.homeAccountId)
        throw problem("微软登录未完成。", 401);
      store.set(cacheKey + ":account", result.account.homeAccountId);
    },
    logout() {
      store.set(cacheKey, null);
      store.set(cacheKey + ":account", null);
    },
    async token() {
      if (env.SHENGDAN_ACCESS_TOKEN) return env.SHENGDAN_ACCESS_TOKEN;
      const app = client();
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
}
