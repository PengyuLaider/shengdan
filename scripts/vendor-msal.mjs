import { copyFile, mkdir, readFile } from "node:fs/promises";
const base = new URL("../node_modules/@azure/msal-browser/", import.meta.url);
const output = new URL("../docs/vendor/", import.meta.url);
const check = process.argv.includes("--check");
if (!check) await mkdir(output, { recursive: true });
for (const path of [
  "lib/msal-browser.min.js",
  "lib/redirect-bridge/msal-redirect-bridge.min.js",
  "LICENSE",
]) {
  const source = new URL(path, base),
    destination = new URL(path.split("/").at(-1), output);
  if (check) {
    const [upstream, shipped] = await Promise.all([
      readFile(source),
      readFile(destination),
    ]);
    if (!upstream.equals(shipped))
      throw new Error(
        "Bundled Microsoft SDK differs from the locked dependency: " + path,
      );
  } else await copyFile(source, destination);
}
