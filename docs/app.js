import { examples, extract, markdown, cleanTask } from "./core.js";
import { drawTasks } from "./view.js";
import { recordAudio } from "./recorder.js";
import { cloudClient } from "./cloud.js";
const key = "shengdan.studio.1";

export function mount(doc, win, options = {}) {
  const el = (id) => doc.getElementById(id);
  const local =
    doc.querySelector('meta[name="shengdan-mode"]').content === "local";
  const cloud = local ? null : options.cloud || cloudClient(win);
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
    pending = false,
    saved = false;
  let account = null,
    autoSave = true,
    configured = false,
    powerShell = false,
    windowsLogin = false,
    sampleOnly = false,
    intended = false,
    intendedFor = null,
    fixedPayload = null;
  const sending = new Map();
  let baseText = "",
    localAudio = false,
    lastLoginError = "";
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
  const readConnection = () =>
    api("status", { cache: "no-store", signal: AbortSignal.timeout(8000) });
  function applyConnection(s) {
    session = s.session;
    connected = s.connected;
    configured = s.configured;
    powerShell = s.powerShell === true;
    windowsLogin = s.windowsLogin === true;
    account = s.account;
    autoSave = s.autoSave !== false;
  }
  function loginError(message) {
    lastLoginError = message;
    el("sync-state").textContent = message;
    el("device-code").hidden = true;
    note(message, true);
  }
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
          sampleOnly,
          intended,
          intendedFor,
          fixedPayload,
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
    const saving = sending.has(captureId);
    el("save").disabled =
      !connected || saved || saving || !chosen().length || pending;
    el("save").hidden =
      !saved && !saving && autoSave && !sampleOnly && !intended;
    el("save").textContent = saved
      ? "已写入"
      : saving
        ? "写入中…"
        : intended
          ? "重试同步"
          : "写入所选";
    el("count").textContent = el("source").value.length + " / 12000";
    for (const k of ["voice", "notification"])
      el(k).setAttribute("aria-pressed", String(k === kind));
  }
  function draw() {
    drawTasks(
      doc,
      { tasks, selected, locked: saved || Boolean(fixedPayload) },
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
    sampleOnly = false;
    intended = false;
    intendedFor = null;
    fixedPayload = null;
    sourceTime = new Date().toISOString();
  }
  async function run(version = ++serial, submit = false) {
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
      if (submit && !sampleOnly && !saved && tasks.length) await syncCurrent();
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
  let pasting = false;
  function changed(event) {
    resetIdentity();
    const version = ++serial;
    clearTimeout(timer);
    pending = true;
    controls();
    const pasted =
      event?.inputType === "insertFromPaste" ||
      (pasting && event?.type === "input");
    pasting = false;
    timer = setTimeout(() => run(version, pasted), 300);
  }
  function sample(name) {
    kind = name === "voice" ? "voice" : "notification";
    el("source").value = examples[name];
    el("stamp").value = "";
    el("unknown").checked = false;
    resetIdentity();
    sampleOnly = true;
    return run();
  }
  el("source").addEventListener("paste", () => {
    pasting = true;
    setTimeout(() => {
      pasting = false;
    }, 0);
    if (sampleOnly || saved || fixedPayload) el("source").select();
  });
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
  el("extract").addEventListener("click", () => run(++serial, true));
  el("source").addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      run(++serial, true);
    }
  });
  el("clear").addEventListener("click", () => {
    if (listen) {
      const active = listen;
      listen = null;
      active.abort();
      el("mic").setAttribute("aria-pressed", "false");
      el("mic").querySelector("span").textContent = "语音输入";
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
      const base =
        sampleOnly ||
        intended ||
        saved ||
        Object.values(examples).includes(el("source").value.trim())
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
              await run(++serial, true);
              el("speech-status").textContent = "录音已结束。";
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
    if (
      sampleOnly ||
      intended ||
      saved ||
      Object.values(examples).includes(baseText)
    )
      baseText = "";
    let finalWords = "",
      voiceFailed = false;
    kind = "voice";
    controls();
    rec.onstart = () => {
      el("mic").setAttribute("aria-pressed", "true");
      el("mic").querySelector("span").textContent = "结束听写";
      el("speech-status").textContent = "正在听写…";
    };
    rec.onresult = (e) => {
      if (listen !== rec) return;
      finalWords = Array.from(e.results)
        .filter((r) => r.isFinal)
        .map((r) => r[0].transcript.trim())
        .join("");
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
      voiceFailed = true;
      el("speech-status").textContent =
        "听写未完成（" + e.error + "）。可使用系统听写或导入录音。";
    };
    rec.onend = () => {
      if (listen !== rec) return;
      listen = null;
      el("mic").setAttribute("aria-pressed", "false");
      el("mic").querySelector("span").textContent = "语音输入";
      if (el("speech-status").textContent === "正在听写…")
        el("speech-status").textContent = "听写已结束。";
      if (finalWords && !voiceFailed) {
        el("source").value = [baseText, finalWords]
          .filter(Boolean)
          .join("。")
          .slice(0, 12000);
        resetIdentity();
        run(++serial, true);
      }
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
      await run(++serial, true);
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
  function showReceipt(result) {
    saved = result.sync === "synced";
    if (saved) {
      intended = false;
      note(
        "已同步到 Microsoft To Do · 新建 " +
          result.saved.created +
          " 项，已存在 " +
          result.saved.existing +
          " 项。",
      );
    } else if (result.sync === "queued") {
      note("等待同步，连接恢复后会重试。" + (result.message || ""));
    } else if (result.sync === "needs_login") {
      note("这次录入已保留，连接 Microsoft To Do 后会继续。");
    } else if (result.sync === "attention") {
      note(result.message || "写入失败，请检查目标清单。", true);
    }
    draw();
    remember();
  }
  async function syncCurrent(manual = false) {
    if (
      saved ||
      pending ||
      !chosen().length ||
      (!manual && (!autoSave || sampleOnly))
    )
      return;
    if (sending.has(captureId)) return sending.get(captureId);
    if (intendedFor && account && intendedFor !== account) {
      note("这条录入属于另一个微软账户。请切回原账户继续同步。", true);
      return;
    }
    intended = true;
    if (!connected) {
      showReceipt({ sync: "needs_login" });
      return;
    }
    intendedFor = account;
    fixedPayload ??= {
      captureId,
      tasks: chosen(),
      timeZone: activeZone,
      sourceName,
      ...(sourceUrl && { sourceUrl }),
      ...(el("list").value && { listId: el("list").value }),
    };
    remember();
    const id = captureId,
      owner = account,
      payload = fixedPayload;
    const write = (async () => {
      try {
        const result = local
          ? manual && !autoSave
            ? { sync: "synced", saved: await post("save", payload) }
            : await post("sync", payload)
          : await cloud.send(payload);
        if (captureId === id && account === owner) showReceipt(result);
      } catch (error) {
        if (captureId === id) note("尚未同步。" + error.message, true);
      } finally {
        sending.delete(id);
        controls();
      }
    })();
    sending.set(id, write);
    controls();
    return write;
  }
  el("save").addEventListener("click", () => {
    if (!el("save").disabled) syncCurrent(true);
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
          resetIdentity();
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
          intended = true;
          if (draft.listId)
            fixedPayload = {
              captureId,
              tasks,
              timeZone: activeZone,
              sourceName,
              sourceUrl: draft.sourceUrl,
              listId: draft.listId,
            };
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
  const listKey = () => "shengdan.list:" + account;
  el("list").addEventListener("change", () => {
    if (account)
      try {
        win.localStorage.setItem(listKey(), el("list").value || "");
      } catch {}
  });
  async function connection() {
    if (connected && lastLoginError) {
      if (el("status").textContent === lastLoginError) note();
      lastLoginError = "";
    }
    el("local-actions").hidden = !connected;
    el("connect").textContent = connected ? "重新授权" : "连接 Microsoft To Do";
    el("disconnect").hidden = !connected || local;
    el("client-id").required = !configured;
    el("client-id").placeholder = configured
      ? "留空沿用当前应用"
      : "输入 Entra 应用的公开 ID";
    el("sync-state").textContent = connected
      ? autoSave
        ? "Microsoft To Do 已连接 · 录入后自动同步"
        : "Microsoft To Do 已连接 · 本次只预览"
      : windowsLogin
        ? "用 Windows 账户选择器连接你的个人 Microsoft To Do。"
        : powerShell
          ? "用个人微软账户授权 Microsoft Graph Command Line Tools，即可自动同步待办。"
          : "连接后，录音和通知将自动写入 Microsoft To Do。";
    el("submit-label").textContent =
      connected && autoSave ? "录入并同步" : "整理待办";
    controls();
    if (!connected) return;
    try {
      const lists = local ? (await api("lists")).lists : await cloud.lists();
      const select = el("list");
      for (const opt of [...select.querySelectorAll("option")].slice(1))
        opt.remove();
      let preferred;
      try {
        preferred = win.localStorage.getItem(listKey());
      } catch {}
      for (const list of lists.filter((l) => !l.default)) {
        const opt = doc.createElement("option");
        opt.value = list.id;
        opt.textContent = list.name;
        select.append(opt);
        if (list.id === preferred) opt.selected = true;
      }
    } catch (error) {
      note(error.message, true);
    }
  }
  async function retryQueued() {
    if (!connected || !autoSave) return;
    try {
      const results = local
        ? (await post("retry", {})).results
        : await cloud.retry();
      const result = results.find((r) => r.captureId === captureId);
      if (result && intended && intendedFor === account) showReceipt(result);
    } catch (error) {
      if (intended) note(error.message, true);
    }
  }
  el("connect").addEventListener("click", (event) => {
    if (powerShell) return signIn(event);
    el("sign-in").hidden = !el("sign-in").hidden;
    if (!el("sign-in").hidden && !configured) el("client-id").focus();
  });
  el("sign-in").addEventListener("submit", signIn);
  async function signIn(event, resume = false) {
    event?.preventDefault();
    const button = powerShell
      ? el("connect")
      : el("sign-in").querySelector("button");
    if (button.disabled) return;
    const wasConnected = connected;
    button.disabled = true;
    const id = powerShell
      ? undefined
      : el("client-id").value.trim() || undefined;
    const box = el("device-code");
    box.hidden = true;
    try {
      remember();
      if (!local) {
        await cloud.connect(id);
        return;
      }
      el("sync-state").textContent = "正在连接微软…";
      const info = await post(
        "connect",
        resume ? { resume: true } : { clientId: id },
      );
      const expiresAt = info.expiresAt ?? Date.now() + 10000;
      if (info.url && info.code) {
        const link = doc.createElement("a");
        link.href = info.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = info.url;
        box.replaceChildren("在微软验证页输入代码 " + info.code + "　", link);
        box.hidden = false;
      }
      do {
        const s = await readConnection();
        if (s.connected && !s.loginPending && !(wasConnected && s.loginError)) {
          applyConnection(s);
          box.hidden = true;
          el("sign-in").hidden = true;
          await connection();
          if (intended) await syncCurrent();
          await retryQueued();
          return;
        }
        if (s.loginError) throw new Error(s.loginError);
        if (!s.loginPending)
          throw new Error("本次登录已结束，可点「连接 Microsoft To Do」重试。");
        if (s.loginPhase === "verifying") {
          el("sync-state").textContent =
            "微软登录已完成，正在读取你的默认待办清单…";
          box.hidden = true;
        } else {
          const seconds = Math.max(
            0,
            Math.ceil((expiresAt - Date.now()) / 1000),
          );
          el("sync-state").textContent =
            info.method === "windows"
              ? "正在使用 Windows 账户登录。如果出现微软窗口，请选择你的个人账户。"
              : "等待微软确认，设备码剩余 " + seconds + " 秒。";
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      } while (Date.now() < expiresAt + 60000);
      throw new Error("本次登录等待已超时，请重新连接。");
    } catch (error) {
      loginError(
        error.name === "TimeoutError"
          ? "本机工作台暂时没有响应，请刷新后查看连接状态。"
          : error.message,
      );
    } finally {
      box.hidden = true;
      button.disabled = false;
    }
  }
  el("disconnect").addEventListener("click", async () => {
    try {
      await cloud.disconnect();
      connected = false;
      account = null;
      await connection();
      note("此设备已断开 Microsoft To Do。");
    } catch (error) {
      note(error.message, true);
    }
  });
  async function start() {
    el("zone").value = activeZone;
    let initial;
    if (local) {
      try {
        const s = await readConnection();
        initial = s;
        applyConnection(s);
        localAudio = s.audio;
        el("inbox").hidden = false;
        el("audio-open").hidden = !s.audio;
      } catch {
        note("本地服务未连接，仍可整理和导出。", true);
      }
    } else {
      try {
        configured = cloud.configured();
        account = await cloud.restore();
        connected = Boolean(account);
      } catch (error) {
        note("微软登录未就绪。" + error.message, true);
      }
    }
    await connection();
    if (local) {
      if (initial?.loginPending) void signIn(undefined, true);
      else if (!connected && initial?.loginError)
        loginError(initial.loginError);
      const refresh = async () => {
        try {
          const s = await readConnection();
          const changed =
            s.connected !== connected ||
            s.account !== account ||
            Boolean(s.windowsLogin) !== windowsLogin;
          applyConnection(s);
          if (changed) await connection();
          if (!s.loginPending) {
            el("device-code").hidden = true;
            if (!s.connected && s.loginError) loginError(s.loginError);
          }
        } catch {}
      };
      win.addEventListener?.("focus", refresh);
      doc.addEventListener("visibilitychange", () => {
        if (!doc.hidden) void refresh();
      });
    }
    if (win.addEventListener) win.addEventListener("online", retryQueued);
    if (win.setInterval && !local) {
      const timerId = win.setInterval(retryQueued, 30000);
      win.addEventListener("pagehide", () => win.clearInterval(timerId), {
        once: true,
      });
    }
    const params = new URLSearchParams(win.location.hash.slice(1));
    let share = params.get("share"),
      shareId = params.get("shareId"),
      shareCache,
      shareKey;
    if (shareId && /^[0-9a-f-]{36}$/i.test(shareId) && win.caches) {
      const root = new URL("./", win.location.href);
      shareCache = await win.caches.open(
        "shengdan:" + root.pathname + ":shares",
      );
      shareKey = new URL(".shares/" + shareId, root).href;
      const message = await shareCache.match(shareKey);
      if (message) {
        share = await message.text();
        captureId = "share-" + shareId;
      } else shareId = null;
    } else shareId = null;
    if (share) {
      kind = "notification";
      el("source").value = share.slice(0, 12000);
      el("unknown").checked = true;
      await run(++serial, Boolean(shareId));
      if (shareId) await shareCache.delete(shareKey);
      win.history.replaceState(null, "", win.location.pathname);
      return;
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
        intended = Boolean(restored.intended);
        intendedFor = restored.intendedFor || null;
        fixedPayload = restored.fixedPayload || null;
        sampleOnly =
          Boolean(restored.sampleOnly) ||
          (Object.values(examples).includes(restored.text) &&
            restored.sampleOnly === undefined);
        draw();
        if (intended && connected && autoSave && !saved && !sampleOnly)
          await syncCurrent();
        else if (saved && intendedFor === account)
          note("已同步到 Microsoft To Do。");
        await retryQueued();
        return;
      } catch {}
    }
    if (connected) {
      draw();
      await retryQueued();
    } else await sample("notification");
  }
  const ready = start();
  return { ready, run, sample };
}
if (typeof document !== "undefined") {
  mount(document, window);
  if ("serviceWorker" in navigator)
    navigator.serviceWorker.register("./sw.js").catch(() => {});
}
