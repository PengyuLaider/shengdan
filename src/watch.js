import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { hash, problem } from "./store.js";

export async function watchTopic(
  topic,
  service,
  {
    save = false,
    once = false,
    signal,
    env = process.env,
    request = fetch,
    report = () => {},
    onRetry = () => {},
  } = {},
) {
  const url = new URL(topic);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    !url.pathname.split("/").filter(Boolean).length ||
    url.search ||
    url.hash
  )
    throw problem("请指定一个 ntfy 主题地址。");
  const key = "ntfy:" + hash(url.href);
  url.pathname = url.pathname.replace(/\/$/, "") + "/json";
  if (!service.store.get(key))
    service.store.set(key, String(Math.floor(Date.now() / 1000) - 1));
  let wait = 1000;
  while (!signal?.aborted) {
    const last = service.store.get(key);
    if (last) url.searchParams.set("since", last);
    try {
      const response = await request(url, {
        signal,
        redirect: "error",
        headers: env.SHENGDAN_NTFY_TOKEN
          ? { Authorization: "Bearer " + env.SHENGDAN_NTFY_TOKEN }
          : {},
      });
      if (!response.ok)
        throw problem("ntfy HTTP " + response.status, response.status);
      const body = Readable.fromWeb(response.body);
      try {
        for await (const line of createInterface({
          input: body,
          crlfDelay: Infinity,
        })) {
          if (!line.trim()) continue;
          const event = JSON.parse(line);
          if (event.event !== "message" || !event.id || !event.message)
            continue;
          const result = await service.incoming(
            {
              captureId: key + ":" + event.id,
              sourceName: "ntfy",
              text: [event.title, event.message].filter(Boolean).join("。"),
              capturedAt: Number.isFinite(event.time)
                ? new Date(event.time * 1000).toISOString()
                : null,
              ...(/^https?:\/\//i.test(event.click || "") && {
                sourceUrl: event.click,
              }),
            },
            save,
          );
          report(result);
          service.store.set(key, event.id);
          wait = 1000;
          if (once) return;
        }
      } finally {
        body.destroy();
      }
    } catch (error) {
      if (signal?.aborted) return;
      if (error.status >= 400 && error.status < 500 && error.status !== 429)
        throw error;
      onRetry(error);
    }
    if (once) throw problem("通知流在收到新消息之前已结束。", 503);
    await delay(wait, undefined, { signal });
    wait = Math.min(30000, wait * 2);
  }
}
