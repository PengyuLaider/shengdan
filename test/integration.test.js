import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Store } from "../src/store.js";
import { Graph, saveTasks } from "../src/graph.js";
import { makeService, transcribe } from "../src/service.js";
import { createWebServer } from "../src/web.js";
import { watchTopic } from "../src/watch.js";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createMcp } from "../src/mcp.js";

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
              "@odata.nextLink":
                (opts.paginationOrigin || base) + "/v1.0/me/todo/lists?page=2",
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
    service: makeService({
      store,
      graph,
      env: { SHENGDAN_ACCESS_TOKEN: "integration-value" },
    }),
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
    createWebServer(service, { inboxToken: "test-inbox" }),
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
  const unknown = await (
    await post(
      "/api/inbox",
      { ...input, captureId: "event-2", capturedAt: null },
      { authorization: "Bearer test-inbox" },
    )
  ).json();
  assert.equal(unknown.saved.created, 1);
  assert.ok(unknown.draft.warnings.length);
  assert.equal(rows[1].dueDateTime, undefined);
  assert.match(rows[1].body.content, /明天/);
  const studioDraft = await preview.json();
  const receipt = await (
    await post(
      "/api/sync",
      {
        captureId: "studio-finished",
        tasks: studioDraft.tasks,
        timeZone: studioDraft.timeZone,
      },
      { "x-shengdan-session": session },
    )
  ).json();
  assert.equal(receipt.sync, "synced");
  assert.equal(receipt.saved.items[0].id, rows[2].id);
});
test("a group notice syncs the participant's four actions with one deadline and replays once", async (t) => {
  const { service, rows } = await fixture(t);
  const notice = {
    kind: "notification",
    text: "参加春季讲座的同学，请在明天下午两点前到达报告厅就座，按时签到签退，现场由志愿者登记。座位表请查收，参会同学在南区就座。",
    captureId: "notice-spring-talk",
    capturedAt: "2026-11-28T09:00:00+08:00",
    sourceName: "测试公告",
    timeZone: "Asia/Shanghai",
  };
  const result = await service.incoming(notice);
  assert.equal(result.sync, "synced");
  assert.equal(result.saved.created, 4);
  assert.deepEqual(
    rows.map((row) => row.title),
    ["查看座位表", "到报告厅，在南区就座", "签到", "签退"],
  );
  assert.deepEqual(
    rows.flatMap((row) => row.dueDateTime ?? []),
    [{ dateTime: "2026-11-29T14:00:00", timeZone: "China Standard Time" }],
  );
  assert.ok(rows[1].dueDateTime);
  assert.ok(
    rows.every(
      (row) => row.body.content.includes("活动：春季讲座") && !row.isReminderOn,
    ),
  );
  assert.equal((await service.incoming(notice)).saved.existing, 4);
  assert.equal(rows.length, 4);
});
test("ntfy automatically syncs a streamed message and persists its resume position", async (t) => {
  const { service, rows } = await fixture(t);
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
  assert.equal(result.saved.existing, 1);
  assert.equal(rows.length, 1);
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

test("the MCP single-call tool transcribes, writes to Graph and returns the existing task on replay", async (t) => {
  const { graph, store, rows } = await fixture(t);
  let transcriptions = 0;
  const service = makeService({
    graph,
    store,
    env: {
      SHENGDAN_ACCESS_TOKEN: "integration-value",
      SHENGDAN_TRANSCRIBE_URL: "http://speech.local/inference",
    },
    request: async (_url, request) => {
      transcriptions++;
      assert.ok(request.body.get("file"));
      return Response.json({ text: "明天上午九点提醒我买牛奶" });
    },
  });
  const server = createMcp(service);
  const client = new Client(
    { name: "voice-check", version: "1.0.0" },
    { versionNegotiation: { mode: "legacy" } },
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  try {
    const args = {
      captureId: "utterance-1",
      audioBase64: Buffer.from("RIFF-test").toString("base64"),
      format: "wav",
      capturedAt: "2026-12-03T12:00:00+08:00",
      timeZone: "Asia/Shanghai",
    };
    const result = await client.callTool({
      name: "capture_to_todo",
      arguments: args,
    });
    assert.equal(result.structuredContent.sync, "synced");
    assert.equal(result.structuredContent.saved.items[0].id, "t1");
    assert.equal(rows[0].title, "买牛奶");
    assert.equal(rows[0].reminderDateTime.dateTime, "2026-12-04T09:00:00");
    assert.equal(rows[0].dueDateTime, undefined);
    const replay = await client.callTool({
      name: "capture_to_todo",
      arguments: args,
    });
    assert.equal(replay.structuredContent.saved.existing, 1);
    assert.equal(transcriptions, 1);
    assert.equal(rows.length, 1);
  } finally {
    await client.close();
    await server.close();
  }
});

test("a persisted automatic delivery recovers an uncertain write on restart only for its owner", async (t) => {
  const { graph, rows } = await fixture(t, { lostTask: true });
  const folder = await mkdtemp(join(tmpdir(), "shengdan-delivery-"));
  const input = {
    captureId: "agenda-1",
    text: "请提交报名表，附上签字页和成绩单。",
    timeZone: "Asia/Shanghai",
  };
  let store = new Store(folder);
  const make = (token) =>
    makeService({ store, graph, env: { SHENGDAN_ACCESS_TOKEN: token } });
  try {
    const initial = make("user-a");
    const failure = await initial.submit(input);
    assert.equal(failure.sync, "queued");
    assert.equal(rows.length, 1);
    store.close();
    store = new Store(folder);
    store.db.exec("UPDATE todo_queue SET next_try=0");
    assert.deepEqual(await make("user-b").retry(), []);
    assert.equal(rows[0].steps.length, 0);
    const resumed = make("user-a");
    const [done] = await resumed.retry();
    assert.equal(done.sync, "synced");
    assert.equal(done.saved.items[0].id, rows[0].id);
    assert.equal(rows[0].steps.length, 2);
    assert.equal((await resumed.submit(input)).saved.existing, 1);
    assert.equal(
      (await resumed.submit({ ...input, captureId: "preview-only" }, false))
        .sync,
      "preview",
    );
    assert.equal(
      (
        await resumed.submit({
          ...input,
          captureId: "receipt",
          text: "收到，已收悉。",
        })
      ).sync,
      "empty",
    );
    assert.equal(rows.length, 1);
  } finally {
    store.close();
    await rm(folder, { recursive: true, force: true });
  }
});

test("the installed-style CLI automatically writes without --save and preserves preview and replay", async (t) => {
  const { graph, rows } = await fixture(t, {
    paginationOrigin: "https://graph.microsoft.com",
  });
  const home = await mkdtemp(join(tmpdir(), "shengdan-cli-"));
  const bin = fileURLToPath(new URL("../bin/shengdan.js", import.meta.url));
  const endpoint = "https://graph.microsoft.com/v1.0";
  const fixtureFetch =
    "const native=globalThis.fetch;globalThis.fetch=(url,opts)=>native(String(url).replace(" +
    JSON.stringify(endpoint) +
    "," +
    JSON.stringify(graph.base) +
    "),opts);";
  const hook =
    "--import=data:text/javascript," + encodeURIComponent(fixtureFetch);
  const run = async (...options) => {
    const result = await promisify(execFile)(
      process.execPath,
      [
        hook,
        bin,
        "capture",
        "明天上午九点提醒我买菜",
        "--zone",
        "Asia/Shanghai",
        "--json",
        ...options,
      ],
      {
        env: {
          ...process.env,
          SHENGDAN_HOME: home,
          SHENGDAN_ACCESS_TOKEN: "integration-value",
          SHENGDAN_OLLAMA_MODEL: "",
        },
      },
    );
    return JSON.parse(result.stdout);
  };
  try {
    assert.equal((await run("--preview")).sync, "preview");
    assert.equal(rows.length, 0);
    const first = await run();
    assert.equal(first.sync, "synced", first.message);
    assert.equal(first.saved.created, 1);
    const again = await run("--id", first.captureId);
    assert.equal(again.saved.existing, 1);
    assert.equal(rows.length, 1);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("automatic notifications captured before authorization are delivered on first login only; later sign-outs retain the original owner", async (t) => {
  const { graph, store, rows } = await fixture(t);
  const env = {};
  const app = makeService({ store, graph, env });
  const notice = { text: "请提交预算", captureId: "budget-1" };
  assert.equal((await app.incoming(notice)).sync, "needs_login");
  assert.equal(
    (await app.incoming({ ...notice, captureId: "preview" }, false)).sync,
    "preview",
  );
  assert.equal(rows.length, 0);
  env.SHENGDAN_ACCESS_TOKEN = "owner-one";
  assert.equal((await app.retry())[0].sync, "synced");
  assert.equal(rows.length, 1);
  delete env.SHENGDAN_ACCESS_TOKEN;
  assert.equal(
    (await app.incoming({ ...notice, captureId: "budget-2" })).sync,
    "needs_login",
  );
  env.SHENGDAN_ACCESS_TOKEN = "owner-two";
  assert.deepEqual(await app.retry(), []);
  env.SHENGDAN_ACCESS_TOKEN = "owner-one";
  assert.equal((await app.retry())[0].sync, "synced");
  assert.equal(rows.length, 2);
});
