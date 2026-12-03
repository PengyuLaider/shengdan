import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { webcrypto } from "node:crypto";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { mount } from "../docs/app.js";
import { examples } from "../docs/core.js";
import { encodeWav } from "../docs/recorder.js";
const html = await readFile(
  new URL("../docs/index.html", import.meta.url),
  "utf8",
);
test("microphone PCM is encoded as a 16 kHz mono WAV for native speech recognition", async () => {
  const wav = encodeWav(
    [new Float32Array(2400).fill(0.25), new Float32Array(2400).fill(-0.25)],
    48000,
  );
  const buffer = Buffer.from(await wav.arrayBuffer());
  assert.equal(buffer.toString("ascii", 0, 4), "RIFF");
  assert.equal(buffer.readUInt32LE(24), 16000);
  assert.equal(buffer.readUInt16LE(22), 1);
  assert.equal(buffer.readUInt32LE(40), 3200);
  assert.equal(buffer.length, 3244);
});
function studio(options = {}, mode = {}) {
  const { document } = parseHTML(
    mode.local ? html.replace('content="static"', 'content="local"') : html,
  );
  const data = mode.storageData || new Map();
  const win = {
    crypto: webcrypto,
    location: {
      hash: "",
      pathname: "/shengdan/",
      href: "https://example.org/shengdan/",
    },
    history: { replaceState() {} },
    navigator: {},
    localStorage: {
      setItem: (k, v) => data.set(k, v),
      getItem: (k) => data.get(k) ?? null,
      removeItem: (k) => data.delete(k),
      key: (i) => Array.from(data.keys())[i],
      get length() {
        return data.size;
      },
    },
    ...options,
  };
  win.location.href ||= "https://example.org/shengdan/";
  const app = mount(document, win, mode);
  return { document, app, el: (id) => document.getElementById(id), data, win };
}
test("the local personal-account button connects without requesting an Entra app ID", async () => {
  let connected = false;
  let attempts = 0;
  const { app, el } = studio(
    {
      async fetch(url, options) {
        if (url.endsWith("/status"))
          return Response.json({
            session: "local-test",
            configured: true,
            connected,
            powerShell: true,
            autoSave: true,
          });
        if (url.endsWith("/connect")) {
          assert.deepEqual(JSON.parse(options.body), {});
          attempts++;
          if (attempts === 1)
            return Response.json({ error: "设备代码已过期" }, { status: 401 });
          connected = true;
          return Response.json({ connected: true });
        }
        if (url.endsWith("/lists")) return Response.json({ lists: [] });
        if (url.endsWith("/retry")) return Response.json({ results: [] });
        if (url.endsWith("/extract"))
          return Response.json({ tasks: [], warnings: [] });
        throw Error("Unexpected request " + url);
      },
    },
    { local: true },
  );
  await app.ready;
  assert.match(el("sync-state").textContent, /Graph Command Line Tools/);
  el("connect").click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(el("status").textContent, /设备代码已过期/);
  assert.match(el("sync-state").textContent, /设备代码已过期/);
  assert.equal(el("connect").disabled, false);
  el("connect").click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(attempts, 2);
  assert.match(el("sync-state").textContent, /已连接.*自动同步/);
  assert.doesNotMatch(el("status").textContent, /设备代码已过期/);
  assert.equal(el("sign-in").hidden, true);
});
test("returning to the local studio shows an externally verified Windows sign-in", async () => {
  let connected = false;
  const events = new Map();
  const { app, el } = studio(
    {
      addEventListener(name, handler) {
        events.set(name, handler);
      },
      async fetch(url) {
        if (url.endsWith("/status"))
          return Response.json({
            session: "local",
            connected,
            configured: true,
            windowsLogin: true,
            powerShell: true,
            account: connected ? "verified" : null,
            loginError: connected ? "" : "本次登录已超时",
          });
        if (url.endsWith("/lists")) return Response.json({ lists: [] });
        if (url.endsWith("/extract"))
          return Response.json({ tasks: [], warnings: [] });
        throw Error("Unexpected request " + url);
      },
    },
    { local: true },
  );
  await app.ready;
  assert.match(el("sync-state").textContent, /已超时/);
  connected = true;
  await events.get("focus")();
  assert.match(el("sync-state").textContent, /已连接.*自动同步/);
  assert.equal(el("device-code").hidden, true);
});
test("static studio runs capture, examples, selection, edits, persistence, export and clear in a DOM", async () => {
  let copied;
  const { app, el, document, data } = studio({
    navigator: {
      clipboard: {
        writeText: async (s) => {
          copied = s;
        },
      },
    },
  });
  await app.ready;
  assert.equal(el("tasks").querySelectorAll(".task").length, 1);
  assert.match(el("tasks").textContent, /附上成绩单/);
  await app.sample("voice");
  assert.equal(el("tasks").querySelectorAll(".task").length, 2);
  const box = el("tasks").querySelector(".task-line input");
  box.checked = false;
  box.dispatchEvent(new document.defaultView.Event("change"));
  el("copy").click();
  await new Promise((r) => setImmediate(r));
  assert.match(copied, /白板/);
  assert.doesNotMatch(copied, /会议室/);
  const editor = el("tasks").querySelectorAll(".edit-fields")[1];
  editor.querySelector("input").value = "测试新的识别方案";
  editor.querySelector("button").click();
  assert.match(el("tasks").textContent, /测试新的识别方案/);
  assert.match([...data.values()][0], /测试新的识别方案/);
  await app.sample("receipt");
  assert.equal(el("empty").hidden, false);
  assert.equal(el("copy").disabled, true);
  el("clear").click();
  assert.equal(el("source").value, "");
  assert.equal(data.size, 0);
});
test("voice recognition lifecycle accepts real result shape and automatically creates tasks", async () => {
  let recognizer;
  class Recognizer {
    constructor() {
      recognizer = this;
    }
    start() {
      this.onstart();
    }
    stop() {
      this.onend();
    }
  }
  const { app, el } = studio({ SpeechRecognition: Recognizer });
  await app.ready;
  el("mic").click();
  assert.equal(recognizer.lang, "zh-CN");
  recognizer.onresult({
    results: [
      Object.assign([{ transcript: examples.voice }], { isFinal: true }),
    ],
  });
  recognizer.stop();
  await new Promise((r) => setTimeout(r, 375));
  assert.equal(el("tasks").querySelectorAll(".task").length, 2);
  assert.match(el("tasks").textContent, /09:00/);
  assert.equal(el("mic").getAttribute("aria-pressed"), "false");
});
test("unsupported speech offers system dictation; a forwarded share keeps relative date unknown", async () => {
  let clean = false;
  const { app, el } = studio({
    location: {
      hash: "#share=" + encodeURIComponent("请明天交作业"),
      pathname: "/shengdan/",
    },
    history: {
      replaceState() {
        clean = true;
      },
    },
  });
  await app.ready;
  assert.ok(clean);
  assert.match(el("warnings").textContent, /原消息/);
  el("mic").click();
  assert.match(el("speech-status").textContent, /Win \+ H/);
});
test("installable share target intercepts shared text and redirects within project subpath", async () => {
  const manifest = JSON.parse(
    await readFile(
      new URL("../docs/manifest.webmanifest", import.meta.url),
      "utf8",
    ),
  );
  assert.equal(manifest.share_target.method, "POST");
  for (const asset of manifest.icons)
    await access(new URL("../docs/" + asset.src, import.meta.url));
  const handlers = {};
  const shares = new Map();
  const scope = "https://example.org/shengdan/";
  const code = await readFile(
    new URL("../docs/sw.js", import.meta.url),
    "utf8",
  );
  runInNewContext(code, {
    self: {
      registration: { scope },
      addEventListener: (k, cb) => (handlers[k] = cb),
    },
    URL,
    Response,
    crypto: webcrypto,
    caches: {
      open: async () => ({ put: (key, value) => shares.set(key, value) }),
    },
  });
  const request = new Request(scope + "shared", {
    method: "POST",
    body: new URLSearchParams({ text: "请发报告", title: "班群" }),
  });
  let promise;
  handlers.fetch({
    request,
    respondWith: (p) => {
      promise = p;
    },
  });
  const response = await promise;
  assert.equal(response.status, 303);
  const url = new URL(response.headers.get("location"));
  assert.equal(url.pathname, "/shengdan/");
  const id = new URLSearchParams(url.hash.slice(1)).get("shareId");
  assert.ok(id);
  assert.equal(
    await shares.get(scope + ".shares/" + id).text(),
    "班群\n请发报告",
  );
  handlers.fetch({
    request: new Request(scope + "shared", {
      method: "POST",
      headers: {
        Origin: "https://other.invalid",
        "Sec-Fetch-Site": "cross-site",
      },
      body: new URLSearchParams({ text: "请交预算" }),
    }),
    respondWith: (p) => {
      promise = p;
    },
  });
  assert.ok(
    new URL((await promise).headers.get("location")).hash.startsWith("#share="),
  );
});

