import {
  advanceMinutes,
  captureContext,
  civilInstant,
  localStamp,
  readTime,
  validCivil,
} from "./time.js";
import {
  actionable,
  clauses,
  eventAudience,
  materialItems,
  otherOwner,
  refersToDeliverable,
  stripAudience,
} from "./clauses.js";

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
function informative(s) {
  if (
    /^(?:此项|请大家|请)?(?:请勿|无需|不必|不用|不需要|不再|不用再|不要(?!忘)|别再)/.test(
      s,
    )
  )
    return true;
  return (
    receipt.test(s) ||
    (/(?:已(?:经)?(?:收到|签收|收悉|提交|完成|发出|发送|结束|取消|更新|上传|发布|处理)|审核已通过|发送成功|支付成功|无需(?:回复|操作|处理)|收到一条新消息|发来一条消息)/.test(
      s,
    ) &&
      !/(?:请(?!知悉)|还需|还要|接下来|记得|务必|别忘|我(?:得|要))/.test(s))
  );
}
function tidy(s, timed = false) {
  let title = stripAudience(s)
    .trim()
    .replace(
      /^第[一二三四五六七八九十\d]+(?:件事|项任务)(?:情)?(?:是|为|[：:])?\s*/,
      "",
    )
    .replace(
      /^(?:(?:通知[：:]|请(?:大家|你|您|各位)?|麻烦(?:你|您)?|务必|记得|别忘了?|不要忘(?:了|记)?|(?:由)?我(?:还)?(?:负责|要|得|打算|准备|来)|我想要?|帮我(?:记一下|记下|记着)?|需要|还要|还有|嗯+|那个|呃+|就是|截止(?:到)?|最[迟晚]|先(?=把|去|给|买|做|整理|提交|联系|写))\s*)+/g,
      "",
    )
    .replace(/[：:]\s*$/, "")
    .replace(/(?:吧|一下哈|就行了|谢谢大家|即可)$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (timed)
    title = title
      .replace(
        /^(?:在|于)?\s*(?:之前|以前|前(?!往|台|门)|之内)\s*|^(?:在|于)\s+/,
        "",
      )
      .replace(/\s+(?:之前|以前|前|截止)$/, "")
      .trim();
  title = title.replace(/^我\s*(?=去|买|写|交|取|寄|打电话)/, "");
  return title;
}
function stepsFrom(s) {
  const m =
    /^(?:记得|请|需要)?((?:附件|材料)(?:包括|包含|为|有|[：:])|附上|附带|附(?!件|近|属)|带上|带好|携带|包括)\s*(.+)$/.exec(
      s,
    );
  if (!m) return null;
  const prefix = /^(附|材料)/.test(m[1])
    ? "附上"
    : /^(带|携带)/.test(m[1])
      ? "带上"
      : "";
  return materialItems(m[2]).map((x) => prefix + x);
}
function addNote(task, line) {
  if (line && !task.notes.split("\n").includes(line))
    task.notes = [task.notes, line].filter(Boolean).join("\n");
}

const deadline =
  /截止|最[迟晚]|之前|以前|(?:点钟?|分|[\d一二三四五六七八九十]|[日号天])前/;
const eventTime =
  /开(?:组会|例会|会)|(?:参加|出席|参与).*(?:会议|组会|例会|评审|论坛|讲堂|研讨会|座谈会|颁奖|讨论|面试|答辩|讲座|培训|考试)|(?:会议|讲座|评审)开始/;
const attendance =
  /签到|签退|座位|座次|席位|入场|离场|就坐|就座|入座|落座|到达|抵达|会场|参会|与会|入场指引/;
const metadata =
  /^(?:(?:地址|地点|会议号|联系人|邮箱|链接|备注|格式|文件名|命名要求)[：:]|(?:文件)?命名为|统一命名为)/;
const preamble =
  /^(?:我想|还有|另外|各位[好早]|大家好|同学们好?|请注意|注意事项|(?:我(?:们)?\s*)?(?:帮我)?(?:记一下|记下|记)?(?:有|要做|要办|要处理|完成)?(?:以下|这|有)?[一二两三四五六七八九十\d]*(?:件事(?:情)?|项任务|件待办|个任务)|待办(?:事项|清单)?|要做的事)[：:]?$/;

function actionTitle(title) {
  return title
    .replace(
      /^(.{1,100}?)请(?:大家|各位|及时)?(查收|查看|查阅|核对|阅读)(?:一下)?$/,
      (_, item, verb) => (verb === "查收" ? "查看" : verb) + item,
    )
    .replace(/^查收(?=.{1,100}(?:表|名单|安排|指引|文件))/, "查看")
    .replace(
      /^(.{1,100}?)请(?:大家|各位)?(?:随身)?(?:携带|带好|带上)$/,
      "带上$1",
    )
    .replace(/^(?:按时|准时|及时)(签到|签退)$/, "$1")
    .replace(
      /^把(.+?)(发给|交给)(.+)$/,
      (_, what, verb, who) =>
        "给" + who + (verb === "发给" ? "发" : "交") + what,
    )
    .replace(/^试试(.+?)能不能(.+)$/, "测试$1$2")
    .replace(/^试试/, "尝试");
}

function placeInEvent(task, group, tasks) {
  addNote(task, "活动：" + group.name);
  const seat = /^(?:在|按)(.{1,45}?)(?:就坐|入座|就座|落座)$/.exec(task.title);
  if (seat && group.arrival && !task.due && !task.remindAt) {
    group.arrival.title = "到" + group.venue + "，" + task.title;
    return group.arrival;
  }
  const arrival =
    /^(?:到达|抵达|赶到|到)(.{1,45}?)(?:就坐|入座|就座|落座)$/.exec(task.title);
  if (arrival) {
    group.arrival = task;
    group.venue = arrival[1];
    if (group.seat) {
      task.title = "到" + group.venue + "，" + group.seat.title;
      tasks.splice(tasks.indexOf(group.seat), 1);
      group.seat = undefined;
    }
  }
  if (seat && !task.due && !task.remindAt) group.seat = task;
  if (
    group.arrival &&
    /^(?:查看|查阅|核对|阅读).*(?:座位表|座次表|席位表|入场指引)/.test(
      task.title,
    )
  ) {
    tasks.splice(tasks.indexOf(group.arrival), 0, task);
  } else tasks.push(task);
  return task;
}

function applyTime(
  task,
  parsed,
  original,
  isReminder,
  sharedDay,
  ctx,
  warnings,
) {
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
    eventTime.test(task.title) &&
    !deadline.test(original)
  ) {
    addNote(
      task,
      "活动时间 " + parsed.value.replace("T", " ") + " · " + ctx.timeZone,
    );
  } else {
    task.due = parsed.value || sharedDay;
  }
  if (parsed.period && !parsed.hasClock && !parsed.issue)
    addNote(task, "时段：" + parsed.period);
  if (task.due || task.remindAt) task.repeat = parsed.repeat;
}

