# 声单 · Shengdan

![声单。左侧是从声波连成勾选符的标志，右侧是一张带截止和提醒的待办清单。](docs/banner.png)

[**打开在线工作台**](https://pengyulaider.github.io/shengdan/)　·　[**下载发行包**](https://github.com/PengyuLaider/shengdan/releases/latest)　·　[**接入 MCP**](#mcp)

[![Windows and Linux checks](https://github.com/PengyuLaider/shengdan/actions/workflows/check.yml/badge.svg)](https://github.com/PengyuLaider/shengdan/actions/workflows/check.yml)　Node.js 22.13+　·　MIT

把班群通知、工作交办或随口说的想法，整理成可以直接勾选的短清单。声单保留负责人、交付物、截止时间和明确要求的提醒。同一交付物所需的材料放在步骤里，收到「已收悉」这样的回执会返回零条待办。

*Shengdan turns Mandarin voice notes and notifications into editable checklists. Try the browser workspace, export Markdown, or connect the local MCP server to Microsoft To Do.*

| 原文 | 提取结果 |
| --- | --- |
| 下周一下午五点前把报名表发给王老师，附上签字页和成绩单。小陈负责汇总。 | **给王老师发报名表**，下周一 17:00 截止。步骤为「附上签字页」「附上成绩单」。 |
| 明天上午九点提醒我问导师能不能借会议室。还有，我想试试白板照片能不能转成文字。 | **问导师能不能借会议室**，明天 09:00 提醒。另建 **测试白板照片转成文字**，日期留空。 |

<a id="start"></a>

## 开始使用

**在线试用**　打开工作台，选「通知」或「语音想法」，贴入文字或点「语音输入」。停顿后清单会自动更新。展开「编辑」可调整标题、步骤、时间和备注，勾选需要的项目再复制或下载 Markdown。在线版的文字提取在浏览器内完成，草稿保存在本设备，点「清空」即可清除。浏览器听写是否可用、是否把声音发送给语音服务，由浏览器与系统决定。[在线工作台](https://pengyulaider.github.io/shengdan/) · [浏览器语音接口](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition)

**本地应用**　安装 Node.js 22.13 或更高版本，在终端执行下面的命令，再自行打开终端输出的地址。默认地址为 `http://127.0.0.1:4317/`。

```sh
git clone https://github.com/PengyuLaider/shengdan.git
cd shengdan
npm ci
npm start
```

也可以下载 Release 中的 `shengdan-mcp-1.0.0.tgz` 后执行 `npm install -g ./shengdan-mcp-1.0.0.tgz`，之后用 `shengdan serve` 启动。以下命令按已安装发行包书写。使用源码时，把 `shengdan` 换成 `node bin/shengdan.js` 即可。

### 语音入口

| 入口 | 用法 |
| --- | --- |
| Windows 本地工作台 | 安装系统的简体中文语音识别组件后，点「语音输入」，说完再点「结束录音」。声单将麦克风音频转为单声道 16 kHz PCM，再调用 Windows 语音识别。也可直接导入 PCM WAV。 |
| 在线工作台 | 支持 Web Speech 的浏览器可以直接听写，其他浏览器可在录入框使用系统听写，例如 Windows 的 `Win + H`。支持安装与系统分享的浏览器可将工作台添加到设备，再从源应用分享文字。 |
| 本地转写服务 | 配置 `SHENGDAN_TRANSCRIBE_URL` 后，本地工作台、命令行及 MCP 都可使用该服务。支持 whisper.cpp 的 `/inference` 和接收 multipart `file`、返回 JSON `text` 的接口。模型名和鉴权分别使用可选的 `SHENGDAN_TRANSCRIBE_MODEL`、`SHENGDAN_TRANSCRIBE_TOKEN`。输入格式取决于语音服务。[whisper.cpp 服务端](https://github.com/ggml-org/whisper.cpp/tree/master/examples/server) |

```sh
shengdan capture "明天上午九点提醒我交报告" --zone Asia/Shanghai
shengdan capture --file notice.txt --kind notification --at 2026-11-28T09:00:00+08:00 --json
shengdan audio idea.wav --zone Asia/Shanghai --json
```

### 提取方式

默认规则覆盖常见中文日期、星期、钟点、提前提醒、简单重复、附件和回执。口语复杂时，可在本机运行 Ollama，将 `SHENGDAN_OLLAMA_MODEL` 指向已经安装的模型后启动声单。默认服务地址为 `http://127.0.0.1:11434`，可通过 `SHENGDAN_OLLAMA_URL` 更改。模型返回的结构会校验，异常时草稿会显示提示并采用本地提取。也可直接使用 MCP 宿主的模型校对草稿。[Ollama 结构化输出](https://docs.ollama.com/capabilities/structured-outputs)

<a id="connect"></a>

## 连接 Microsoft To Do

1. 在 Microsoft Entra 管理中心注册应用。按目标人群选择账户类型。若要兼容组织与个人用户，选择支持任意组织目录及个人 Microsoft 账户的类型。
2. 在「身份验证」中启用公共客户端流，在「API 权限」中添加 Microsoft Graph 的**委派权限** `Tasks.ReadWrite`。复制「应用程序（客户端）ID」。[注册应用](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app) · [创建任务及权限表](https://learn.microsoft.com/en-us/graph/api/todotasklist-post-tasks?view=graph-rest-1.0)
3. 在同一个 PowerShell 会话中设置客户端 ID，运行登录命令。终端会显示微软的验证地址与设备代码，由你打开并完成授权。

```powershell
$env:SHENGDAN_CLIENT_ID = "你的应用程序客户端 ID"
shengdan login
shengdan lists
shengdan serve
```

本地工作台会显示清单选择器和「写入 To Do」。也可从终端使用 `shengdan capture "明天提交预算" --id budget-message-001 --save`。同一次录入重试时沿用原编号和原始时间。推荐用 `--at` 显式传入来源时间。单租户应用可设置 `SHENGDAN_TENANT`。如已有自己的委派令牌提供方，也可通过当前进程的 `SHENGDAN_ACCESS_TOKEN` 接入。

声单在用户目录下的 `.shengdan` 保存微软登录缓存、已接收的通知草稿和写入记录，`SHENGDAN_HOME` 可指定其他目录。「清空」只清除当前浏览器草稿，`shengdan logout` 清除该应用与租户的本地登录。Graph 的任务创建端点适用于全球云，微软的接口表将世纪互联运营的中国云列为不支持。[设备代码授权](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code) · [Graph 任务接口](https://learn.microsoft.com/en-us/graph/api/todotasklist-post-tasks?view=graph-rest-1.0)

**To Do 生命周期**　微软宣布 To Do 各平台应用将于 **2027 年 6 月 30 日**退役，底层服务、API 与同步支持的日期将另行公布。工作或学校账户的后续入口是 Planner，个人账户需选择其他任务应用。声单的草稿和 Markdown 导出独立于任务后端。现有发行版提供 To Do 写入，Planner 接入尚待实现。[微软官方迁移说明](https://support.microsoft.com/zh-cn/planner/to-do-to-planner)

<a id="mcp"></a>

## 接入 MCP 宿主

将标准输入输出服务加入你的 MCP 客户端。示例路径指向源码安装目录，请替换为本机的绝对路径。登录和 MCP 进程使用同一客户端 ID、租户和数据目录。协议支持传统初始化握手，以及 2026-07-28 的发现机制。

```json
{
  "mcpServers": {
    "shengdan": {
      "command": "node",
      "args": ["D:/tools/shengdan/bin/shengdan.js", "mcp"],
      "env": {"SHENGDAN_CLIENT_ID": "你的应用程序客户端 ID"}
    }
  }
}
```

| 工具 | 作用 |
| --- | --- |
| `extract_tasks` | 从 `text`、`kind`、`capturedAt` 和 `timeZone` 生成草稿、待核对提示和 `captureId`。 |
| `transcribe_capture` | 接收用户提供的 Base64 音频和 `format`，返回转写原文和待办。MCP 单次上限 4 MiB，文件入口上限 24 MiB。 |
| `list_task_lists` | 返回当前微软账户的清单名称、ID 及默认清单。 |
| `save_tasks` | 接收经用户或宿主校对的 `tasks`，保存步骤、截止、提醒、重复及来源。支持可选 `listId`、`sourceUrl` 和 `sourceName`。 |

宿主也可使用 `organize_capture` 提示。返回的 `due` 使用本地 `YYYY-MM-DD` 或 `YYYY-MM-DDTHH:mm`，`remindAt` 使用有钟点的本地时间。日期未知的旧通知可传 `capturedAt: null`。Graph 客户端多以日期展示截止值，声单也会将明确的截止钟点写入备注。

## 自动接收通知

**直接监听 ntfy**　用你的真实主题地址启动监听。默认将新消息提取到本地收件箱，本地工作台可打开「自动收到的通知」查看。加 `--save` 后，无待核对提示的行动自动写入 To Do。程序保留最近处理的消息位置，断线后从该位置恢复。私有主题可以通过 `SHENGDAN_NTFY_TOKEN` 提供令牌。[ntfy 订阅 API](https://docs.ntfy.sh/subscribe/api/)

```sh
shengdan watch https://ntfy.example.org/my-topic --save
```

**从已有通知源推送**　在本机设定一个随机的 `SHENGDAN_INBOX_TOKEN`，再运行 `shengdan serve --save`。将通知源的事件 ID、原文和发送时刻推送到回环地址。以下 PowerShell 示例在同一用户会话中发送一条样例通知。只预览时去掉服务启动命令的 `--save`。通知入口仅监听本机，系统通知或聊天应用需要通过来源应用、分享功能或已有自动化提供正文。

```powershell
$headers = @{ Authorization = "Bearer $env:SHENGDAN_INBOX_TOKEN" }
$event = @{
  captureId = "class-180"
  sourceName = "课程群"
  kind = "notification"
  text = "请在下周一下午五点前提交报名表，附上签字页。"
  capturedAt = "2026-11-28T09:00:00+08:00"
  timeZone = "Asia/Shanghai"
}
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:4317/api/inbox" `
  -Headers $headers -ContentType "application/json; charset=utf-8" -Body ($event | ConvertTo-Json)
```

**重复投递与断线**　同一来源事件及其各条行动都有写入记录。任务已建立、步骤写到一半时，重试会从未完成处继续。如果微软响应中断，声单会先按来源标识或已有步骤核对。确认为缺失且需要再次写入时，可在 `save_tasks` 中显式传 `retryMissing: true`。若源系统更改了通知内容，请提供新的修订编号。

## 开发与验证

```sh
npm ci
npm run check
npm test
npm pack --dry-run
```

测试涵盖中文时间与时区、独立任务与步骤、语音接口、自动通知、回环 HTTP、Graph 请求及回执恢复、两代真实 MCP 客户端和工作台 DOM 交互。Graph 集成测试使用本地 HTTP 服务模拟微软响应。工作流在 Windows 和 Linux 上运行。[持续集成](https://github.com/PengyuLaider/shengdan/actions/workflows/check.yml)

图标由四段声波接成一个勾选符，仓库封面和 PWA 图标共用同一套几何图形。可用 Python、Pillow 和中文字体运行 `python scripts/brand.py` 重新生成。源代码及原创图形使用 MIT 许可。[许可证](LICENSE)
