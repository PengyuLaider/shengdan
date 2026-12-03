import { maskLiterals } from "./clauses.js";
const digits = "零一二三四五六七八九";
const numberToken = "[零〇一二两三四五六七八九十\\d]{1,3}";
const weekdays = "日一二三四五六";
const pad = (value) => String(value).padStart(2, "0");

function number(text) {
  if (/^\d+$/.test(text)) return Number(text);
  const value = text.replace(/两/g, "二").replace(/〇/g, "零");
  if (value.includes("十")) {
    const [ten, unit] = value.split("十");
    return (
      (ten ? digits.indexOf(ten) : 1) * 10 + (unit ? digits.indexOf(unit) : 0)
    );
  }
  return Number([...value].map((char) => digits.indexOf(char)).join(""));
}

export function validCivil(value, needsClock = false) {
  const match = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?$/.exec(value);
  if (!match || (needsClock && !match[4])) return false;
  const [, y, m, d, h = "00", min = "00"] = match;
  const date = new Date(Date.UTC(+y, +m - 1, +d));
  return (
    date.toISOString().slice(0, 10) === value.slice(0, 10) &&
    +h < 24 &&
    +min < 60
  );
}

function shift(day, offset) {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function localStamp(instant, zone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(instant));
  const c = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return c.year + "-" + c.month + "-" + c.day + "T" + c.hour + ":" + c.minute;
}

export function civilInstant(civil, zone) {
  const nominal = Date.parse(civil + ":00Z");
  let instant = nominal;
  for (let i = 0; i < 4; i++) {
    const local = localStamp(instant, zone);
    if (local === civil) return instant;
    instant += nominal - Date.parse(local + ":00Z");
  }
  throw new Error("这个本地钟点不存在，请核对夏令时切换日期。");
}

export function advanceMinutes(text) {
  const match = new RegExp(
    "提前\\s*(半|" + numberToken + ")\\s*(小时|个小时|分钟|分|天)",
  ).exec(text);
  if (!match) return null;
  const amount = match[1] === "半" ? 0.5 : number(match[1]);
  return (
    amount * (match[2].includes("小时") ? 60 : match[2] === "天" ? 1440 : 1)
  );
}

export function captureContext(options = {}) {
  const timeZone =
    options.timeZone ||
    Intl.DateTimeFormat().resolvedOptions().timeZone ||
    "UTC";
  new Intl.DateTimeFormat("en", { timeZone });
  const stamp =
    options.capturedAt === undefined
      ? new Date().toISOString()
      : options.capturedAt;
  if (
    stamp !== null &&
    (typeof stamp !== "string" ||
      !/(Z|[+-]\d\d:\d\d)$/i.test(stamp) ||
      !Number.isFinite(Date.parse(stamp)))
  ) {
    throw new Error(
      "原始时间需带时区，如 2026-11-28T09:00:00+08:00。未知时可以设为 null。",
    );
  }
  const local = stamp === null ? "" : localStamp(stamp, timeZone);
  return {
    timeZone,
    capturedAt: stamp,
    day: local.slice(0, 10),
    clock: local.slice(11),
  };
}

function resolveWeekday(day, target, prefix) {
  const weekday = new Date(day + "T12:00:00Z").getUTCDay();
  if (
    prefix === "下下" ||
    prefix === "下" ||
    prefix === "本" ||
    prefix === "这"
  ) {
    const weeks = prefix === "下下" ? 2 : prefix === "下" ? 1 : 0;
    return shift(day, weeks * 7 + ((target + 6) % 7) - ((weekday + 6) % 7));
  }
  return shift(day, (target - weekday + 7) % 7);
}

