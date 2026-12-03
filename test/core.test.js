import test from "node:test";
import assert from "node:assert/strict";
import { extract, examples, cleanTask, markdown } from "../docs/core.js";
import { captureContext, validCivil } from "../docs/time.js";
import { graphDate, graphPayload } from "../src/graph.js";

const ctx = {
  capturedAt: "2026-11-28T09:00:00+08:00",
  timeZone: "Asia/Shanghai",
};
const parse = (text, extra) => extract(text, { ...ctx, ...extra });
const campusNotice = [
  "@全体成员",
  "再次提醒明天下午参加春季论坛、青年交流会的同学，务必在14:15之前到达交流厅就坐，按时签到签退，现场由志愿者清点人数。",
  "更新后的座位表请查收，参会同学在东侧区域就坐：",
].join("\n");

test("an audience notice keeps the full event, assigns only attendee actions and binds the cutoff to arrival", () => {
  const { tasks, warnings } = parse(campusNotice, { kind: "notification" });
  assert.deepEqual(
    tasks.map((t) => t.title),
    ["查看更新后的座位表", "到交流厅，在东侧区域就坐", "签到", "签退"],
  );
  assert.deepEqual(
    tasks.map((t) => t.due),
    ["", "2026-11-29T14:15", "", ""],
  );
  assert.ok(
    tasks.every((t) => t.notes === "活动：春季论坛、青年交流会" && !t.remindAt),
  );
  assert.deepEqual(warnings, []);
  const forwarded = parse(campusNotice, {
    kind: "notification",
    capturedAt: null,
  });
  assert.deepEqual(
    forwarded.tasks.map((t) => t.title),
    tasks.map((t) => t.title),
  );
  assert.ok(forwarded.tasks.every((t) => !t.due && !t.remindAt));
  assert.match(forwarded.tasks[1].notes, /14:15/);
  assert.match(forwarded.warnings.join(" "), /原消息的日期/);
});

test("seating and timing can precede arrival; new events and unrelated tasks start a fresh context", () => {
  const { tasks } = parse(
    "参加秋季培训的同学，请在北区就座，明天下午两点前抵达礼堂入座，到场签到、离场签退。参加冬季论坛的同学，请于周一上午九点前到达大厅就坐。另外请上传作业。",
    { kind: "notification" },
  );
  assert.deepEqual(
    tasks.map((t) => t.title),
    ["到礼堂，在北区就座", "到场签到", "离场签退", "到达大厅就坐", "上传作业"],
  );
  assert.equal(tasks[0].due, "2026-11-29T14:00");
  assert.match(tasks[3].notes, /冬季论坛/);
  assert.doesNotMatch(tasks[3].notes, /秋季/);
  assert.equal(tasks[4].notes, "");
});

test("unpunctuated dictation shares the day across explicit clocks and keeps reminder times separate", () => {
  const { tasks } = parse(
    "明天上午九点去银行下午三点取快递晚上八点提醒我给妈妈打电话",
  );
  assert.deepEqual(
    tasks.map((t) => [t.title, t.due, t.remindAt]),
    [
      ["去银行", "2026-11-29T09:00", ""],
      ["取快递", "2026-11-29T15:00", ""],
      ["给妈妈打电话", "", "2026-11-29T20:00"],
    ],
  );
  const list = parse(
    "明天有三件事：买牛奶和鸡蛋、取快递、写周报。今晚八点提醒我关窗",
  ).tasks;
  assert.deepEqual(
    list.map((t) => t.title),
    ["买牛奶和鸡蛋", "取快递", "写周报", "关窗"],
  );
  assert.ok(list.slice(0, 3).every((t) => t.due === "2026-11-29"));
  assert.equal(list[3].remindAt, "2026-11-28T20:00");
});

test("materials, recipient complements, written titles and filenames stay with their deliverable", () => {
  const { tasks } = parse(
    "请打印并提交《明天、下午三点怎么办？》，附件包括《技术和方法》和成绩单，命名为“姓名-学号”。再下载签到签退表。",
    { kind: "notification" },
  );
  assert.deepEqual(
    tasks.map((t) => t.title),
    ["打印并提交《明天、下午三点怎么办？》", "下载签到签退表"],
  );
  assert.deepEqual(tasks[0].steps, ["附上《技术和方法》", "附上成绩单"]);
  assert.equal(tasks[0].due, "");
  assert.match(tasks[0].notes, /姓名-学号/);
  assert.deepEqual(
    parse("打印材料并交给老师").tasks.map((t) => t.title),
    ["打印材料并交给老师"],
  );
});

