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
