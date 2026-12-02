import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { captureSchema, saveSchema, extractionGuide } from "./schema.js";

function result(object) {
  return {
    content: [{ type: "text", text: JSON.stringify(object) }],
    structuredContent: object,
  };
}
export function createMcp(service) {
  const server = new McpServer(
    { name: "shengdan", version: "1.0.0" },
    {
      instructions:
        "Capture a Chinese notification or voice idea. Use extract_tasks for a draft, refine it in context, then use save_tasks when the user wants Microsoft To Do. Keep captureId stable on retries.",
    },
  );
  function tool(name, title, description, inputSchema, readOnly, fn) {
    server.registerTool(
      name,
      {
        title,
        description,
        inputSchema,
        annotations: {
          readOnlyHint: readOnly,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      async (args) => {
        try {
          return result(await fn(args));
        } catch (error) {
          return {
            isError: true,
            content: [{ type: "text", text: error.message }],
          };
        }
      },
    );
  }
  tool(
    "extract_tasks",
    "提取待办",
    "Extract a draft from a notification or voice transcript. Returns zero or more tasks, warnings and a reusable captureId.",
    captureSchema,
    true,
    async (args) => ({
      ...(await service.capture(args)),
      captureId: randomUUID(),
    }),
  );
  tool(
    "list_task_lists",
    "查找 To Do 清单",
    "List the signed-in user’s To Do lists and identify the default list.",
    z.object({}),
    true,
    async () => ({ lists: await service.lists() }),
  );
  tool(
    "save_tasks",
    "保存到 Microsoft To Do",
    "Save the supplied draft including steps, deadlines, explicit reminders and source. Repeat the same captureId and payload for retries.",
    saveSchema,
    false,
    (args) => service.save(args),
  );
  tool(
    "transcribe_capture",
    "将语音转为待办",
    "Transcribe user-provided audio via the configured speech endpoint, then extract a draft. Maximum decoded size 4 MiB.",
    z.object({
      audioBase64: z.string().min(4).max(5592408),
      format: z.enum(["wav", "mp3", "m4a", "mp4", "ogg", "webm", "flac"]),
      timeZone: z.string().optional(),
      capturedAt: z.string().optional(),
    }),
    true,
    async (args) => {
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(args.audioBase64))
        throw new Error("音频需要标准 Base64 编码。");
      const audio = Buffer.from(args.audioBase64, "base64");
      if (audio.length > 4 * 1024 * 1024) throw new Error("音频超过 4 MiB。");
      const text = await service.transcribe(audio, args.format);
      return {
        text,
        ...(await service.capture({
          text,
          kind: "voice",
          timeZone: args.timeZone,
          capturedAt: args.capturedAt,
        })),
        captureId: randomUUID(),
      };
    },
  );
  server.registerPrompt(
    "organize_capture",
    {
      title: "整理一段通知或想法",
      description: "Use the host model to edit a faithful Chinese task list.",
      argsSchema: z.object({
        text: z.string(),
        capturedAt: z.string().optional(),
        timeZone: z.string().optional(),
      }),
    },
    (args) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              extractionGuide +
              " 先用 extract_tasks 形成草稿，再根据措辞校对。输入如下。\n" +
              JSON.stringify(args),
          },
        },
      ],
    }),
  );
  return server;
}
export function runMcp(service) {
  return serveStdio(() => createMcp(service), {
    onerror: (error) => console.error("MCP:", error.message),
  });
}