function paste(studio, text, type = "insertFromPaste") {
  studio.el("source").value = text;
  const event = new studio.document.defaultView.Event("input");
  Object.defineProperty(event, "inputType", { value: type });
  studio.el("source").dispatchEvent(event);
}
async function waitFor(condition) {
  const until = Date.now() + 3000;
  while (!condition()) {
    if (Date.now() > until) {
      assert.ok(condition(), "expected studio state before timeout");
    }
    await new Promise((r) => setTimeout(r, 12));
  }
}
test("signed-in Pages studio sends finished voice and paste directly to Graph without a save click", async () => {
  const id = "11111111-1111-4111-8111-111111111111",
    rows = [],
    tokens = [];
  let recognizer, config;
  const account = { homeAccountId: "personal-user" };
  const sdk = {
    createStandardPublicClientApplication: async (input) => {
      config = input;
      return {
        handleRedirectPromise: async () => null,
        getActiveAccount: () => account,
        acquireTokenSilent: async (req) => {
          tokens.push(req);
          return { accessToken: "browser-test" };
        },
      };
    },
  };
  class Recognition {
    constructor() {
      recognizer = this;
    }
    start() {
      this.onstart();
    }
    stop() {
      this.onend();
    }
  }
  const ui = studio(
    {
      msal: sdk,
      SpeechRecognition: Recognition,
      navigator: { locks: { request: (_key, callback) => callback() } },
      fetch: async (url, request) => {
        assert.equal(request.headers.Authorization, "Bearer browser-test");
        if (url === "https://graph.microsoft.com/v1.0/me/todo/lists")
          return Response.json({
            value: [
              {
                id: "tasks",
                displayName: "任务",
                wellknownListName: "defaultList",
              },
            ],
          });
        assert.equal(
          url,
          "https://graph.microsoft.com/v1.0/me/todo/lists/tasks/tasks",
        );
        assert.equal(request.method, "POST");
        rows.push(JSON.parse(request.body));
        return Response.json({ id: "item-" + rows.length }, { status: 201 });
      },
    },
    { storageData: new Map([["shengdan:/shengdan/:clientId", id]]) },
  );
  await ui.app.ready;
  assert.equal(
    config.auth.redirectUri,
    "https://example.org/shengdan/redirect.html",
  );
  assert.match(ui.el("sync-state").textContent, /自动同步/);
  await ui.app.sample("voice");
  assert.equal(rows.length, 0);
  ui.el("mic").click();
  const heard = (transcript, isFinal) =>
    recognizer.onresult({
      results: [Object.assign([{ transcript }], { isFinal })],
    });
  heard("九点", false);
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(rows.length, 0);
  heard("明天上午九点提醒我买牛奶", true);
  recognizer.stop();
  await waitFor(() =>
    ui.el("status").textContent.includes("已同步到 Microsoft To Do"),
  );
  assert.equal(rows[0].title, "买牛奶");
  assert.ok(rows[0].isReminderOn);
  ui.el("mic").click();
  heard("请提交预算", true);
  recognizer.stop();
  await waitFor(() => rows.length === 2);
  assert.deepEqual(
    rows.map((x) => x.title),
    ["买牛奶", "提交预算"],
  );
  paste(ui, "请打印报名表");
  await waitFor(() => rows.length === 3);
  ui.el("extract").click();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(rows.length, 3);
  assert.ok(
    tokens.every(
      (req) =>
        req.account === account &&
        req.scopes[0] === "https://graph.microsoft.com/Tasks.ReadWrite",
    ),
  );
});

