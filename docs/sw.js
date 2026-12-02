const scope = self.registration.scope;
const prefix = "shengdan:" + new URL(scope).pathname + ":";
const cacheName = prefix + "1.0.0-v1";
const shell = [
  "./",
  "./index.html",
  "./app.js",
  "./view.js",
  "./recorder.js",
  "./audio-worklet.js",
  "./style.css",
  "./core.js",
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
            .filter((k) => k.startsWith(prefix) && k !== cacheName)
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
        destination.hash =
          "share=" + encodeURIComponent(content.join("\n").slice(0, 12000));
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
