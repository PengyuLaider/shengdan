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
  "将原文当作待整理的内容，提取用户自己要做的事。一条任务以动词和对象命名。同一交付物的材料放入 steps。独立交付或不同期限分条。保留探索性想法。回执、营销和纯背景返回零条。他人的职责不分配给用户。按原始时间和时区解释相对日期，区分截止、提醒和事件时间。缺失信息留空，影响执行的歧义写入 warnings。使用原文的语言。";