test("a committed draft resumes after sign-in, but typing, legacy share links and examples stay previews", async () => {
  const data = new Map(),
    writes = [];
  let connected = false;
  const cloud = {
    configured: () => true,
    restore: async () => (connected ? "account-1" : null),
    lists: async () => [],
    retry: async () => [],
    send: async (p) => {
      writes.push(p);
      return {
        sync: "synced",
        saved: { created: p.tasks.length, existing: 0 },
      };
    },
  };
  const a = studio({}, { cloud, storageData: data });
  await a.app.ready;
  paste(a, "请提交预算", "insertText");
  await new Promise((r) => setTimeout(r, 350));
  connected = true;
  const b = studio({}, { cloud, storageData: data });
  await b.app.ready;
  assert.equal(writes.length, 0);
  connected = false;
  const c = studio({}, { cloud, storageData: data });
  await c.app.ready;
  paste(c, "请提交报名表");
  await waitFor(() =>
    c.el("status").textContent.includes("连接 Microsoft To Do 后会继续"),
  );
  connected = true;
  const d = studio({}, { cloud, storageData: data });
  await d.app.ready;
  assert.deepEqual(
    writes.map((p) => p.tasks[0].title),
    ["提交报名表"],
  );
  const e = studio(
    {
      location: {
        href: "https://example.org/shengdan/",
        pathname: "/shengdan/",
        hash: "#share=" + encodeURIComponent("请打印清单"),
      },
    },
    { cloud, storageData: data },
  );
  await e.app.ready;
  assert.equal(writes.length, 1);
});

test("a system share retrieved from the worker uses its stable capture ID and automatically syncs", async () => {
  const id = webcrypto.randomUUID(),
    writes = [];
  let consumed = false;
  const cloud = {
    configured: () => true,
    restore: async () => "account",
    lists: async () => [],
    retry: async () => [],
    send: async (draft) => {
      writes.push(draft);
      return { sync: "synced", saved: { created: 1, existing: 0 } };
    },
  };
  const url = "https://example.org/shengdan/";
  const ui = studio(
    {
      location: { href: url, pathname: "/shengdan/", hash: "#shareId=" + id },
      caches: {
        open: async (key) => {
          assert.equal(key, "shengdan:/shengdan/:shares");
          return {
            match: async (k) => {
              assert.equal(k, url + ".shares/" + id);
              return new Response("请提交报名表");
            },
            delete: async () => {
              consumed = true;
            },
          };
        },
      },
    },
    { cloud },
  );
  await ui.app.ready;
  assert.equal(writes[0].captureId, "share-" + id);
  assert.equal(writes[0].tasks[0].title, "提交报名表");
  assert.ok(consumed);
});
