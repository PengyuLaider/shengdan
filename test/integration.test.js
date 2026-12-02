import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.js";
import { Graph, saveTasks } from "../src/graph.js";
import { makeService, transcribe } from "../src/service.js";
import { createWebServer } from "../src/web.js";
import { watchTopic } from "../src/watch.js";

async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((r) => server.close(r)));
  return "http://127.0.0.1:" + server.address().port;
}
async function fixture(t, opts = {}) {
  const rows = [],
    bodies = [];
  let base;
  const api = createServer(async (req, res) => {
    const url = new URL(req.url, base),
      path = url.pathname;
    assert.equal(req.headers.authorization, "Bearer integration-value");
    let body;
    if (req.method === "POST") {
      const chunks = [];
      for await (const b of req) chunks.push(b);
      body = JSON.parse(Buffer.concat(chunks));
      bodies.push(body);
    }
    function send(status, data) {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    }
    if (path === "/v1.0/me/todo/lists")
      return send(
        200,
        url.search
          ? {
              value: [
                {
                  id: "main",
                  displayName: "任务",
                  wellknownListName: "defaultList",
                },
              ],
            }
          : {
              value: [],
              "@odata.nextLink": base + "/v1.0/me/todo/lists?page=2",
            },
      );
    if (path === "/v1.0/me/todo/lists/main/tasks") {
      if (req.method === "GET") return send(200, { value: rows });
      if (opts.reject) {
        opts.reject = false;
        return send(429, { error: "throttle" });
      }
      const row = { ...body, id: "t" + (rows.length + 1), steps: [] };
      rows.push(row);
      if (opts.lostTask) {
        opts.lostTask = false;
        return send(503, { error: "ambiguous" });
      }
      if (opts.pause) await new Promise((r) => setTimeout(r, 70));
      return send(201, row);
    }
    const idx = /\/tasks\/(t\d+)\/checklistItems/.exec(path);
    if (idx) {
      const row = rows.find((r) => r.id === idx[1]);
      if (req.method === "GET") return send(200, { value: row.steps });
      row.steps.push(body);
      if (opts.lostStep) {
        opts.lostStep = false;
        return send(503, { error: "ambiguous" });
      }
      return send(201, { ...body, id: "s" + row.steps.length });
    }
    send(404, {});
  });
  base = await listen(t, api);
  const store = new Store(":memory:");
  t.after(() => store.close());
  const graph = new Graph(async () => "integration-value", {
    base: base + "/v1.0",
  });
  return {
    graph,
    store,
    rows,
    bodies,
    service: makeService({ store, graph, env: {} }),
  };
}
const job = {
  captureId: "class/message-17",
  timeZone: "Asia/Shanghai",
  sourceName: "班群",
  tasks: [
    {
      title: "交报名表",
      steps: ["附签字页", "附成绩单"],
      due: "2026-11-30T17:00",
      remindAt: "2026-11-30T09:00",
    },
  ],
};
test("real HTTP Graph wire path, pagination, source, steps and replay", async (t) => {
  const { graph, store, rows } = await fixture(t);
  const first = await saveTasks(graph, store, job);
  assert.equal(first.created, 1);
  assert.equal(rows[0].steps.length, 2);
  assert.equal(rows[0].isReminderOn, true);
  assert.match(rows[0].linkedResources[0].externalId, /^shengdan:/);
  const second = await saveTasks(graph, store, job);
  assert.equal(second.existing, 1);
  assert.equal(rows.length, 1);
  await assert.rejects(
    saveTasks(graph, store, { ...job, tasks: [{ title: "不同内容" }] }),
    /另一份清单/,
  );
});
for (const failure of ["lostTask", "lostStep", "reject"])
  test(
    "recover " + failure + " without duplicate tasks or steps",
    async (t) => {
      const { graph, store, rows } = await fixture(t, { [failure]: true });
      await assert.rejects(saveTasks(graph, store, job));
      await saveTasks(graph, store, job);
      assert.equal(rows.length, 1);
      assert.deepEqual(
        rows[0].steps.map((s) => s.displayName),
        job.tasks[0].steps,
      );
    },
  );
