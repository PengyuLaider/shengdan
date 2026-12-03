import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { maxAudio } from "./service.js";
import { problem } from "./store.js";

const assets = new Map(
  Object.entries({
    "index.html": "text/html",
    "app.js": "text/javascript",
    "view.js": "text/javascript",
    "cloud.js": "text/javascript",
    "graph.js": "text/javascript",
    "sync.js": "text/javascript",
    "registration.js": "text/javascript",
    "redirect.html": "text/html",
    "vendor/msal-browser.min.js": "text/javascript",
    "vendor/msal-redirect-bridge.min.js": "text/javascript",
    "core.js": "text/javascript",
    "clauses.js": "text/javascript",
    "time.js": "text/javascript",
    "style.css": "text/css",
    "sw.js": "text/javascript",
    "manifest.webmanifest": "application/manifest+json",
    "recorder.js": "text/javascript",
    "audio-worklet.js": "text/javascript",
    "icon-192.png": "image/png",
    "icon-512.png": "image/png",
    "banner.png": "image/png",
    "favicon.ico": "image/x-icon",
  }),
);
function equal(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
async function bytes(req, max) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > max) throw problem("输入超过大小限制。", 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function json(req) {
  if (!req.headers["content-type"]?.startsWith("application/json"))
    throw problem("需要 application/json。", 415);
  try {
    return JSON.parse((await bytes(req, 256 * 1024)).toString("utf8"));
  } catch (error) {
    if (error.status) throw error;
    throw problem("JSON 格式无效。");
  }
}
function send(res, value, status = 200) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(value));
}
export function createWebServer(service, { inboxToken, autoSave = true } = {}) {
  const session = randomBytes(24).toString("base64url");
  const server = createServer(async (req, res) => {
    try {
      const port = server.address().port;
      if (
        !["127.0.0.1:" + port, "localhost:" + port].includes(req.headers.host)
      )
        throw problem("只接受本机地址。", 403);
      const origin = "http://" + req.headers.host;
      if (
        (req.headers.origin && req.headers.origin !== origin) ||
        req.headers["sec-fetch-site"] === "cross-site"
      )
        throw problem("只接受同源请求。", 403);
      const url = new URL(req.url, origin),
        path = url.pathname;
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; connect-src 'self'; img-src 'self' data:",
      );
      if (path.startsWith("/api/")) {
        if (req.method === "POST" && path === "/api/inbox") {
          if (
            !inboxToken ||
            !equal(req.headers.authorization, "Bearer " + inboxToken)
          )
            throw problem("通知入口需要有效的 Bearer 令牌。", 401);
          return send(res, await service.incoming(await json(req), autoSave));
        }
        if (req.method === "GET") {
          if (path === "/api/status")
            return send(res, { ...service.status(), autoSave, session });
          if (path === "/api/lists")
            return send(res, { lists: await service.lists() });
          if (path === "/api/inbox")
            return send(res, { drafts: service.recent() });
        }
        if (req.method === "POST") {
          if (!equal(req.headers["x-shengdan-session"], session))
            throw problem("会话已更新，请刷新本页。", 403);
          if (path === "/api/extract")
            return send(res, await service.capture(await json(req)));
          if (path === "/api/save")
            return send(res, await service.save(await json(req)));
          if (path === "/api/sync")
            return send(res, await service.sync(await json(req), autoSave));
          if (path === "/api/connect") {
            const { clientId, resume } = await json(req);
            if (resume === true)
              return send(
                res,
                (await service.identity.pendingLogin()) || { finished: true },
              );
            return send(res, await service.identity.beginLogin(clientId));
          }
          if (path === "/api/retry")
            return send(res, {
              results: autoSave ? await service.retry() : [],
            });
          if (path === "/api/audio") {
            const text = await service.transcribe(
              await bytes(req, maxAudio),
              url.searchParams.get("ext"),
            );
            return send(res, { text });
          }
        }
        throw problem("没有这个 API。", 404);
      }
      if (!["GET", "HEAD"].includes(req.method))
        throw problem("请求方法不支持。", 405);
      const file = path === "/" ? "index.html" : path.slice(1);
      if (!assets.has(file)) throw problem("文件不存在。", 404);
      let body = await readFile(new URL("../docs/" + file, import.meta.url));
      if (file === "index.html")
        body = Buffer.from(
          body.toString().replace('content="static"', 'content="local"'),
        );
      res.writeHead(200, {
        "Content-Type":
          assets.get(file) +
          (assets.get(file).startsWith("text/") ? "; charset=utf-8" : ""),
        "Cache-Control": "no-cache",
      });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch (error) {
      const isSchema = error.name === "ZodError";
      const status =
        error.status ||
        (isSchema || error instanceof RangeError || error instanceof TypeError
          ? 400
          : 500);
      send(
        res,
        {
          error: isSchema
            ? "输入格式无效：" + (error.issues?.[0]?.path?.join(".") || "请求")
            : error.message,
        },
        status,
      );
    }
  });
  if (autoSave) {
    let timer;
    server.once("listening", () => {
      const retry = () => service.retry().catch(() => {});
      retry();
      timer = setInterval(retry, 30000);
      timer.unref();
    });
    server.once("close", () => clearInterval(timer));
  }
  return server;
}