export function extract(text, options = {}) {
  if (typeof text !== "string" || !text.trim() || text.length > 12000)
    throw new Error("请输入 1 至 12000 字的通知或想法。");
  const ctx = captureContext(options);
  const tasks = [],
    warnings = [];
  let previous,
    previousAnchor = "",
    carriedTime = "",
    pendingSteps = [];
  let day = "",
    sharedDay = "",
    listDay = "",
    period = "";
  let group,
    audienceSentence = false,
    skipContinuation = false;
  let condition = "",
    conditionalTask,
    cancelled = "";
  let correcting = false;

  for (const segment of clauses(text)) {
    const { join } = segment;
    const fresh = join === "sentence" || join === "topic" || join === "item";
    if (fresh) {
      day = sharedDay = join === "item" ? listDay : "";
      period = condition = cancelled = "";
      audienceSentence = false;
      conditionalTask = undefined;
      if (join === "topic") group = undefined;
      if (join !== "item") listDay = "";
    }
    let original = stripAudience(segment.text)
      .trim()
      .replace(
        /^(?:[\u4e00-\u9fffA-Za-z]{0,8}?(?:老师|导师|经理|主管|班长|负责人))(?:要求|通知|让|请)我(?:们)?/,
        "我",
      );
    if (/^(?:不对|说错了|更正一下)$/.test(original)) {
      carriedTime = "";
      correcting = true;
      continue;
    }
    if (correcting) {
      correcting = false;
      original = original.replace(/^(?:应该是|改成|改到|是)/, "");
      const fixed = readTime(
        original,
        ctx,
        previousAnchor.slice(0, 10),
        period,
      );
      if (previous && fixed.value && !tidy(fixed.text, true)) {
        if (previous.remindAt && !previous.due && fixed.hasClock)
          previous.remindAt = fixed.value;
        else if (previous.due) previous.due = fixed.value;
        else {
          addNote(previous, "更正时间：" + original);
          continue;
        }
        previousAnchor = fixed.value;
        day = fixed.day;
        continue;
      }
    }
    const audience = eventAudience(original);
    const when = audience && readTime(audience.when, ctx);
    const addressing =
      when &&
      /^(?:(?:提示|通知)[：:]|在|于|将|定于|即将|所有|各位|已报名|已|\s)*$/.test(
        when.text,
      );
    if (addressing) {
      group = {
        name: audience.event,
        when: audience.when,
        day: when.day,
        period: when.period,
      };
      day = when.day;
      period = when.period;
      audienceSentence = true;
      original = audience.rest;
      if (!original) continue;
    }
    if (
      fresh &&
      !addressing &&
      group &&
      !attendance.test(original) &&
      !metadata.test(original)
    )
      group = undefined;
    const event =
      group && (audienceSentence || attendance.test(original)) ? group : null;

    const changesOwner =
      stripAudience(segment.text) !== segment.text ||
      /^(?:请|我|你|您|大家|各位)/.test(original);
    if (skipContinuation && changesOwner) {
      previous = undefined;
      previousAnchor = "";
    } else if (
      skipContinuation &&
      (join === "action" ||
        (join === "comma" && (metadata.test(original) || stepsFrom(original))))
    )
      continue;
    skipContinuation = false;
    const cancelledNotice = /^(?:原定|原计划)(.+?)(?:已(?:经)?)?取消了?$/.exec(
      original,
    );
    if (cancelledNotice) {
      cancelled = readTime(cancelledNotice[1], ctx)
        .text.replace(/^(?:在|于)?\s*的?\s*/, "")
        .trim();
      continue;
    }
    if (cancelled && /^(?:现)?(?:改|推迟|延期)(?:到|至|为)/.test(original)) {
      original =
        original.replace(/^(?:现)?(?:改|推迟|延期)(?:到|至|为)/, "") +
        "参加" +
        cancelled;
      cancelled = "";
    }
    if (
      otherOwner(original) ||
      informative(original) ||
      (options.kind === "notification" &&
        /(?:优惠券|限时特惠|促销|领券|广告推广)/.test(original))
    ) {
      skipContinuation = true;
      continue;
    }
    if (metadata.test(original)) {
      if (previous) addNote(previous, original);
      continue;
    }
    if (/^否则/.test(original) && conditionalTask) {
      addNote(conditionalTask, original);
      conditionalTask = undefined;
      continue;
    }
    const conditional =
      /^((?:如果|假如|如遇|一旦|若(?!干)).+?)(?:就(.+)|$)$/.exec(original);
    if (conditional) {
      condition = conditional[1];
      original = conditional[2] || "";
      if (!original) continue;
    }
    if (condition) original = original.replace(/^(?:就)?(?:改为|改成)?/, "");
    if (carriedTime) {
      original = carriedTime + " " + original;
      carriedTime = "";
    }
    const steps = stepsFrom(original);
    if (steps && previous && (!fresh || /^附|^材料/.test(original))) {
      previous.steps.push(...steps);
      continue;
    }
    if (steps && !previous && /^(?:附|材料|包括)/.test(original)) {
      pendingSteps.push(...steps);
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
      day || event?.day || (isReminder && previous?.due.slice(0, 10)) || "",
      event?.period || "",
    );
    if (parsed.hasDay) {
      day = parsed.day;
      sharedDay =
        !deadline.test(original) && !event && !parsed.repeat ? parsed.day : "";
    }
    if (parsed.hasDay || parsed.period) period = parsed.period;
    let title = tidy(
      parsed.text.replace(/(?:记得)?提醒(?:一下)?我|叫我/g, ""),
      Boolean(parsed.phrase),
    );
    const important = /(?:标为重要|重要任务[：:]|优先处理)/.test(title);
    title = tidy(
      title.replace(/(?:标为重要|重要任务[：:]|优先处理)/g, ""),
      Boolean(parsed.phrase),
    );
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
    if (
      previous &&
      /^截止(?:日期|时间)?(?:为|是|到|[：:])?/.test(original) &&
      parsed.phrase &&
      /^(?:日期|时间)?(?:为|是)?[：:]?$/.test(title)
    ) {
      if (parsed.value) previous.due = previousAnchor = parsed.value;
      else {
        addNote(previous, original);
        warnings.push(parsed.issue || "截止时间需要核对");
      }
      continue;
    }
    if (!title || title === "我" || preamble.test(title)) {
      if (parsed.phrase) {
        if (preamble.test(title)) listDay = sharedDay;
        else carriedTime = original;
      }
      continue;
    }
    if (
      options.kind === "notification" &&
      !actionable(original) &&
      !actionable(title) &&
      !(parsed.hasDay && /考试|答辩|培训|讲座|组会/.test(title))
    )
      continue;
    if (
      previous &&
      !fresh &&
      !condition &&
      !parsed.phrase &&
      refersToDeliverable(title)
    ) {
      previous.steps.push(title);
      continue;
    }

    const task = emptyTask();
    title = actionTitle(title);
    if (condition) title = condition + "，" + title;
    task.title = title.slice(0, 160);
    if (title.length > 160) addNote(task, title);
    task.steps = pendingSteps;
    pendingSteps = [];
    task.important = important;
    applyTime(task, parsed, original, isReminder, sharedDay, ctx, warnings);
    if (event && parsed.issue && event.when)
      addNote(task, "通知中的活动时间：" + event.when);
    if (event) previous = placeInEvent(task, event, tasks);
    else {
      tasks.push(task);
      previous = task;
    }
    if (condition) {
      conditionalTask = task;
      condition = "";
    }
    if (previous === task) previousAnchor = parsed.value;
  }
  if (pendingSteps.length) {
    const task = emptyTask();
    task.title = pendingSteps.shift();
    task.steps = pendingSteps;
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
