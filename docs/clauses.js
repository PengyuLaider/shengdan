// Keep titles, quoted text and links intact while looking for clause boundaries or dates.
const literal =
  /《[^》\n]+》|“[^”\n]+”|「[^」\n]+」|『[^』\n]+』|"[^"\n]+"|【[^】\n]+】|https?:\/\/[^\s，。；！？、）”]+/gu;
export const maskLiterals = (text) =>
  text.replace(literal, (s) => "·".repeat(s.length));

const verb =
  /提交|发送|寄出|上交|交作业|发给|发报告|领取|填写|参加|参会|出席|到达|抵达|到场|入场|入座|就坐|就座|落座|集合|签到|签退|核对|检查|取件|取餐|去取|回复|签收|查收|查看|阅读|报名|完成|准备|缴费|确认|预约|购买|联系|整理|下载|上传|打印|复印|带上|带好|携带|开会|开组会|讨论|打电话|还书|取快递|汇总|报到|报销|复习|复诊|修改|更新|发邮件|预订|预定|打扫|清洗|拍照|备份|归档|安装|测试|尝试|询问|咨询|回电话|关窗|查阅/;
const shortAction =
  /^(?:(?:我|我们)(?:先|要|得)?|先|再)?(?:买|写|交(?!通|流|易|叉)|取|寄|问(?!卷|题)|去|约|给.{1,16}(?:打|发|回))/;
const request =
  /请(?!知悉)|需要|记得|务必|别忘|提醒我|叫我|我(?:来|负责|得|要|打算|想)/;
export const actionable = (text) =>
  verb.test(text) || shortAction.test(text) || request.test(text);

const startAction =
  /^(?:请|务必|记得|别忘|提醒我|我(?:来|要|得|负责|打算)|由|去|给|把|将(?=.{1,12}(?:发给|提交))|到(?!时候)|先|再|今天|明天|后天|早上|上午|中午|下午|晚上|今晚|明早|明晚|下?周[一二三四五六日天])/;
const startsVerb = new RegExp("^(?:" + verb.source + ")");
function startsAction(text) {
  return (
    startAction.test(text) || startsVerb.test(text) || shortAction.test(text)
  );
}
const needsObject =
  /(?:打印|复印|下载|上传|填写|检查|核对|提交|修改|寄出|发送|购买|买|预约|整理|查看|发给|交给|准备|确认|询问|问|记得|提醒我|通知)$/;
const actionModifier = /^(?:按时|准时|到场|入场|离场|及时|随后)/;
const recipientOnly = /^(?:发给|交给|寄给|转给|发送给|转发给|上传到|提交至)/;
export function refersToDeliverable(text) {
  return recipientOnly.test(text);
}
const boundary =
  /(?<item>(?:^|(?<=[\s，,。；;：:]))(?:[（(][一二三四五六七八九十\d]{1,3}[)）]|[一二三四五六七八九十\d]{1,2}[、)）]|\d{1,2}\.(?!\d))\s*)|(?<sentence>[。！？!?；;\n]+)|(?<comma>[，,]+)|(?<heading>[：:])|(?<topic>另外|此外|还有一件事|还有(?=[，,我想记请要把去买试])|对了(?=[，,]))|(?<link>然后|接着|随后|顺便|并且|同时|以及|并|再|和|、)|(?<timed>(?=今天|明天|后天|早上|上午|中午|下午|晚上|明早|明晚|今晚|(?:下|本)?周[一二三四五六日天]))|(?<pair>(?<=签到)(?=签退(?!表|簿|记录|系统|流程|名单|二维码)))/gu;
const timeLead =
  /^(?:(?:今天|明天|后天|明早|明晚|今晚|(?:下|本)?周[一二三四五六日天])\s*)?(?:(?:早上|上午|中午|下午|晚上)\s*)?(?:(?:[零一二两三四五六七八九十\d]{1,3})(?:[:：]\d\d|点(?:钟|半|[一三]刻|[零一二三四五六七八九十\d]+分)?)(?:之前|前)?)?\s*/;
const nominal =
  /^(?:报名表|签到表|签退表|提交记录|打印(?:机|件|纸)|填写(?:说明|示例)|使用说明|申请表|会议室|下载链接)/;

