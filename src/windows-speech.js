import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  access,
  mkdtemp,
  readdir,
  writeFile,
  unlink,
  rmdir,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { problem } from "./store.js";

export async function windowsSpeech(bytes) {
  const dir = await mkdtemp(join(tmpdir(), "shengdan-speech-")),
    file = join(dir, "capture.wav"),
    helper = join(dir, "speech.exe");
  try {
    await writeFile(file, bytes, { mode: 0o600 });
    const framework = join(
      process.env.SystemRoot || "C:/Windows",
      "Microsoft.NET",
    );
    let compiler = join(framework, "Framework64/v4.0.30319/csc.exe");
    try {
      await access(compiler);
    } catch {
      compiler = join(framework, "Framework/v4.0.30319/csc.exe");
    }
    const gac = join(framework, "assembly/GAC_MSIL/System.Speech");
    const version = (await readdir(gac).catch(() => [])).find((name) =>
      name.startsWith("v4.0_4.0.0.0__"),
    );
    if (!version)
      throw problem(
        "未找到 Windows .NET Framework 语音组件。请安装中文语音识别或配置转写服务。",
        422,
      );
    const source = fileURLToPath(
      new URL("./windows-speech.cs", import.meta.url),
    );
    const exec = promisify(execFile),
      options = {
        windowsHide: true,
        timeout: 120000,
        maxBuffer: 256 * 1024,
        encoding: "utf8",
      };
    let output;
    try {
      await exec(
        compiler,
        [
          "/nologo",
          "/target:exe",
          "/optimize+",
          "/out:" + helper,
          "/reference:" + join(gac, version, "System.Speech.dll"),
          source,
        ],
        options,
      );
      output = await exec(helper, [file], options);
    } catch {
      throw problem(
        "Windows 语音识别未完成。请确认已安装简体中文语音识别、录音为 PCM WAV，或配置转写服务。",
        422,
      );
    }
    const text = output.stdout.trim();
    if (!text) throw problem("未识别到语音。请靠近麦克风重新录制。", 422);
    return text;
  } finally {
    await unlink(file).catch(() => {});
    await unlink(helper).catch(() => {});
    await rmdir(dir).catch(() => {});
  }
}
