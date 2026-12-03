#!/usr/bin/env node
import { parseArgs } from "node:util";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { markdown } from "../docs/core.js";
import metadata from "../package.json" with { type: "json" };

const help = `声单 Shengdan · 将通知和口述变成待办
  shengdan serve [--port 4317]       启动本地录入页，只输出地址
  shengdan mcp                      通过标准输入输出连接 MCP 宿主
  shengdan capture [文本]            从参数、标准输入或 --file 读取原文
  shengdan audio <音频文件>          转写录音并提取待办
  shengdan watch <ntfy 主题地址>     持续接收通知，--once 处理一条后退出
  shengdan login [--client-id ID]    首次连接 Microsoft To Do，之后自动同步
  shengdan use-powershell [pwsh路径] [--windows]  使用微软工具连接个人 To Do
  shengdan lists | sync | logout    查看清单、重试待同步记录或登出
  shengdan --version

  capture / audio: --kind voice|notification  --at <ISO 时间>  --zone <IANA 时区>
                   --json  --id <可重用的来源编号>  --list <清单 ID>
  登录后默认写入 Microsoft To Do。--preview 只整理本次输入，--save 兼容旧命令。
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
      preview: { type: "boolean" },
      "client-id": { type: "string" },
      windows: { type: "boolean" },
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
    console.log(metadata.version);
    return;
  }
  if (values.help || !command) {
    console.log(help);
    return;
  }
  const { makeService, loadAudioFile } = await import("../src/service.js");
  const service = makeService();
  if (values.preview && values.save)
    throw new Error("--preview 与 --save 只能选一个。");
  if (values["client-id"] && command !== "login")
    throw new Error("--client-id 用于 shengdan login。");
  if (values.windows && command !== "use-powershell")
    throw new Error("--windows 用于 shengdan use-powershell。");
  const automatic = !values.preview;
  if (automatic && ["watch", "mcp"].includes(command)) {
    const retry = () => service.retry().catch(() => {});
    retry();
    setInterval(retry, 30000).unref();
  }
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
        autoSave: automatic,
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
    case "use-powershell": {
      const connected = await service.identity.usePowerShell(
        rest[0],
        values.windows ? "windows" : undefined,
      );
      console.log(
        connected
          ? "已通过微软官方工具读到默认 To Do 清单。"
          : "已启用 Graph PowerShell。请在本机工作台点「连接 Microsoft To Do」，或运行 shengdan login。",
      );
      break;
    }
    case "login":
      if (values["client-id"]) service.identity.configure(values["client-id"]);
      await service.identity.login((message) => console.log(message));
      await service.retry();
      console.log("已连接 Microsoft To Do。之后的新录入会自动同步。");
      break;
    case "logout":
      service.identity.logout();
      console.log("已清除当前应用与租户的本地登录。");
      break;
    case "lists":
      console.log(JSON.stringify(await service.lists(), null, 2));
      break;
    case "sync":
      console.log(JSON.stringify(await service.retry(), null, 2));
      break;
    case "watch": {
      const { watchTopic } = await import("../src/watch.js");
      if (!rest[0]) throw new Error("需要 ntfy 主题地址。");
      const controller = new AbortController();
      process.once("SIGINT", () => controller.abort());
      await watchTopic(rest[0], service, {
        save: automatic,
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
      if (automatic) await service.retry();
      const source = {
        captureId: values.id || randomUUID(),
        listId: values.list,
        kind: values.kind || "voice",
        capturedAt: values.at,
        timeZone: values.zone,
      };
      let result;
      if (command === "audio") {
        const { bytes, format } = await loadAudioFile(rest[0]);
        result = await service.submitAudio(bytes, format, source, automatic);
      } else {
        const text = values.file
          ? await readFile(values.file, "utf8")
          : rest.join(" ") || (await stdinText());
        result = await service.submit({ ...source, text }, automatic);
      }
      const { draft, saved, sync, message, transcript } = result;
      if (transcript) draft.transcript = transcript;
      if (values.json)
        console.log(
          JSON.stringify({ ...draft, saved, sync, message }, null, 2),
        );
      else {
        console.log(
          markdown(draft.tasks, draft.timeZone) || "没有需要处理的待办。",
        );
        if (draft.warnings.length) console.error(draft.warnings.join("\n"));
        if (saved)
          console.log(
            "新建 " + saved.created + "，已存在 " + saved.existing + "。",
          );
        if (sync === "needs_login")
          console.error("录入已排队，连接 Microsoft To Do 后会自动写入。");
        if (sync === "queued" || sync === "attention")
          console.error(
            "尚未写入 To Do。录入编号 " + draft.captureId + " · " + message,
          );
      }
      if (values.save && !["synced", "empty"].includes(sync))
        process.exitCode = 1;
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
