import { Graph, saveTasks, problem } from "./graph.js";
import { createDelivery } from "./sync.js";
import { defaultClientId, validClientId } from "./registration.js";

const scope = ["https://graph.microsoft.com/Tasks.ReadWrite"];

class BrowserStore {
  constructor(win, prefix) {
    this.storage = win.localStorage;
    this.locks = win.navigator.locks;
    this.prefix = prefix;
  }
  async withLock(id, digest, work) {
    if (!this.locks)
      throw problem(
        "此浏览器缺少并发写入支持。请使用新版浏览器或本地版。",
        422,
      );
    const key = this.prefix + "batch:" + id;
    return this.locks.request(key, async () => {
      const previous = this.storage.getItem(key);
      if (previous && previous !== digest)
        throw problem("这个来源编号已经用于另一份清单。", 409);
      this.storage.setItem(key, digest);
      return work(() => {});
    });
  }
  state(batch, pos) {
    return (
      JSON.parse(this.storage.getItem(this.prefix + batch + ":" + pos)) || {
        id: null,
        pending: null,
        steps: 0,
        done: false,
      }
    );
  }
  record(batch, pos, state) {
    this.storage.setItem(
      this.prefix + batch + ":" + pos,
      JSON.stringify(state),
    );
  }
  queueKey(owner) {
    return this.prefix + "queue:" + owner + ":";
  }
  enqueue(owner, id, payload) {
    const key = this.queueKey(owner) + id;
    const row = JSON.parse(this.storage.getItem(key));
    if (row && JSON.stringify(row.payload) !== JSON.stringify(payload))
      throw problem("这条录入正在同步，请使用原来的内容。", 409);
    const entry = row || { id, payload, nextTry: 0, attempts: 0 };
    if (!row) this.storage.setItem(key, JSON.stringify(entry));
    return entry;
  }
  due(owner) {
    const prefix = this.queueKey(owner),
      result = [];
    for (let i = 0; i < this.storage.length; i++) {
      const key = this.storage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const row = JSON.parse(this.storage.getItem(key));
      if (row && row.nextTry !== null && row.nextTry <= Date.now())
        result.push(row);
    }
    return result.sort((a, b) => a.nextTry - b.nextTry).slice(0, 30);
  }
  defer(owner, id, nextTry) {
    const key = this.queueKey(owner) + id;
    const row = JSON.parse(this.storage.getItem(key));
    if (row)
      this.storage.setItem(
        key,
        JSON.stringify({ ...row, nextTry, attempts: row.attempts + 1 }),
      );
  }
  delivered(owner, id) {
    this.storage.removeItem(this.queueKey(owner) + id);
  }
}

export function cloudClient(win) {
  const root = new URL("./", win.location.href);
  const configKey = "shengdan:" + root.pathname + ":clientId";
  const currentId = () =>
    win.localStorage.getItem(configKey) || defaultClientId;
  let app, account, graph, delivery, activeId;
  async function initialize(id) {
    if (!validClientId(id)) throw problem("请填写声单的应用程序（客户端）ID。");
    if (!app || activeId !== id) {
      if (!win.msal) await import("./vendor/msal-browser.min.js");
      app = await win.msal.createStandardPublicClientApplication({
        auth: {
          clientId: id,
          authority: "https://login.microsoftonline.com/common",
          redirectUri: new URL("redirect.html", root).href,
        },
        cache: { cacheLocation: "localStorage" },
      });
      activeId = id;
    }
  }
  async function restore() {
    const id = currentId();
    if (!id) return null;
    await initialize(id);
    const response = await app.handleRedirectPromise();
    if (response?.account) app.setActiveAccount(response.account);
    account = app.getActiveAccount();
    if (!account) return null;
    const signedIn = account;
    graph = new Graph(
      async () => {
        if (app.getActiveAccount()?.homeAccountId !== signedIn.homeAccountId)
          throw problem("微软账户已更换，请刷新页面。", 401);
        try {
          return (
            await app.acquireTokenSilent({ account: signedIn, scopes: scope })
          ).accessToken;
        } catch (error) {
          if (
            error.name === "InteractionRequiredAuthError" ||
            [
              "interaction_required",
              "login_required",
              "consent_required",
              "refresh_token_expired",
            ].includes(error.errorCode)
          ) {
            throw problem(
              "微软需要你再次登录。已有录入保存在待同步队列。",
              401,
            );
          }
          throw problem("暂时无法取得微软授权，联网后将重试。", 503);
        }
      },
      { fetch: (...args) => win.fetch(...args) },
    );
    const store = new BrowserStore(
      win,
      configKey + ":" + id + ":" + signedIn.homeAccountId + ":",
    );
    const userGraph = graph;
    delivery = createDelivery(store, (_owner, payload) =>
      saveTasks(userGraph, store, payload),
    );
    return signedIn.homeAccountId;
  }
  return {
    restore,
    configured: () => Boolean(currentId()),
    async connect(id = currentId()) {
      await initialize(id);
      win.localStorage.setItem(configKey, id);
      await app.loginRedirect({
        scopes: scope,
        redirectStartPage: root.href,
        prompt: "select_account",
      });
    },
    async disconnect() {
      if (account) await app.clearCache({ account });
      app?.setActiveAccount(null);
      account = graph = delivery = undefined;
    },
    lists: async () =>
      (await graph.lists()).map((l) => ({
        id: l.id,
        name: l.displayName,
        default: l.wellknownListName === "defaultList",
      })),
    send: (draft) => delivery.send(account.homeAccountId, draft),
    retry: () =>
      delivery ? delivery.retry(account.homeAccountId) : Promise.resolve([]),
  };
}