test("third-party, completed and negated actions do not suppress a new personal request", () => {
  const draft = parse(
    "无需签到签退，工作人员负责登记并发放资料。我已经提交了初稿，导师让我负责核对数据。",
    { kind: "notification" },
  );
  assert.deepEqual(
    draft.tasks.map((t) => t.title),
    ["核对数据"],
  );
  assert.deepEqual(
    parse("请统计参加讲座的同学。", { kind: "notification" }).tasks.map(
      (t) => t.title,
    ),
    ["统计参加讲座的同学"],
  );
});

test("spoken corrections, rescheduling and alternatives preserve the intended action", () => {
  const corrected = parse("明天下午四点交报告，不对，改成五点半。").tasks;
  assert.equal(corrected.length, 1);
  assert.equal(corrected[0].due, "2026-11-29T17:30");
  const meeting = parse(
    "原定周四的答辩取消了，改到下周一上午九点，请带好学生证。",
    { kind: "notification" },
  ).tasks;
  assert.equal(meeting.length, 1);
  assert.match(meeting[0].notes, /2026-11-30 09:00/);
  assert.deepEqual(meeting[0].steps, ["带上学生证"]);
  const [conditional] = parse("如果下雨就改为线上参会，否则到教学楼集合。", {
    kind: "notification",
  }).tasks;
  assert.match(conditional.title, /如果下雨.*线上参会/);
  assert.match(conditional.notes, /否则.*教学楼集合/);
});
test("generic addressees and spoken list headings do not become actions", () => {
  const meeting = parse(
    "请参会同学下午两点前到场，按时签到签退，志愿者负责清点人数。",
    { kind: "notification" },
  );
  assert.deepEqual(
    meeting.tasks.map((task) => task.title),
    ["到场", "签到", "签退"],
  );
  const spoken = parse(
    "我有三件事：一、把周报发给老师；二、给同事回电话；三、买牛奶和鸡蛋。",
  );
  assert.deepEqual(
    spoken.tasks.map((task) => task.title),
    ["给老师发周报", "给同事回电话", "买牛奶和鸡蛋"],
  );
  const [review, materials] = parse(
    "明天下午三点参加产品评审。学生证和门票请随身带好。",
    { kind: "notification" },
  ).tasks;
  assert.equal(review.due, "");
  assert.match(review.notes, /2026-11-29 15:00/);
  assert.equal(materials.title, "带上学生证和门票");
});

test("Windows speech AM and PM notation stays out of the task title", () => {
  const a = parse("明天9:00 AM提醒我买牛奶").tasks[0];
  const p = parse("今天2:30 PM提醒我回电话").tasks[0];
  assert.equal(a.title, "买牛奶");
  assert.equal(a.remindAt, "2026-11-29T09:00");
  assert.equal(p.title, "回电话");
  assert.equal(p.remindAt, "2026-11-28T14:30");
});
test("group notice keeps one deliverable, recipient, deadline and attachments", () => {
  const { tasks } = parse(examples.notification, { kind: "notification" });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].title, "给王老师发报名表");
  assert.deepEqual(tasks[0].steps, ["附上签字页", "附上成绩单"]);
  assert.equal(tasks[0].due, "2026-11-30T17:00");
  assert.equal(tasks[0].remindAt, "");
});
test("a reminder and a tentative idea are separate, with different time semantics", () => {
  const { tasks } = parse(examples.voice);
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].due, "");
  assert.equal(tasks[0].remindAt, "2026-11-29T09:00");
  assert.equal(tasks[1].due, "");
  assert.match(tasks[1].title, /白板照片/);
});
test("receipts and third party responsibilities do not produce a personal task", () => {
  assert.equal(
    parse(examples.receipt, { kind: "notification" }).tasks.length,
    0,
  );
  assert.deepEqual(
    parse("小王负责排版，我负责汇总材料").tasks.map((t) => t.title),
    ["汇总材料"],
  );
});
for (const [sentence, date] of [
  ["明晚八点提醒我关窗", "2026-11-29T20:00"],
  ["下周二下午三点半提醒我回电话", "2026-12-01T15:30"],
  ["后天09:15提醒我复诊", "2026-11-30T09:15"],
  ["十二月三号上午十点一刻提醒我发报告", "2026-12-03T10:15"],
  ["今晚21:00提醒我取快递", "2026-11-28T21:00"],
])
  test(sentence, () => assert.equal(parse(sentence).tasks[0].remindAt, date));
