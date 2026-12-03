import { cleanTask } from "./core.js";

function element(doc, tag, text, cls) {
  const el = doc.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function field(doc, box, name, value, type = "text") {
  const label = element(doc, "label", name);
  const input = element(doc, type === "textarea" ? "textarea" : "input");
  if (type !== "textarea") input.type = type;
  input.value = value;
  label.append(input);
  box.append(label);
  return input;
}
const repeatNames = {
  "": "一次",
  daily: "每天",
  weekdays: "工作日",
  weekly: "每周",
  monthly: "每月",
  yearly: "每年",
};

export function drawTasks(doc, model, events) {
  const area = doc.getElementById("tasks");
  area.replaceChildren();
  model.tasks.forEach((task, index) => {
    const card = element(doc, "article", undefined, "task");
    card.dataset.selected = String(model.selected[index]);
    const line = element(doc, "label", undefined, "task-line");
    const check = element(doc, "input");
    check.type = "checkbox";
    check.checked = model.selected[index];
    check.setAttribute("aria-label", "保留 " + task.title);
    check.addEventListener("change", () => {
      card.dataset.selected = String(check.checked);
      events.select(index, check.checked);
    });
    line.append(check, element(doc, "span", task.title, "task-title"));
    card.append(line);
    const meta = [
      task.important && "重要",
      task.due && "截止 " + task.due.replace("T", " "),
      task.remindAt && "提醒 " + task.remindAt.replace("T", " "),
      task.repeat && repeatNames[task.repeat],
    ].filter(Boolean);
    if (meta.length)
      card.append(element(doc, "p", meta.join(" · "), "task-meta"));
    if (task.steps.length) {
      const list = element(doc, "ul");
      task.steps.forEach((s) => list.append(element(doc, "li", s)));
      card.append(list);
    }
    if (task.notes) card.append(element(doc, "p", task.notes, "task-notes"));
    if (model.locked) {
      area.append(card);
      return;
    }
    const edit = element(doc, "details", undefined, "task-edit"),
      box = element(doc, "div", undefined, "edit-fields");
    const title = field(doc, box, "任务标题", task.title);
    const steps = field(
      doc,
      box,
      "步骤（每行一项）",
      task.steps.join("\n"),
      "textarea",
    );
    const dueDate = field(doc, box, "截止日期", task.due.slice(0, 10), "date");
    const dueTime = field(
      doc,
      box,
      "截止时刻（可选）",
      task.due.slice(11),
      "time",
    );
    const remind = field(doc, box, "提醒时刻", task.remindAt, "datetime-local");
    const notes = field(doc, box, "备注", task.notes, "textarea");
    const repeatLabel = element(doc, "label", "重复"),
      repeat = element(doc, "select");
    for (const [v, name] of Object.entries(repeatNames)) {
      const opt = element(doc, "option", name);
      opt.value = v;
      opt.selected = task.repeat === v;
      repeat.append(opt);
    }
    repeatLabel.append(repeat);
    box.append(repeatLabel);
    const importantLabel = element(doc, "label", undefined, "inline"),
      important = element(doc, "input");
    important.type = "checkbox";
    important.checked = task.important;
    importantLabel.append(important, "重要任务");
    box.append(importantLabel);
    const apply = element(doc, "button", "应用修改");
    apply.type = "button";
    apply.addEventListener("click", () => {
      try {
        if (dueTime.value && !dueDate.value)
          throw new Error("请先填写截止日期。");
        events.edit(
          index,
          cleanTask({
            title: title.value,
            steps: steps.value
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean),
            due: dueDate.value + (dueTime.value ? "T" + dueTime.value : ""),
            remindAt: remind.value,
            notes: notes.value,
            repeat: repeat.value,
            important: important.checked,
          }),
        );
      } catch (error) {
        events.error(error.message);
      }
    });
    box.append(apply);
    edit.append(element(doc, "summary", "编辑"), box);
    card.append(edit);
    area.append(card);
  });
}