export function clauses(raw) {
  const text = raw
    .replace(
      /(?:^|(?<=\s))[@＠](?:全体成员|全体同学|所有人|everyone|all)(?=[\s，,：:]|$)[：:]?/giu,
      "",
    )
    .replace(/[０-９]/g, (x) => String.fromCharCode(x.charCodeAt(0) - 0xfee0));
  const masked = maskLiterals(text);
  let start = 0,
    join = "sentence";
  const result = [];
  function emit(end) {
    const value = text.slice(start, end).trim();
    if (value) result.push({ text: value, join });
    return Boolean(value);
  }
  for (const m of masked.matchAll(boundary)) {
    const end = m.index + m[0].length;
    const { item, sentence, comma, topic, link, heading, timed } = m.groups;
    if (
      heading &&
      !/(?:件事(?:情)?|项任务|事项|要做的事|待办清单|安排如下)$/.test(
        masked.slice(start, m.index).trim(),
      )
    )
      continue;
    if (timed !== undefined) {
      const left = masked.slice(start, m.index).trim();
      const right = masked.slice(end).replace(timeLead, "");
      const body = left
        .replace(/^(?:请|务必|提醒我|记得|在|于)\s*/, "")
        .replace(timeLead, "");
      if (
        !left ||
        !(verb.test(body) || shortAction.test(body)) ||
        needsObject.test(left) ||
        !startsAction(right)
      )
        continue;
    }
    if (link) {
      const left = masked.slice(start, m.index).trim();
      const right = masked.slice(end).trimStart().replace(actionModifier, "");
      if (
        !startsAction(right) ||
        (/(?:一|合)$/.test(left) && link === "并") ||
        (/(?:不|勿|别)$/.test(left) && link === "再")
      )
        continue;
      // Coordinated objects and verbs sharing one object stay in the same deliverable.
      if (
        (left &&
          (!actionable(left.replace(timeLead, "")) ||
            needsObject.test(left) ||
            recipientOnly.test(right))) ||
        (["和", "以及", "、"].includes(link) &&
          (!(startsVerb.test(right) || shortAction.test(right)) ||
            nominal.test(right) ||
            /^(?:附上|附件|材料|带上|携带)/.test(left)))
      )
        continue;
    }
    const hadClause = emit(m.index);
    start = end;
    if (item) join = "item";
    else if (sentence) join = "sentence";
    else if (topic) join = "topic";
    else if (!comma || hadClause) join = comma || heading ? "comma" : "action";
  }
  emit(text.length);
  return result;
}

export function materialItems(text) {
  const items = [];
  let start = 0;
  for (const m of maskLiterals(text).matchAll(/、|以及|和/g)) {
    items.push(text.slice(start, m.index).trim());
    start = m.index + m[0].length;
  }
  items.push(text.slice(start).trim());
  return items.filter(Boolean);
}

const audience =
  /^(?:请)?(?:各位(?:参会)?(?:同学|同事|老师)|参会(?:的)?(?:同学|人员|师生|代表)|与会(?:人员|代表|师生)|同学们|同事们|全体成员|全体同学|大家)(?=$|\s|请|须|需|务必|应|要|记得|别忘|于|在|按|到|先|带|携带|签到|签退|今天|明天|后天|上午|中午|下午|晚上|(?:本|下)?周[一二三四五六日天])/;
export function stripAudience(text) {
  return text.replace(audience, "");
}

export function eventAudience(text) {
  const match =
    /^(?:(?:通知|温馨提示|再次提醒)[：:]?\s*)?(?:(?:再次)?提醒|请|通知)?([^，,；;。]{0,32}?)(?:报名参加|参加|出席|参与)(.{2,150}?)的(?:同学们?|师生|人员|代表|同事们?)(?:[：:]\s*)?(.*)$/.exec(
      text,
    );
  if (
    !match ||
    !/^(?:\s|请|务必|须|需要|应|记得|按|于|在|到|带|携带|准时|$)/.test(match[3])
  )
    return null;
  return {
    when: match[1].trim(),
    event: match[2].trim(),
    rest: match[3].trim(),
  };
}

export function otherOwner(text) {
  if (
    /^(?:请)?(?:由)?(?:我(?:们)?|你(?:们)?|您|大家|各位|参会同学)(?:来|将|会|负责|统一)/.test(
      text,
    )
  )
    return false;
  return (
    /^(?:(?:现场|届时|后续|会后|会前|当天|材料|人数|名单)\s*)?由(?!我|你|您|大家|各位|参会同学).{1,28}(?:负责|统一|安排|统计|汇总|清点|发放|收取|整理|审核|登记|核对|发布|通知)/.test(
      text,
    ) ||
    /^(?!(?:我|你|您|大家|我们|参会同学))(?:(?:小[\u4e00-\u9fff]{1,2}|[\u4e00-\u9fffA-Za-z]{1,10})(?:老师|同学|经理)?)\s*(?:负责|会负责|来负责|来汇总)/.test(
      text,
    ) ||
    /^(?:现场|届时)?(?:[\u4e00-\u9fff]{0,6}(?:工作人员|志愿者|主办方|会务组|班委))(?:将|会|统一|负责)?(?:清点|统计|核对|发放|汇总|登记|布置)/.test(
      text,
    )
  );
}
