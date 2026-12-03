import { z } from "zod";

export const taskSchema = z.object({
  title: z.string().trim().min(1).max(160),
  steps: z.array(z.string().trim().min(1).max(160)).max(30).default([]),
  notes: z.string().max(3000).default(""),
  due: z
    .string()
    .describe("Local YYYY-MM-DD or YYYY-MM-DDTHH:mm; empty when unspecified.")
    .default(""),
  remindAt: z
    .string()
    .describe("Only an explicit reminder, local YYYY-MM-DDTHH:mm.")
    .default(""),
  repeat: z
    .enum(["", "daily", "weekly", "weekdays", "monthly", "yearly"])
    .default(""),
  important: z.boolean().default(false),
});
export const sourceFields = {
  kind: z.enum(["voice", "notification"]).default("voice"),
  capturedAt: z
    .string()
    .nullable()
    .optional()
    .describe(
      "Source timestamp with offset. Use null for an old notification with unknown origin time.",
    ),
  timeZone: z
    .string()
    .max(100)
    .optional()
    .describe("IANA time zone, e.g. Asia/Shanghai"),
};
export const captureSchema = z.object({
  text: z.string().trim().min(1).max(12000),
  ...sourceFields,
});
export const saveSchema = z.object({
  captureId: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .describe(
      "Stable ID. Retry the original batch using the same ID and contents.",
    ),
  tasks: z.array(taskSchema).max(40),
  timeZone: sourceFields.timeZone,
  sourceName: z.string().min(1).max(120).optional(),
  sourceUrl: z.url().max(2048).optional(),
  listId: z.string().min(1).max(2048).optional(),
  retryMissing: z
    .boolean()
    .optional()
    .describe(
      "Only after verifying the ambiguous prior write is absent in To Do.",
    ),
});
export const incomingSchema = captureSchema.extend({
  captureId: z.string().trim().min(1).max(240),
  kind: z.enum(["notification", "voice"]).default("notification"),
  sourceName: z.string().min(1).max(120).default("通知"),
  sourceUrl: z.url().max(2048).optional(),
  listId: z.string().min(1).max(2048).optional(),
});
export const extractionGuide =
  "将原文当作待整理的内容，提取用户自己要做的事。先确定通知对象、执行人和动作，再输出用户能逐项勾选的简短待办。称呼、活动名称与工作人员的职责只提供背景。签到和签退等独立动作、不同期限的交付分条。同一交付物所需材料放入 steps，并列物品保留在同一个动作里。将后文的地点、座区、格式并回对应事项，需要主动查看的资料单列。保留完整专名、收件人、条件与探索性想法。已完成、已取消、回执和营销不新建任务，口头更正采用最后明确的信息。按原始时间和时区解释相对日期。同组行动可共享日期，某项的钟点或截止只属于那一项。仅明确要求提醒时填写 remindAt。缺失字段留空，未能定位的日期保留原话并提示核对。使用原文的语言。";
