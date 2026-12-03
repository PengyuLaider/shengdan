import { cleanTask } from "./core.js";
import { captureContext, civilInstant } from "./time.js";

export function problem(message, status = 400) {
  return Object.assign(new Error(message), { status });
}
async function hash(value) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

const DAY_NAMES = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const ZONES = {
  "Asia/Shanghai": "China Standard Time",
  "Asia/Hong_Kong": "China Standard Time",
  "Asia/Taipei": "Taipei Standard Time",
  "Asia/Tokyo": "Tokyo Standard Time",
  UTC: "UTC",
  "America/New_York": "Eastern Standard Time",
  "America/Los_Angeles": "Pacific Standard Time",
  "Europe/London": "GMT Standard Time",
  "Europe/Berlin": "W. Europe Standard Time",
};
const suffix = (id) => encodeURIComponent(id);

export function graphDate(value, zone) {
  const civil = value.length === 10 ? value + "T00:00" : value;
  const instant = civilInstant(civil, zone);
  if (ZONES[zone]) return { dateTime: civil + ":00", timeZone: ZONES[zone] };
  return {
    dateTime: new Date(instant).toISOString().slice(0, 19),
    timeZone: "UTC",
  };
}

export function graphPayload(task, zone, externalId, name, url) {
  const notes = [
    task.notes,
    task.due.includes("T") &&
      "截止 " + task.due.replace("T", " ") + " · " + zone,
  ]
    .filter(Boolean)
    .join("\n");
  const result = {
    title: task.title,
    linkedResources: [
      {
        applicationName: "Shengdan",
        displayName: name,
        externalId,
        ...(url && { webUrl: url }),
      },
    ],
  };
  if (notes) result.body = { contentType: "text", content: notes };
  if (task.important) result.importance = "high";
  if (task.due || task.repeat)
    result.dueDateTime = graphDate(
      task.due || task.remindAt.slice(0, 10),
      zone,
    );
  if (task.remindAt) {
    result.isReminderOn = true;
    result.reminderDateTime = graphDate(task.remindAt, zone);
  }
  if (task.repeat) {
    const start = (task.due || task.remindAt).slice(0, 10),
      date = new Date(start + "T12:00:00Z");
    const pattern = {
      type:
        {
          weekdays: "weekly",
          monthly: "absoluteMonthly",
          yearly: "absoluteYearly",
        }[task.repeat] || task.repeat,
      interval: 1,
    };
    if (pattern.type === "weekly") {
      pattern.daysOfWeek =
        task.repeat === "weekdays"
          ? DAY_NAMES.slice(1, 6)
          : [DAY_NAMES[date.getUTCDay()]];
      pattern.firstDayOfWeek = "monday";
    }
    if (["absoluteMonthly", "absoluteYearly"].includes(pattern.type))
      pattern.dayOfMonth = date.getUTCDate();
    if (pattern.type === "absoluteYearly")
      pattern.month = date.getUTCMonth() + 1;
    result.recurrence = { pattern, range: { type: "noEnd", startDate: start } };
  }
  return result;
}