test("two processes sharing the same on-disk receipt cannot both create the task", async (t) => {
  const { graph, rows } = await fixture(t, { pause: true });
  const folder = await mkdtemp(join(tmpdir(), "shengdan-test-"));
  const a = new Store(folder),
    b = new Store(folder);
  try {
    const results = await Promise.allSettled([
      saveTasks(graph, a, job),
      saveTasks(graph, b, job),
    ]);
    assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
    assert.equal(rows.length, 1);
    assert.equal((await saveTasks(graph, b, job)).existing, 1);
  } finally {
    a.close();
    b.close();
    await rm(folder, { recursive: true, force: true });
  }
});
test("loopback studio, protected notification inbox, source timestamp and automatic save", async (t) => {
  const { service, rows } = await fixture(t);
  const base = await listen(
    t,
    createWebServer(service, { inboxToken: "test-inbox", autoSave: true }),
  );
  const post = (path, body, headers = {}) =>
    fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  assert.match(await (await fetch(base + "/")).text(), /content="local"/);
  assert.equal((await post("/api/inbox", {})).status, 401);
  assert.equal((await post("/api/save", {})).status, 403);
  const input = {
    text: "请明天下午五点前发报告",
    captureId: "event-1",
    capturedAt: "2026-11-28T09:00:00+08:00",
    timeZone: "Asia/Shanghai",
  };
  const send = () =>
    post("/api/inbox", input, { authorization: "Bearer test-inbox" });
  assert.equal((await (await send()).json()).saved.created, 1);
  assert.equal((await (await send()).json()).saved.existing, 1);
  assert.equal(rows.length, 1);
  const saved = await (await fetch(base + "/api/inbox")).json();
  assert.equal(saved.drafts[0].tasks[0].due, "2026-11-29T17:00");
  const { session } = await (await fetch(base + "/api/status")).json();
  const preview = await post(
    "/api/extract",
    { text: "想试试新的输入法" },
    { "x-shengdan-session": session },
  );
  assert.equal(preview.status, 200);
  assert.equal(
    (
      await (
        await post(
          "/api/inbox",
          { ...input, captureId: "event-2", capturedAt: null },
          { authorization: "Bearer test-inbox" },
        )
      ).json()
    ).saved,
    null,
  );
});
test("ntfy consumes a streamed message and persists its resume position", async (t) => {
  const { service } = await fixture(t);
  const ids = [];
  const base = await listen(
    t,
    createServer((req, res) => {
      ids.push(req.url);
      res.writeHead(200, { "Content-Type": "application/x-ndjson" });
      res.end(
        '{"event":"open"}\n' +
          JSON.stringify({
            event: "message",
            id: "abc",
            time: 1795827600,
            message: "请准备报名表",
          }) +
          "\n",
      );
    }),
  );
  const topic = base + "/class";
  let result;
  for (let i = 0; i < 2; i++)
    await watchTopic(topic, service, {
      once: true,
      report: (x) => {
        result = x;
      },
    });
  assert.match(ids[1], /since=abc/);
  assert.equal(result.draft.tasks[0].title, "准备报名表");
  assert.equal(service.recent().length, 1);
});
test("speech file goes over multipart; Ollama structured results are validated and have a usable fallback", async (t) => {
  const { store } = await fixture(t);
  let speechBody;
  const text = await transcribe(
    Buffer.from("RIFF"),
    "wav",
    { SHENGDAN_TRANSCRIBE_URL: "http://speech.local/inference" },
    async (_, req) => {
      speechBody = req.body;
      return Response.json({ text: "明天提交报名表" });
    },
  );
  assert.equal(text, "明天提交报名表");
  assert.equal(speechBody.get("file").name, "capture.wav");
  const env = { SHENGDAN_OLLAMA_MODEL: "example" };
  const good = makeService({
    store,
    env,
    request: async (_, req) => {
      const data = JSON.parse(req.body);
      assert.equal(data.stream, false);
      assert.ok(data.format.properties.tasks);
      return Response.json({
        message: {
          content: JSON.stringify({
            tasks: [{ title: "交报名表" }],
            warnings: [],
          }),
        },
      });
    },
  });
  assert.equal((await good.capture({ text })).engine, "ollama");
  const broken = makeService({
    store,
    env,
    request: async () => Response.json({ message: { content: "bad" } }),
  });
  const draft = await broken.capture({ text });
  assert.equal(draft.engine, "local");
  assert.ok(draft.warnings.length);
});