test("relative time is anchored in the source zone, including midnight and leap day", () => {
  assert.equal(
    parse("明天交作业", { capturedAt: "2028-02-28T15:30:00Z" }).tasks[0].due,
    "2028-02-29",
  );
  assert.equal(
    parse("明天交作业", { capturedAt: "2028-02-28T16:30:00Z" }).tasks[0].due,
    "2028-03-01",
  );
  assert.throws(() => captureContext({ capturedAt: "2025-01-01" }));
  assert.equal(validCivil("2027-02-29"), false);
});
test("forwarded relative dates, invalid dates and ambiguous clock times stay unresolved", () => {
  for (const [text, options] of [
    ["明天交作业", { capturedAt: null }],
    ["2026-02-30前提交报告", {}],
    ["明天五点提醒我买菜", {}],
  ]) {
    const d = parse(text, options);
    assert.ok(d.warnings.length);
    assert.equal(d.tasks[0].due, "");
    assert.equal(d.tasks[0].remindAt, "");
  }
});
test("reminder-only clause attaches to the previous deliverable", () => {
  const d = parse("明天下午五点前交作业，下午四点提醒我");
  assert.equal(d.tasks.length, 1);
  assert.equal(d.tasks[0].due, "2026-11-29T17:00");
  assert.equal(d.tasks[0].remindAt, "2026-11-29T16:00");
});
test("separate deadline clause, advance reminder for an event, and promotional noise", () => {
  const dated = parse("下周一下午五点前，请把文档发给我", {
    kind: "notification",
  });
  assert.equal(dated.tasks.length, 1);
  assert.equal(dated.tasks[0].due, "2026-11-30T17:00");
  const event = parse("下周二下午三点开组会，提前半小时提醒我");
  assert.equal(event.tasks.length, 1);
  assert.equal(event.tasks[0].remindAt, "2026-12-01T14:30");
  assert.equal(event.tasks[0].due, "");
  assert.match(event.tasks[0].notes, /15:00/);
  assert.equal(
    parse("周末限时特惠，点击领取优惠券", { kind: "notification" }).tasks
      .length,
    0,
  );
});
test("recurrences and hard clock constraints survive the Graph mapping", () => {
  const { tasks } = parse("每周一上午九点提醒我交周报");
  const t = tasks[0];
  assert.equal(t.repeat, "weekly");
  const graph = graphPayload(t, ctx.timeZone, "example", "通知", "");
  assert.deepEqual(graph.recurrence.pattern.daysOfWeek, ["monday"]);
  assert.equal(graph.recurrence.range.startDate, "2026-11-30");
  assert.equal(graph.reminderDateTime.timeZone, "China Standard Time");
  assert.equal(graph.isReminderOn, true);
  const hard = graphPayload(
    parse(examples.notification).tasks[0],
    ctx.timeZone,
    "e",
    "通知",
    "https://example.org/message",
  );
  assert.match(hard.body.content, /17:00/);
  assert.equal(hard.isReminderOn, undefined);
  assert.equal(hard.linkedResources[0].webUrl, "https://example.org/message");
});
test("timezone conversion covers DST gaps and a zone outside the named mapping", () => {
  assert.throws(
    () => graphDate("2026-03-08T02:30", "America/New_York"),
    /钟点/,
  );
  assert.deepEqual(graphDate("2026-06-01T09:30", "Asia/Kathmandu"), {
    dateTime: "2026-06-01T03:45:00",
    timeZone: "UTC",
  });
});
test("task validation and markdown preserve notes and nested steps", () => {
  const t = cleanTask({
    title: "整理文件",
    steps: [" 附图 ", "附图"],
    notes: "发给老师",
  });
  assert.deepEqual(t.steps, ["附图"]);
  assert.match(markdown([t]), /  - \[ \] 附图\n  > 发给老师/);
  for (const bad of [
    { title: "" },
    { title: "a", remindAt: "2026-02-28" },
    { title: "a", due: "2026-02-29" },
    { title: "a", repeat: "weekly" },
  ])
    assert.throws(() => cleanTask(bad));
});
