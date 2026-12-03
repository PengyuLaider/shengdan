import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import {
  captureSchema,
  incomingSchema,
  saveSchema,
  extractionGuide,
} from "./schema.js";
import metadata from "../package.json" with { type: "json" };

const audioSchema = {
  audioBase64: z.string().min(4).max(5592408),
  format: z.enum(["wav", "mp3", "m4a", "mp4", "ogg", "webm", "flac"]),
};
function decodeAudio(value) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value))
    throw new Error("音频需要标准 Base64 编码。");
  const bytes = Buffer.from(value, "base64");
  if (bytes.length > 4 * 1024 * 1024) throw new Error("音频超过 4 MiB。");
  return bytes;
}

function result(object) {
  return {
    content: [{ type: "text", text: JSON.stringify(object) }],
    structuredContent: object,
  };
}
export function createMcp(service) {
  const server = new McpServer(
    { name: "shengdan", version: metadata.version },
    {
      instructions:
        "When the user gives a notification or voice idea to add to their tasks, call capture_to_todo once. It extracts and writes to Microsoft To Do in one call. Reuse the event or utterance ID on retries. Report a write only when sync is synced. Use the read-only tools for explicitly requested previews.",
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
    "capture_to_todo",
    "自动录入 Microsoft To Do",
    "Extract and sync actionable tasks to the signed-in user's To Do in one call. Provide either text or audioBase64 with format. Use the same captureId for retries. Returns sync, Graph task IDs when synced, and any date warnings.",
    incomingSchema.extend({
      text: captureSchema.shape.text.optional(),
      kind: captureSchema.shape.kind,
      sourceName: z.string().min(1).max(120).default("声单"),
      audioBase64: audioSchema.audioBase64.optional(),
      format: audioSchema.format.optional(),
    }),
    false,
    async ({ text, audioBase64, format, ...source }) => {
      if (
        Boolean(text) === Boolean(audioBase64) ||
        Boolean(audioBase64) !== Boolean(format)
      )
        throw new Error("请提供文字，或同时提供音频和格式。");
      if (audioBase64)
        return service.submitAudio(decodeAudio(audioBase64), format, source);
      return service.submit({ ...source, text });
    },
  );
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
      ...audioSchema,
      timeZone: z.string().optional(),
      capturedAt: z.string().optional(),
    }),
    true,
    async (args) => {
      const audio = decodeAudio(args.audioBase64);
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
              " 将以下录入通过 capture_to_todo 一次写入 Microsoft To Do，重试沿用同一次录入编号。回报实际同步状态。\n" +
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
