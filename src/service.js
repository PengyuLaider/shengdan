import { z } from "zod";
import { readFile, stat } from "node:fs/promises";
import { extname } from "node:path";
import { captureContext } from "../docs/time.js";
import { cleanTask, extract } from "../docs/core.js";
import {
  captureSchema,
  taskSchema,
  saveSchema,
  incomingSchema,
  extractionGuide,
} from "./schema.js";
import { auth } from "./auth.js";
import { Graph, saveTasks } from "./graph.js";
import { Store, hash, problem } from "./store.js";

const modelReply = z.object({
  tasks: z.array(taskSchema).max(40),
  warnings: z.array(z.string().max(260)).max(40),
});
export const maxAudio = 24 * 1024 * 1024;
const audioTypes = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  mp4: "audio/mp4",
  webm: "audio/webm",
  ogg: "audio/ogg",
  flac: "audio/flac",
};

export async function transcribe(
  bytes,
  extension,
  env = process.env,
  request = fetch,
) {
  if (
    !Object.hasOwn(audioTypes, extension) ||
    !bytes.length ||
    bytes.length > maxAudio
  )
    throw problem("音频为空、格式无效或超过 24 MiB。");
  if (!env.SHENGDAN_TRANSCRIBE_URL) {
    if (process.platform === "win32" && extension === "wav") {
      const { windowsSpeech } = await import("./windows-speech.js");
      return windowsSpeech(bytes);
    }
    throw problem(
      "Windows 本机识别支持 PCM WAV。其他格式或系统请配置 SHENGDAN_TRANSCRIBE_URL，或使用设备听写。",
      422,
    );
  }
  const form = new FormData();
  form.set(
    "file",
    new Blob([bytes], { type: audioTypes[extension] }),
    "capture." + extension,
  );
  form.set("response_format", "json");
  form.set("language", "zh");
  if (env.SHENGDAN_TRANSCRIBE_MODEL)
    form.set("model", env.SHENGDAN_TRANSCRIBE_MODEL);
  const response = await request(env.SHENGDAN_TRANSCRIBE_URL, {
    method: "POST",
    redirect: "error",
    body: form,
    signal: AbortSignal.timeout(120000),
    headers: env.SHENGDAN_TRANSCRIBE_TOKEN
      ? { Authorization: "Bearer " + env.SHENGDAN_TRANSCRIBE_TOKEN }
      : {},
  });
  if (!response.ok)
    throw problem("语音转写服务返回 HTTP " + response.status + "。", 502);
  const data = await response.json();
  if (typeof data.text !== "string" || !data.text.trim())
    throw problem("音频中没有识别到文字。", 422);
  return data.text.trim();
}
export async function readAudioFile(path, env) {
  const info = await stat(path);
  if (!info.isFile() || info.size > maxAudio)
    throw problem("请选择 24 MiB 以内的音频文件。");
  return transcribe(
    await readFile(path),
    extname(path).slice(1).toLowerCase(),
    env,
  );
}

export function makeService({
  store = new Store(),
  env = process.env,
  graph,
  request = fetch,
} = {}) {
  const identity = auth(store, env);
  graph ??= new Graph(identity.token);
  async function capture(raw) {
    const input = captureSchema.parse(raw);
    const ctx = captureContext(input);
    if (!env.SHENGDAN_OLLAMA_MODEL)
      return extract(input.text, { ...input, ...ctx });
    try {
      const url = new URL(
        "/api/chat",
        env.SHENGDAN_OLLAMA_URL || "http://127.0.0.1:11434",
      );
      const response = await request(url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(60000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: env.SHENGDAN_OLLAMA_MODEL,
          stream: false,
          options: { temperature: 0 },
          format: z.toJSONSchema(modelReply, { io: "input" }),
          messages: [
            {
              role: "system",
              content: extractionGuide + " 返回给定 JSON 结构。",
            },
            {
              role: "user",
              content: JSON.stringify({
                kind: input.kind,
                capturedAt: ctx.capturedAt,
                timeZone: ctx.timeZone,
                localDate: ctx.day,
                text: input.text,
              }),
            },
          ],
        }),
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const data = await response.json();
      const result = modelReply.parse(JSON.parse(data.message.content));
      return {
        tasks: result.tasks.map(cleanTask),
        warnings: result.warnings,
        timeZone: ctx.timeZone,
        capturedAt: ctx.capturedAt,
        engine: "ollama",
      };
    } catch {
      const draft = extract(input.text, { ...input, ...ctx });
      draft.warnings.unshift(
        "模型服务未能返回有效清单，已采用本地提取，请核对结果。",
      );
      return draft;
    }
  }
  async function save(input) {
    return saveTasks(graph, store, saveSchema.parse(input));
  }
  async function incoming(raw, autoSave = false) {
    const input = incomingSchema.parse(raw);
    const id = hash(JSON.stringify([input.sourceName, input.captureId]));
    const digest = hash(
      JSON.stringify([
        input.text,
        input.kind,
        input.capturedAt ?? null,
        input.timeZone ?? "",
        input.sourceUrl ?? "",
        input.listId ?? "",
      ]),
    );
    let draft = store.inboxDraft(id, digest);
    if (!draft) {
      const extracted = await capture({
        ...input,
        capturedAt:
          input.capturedAt ??
          (input.kind === "notification" ? null : new Date().toISOString()),
      });
      draft = store.keepDraft(id, digest, {
        ...extracted,
        captureId: "inbox-" + id,
        sourceName: input.sourceName,
        ...(input.sourceUrl && { sourceUrl: input.sourceUrl }),
        ...(input.listId && { listId: input.listId }),
      });
    }
    const saved =
      autoSave && !draft.warnings.length && draft.tasks.length
        ? await save(draft)
        : null;
    return { draft, saved };
  }
  return {
    capture,
    save,
    incoming,
    identity,
    store,
    status: () => ({
      connected: identity.ready(),
      engine: env.SHENGDAN_OLLAMA_MODEL ? "ollama" : "local",
      audio:
        Boolean(env.SHENGDAN_TRANSCRIBE_URL) || process.platform === "win32",
    }),
    lists: async () =>
      (await graph.lists()).map((x) => ({
        id: x.id,
        name: x.displayName,
        default: x.wellknownListName === "defaultList",
      })),
    transcribe: (bytes, ext) => transcribe(bytes, ext, env, request),
    recent: () =>
      store.db
        .prepare("SELECT draft FROM inbox ORDER BY rowid DESC LIMIT 30")
        .all()
        .map((r) => JSON.parse(r.draft)),
  };
}
