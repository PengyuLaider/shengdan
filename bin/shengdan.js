#!/usr/bin/env node
import { parseArgs } from "node:util";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { markdown } from "../docs/core.js";

const help = `声单 Shengdan · 将通知和口述变成待办
  shengdan serve [--port 4317]       启动本地录入页，只输出地址
  shengdan mcp                      通过标准输入输出连接 MCP 宿主
  shengdan capture [文本]            从参数、标准输入或 --file 读取原文
  shengdan audio <音频文件>          转写录音并提取待办
  shengdan watch <ntfy 主题地址>     持续接收通知，--once 处理一条后退出
  shengdan lists | login | logout   查看清单、设备代码登录或清除本地授权
  shengdan --version

  capture / audio: --kind voice|notification  --at <ISO 时间>  --zone <IANA 时区>
                   --json  --save  --id <稳定来源编号>  --list <清单 ID>
  serve / watch:   --save 明确开启收到通知后自动写入 Microsoft To Do
  语音转写：SHENGDAN_TRANSCRIBE_URL   微软授权：SHENGDAN_CLIENT_ID`;

async function stdinText() {
  let length = 0;
  const chunks = [];
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > 64000) throw new Error("原文超过大小限制。");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean" },
      json: { type: "boolean" },
      save: { type: "boolean" },
      once: { type: "boolean" },
      kind: { type: "string" },
      at: { type: "string" },
      zone: { type: "string" },
      id: { type: "string" },
      file: { type: "string" },
      list: { type: "string" },
      port: { type: "string" },
    },
  });
  const [command, ...rest] = positionals;
  if (values.version) {
    console.log("1.0.0");
    return;
  }
  if (values.help || !command) {
    console.log(help);
    return;
  }
  const { makeService, readAudioFile } = await import("../src/service.js");
  const service = makeService();
  switch (command) {
    case "mcp": {
      const { runMcp } = await import("../src/mcp.js");
      runMcp(service);
      return;
    }
    case "serve": {
      const port = Number(values.port || "4317");
      if (!Number.isInteger(port) || port < 0 || port > 65535)
        throw new Error("端口范围为 0–65535。");
      const { createWebServer } = await import("../src/web.js");
      const server = createWebServer(service, {
        inboxToken: process.env.SHENGDAN_INBOX_TOKEN,
        autoSave: Boolean(values.save),
      });
      server.on("error", (error) => {
        console.error(error.message);
        process.exitCode = 1;
      });
      server.listen(port, "127.0.0.1", () =>
        console.log("声单 http://127.0.0.1:" + server.address().port + "/"),
      );
      return;
    }
    case "login":
      await service.identity.login((message) => console.log(message));
      console.log("已登录 Microsoft To Do。");
      break;
    case "logout":
      service.identity.logout();
      console.log("已清除当前应用与租户的本地登录。");
      break;
    case "lists":
      console.log(JSON.stringify(await service.lists(), null, 2));
      break;
    case "watch": {
      const { watchTopic } = await import("../src/watch.js");
      if (!rest[0]) throw new Error("需要 ntfy 主题地址。");
      const controller = new AbortController();
      process.once("SIGINT", () => controller.abort());
      await watchTopic(rest[0], service, {
        save: values.save,
        once: values.once,
        signal: controller.signal,
        report: (result) => console.log(JSON.stringify(result)),
        onRetry: () => console.error("通知连接中断，正在重连。"),
      });
      break;
    }
    case "capture":
    case "audio": {
      if (command === "audio" && !rest[0])
        throw new Error("需要音频文件路径。");
      const text =
        command === "audio"
          ? await readAudioFile(rest[0])
          : values.file
            ? await readFile(values.file, "utf8")
            : rest.join(" ") || (await stdinText());
      const draft = await service.capture({
        text,
        kind: values.kind || "voice",
        capturedAt: values.at,
        timeZone: values.zone,
      });
      draft.captureId = values.id || randomUUID();
      if (command === "audio") draft.transcript = text;
      if (values.save && !values.id)
        throw new Error("写入时请用 --id 提供本次录入的稳定编号，以便重试。");
      if (values.save && draft.warnings.length)
        throw new Error("请核对草稿后写入：" + draft.warnings.join("，"));
      const saved = values.save
        ? await service.save({ ...draft, listId: values.list })
        : null;
      if (values.json)
        console.log(JSON.stringify({ ...draft, saved }, null, 2));
      else {
        console.log(
          markdown(draft.tasks, draft.timeZone) || "没有需要处理的待办。",
        );
        if (draft.warnings.length) console.error(draft.warnings.join("\n"));
        if (saved)
          console.log(
            "新建 " + saved.created + "，已存在 " + saved.existing + "。",
          );
      }
      break;
    }
    default:
      throw new Error("未知命令。请运行 shengdan --help。");
  }
  service.store.close();
}
main().catch((error) => {
  console.error(
    error.name === "ZodError"
      ? "参数无效：" + error.issues.map((x) => x.path.join(".")).join(", ")
      : error.message,
  );
  process.exitCode = 1;
});
