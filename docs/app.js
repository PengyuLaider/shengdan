import { examples, extract, markdown, cleanTask } from "./core.js";
import { drawTasks } from "./view.js";
import { recordAudio } from "./recorder.js";
const key = "shengdan.studio.1";

export function mount(doc, win) {
  const el = (id) => doc.getElementById(id);
  const local =
    doc.querySelector('meta[name="shengdan-mode"]').content === "local";
  let kind = "notification",
    captureId = win.crypto.randomUUID(),
    sourceName = "声单",
    sourceUrl = "",
    sourceTime = new Date().toISOString();
  let tasks = [],
    selected = [],
    warnings = [],
    activeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  let serial = 0,
    timer,
    session = "",
    connected = false,
    listen = null,
    saving = false,
    pending = false,
    saved = false;
  let baseText = "",
    localAudio = false;
  const chosen = () => tasks.filter((_, i) => selected[i]);
  const note = (msg = "", error = false) => {
    el("status").textContent = msg;
    el("status").dataset.error = String(error);
  };
  const api = async (path, options = {}) => {
    const response = await win.fetch("./api/" + path, {
      ...options,
      headers: { "x-shengdan-session": session, ...options.headers },
    });
    const data = await response.json();
    if (!response.ok)
      throw new Error(data.error || "请求失败 " + response.status);
    return data;
  };
  const post = (path, data) =>
    api(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  function remember() {
    try {
      win.localStorage.setItem(
        key,
        JSON.stringify({
          kind,
          text: el("source").value,
          stamp: el("stamp").value,
          unknown: el("unknown").checked,
          zone: el("zone").value,
          activeZone,
          sourceTime,
          captureId,
          sourceName,
          sourceUrl,
          tasks,
          selected,
          warnings,
          saved,
        }),
      );
    } catch {
      el("storage-note").textContent =
        "此浏览器无法保存草稿，请复制或下载清单。";
    }
  }
  function controls() {
    el("total").textContent = tasks.length + " 项";
    el("selection").textContent =
      "已选 " + chosen().length + " / " + tasks.length + " 项";
    for (const id of ["copy", "download"])
      el(id).disabled = !chosen().length || pending;
    el("save").disabled =
      !connected || saved || saving || !chosen().length || pending;
    el("save").textContent = saved
      ? "已写入"
      : saving
        ? "写入中…"
        : "写入 To Do";
    el("count").textContent = el("source").value.length + " / 12000";
    for (const k of ["voice", "notification"])
      el(k).setAttribute("aria-pressed", String(k === kind));
  }
  function draw() {
    drawTasks(
      doc,
      { tasks, selected },
      {
        select: (i, v) => {
          selected[i] = v;
          controls();
          remember();
        },
        edit: (i, t) => {
          tasks[i] = t;
          draw();
          remember();
          note("已更新草稿。");
        },
        error: (m) => note(m, true),
      },
    );
    el("warnings").textContent = warnings.join(" · ");
    el("empty").hidden = tasks.length > 0;
    el("empty-text").textContent = el("source").value.trim()
      ? "这段原文里没有提取到需要你完成的行动。"
      : "输入一段原文后，在这里查看结果。";
    controls();
  }
  function resetIdentity() {
    captureId = win.crypto.randomUUID();
    sourceName = "声单";
    sourceUrl = "";
    saved = false;
    sourceTime = new Date().toISOString();
  }
  async function run(version = ++serial) {
    clearTimeout(timer);
    timer = undefined;
    if (!el("source").value.trim()) {
      tasks = [];
      selected = [];
      warnings = [];
      pending = false;
      draw();
      return;
    }
    pending = true;
    controls();
    try {
      const args = {
        text: el("source").value,
        kind,
        timeZone: el("zone").value.trim(),
        capturedAt: el("unknown").checked
          ? null
          : el("stamp").value.trim() || sourceTime,
      };
      const draft =
        local && session
          ? await post("extract", args)
          : extract(args.text, args);
      if (version !== serial) return;
      tasks = draft.tasks.map(cleanTask);
      selected = tasks.map(() => true);
      warnings = draft.warnings;
      activeZone = draft.timeZone;
      el("engine").textContent =
        draft.engine === "ollama" ? "Ollama 提取" : "本地提取";
      pending = false;
      draw();
      remember();
      note();
    } catch (error) {
      if (version !== serial) return;
      tasks = [];
      selected = [];
      warnings = [];
      pending = false;
      draw();
      note(error.message, true);
    }
  }
  function changed() {
    resetIdentity();
    const version = ++serial;
    clearTimeout(timer);
    pending = true;
    controls();
    timer = setTimeout(() => run(version), 300);
  }
  function sample(name) {
    kind = name === "voice" ? "voice" : "notification";
    el("source").value = examples[name];
    el("stamp").value = "";
    el("unknown").checked = false;
    resetIdentity();
    return run();
  }
  el("source").addEventListener("input", changed);
  for (const id of ["stamp", "zone", "unknown"])
    el(id).addEventListener("change", changed);
  for (const name of ["voice", "notification"])
    el(name).addEventListener("click", () => {
      if (kind !== name) {
        kind = name;
        changed();
      }
    });
  for (const button of doc.querySelectorAll("[data-example]"))
    button.addEventListener("click", () => sample(button.dataset.example));
  el("extract").addEventListener("click", () => run());
  el("source").addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      run();
    }
  });
  el("clear").addEventListener("click", () => {
    if (listen) {
      listen.abort();
      listen = null;
    }
    ++serial;
    clearTimeout(timer);
    resetIdentity();
    pending = false;
    tasks = [];
    selected = [];
    warnings = [];
    el("source").value = "";
    el("stamp").value = "";
    el("unknown").checked = false;
    el("speech-status").textContent = "";
    try {
      win.localStorage.removeItem(key);
    } catch {}
    draw();
    note("已清空本页草稿。");
    el("source").focus();
  });
  el("mic").addEventListener("click", async () => {
    if (listen) {
      listen.stop();
      return;
    }
    if (
      localAudio &&
      win.AudioContext &&
      win.AudioWorkletNode &&
      win.navigator.mediaDevices?.getUserMedia
    ) {
      const button = el("mic"),
        label = button.querySelector("span");
      const base = Object.values(examples).includes(el("source").value.trim())
        ? ""
        : el("source").value.trim();
      let recorder,
        stopping = false,
        cancelled = false;
      const reset = () => {
        if (listen === capture) listen = null;
        button.disabled = false;
        button.setAttribute("aria-pressed", "false");
        label.textContent = "语音输入";
      };
      const capture = {
        abort: () => {
          cancelled = true;
          recorder?.abort();
          reset();
        },
        stop: async () => {
          if (!recorder || stopping) return;
          stopping = true;
          button.disabled = true;
          label.textContent = "正在转写";
          const version = serial;
          try {
            const wav = await recorder.finish();
            const response = await api("audio?ext=wav", {
              method: "POST",
              body: wav,
            });
            if (!cancelled && version === serial) {
              kind = "voice";
              el("source").value = [base, response.text]
                .filter(Boolean)
                .join("。");
              resetIdentity();
              await run();
              el("speech-status").textContent = "录音已整理。";
            }
          } catch (error) {
            if (!cancelled) el("speech-status").textContent = error.message;
          } finally {
            reset();
          }
        },
      };
      listen = capture;
      button.disabled = true;
      try {
        recorder = await recordAudio(win, capture.stop);
        if (cancelled) {
          await recorder.abort();
          return;
        }
        button.disabled = false;
        button.setAttribute("aria-pressed", "true");
        label.textContent = "结束录音";
        el("speech-status").textContent = "正在录音，最长 90 秒。";
      } catch (error) {
        reset();
        el("speech-status").textContent =
          "麦克风未启动，可使用系统听写或导入录音。";
      }
      return;
    }
    const Recognizer = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Recognizer) {
      el("source").focus();
      el("speech-status").textContent =
        "可在输入框用系统听写（Windows 按 Win + H），或用本地版导入录音。";
      return;
    }
    const rec = new Recognizer();
    listen = rec;
    rec.lang = "zh-CN";
    rec.continuous = true;
    rec.interimResults = true;
    baseText = el("source").value.trim();
    if (Object.values(examples).includes(baseText)) baseText = "";
    kind = "voice";
    controls();
    rec.onstart = () => {
      el("mic").setAttribute("aria-pressed", "true");
      el("mic").querySelector("span").textContent = "结束听写";
      el("speech-status").textContent = "正在听写…";
    };
    rec.onresult = (e) => {
      if (listen !== rec) return;
      const words = Array.from(e.results, (r) => r[0].transcript.trim())
        .filter(Boolean)
        .join("");
      el("source").value = [baseText, words]
        .filter(Boolean)
        .join("。")
        .slice(0, 12000);
      changed();
    };
    rec.onerror = (e) => {
      el("speech-status").textContent =
        "听写未完成（" + e.error + "）。可使用系统听写或导入录音。";
    };
    rec.onend = () => {
      if (listen === rec) listen = null;
      el("mic").setAttribute("aria-pressed", "false");
      el("mic").querySelector("span").textContent = "语音输入";
      if (el("speech-status").textContent === "正在听写…")
        el("speech-status").textContent = "听写已结束。";
    };
    try {
      rec.start();
    } catch {
      listen = null;
      el("speech-status").textContent =
        "麦克风未启动，请检查权限或使用系统听写。";
    }
  });
  el("audio-open").addEventListener("click", () => el("audio").click());
  el("audio").addEventListener("change", async () => {
    const file = el("audio").files?.[0];
    if (!file) return;
    const version = ++serial;
    clearTimeout(timer);
    note("正在转写录音…");
    try {
      if (file.size > 24 * 1024 * 1024)
        throw new Error("请选择 24 MiB 以内的音频。");
      const data = await api(
        "audio?ext=" +
          encodeURIComponent(file.name.split(".").pop().toLowerCase()),
        { method: "POST", body: file },
      );
      if (version !== serial) return;
      kind = "voice";
      el("source").value = data.text;
      resetIdentity();
      await run();
    } catch (error) {
      note(error.message, true);
    } finally {
      el("audio").value = "";
    }
  });
  el("copy").addEventListener("click", async () => {
    try {
      await win.navigator.clipboard.writeText(markdown(chosen(), activeZone));
      note("已复制所选待办。");
    } catch {
      note("剪贴板不可用，可以用“下载 .md”保存。", true);
    }
  });
  el("download").addEventListener("click", () => {
    const url = win.URL.createObjectURL(
      new Blob([markdown(chosen(), activeZone) + "\n"], {
        type: "text/markdown;charset=utf-8",
      }),
    );
    const a = doc.createElement("a");
    a.href = url;
    a.download = "声单-" + new Date().toISOString().slice(0, 10) + ".md";
    a.click();
    setTimeout(() => win.URL.revokeObjectURL(url), 1000);
  });
  el("save").addEventListener("click", async () => {
    if (el("save").disabled) return;
    saving = true;
    controls();
    const originalId = captureId;
    try {
      const result = await post("save", {
        captureId,
        tasks: chosen(),
        timeZone: activeZone,
        sourceName,
        ...(sourceUrl && { sourceUrl }),
        listId: el("list").value || undefined,
      });
      if (captureId === originalId) {
        saved = true;
        remember();
        note(
          "已写入 · 新建 " +
            result.created +
            " 项，已存在 " +
            result.existing +
            " 项。",
        );
      }
    } catch (error) {
      note(error.message, true);
    } finally {
      saving = false;
      controls();
    }
  });
  async function refresh() {
    try {
      const { drafts } = await api("inbox"),
        box = el("incoming-items");
      box.replaceChildren();
      if (!drafts.length) box.textContent = "尚未收到通知。";
      for (const draft of drafts) {
        const b = doc.createElement("button");
        b.textContent =
          draft.sourceName +
          " · " +
          (draft.tasks[0]?.title || "无需行动") +
          "（" +
          draft.tasks.length +
          " 项）";
        b.addEventListener("click", () => {
          ++serial;
          clearTimeout(timer);
          pending = false;
          kind = "notification";
          el("source").value = "";
          captureId = draft.captureId;
          sourceName = draft.sourceName;
          sourceUrl = draft.sourceUrl || "";
          activeZone = draft.timeZone;
          el("zone").value = activeZone;
          tasks = draft.tasks.map(cleanTask);
          selected = tasks.map(() => true);
          warnings = draft.warnings;
          saved = false;
          draw();
          remember();
          note("已载入通知草稿。");
        });
        box.append(b);
      }
    } catch (error) {
      note(error.message, true);
    }
  }
  el("refresh").addEventListener("click", refresh);
  el("inbox").addEventListener("toggle", () => {
    if (el("inbox").open) refresh();
  });
  async function start() {
    el("zone").value = activeZone;
    if (local) {
      try {
        const s = await api("status");
        session = s.session;
        connected = s.connected;
        localAudio = s.audio;
        el("inbox").hidden = false;
        el("audio-open").hidden = !s.audio;
        el("local-actions").hidden = !connected;
        el("connect").hidden = connected;
        if (connected) {
          try {
            const { lists } = await api("lists");
            for (const list of lists.filter((l) => !l.default)) {
              const opt = doc.createElement("option");
              opt.value = list.id;
              opt.textContent = list.name;
              el("list").append(opt);
            }
          } catch (error) {
            note(error.message, true);
          }
        }
      } catch {
        note("本地服务未连接，仍可整理和导出。", true);
      }
    }
    const share = new URLSearchParams(win.location.hash.slice(1)).get("share");
    if (share) {
      win.history.replaceState(null, "", win.location.pathname);
      kind = "notification";
      el("source").value = share.slice(0, 12000);
      el("unknown").checked = true;
      return run();
    }
    let restored = null;
    try {
      restored = JSON.parse(win.localStorage.getItem(key));
    } catch {}
    if (restored && Array.isArray(restored.tasks)) {
      try {
        tasks = restored.tasks.map(cleanTask);
        selected = tasks.map((_, i) => restored.selected?.[i] !== false);
        warnings = restored.warnings || [];
        kind = restored.kind;
        captureId = restored.captureId;
        sourceName = restored.sourceName || "声单";
        sourceUrl = restored.sourceUrl || "";
        el("source").value = restored.text || "";
        el("stamp").value = restored.stamp || "";
        el("unknown").checked = Boolean(restored.unknown);
        el("zone").value = restored.zone || activeZone;
        activeZone = restored.activeZone || el("zone").value;
        sourceTime = restored.sourceTime || sourceTime;
        saved = Boolean(restored.saved);
        draw();
        return;
      } catch {}
    }
    await sample("notification");
  }
  const ready = start();
  return { ready, run, sample };
}
if (typeof document !== "undefined") {
  mount(document, window);
  if ("serviceWorker" in navigator)
    navigator.serviceWorker.register("./sw.js").catch(() => {});
}
