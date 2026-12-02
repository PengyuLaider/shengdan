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
function studio(options = {}) {
  const { document } = parseHTML(html);
  const data = new Map();
  const win = {
    crypto: webcrypto,
    location: { hash: "", pathname: "/shengdan/" },
    history: { replaceState() {} },
    navigator: {},
    localStorage: {
      setItem: (k, v) => data.set(k, v),
      getItem: (k) => data.get(k),
      removeItem: (k) => data.delete(k),
    },
    ...options,
  };
  const app = mount(document, win);
  return { document, app, el: (id) => document.getElementById(id), data };
}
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
  assert.equal(
    new URLSearchParams(url.hash.slice(1)).get("share"),
    "班群\n请发报告",
  );
});
