import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
const bin = fileURLToPath(new URL("../bin/shengdan.js", import.meta.url));
for (const version of ["2025-11-25", "2026-07-28"])
  test(
    "stdio client discovers and calls the installed-style CLI · " + version,
    async () => {
      const mode = version === "2025-11-25" ? "legacy" : { pin: version };
      const client = new Client(
        { name: "shengdan-check", version: "1.0.0" },
        { versionNegotiation: { mode }, supportedProtocolVersions: [version] },
      );
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [bin, "mcp"],
        env: {
          ...process.env,
          SHENGDAN_HOME: ":memory:",
          SHENGDAN_CLIENT_ID: "",
          SHENGDAN_ACCESS_TOKEN: "",
          SHENGDAN_OLLAMA_MODEL: "",
        },
        stderr: "pipe",
      });
      try {
        await client.connect(transport);
        assert.deepEqual(
          (await client.listTools()).tools.map((t) => t.name).sort(),
          [
            "capture_to_todo",
            "extract_tasks",
            "list_task_lists",
            "save_tasks",
            "transcribe_capture",
          ],
        );
        const r = await client.callTool({
          name: "extract_tasks",
          arguments: {
            text: "明天上午九点提醒我买菜",
            timeZone: "Asia/Shanghai",
            capturedAt: "2026-11-28T10:00:00+08:00",
          },
        });
        assert.equal(r.structuredContent.tasks[0].remindAt, "2026-11-29T09:00");
        assert.ok(r.structuredContent.captureId);
        const unsynced = await client.callTool({
          name: "capture_to_todo",
          arguments: { captureId: "voice-41", text: "明天买菜" },
        });
        assert.equal(unsynced.structuredContent.sync, "needs_login");
        assert.equal(unsynced.structuredContent.saved, null);
        const empty = await client.callTool({
          name: "save_tasks",
          arguments: { captureId: "empty", tasks: [] },
        });
        assert.equal(empty.structuredContent.created, 0);
        assert.equal(
          (await client.callTool({ name: "list_task_lists", arguments: {} }))
            .isError,
          true,
        );
        const prompts = await client.listPrompts();
        assert.ok(prompts.prompts.some((p) => p.name === "organize_capture"));
        const p = await client.getPrompt({
          name: "organize_capture",
          arguments: { text: "明天买菜" },
        });
        assert.match(p.messages[0].content.text, /明天买菜/);
      } finally {
        await client.close();
      }
    },
  );
