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
import { PowerShellGraph } from "./graph-powershell.js";
import { createDelivery } from "../docs/sync.js";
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
export async function loadAudioFile(path) {
  const info = await stat(path);
  if (!info.isFile() || info.size > maxAudio)
    throw problem("请选择 24 MiB 以内的音频文件。");
  return {
    bytes: await readFile(path),
    format: extname(path).slice(1).toLowerCase(),
  };
}
export async function readAudioFile(path, env) {
  const { bytes, format } = await loadAudioFile(path);
  return transcribe(bytes, format, env);
}

export function makeService({
  store = new Store(),
  env = process.env,
  graph,
  runPowerShell,
  request = fetch,
} = {}) {
  const identity = auth(store, env, runPowerShell);
  function graphFor(owner = identity.owner()) {
    if (graph) return graph;
    function checkOwner() {
      if (owner !== identity.owner())
        throw Object.assign(problem("账户已更换，等待原账户重新登录。", 401), {
          definitive: true,
        });
    }
    const binding = identity.powerShell();
    if (binding) return new PowerShellGraph(binding, checkOwner, runPowerShell);
    return new Graph(() => {
      checkOwner();
      return identity.token();
    });
  }
  const delivery = createDelivery(store, (owner, payload) =>
    saveTasks(graphFor(owner), store, payload),
  );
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
    return saveTasks(graphFor(), store, saveSchema.parse(input));
  }
  function syncOwner() {
    const owner = identity.owner();
    if (owner) store.bindOwner(owner);
    return owner;
  }
  async function dispatch(draft, autoSave) {
    const owner = syncOwner();
    if (!owner && autoSave && draft.tasks.length) {
      delivery.hold("first-login", draft);
    }
    return delivery.send(owner, draft, autoSave);
  }
  async function ingest(raw, autoSave, external) {
    const input = incomingSchema.parse(raw);
    const id = hash(
      JSON.stringify(
        external
          ? [input.sourceName, input.captureId]
          : ["studio", input.sourceName, input.captureId],
      ),
    );
    const digest = hash(
      JSON.stringify([
        input.text,
        input.kind,
        input.capturedAt === undefined && !external
          ? "capture-time"
          : (input.capturedAt ?? null),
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
          input.capturedAt === undefined &&
          external &&
          input.kind === "notification"
            ? null
            : input.capturedAt,
      });
      draft = store.keepDraft(id, digest, {
        ...extracted,
        captureId: external ? "inbox-" + id : input.captureId,
        sourceName: input.sourceName,
        ...(input.sourceUrl && { sourceUrl: input.sourceUrl }),
        ...(input.listId && { listId: input.listId }),
      });
    }
    return { draft, ...(await dispatch(draft, autoSave)) };
  }
  return {
    capture,
    save,
    incoming: (raw, autoSave = true) => ingest(raw, autoSave, true),
    submit: (raw, autoSave = true) =>
      ingest({ kind: "voice", sourceName: "声单", ...raw }, autoSave, false),
    async submitAudio(bytes, format, raw, autoSave = true) {
      const source = incomingSchema
        .omit({ text: true })
        .parse({ kind: "voice", sourceName: "声单", ...raw });
      const key =
        "audio:" + hash(JSON.stringify([source.sourceName, source.captureId]));
      const fingerprint = hash(bytes);
      let cached = store.get(key);
      if (!cached) {
        const transcript = await transcribe(bytes, format, env, request);
        cached = store.rememberFirst(
          key,
          JSON.stringify({ fingerprint, format, transcript }),
        );
      }
      const first = JSON.parse(cached);
      if (first.fingerprint !== fingerprint || first.format !== format)
        throw problem("这个录音编号已经用于另一段音频。", 409);
      return {
        transcript: first.transcript,
        ...(await ingest(
          { ...source, text: first.transcript },
          autoSave,
          false,
        )),
      };
    },
    sync: (input, autoSave = true) =>
      dispatch(saveSchema.parse(input), autoSave),
    retry: () => delivery.retry(syncOwner()),
    identity,
    store,
    status: () => ({
      connected: identity.ready(),
      account: identity.owner(),
      configured: identity.configured(),
      powerShell: Boolean(identity.powerShell()),
      loginError: identity.loginError(),
      loginPending: identity.loginPending(),
      loginPhase: identity.loginPhase(),
      windowsLogin: identity.powerShell()?.method === "windows",
      engine: env.SHENGDAN_OLLAMA_MODEL ? "ollama" : "local",
      audio:
        Boolean(env.SHENGDAN_TRANSCRIBE_URL) || process.platform === "win32",
    }),
    lists: async () =>
      (await graphFor().lists()).map((x) => ({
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