export function readTime(input, ctx, inheritedDay = "", inheritedPeriod = "") {
  let text = input;
  let masked = maskLiterals(text);
  let day = "";
  let clock = "";
  let period = "";
  let hasDay = false;
  let repeat = "";
  let issue = "";
  const remembered = [];
  function take(pattern) {
    const match = pattern.exec(masked);
    if (match) {
      const start = match.index,
        end = start + match[0].length;
      remembered.push(text.slice(start, end));
      text = text.slice(0, start) + " " + text.slice(end);
      masked = masked.slice(0, start) + " " + masked.slice(end);
    }
    return match;
  }
  let match = take(
    /每(?:个)?工作日|每(?:一)?天|每日|每(?:周|星期)[一二三四五六日天]/,
  );
  if (match) {
    hasDay = true;
    if (match[0].includes("工作日")) {
      repeat = "weekdays";
      if (ctx.day) {
        const wd = new Date(ctx.day + "T12:00:00Z").getUTCDay();
        day = shift(ctx.day, wd === 0 ? 1 : wd === 6 ? 2 : 0);
      }
    } else if (/[周期]/.test(match[0])) {
      repeat = "weekly";
      if (ctx.day)
        day = resolveWeekday(
          ctx.day,
          weekdays.indexOf(match[0].slice(-1).replace("天", "日")),
          "",
        );
    } else {
      repeat = "daily";
      day = ctx.day;
    }
  }
  match =
    take(/\b(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/) ||
    take(
      new RegExp(
        "(?:(\\d{4})年)?(" + numberToken + ")月(" + numberToken + ")[日号]?",
      ),
    );
  if (match) {
    hasDay = true;
    const year = match[1] || ctx.day.slice(0, 4);
    if (year) {
      day = year + "-" + pad(number(match[2])) + "-" + pad(number(match[3]));
      if (!validCivil(day)) {
        issue = "日期需要核对";
        day = "";
      }
    }
  } else {
    match = take(/大后天|后天|明天|明日|明早|明晚|今天|今日|今早|今晚/);
    if (match) {
      hasDay = true;
      if (/明晚|今晚/.test(match[0])) period = "晚上";
      if (/今早|明早/.test(match[0])) period = "早上";
    }
    if (match && ctx.day) {
      const label = match[0];
      day = shift(
        ctx.day,
        label === "大后天"
          ? 3
          : label === "后天"
            ? 2
            : label.startsWith("明")
              ? 1
              : 0,
      );
    } else if (!match) {
      match = take(/(下下|下|本|这)?(?:周|星期|礼拜)([一二三四五六日天])/);
      if (match) hasDay = true;
      if (match && ctx.day)
        day = resolveWeekday(
          ctx.day,
          weekdays.indexOf(match[2].replace("天", "日")),
          match[1],
        );
    }
  }
  const clockMatch = take(
    new RegExp(
      "(凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上|晚间)?\\s*(" +
        numberToken +
        ")(?:[:：](\\d{2})|[点时](?!建议|想法|要求|意见|问题|说明|注意事项)(?:钟)?(?:(半|一刻|三刻)|(" +
        numberToken +
        ")分?)?)(?:\\s*([ap])\\.?m\\.?(?![a-z]))?",
      "i",
    ),
  );
  if (clockMatch) {
    period =
      (clockMatch[6] &&
        (clockMatch[6].toLowerCase() === "p" ? "下午" : "上午")) ||
      clockMatch[1] ||
      period ||
      (hasDay ? "" : inheritedPeriod);
    let h = number(clockMatch[2]);
    const min = clockMatch[3]
      ? +clockMatch[3]
      : clockMatch[4]
        ? { 半: 30, 一刻: 15, 三刻: 45 }[clockMatch[4]]
        : clockMatch[5]
          ? number(clockMatch[5])
          : 0;
    if (/下午|傍晚|晚上|晚间/.test(period) && h < 12) h += 12;
    if (period === "中午" && h < 6) h += 12;
    if (h === 12 && /凌晨|早上|上午/.test(period)) h = 0;
    if (!period && !clockMatch[3] && h >= 1 && h < 12)
      issue = "请核对上午或下午";
    if (h >= 24 || min >= 60) issue = "时间需要核对";
    if (!issue) clock = pad(h) + ":" + pad(min);
  } else {
    const part = take(/凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上|晚间/);
    if (part) period = part[0];
  }
  if (!day && clock && !issue) day = inheritedDay || ctx.day;
  if ((hasDay || clock) && !day && !issue) issue = "缺少原消息的日期";
  if (day && clock && repeat && day === ctx.day && clock < ctx.clock) {
    if (repeat === "weekly") day = shift(day, 7);
    else {
      day = shift(day, 1);
      if (repeat === "weekdays") {
        while ([0, 6].includes(new Date(day + "T12:00:00Z").getUTCDay()))
          day = shift(day, 1);
      }
    }
  }
  return {
    text: text.trim(),
    value: issue ? "" : day + (day && clock ? "T" + clock : ""),
    repeat,
    issue,
    phrase: remembered.map((x) => x.trim()).join(""),
    hasClock: Boolean(clock),
    hasDay,
    day,
    period,
  };
}
