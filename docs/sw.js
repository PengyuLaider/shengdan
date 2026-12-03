const scope = self.registration.scope;
const prefix = "shengdan:" + new URL(scope).pathname + ":";
const cacheName = prefix + "1.2.0";
const shareCache = prefix + "shares";
const shell = [
  "./",
  "./index.html",
  "./app.js",
  "./view.js",
  "./cloud.js",
  "./graph.js",
  "./registration.js",
  "./sync.js",
  "./redirect.html",
  "./vendor/msal-browser.min.js",
  "./vendor/msal-redirect-bridge.min.js",
  "./recorder.js",
  "./audio-worklet.js",
  "./style.css",
  "./core.js",
  "./clauses.js",
  "./time.js",
  "./manifest.webmanifest",
  "./favicon.ico",
  "./icon-192.png",
  "./icon-512.png",
].map((s) => new URL(s, scope).href);
self.addEventListener("install", (event) =>
  event.waitUntil(
    caches
      .open(cacheName)
      .then((c) => c.addAll(shell))
      .then(() => self.skipWaiting()),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) =>
                k.startsWith(prefix) && k !== cacheName && k !== shareCache,
            )
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method === "POST" &&
    url.href === new URL("./shared", scope).href
  ) {
    event.respondWith(
      (async () => {
        const form = await event.request.formData();
        const content = ["title", "text", "url"]
          .map((k) => String(form.get(k) || ""))
          .filter(Boolean);
        const destination = new URL("./", scope);
        const text = content.join("\n").slice(0, 12000);
        const origin = event.request.headers.get("origin");
        const site = event.request.headers.get("sec-fetch-site");
        if (
          (origin && origin !== destination.origin) ||
          ["cross-site", "same-site"].includes(site)
        ) {
          destination.hash = "share=" + encodeURIComponent(text);
        } else {
          const id = crypto.randomUUID();
          const cache = await caches.open(shareCache);
          await cache.put(
            new URL(".shares/" + id, scope).href,
            new Response(text),
          );
          destination.hash = "shareId=" + id;
        }
        return Response.redirect(destination.href, 303);
      })(),
    );
    return;
  }
  if (event.request.method === "GET" && shell.includes(url.href))
    event.respondWith(
      caches
        .open(cacheName)
        .then(
          async (c) => (await c.match(event.request)) || fetch(event.request),
        ),
    );
});
