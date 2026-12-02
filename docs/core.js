import {
  advanceMinutes,
  captureContext,
  civilInstant,
  localStamp,
  readTime,
  validCivil,
} from "./time.js";

export const examples = {
  notification:
    "请在下周一下午五点前把报名表发给王老师，附上签字页和成绩单。小陈负责汇总。",
  voice:
    "明天上午九点提醒我问导师能不能借会议室。还有，我想试试白板照片能不能转成文字。",
  receipt: "你的报名表已收到，请知悉。",
};
export const emptyTask = () => ({
  title: "",
  steps: [],
  notes: "",
  due: "",
  remindAt: "",
  repeat: "",
  important: false,
});
const receipt =
  /^(?:好的|好哒|收到|谢谢|辛苦了|请知悉|仅供参考|供知悉|温馨提示|通知如下)[啊啦哦哈！!。 ]*$/;
const action =
  /请|需要|记得|务必|别忘|提醒|提交|发送|上交|交作业|发给|发报告|领取|填写|参加|核对|检查|取件|取餐|去取|回复|签收|报名|完成|准备|缴费|确认|预约|买|联系|整理|下载|打印|带上|开会|打电话|还书|取快递|我(?:来|负责|打算)|汇总|报到|报销/;
function informative(s) {
  if (
    /^(?:此项)?(?:请勿|无需|不必|不用|不需要)(?:再)?(?:提交|打印|回复|发送|报名|参会|缴费|处理|操作)/.test(
      s,
    )
  )
    return true;
  return (
    receipt.test(s) ||
    (/(?:已(?:经)?收到|已签收|已收悉|审核已通过|发送成功|支付成功|无需(?:回复|操作|处理)|收到一条新消息|发来一条消息)/.test(
      s,
    ) &&
      !/(?:请(?!知悉)|还需|记得|务必|别忘)/.test(s))
  );
}
function parts(text) {
  return text
    .replace(/(?:^|\s)\d+[.、）)]\s*/g, "。")
    .replace(/(?:另外|此外|顺便|还有(?=[，,我想记请要把去买试]))/g, "。")
    .replace(
      /(?:然后|接着|并且|并)(?=(?:去|买|给|把|发|写|交|打|问|订|整理|提交|联系|预约|检查))/g,
      "。",
    )
    .split(/[。！？!?；;\n，,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
function tidy(s) {
  return s
    .replace(
      /^(?:(?:通知[：:]|请(?:大家|你|您|各位)?|麻烦(?:你|您)?|请务必|务必|记得|别忘了?|我(?:还)?(?:要|打算|准备)|我想要?|我来|帮我|需要|还要|还有|嗯+|那个|呃+|在(?=\s|之前|以前|前)|截止(?:到)?|最[迟晚])\s*)+/g,
      "",
    )
    .replace(/^(?:之?前|以前|之前|前完成(?=.{3})|完成以下事项|先)\s*/, "")
    .replace(/(?:吧|一下哈|就行了|谢谢大家|即可)$/, "")
    .replace(/\s+/g, " ")
    .trim();
}
function stepsFrom(s) {
  const m =
    /^(?:记得|请|需要)?(附上|附带|附|带上|包括|材料[为有：:]|附件[为有：:])\s*(.+)$/.exec(
      s,
    );
  if (!m) return null;
  const prefix = /^(附|带)/.test(m[1])
    ? m[1].startsWith("附")
      ? "附上"
      : "带上"
    : "";
  return m[2]
    .split(/、|以及|和/)
    .map((x) => prefix + x.trim())
    .filter((x) => x.length > prefix.length);
}
function addNote(task, line) {
  if (line) task.notes = [task.notes, line].filter(Boolean).join("\n");
}
function otherOwner(s) {
  return /^(?!(?:我负责|我来|请你|请您|你负责|您负责|我们))(?:(?:由|交给)?(?:小[\u4e00-\u9fff]{1,2}|[\u4e00-\u9fffA-Za-z]{1,8})(?:老师|同学|经理)?)\s*(?:负责|会负责|来负责|来汇总)/.test(
    s,
  );
}

export function extract(text, options = {}) {
  if (typeof text !== "string" || !text.trim() || text.length > 12000)
    throw new Error("请输入 1 至 12000 字的通知或想法。");
  const ctx = captureContext(options);
  const tasks = [];
  const warnings = [];
  let pending = [];
  let previous;
  let carriedTime = "";
  let previousAnchor = "";
  const segments = parts(text);
  for (const segment of segments) {
    const original = carriedTime + segment;
    carriedTime = "";
    if (
      informative(original) ||
      otherOwner(original) ||
      /^(?:我想|还有|另外|各位[好早]|大家好)$/.test(original)
    )
      continue;
    if (
      options.kind === "notification" &&
      /(?:优惠券|限时特惠|促销|领券|广告推广)/.test(original)
    )
      continue;
    const steps = stepsFrom(original);
    if (steps && previous) {
      previous.steps.push(...steps);
      continue;
    }
    if (steps) {
      pending.push(...steps);
      continue;
    }
    const isReminder = /提醒(?:一下)?我|记得提醒|叫我/.test(original);
    const lead = isReminder ? advanceMinutes(original) : null;
    if (lead !== null && previous) {
      if (previousAnchor.includes("T"))
        previous.remindAt = localStamp(
          civilInstant(previousAnchor, ctx.timeZone) - lead * 60000,
          ctx.timeZone,
        );
      else {
        addNote(previous, original);
        warnings.push("请补充提前提醒所依据的具体钟点");
      }
      continue;
    }
    const parsed = readTime(
      original,
      ctx,
      isReminder ? previous?.due.slice(0, 10) : "",
    );
    let title = tidy(
      tidy(parsed.text.replace(/(?:记得)?提醒(?:一下)?我|叫我/g, "")),
    );
    const important = /(?:标为重要|重要任务[：:]|优先处理)/.test(title);
    title = title.replace(/(?:标为重要|重要任务[：:]|优先处理)/g, "").trim();
    if (
      isReminder &&
      /^(?:到时候|届时|提前|一下|再|就好|就行|记得|\s)*$/.test(title) &&
      previous
    ) {
      if (parsed.value && parsed.hasClock) previous.remindAt = parsed.value;
      else {
        addNote(previous, original);
        warnings.push(parsed.issue || "提醒时刻需要补充");
      }
      continue;
    }
    if (!title || title === "我") {
      if (parsed.phrase) carriedTime = original + " ";
      continue;
    }
    if (
      options.kind === "notification" &&
      !action.test(original) &&
      !parsed.value &&
      !parsed.issue
    ) {
      if (
        previous &&
        /^(?:地址|地点|会议号|联系人|邮箱|链接|备注|格式)[：:]/.test(original)
      )
        addNote(previous, original);
      continue;
    }
    const task = emptyTask();
    title = title
      .replace(
        /^把(.+?)(发给|交给)(.+)$/,
        (_, what, verb, who) =>
          "给" + who + (verb === "发给" ? "发" : "交") + what,
      )
      .replace(/^我负责/, "")
      .replace(/^试试(.+?)能不能(.+)$/, "测试$1$2")
      .replace(/^试试/, "尝试");
    task.title = title.slice(0, 160);
    if (title.length > 160) addNote(task, title);
    task.steps = pending;
    pending = [];
    task.important = important;
    if (parsed.issue) {
      warnings.push(parsed.issue + " · " + parsed.phrase);
      addNote(task, original);
    } else if (isReminder) {
      if (parsed.hasClock) task.remindAt = parsed.value;
      else {
        addNote(task, original);
        warnings.push("请补充提醒时刻");
      }
    } else if (
      parsed.hasClock &&
      /(?:开(?:组会|会)|参加.+(?:会议|讨论|面试)|会议开始)/.test(title) &&
      !/(?:截止|之前|以前|点前|分前)/.test(original)
    ) {
      addNote(
        task,
        "活动时间 " + parsed.value.replace("T", " ") + " · " + ctx.timeZone,
      );
    } else task.due = parsed.value;
    task.repeat = parsed.repeat;
    tasks.push(task);
    previous = task;
    previousAnchor = parsed.value;
  }
  if (pending.length) {
    const task = emptyTask();
    task.title = pending.shift();
    task.steps = pending;
    tasks.push(task);
  }
  if (tasks.length > 40)
    throw new Error("一次最多整理 40 条待办，请分段录入。");
  return {
    tasks,
    warnings: [...new Set(warnings)],
    timeZone: ctx.timeZone,
    capturedAt: ctx.capturedAt,
    engine: "local",
  };
}

export function cleanTask(raw) {
  if (!raw || typeof raw !== "object") throw new Error("待办格式无效。");
  function field(key, max) {
    const value = raw[key] ?? "";
    if (typeof value !== "string" || value.trim().length > max)
      throw new Error("待办字段无效：" + key);
    return value.trim();
  }
  const title = field("title", 160);
  if (!title) throw new Error("每条待办都需要标题。");
  const steps = raw.steps ?? [];
  if (
    !Array.isArray(steps) ||
    steps.length > 30 ||
    steps.some(
      (s) => typeof s !== "string" || !s.trim() || s.trim().length > 160,
    )
  )
    throw new Error("步骤需为最多 30 项的短文本。");
  const due = field("due", 16),
    remindAt = field("remindAt", 16),
    repeat = field("repeat", 12);
  if ((due && !validCivil(due)) || (remindAt && !validCivil(remindAt, true)))
    throw new Error("请核对截止日期或提醒时间。");
  if (
    !["", "daily", "weekly", "weekdays", "monthly", "yearly"].includes(
      repeat,
    ) ||
    (repeat && !due && !remindAt)
  )
    throw new Error("重复任务需要有效的起始日期。");
  if (raw.important !== undefined && typeof raw.important !== "boolean")
    throw new Error("重要性应为布尔值。");
  return {
    title,
    steps: [...new Set(steps.map((s) => s.trim()))],
    notes: field("notes", 3000),
    due,
    remindAt,
    repeat,
    important: raw.important ?? false,
  };
}

export function markdown(tasks, timeZone = "") {
  const repeats = {
    daily: "每天",
    weekly: "每周",
    weekdays: "工作日",
    monthly: "每月",
    yearly: "每年",
  };
  return tasks
    .map((t) => {
      const meta = [
        t.important && "重要",
        t.due && "截止 " + t.due.replace("T", " "),
        t.remindAt && "提醒 " + t.remindAt.replace("T", " "),
        repeats[t.repeat],
        (t.due || t.remindAt) && timeZone,
      ].filter(Boolean);
      return [
        "- [ ] " +
          t.title +
          (meta.length ? "（" + meta.join(" · ") + "）" : ""),
        ...t.steps.map((s) => "  - [ ] " + s),
        ...(t.notes ? t.notes.split("\n").map((s) => "  > " + s) : []),
      ].join("\n");
    })
    .join("\n");
}
