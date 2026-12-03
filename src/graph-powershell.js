import { execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { basename, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { Graph } from "./graph.js";
import { problem } from "./store.js";

const helper = fileURLToPath(
  new URL("./graph-powershell.ps1", import.meta.url),
);
const prefix = "SHENGDAN_GRAPH ";
const failures = {
  module_missing: [
    503,
    "请在 PowerShell 7 中安装 Microsoft.Graph.Authentication 2.42.0 或更新版本。",
  ],
  login_required: [401, "请在声单本机工作台连接 Microsoft To Do。"],
  broker_unavailable: [503, "Windows 账户选择器暂不可用。"],
  different_session: [
    409,
    "Graph PowerShell 正在使用其他登录配置。请先在 PowerShell 中确认当前账户。",
  ],
  account_changed: [401, "Graph PowerShell 当前账户与声单绑定的账户不同。"],
  login_timeout: [401, "本次微软登录已超时，可点连接按钮重新登录。"],
  login_failed: [401, "微软登录未完成，请查看微软验证页的提示后重试。"],
  bad_request: [400, "Graph PowerShell 只接受当前用户的 To Do 请求。"],
  unavailable: [503, "未收到 Microsoft Graph 响应，请检查网络后重试。"],
};

export function deviceChallenge(line) {
  const url = line.match(
    /https:\/\/(?:www\.)?microsoft\.com\/(?:link|devicelogin)(?=\s|$)/i,
  )?.[0];
  const code = line
    .match(/\b[A-Z0-9]{8,12}\b/g)
    ?.find((word) => /[A-Z]/.test(word));
  if (url && code) return { url, code, expiresAt: Date.now() + 120000 };
}

export function runGraphPowerShell(executable, input, notify) {
  if (
    !/^(pwsh|pwsh\.exe)$/i.test(basename(executable)) ||
    (!isAbsolute(executable) && executable !== "pwsh")
  )
    throw problem("请选择 PowerShell 7 的 pwsh 可执行文件。");
  return new Promise((resolve, reject) => {
    let hostPath;
    let prompted = false;
    const child = execFile(
      executable,
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", helper],
      {
        windowsHide: true,
        encoding: "utf8",
        timeout: input.operation === "connect" ? 150000 : 45000,
        maxBuffer: 16 * 1024 * 1024,
      },
      (error, stdout) => {
        const line = stdout
          .split(/\r?\n/)
          .findLast((value) => value.startsWith(prefix));
        let reply;
        try {
          if (line) reply = JSON.parse(line.slice(prefix.length));
        } catch {}
        if (error || !reply || reply.error) {
          const [status, message] =
            failures[reply?.error] || failures.unavailable;
          const failure = problem(
            error?.code === "ENOENT"
              ? "找不到 PowerShell 7，请指定 pwsh 的完整路径。"
              : message,
            status,
          );
          failure.definitive = Boolean(
            reply?.definitive || error?.code === "ENOENT",
          );
          reject(failure);
        } else resolve(reply);
      },
    );
    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream }).on("line", (line) => {
        if (line.startsWith("SHENGDAN_HOST ")) {
          hostPath = line.slice("SHENGDAN_HOST ".length);
          return;
        }
        if (prompted || line.startsWith(prefix)) return;
        const info = deviceChallenge(line);
        if (!info) return;
        prompted = true;
        if (input.operation === "connect") {
          notify?.(info.url + "  ·  " + info.code, info);
        } else {
          // A background request can restore an existing login. Interaction belongs to explicit sign-in.
          child.kill();
          if (input.operation === "inspect" && hostPath)
            resolve({ executable: hostPath, owner: null });
          else
            reject(
              Object.assign(problem(failures.login_required[1], 401), {
                definitive: true,
              }),
            );
        }
      });
    }
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(input), "utf8");
  });
}

export class PowerShellGraph extends Graph {
  constructor(binding, checkOwner, run = runGraphPowerShell) {
    super();
    this.binding = binding;
    this.checkOwner = checkOwner;
    this.run = run;
  }
  async request(url, body) {
    this.checkOwner?.();
    const { executable, owner, method } = this.binding;
    if (!owner)
      throw Object.assign(problem(failures.login_required[1], 401), {
        definitive: true,
      });
    const reply = await this.run(executable, {
      operation: "request",
      method,
      url,
      owner,
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return new Response(reply.status === 204 ? null : reply.content, {
      status: reply.status,
      headers: reply.retryAfter ? { "retry-after": reply.retryAfter } : {},
    });
  }
}