export class Graph {
  constructor(getToken, options = {}) {
    this.getToken = getToken;
    this.base = (options.base || "https://graph.microsoft.com/v1.0").replace(
      /\/$/,
      "",
    );
    this.fetch = options.fetch || globalThis.fetch;
  }
  async request(url, body) {
    let token;
    try {
      token = await this.getToken();
    } catch (error) {
      error.definitive = true;
      throw error;
    }
    try {
      return await this.fetch(url, {
        method: body === undefined ? "GET" : "POST",
        redirect: "error",
        signal: AbortSignal.timeout(16000),
        headers: {
          Authorization: "Bearer " + token,
          ...(body !== undefined && { "Content-Type": "application/json" }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
    } catch {
      throw problem(
        "无法确认 Microsoft Graph 的响应，请检查网络后用相同来源编号重试。",
        503,
      );
    }
  }
  async call(path, body) {
    const url = path.startsWith(this.base + "/") ? path : this.base + path;
    if (
      !url.startsWith(this.base + "/") ||
      (/^https?:/i.test(path) && !path.startsWith(this.base + "/"))
    )
      throw problem("Graph 返回了意外的分页地址。", 502);
    const response = await this.request(url, body);
    if (!response.ok) {
      const messages = {
        400: "任务或日期字段被拒绝",
        401: "授权已失效，请重新登录",
        403: "账户权限或租户策略不允许该操作",
        404: "清单或任务已移动或不存在",
        429: "请求过于频繁，请稍后重试",
      };
      const retry = response.headers.get("retry-after");
      const error = problem(
        "Microsoft Graph " +
          response.status +
          " · " +
          (messages[response.status] || "请求失败") +
          (retry ? "（Retry-After " + retry + "）" : ""),
        response.status,
      );
      error.definitive =
        response.status >= 400 &&
        response.status < 500 &&
        ![408, 409].includes(response.status);
      if (retry) {
        const seconds = Number(retry);
        const delay = Number.isFinite(seconds)
          ? seconds * 1000
          : Date.parse(retry) - Date.now();
        if (delay > 0) error.retryAfter = delay;
      }
      throw error;
    }
    return response.status === 204 ? {} : response.json();
  }
  async items(path) {
    const values = [],
      visited = new Set();
    while (path) {
      if (visited.has(path)) throw problem("Graph 分页出现循环。", 502);
      visited.add(path);
      const page = await this.call(path);
      if (!Array.isArray(page?.value))
        throw problem("Graph 返回的清单格式无效。", 502);
      values.push(...page.value);
      path = page["@odata.nextLink"];
    }
    return values;
  }
  lists() {
    return this.items("/me/todo/lists");
  }
  async target(id) {
    if (id) return id;
    const list = (await this.lists()).find(
      (x) => x.wellknownListName === "defaultList",
    );
    if (!list) throw problem("账户中找不到默认任务清单。", 404);
    return list.id;
  }
}

export async function saveTasks(graph, store, input) {
  if (
    typeof input.captureId !== "string" ||
    !input.captureId.trim() ||
    input.captureId.length > 240
  )
    throw problem("保存需要稳定的 captureId。");
  if (!Array.isArray(input.tasks) || input.tasks.length > 40)
    throw problem("一次最多保存 40 条任务。");
  if (
    input.listId != null &&
    (typeof input.listId !== "string" || input.listId.length > 2048)
  )
    throw problem("清单 ID 无效。");
  const tasks = input.tasks.map(cleanTask);
  const zone = captureContext({ timeZone: input.timeZone }).timeZone;
  const name = input.sourceName || "声单",
    url = input.sourceUrl || "";
  if (
    typeof name !== "string" ||
    name.length > 120 ||
    typeof url !== "string" ||
    url.length > 2048 ||
    (url && !/^https?:\/\//i.test(url))
  )
    throw problem("请使用有效的来源名称和网页地址。");
  if (url) {
    const u = new URL(url);
    if (u.username || u.password) throw problem("来源地址不能包含登录凭据。");
  }
  if (!tasks.length) return { created: 0, existing: 0, items: [] };
  const listId = await graph.target(input.listId);
  const batch = await hash(JSON.stringify([listId, input.captureId])),
    path = "/me/todo/lists/" + suffix(listId) + "/tasks";
  const payloads = tasks.map((t, i) =>
    graphPayload(t, zone, "shengdan:" + batch + ":" + i, name, url),
  );
  const result = { created: 0, existing: 0, items: [], listId };
  const digest = await hash(JSON.stringify([tasks, zone, name, url]));
  return store.withLock(batch, digest, async (touch) => {
    for (const [i, task] of tasks.entries()) {
      const state = store.state(batch, i),
        wasDone = state.done;
      const record = () => {
        touch();
        store.record(batch, i, state);
      };
      if (!state.id) {
        if (state.pending === "create") {
          const remote = await graph.items(
            path + "?$select=id&$expand=linkedResources",
          );
          state.id = remote.find((t) =>
            t.linkedResources?.some(
              (l) => l.externalId === payloads[i].linkedResources[0].externalId,
            ),
          )?.id;
          if (!state.id && input.retryMissing !== true)
            throw problem(
              "上次创建的结果未知。请稍后用同一编号重试。确认目标清单确无该任务后，可传 retryMissing。",
              409,
            );
        }
        if (!state.id) {
          state.pending = "create";
          record();
          try {
            const created = await graph.call(path, payloads[i]);
            if (!created.id) throw problem("Graph 未返回任务 ID。", 502);
            state.id = created.id;
          } catch (error) {
            if (error.definitive) {
              state.pending = null;
              record();
            }
            throw error;
          }
        }
        state.pending = null;
        record();
      }
      const stepsPath = path + "/" + suffix(state.id) + "/checklistItems";
      while (state.steps < task.steps.length) {
        const step = task.steps[state.steps];
        let found = false;
        if (state.pending === "step") {
          found = (await graph.items(stepsPath)).some(
            (s) => s.displayName === step,
          );
          if (!found && input.retryMissing !== true)
            throw problem(
              "步骤的写入结果未知。请稍后重试，核对后可传 retryMissing。",
              409,
            );
        }
        if (!found) {
          state.pending = "step";
          record();
          try {
            await graph.call(stepsPath, { displayName: step });
          } catch (error) {
            if (error.definitive) {
              state.pending = null;
              record();
            }
            throw error;
          }
        }
        state.steps++;
        state.pending = null;
        record();
      }
      state.done = true;
      record();
      result[wasDone ? "existing" : "created"]++;
      result.items.push({ id: state.id, title: task.title, existing: wasDone });
    }
    return result;
  });
}
