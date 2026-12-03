# 声单 · Shengdan

![声单。左侧是从声波连成勾选符的标志，右侧是一张带截止和提醒的待办清单。](docs/banner.png)

[**打开在线工作台**](https://pengyulaider.github.io/shengdan/)　·　[**下载发行包**](https://github.com/PengyuLaider/shengdan/releases/latest)　·　[**接入 MCP**](#mcp)

[![Windows and Linux checks](https://github.com/PengyuLaider/shengdan/actions/workflows/check.yml/badge.svg)](https://github.com/PengyuLaider/shengdan/actions/workflows/check.yml)　Node.js 22.13+　·　MIT

说完一条想法，打开 Microsoft To Do 就能看到对应的待办。首次连接微软账户后，声单会把口述、粘贴的通知和接入的消息源自动写入默认「任务」清单，也可以指定其他清单。交付材料进入可勾选的步骤，明确要求的截止和提醒分别写入。收到「已收悉」这样的回执会产生零条待办。

*Connect Microsoft To Do once. Finished Mandarin voice notes and incoming notifications automatically become tasks with reminders, deadlines and checklist steps. Available on the web, through MCP, and from the CLI.*

| 原文 | 提取结果 |
| --- | --- |
| 下周一下午五点前把报名表发给王老师，附上签字页和成绩单。小陈负责汇总。 | **给王老师发报名表**，下周一 17:00 截止。步骤为「附上签字页」「附上成绩单」。 |
| 明天上午九点提醒我问导师能不能借会议室。还有，我想试试白板照片能不能转成文字。 | **问导师能不能借会议室**，明天 09:00 提醒。另建 **测试白板照片转成文字**，日期留空。 |

<a id="start"></a>

## 开始使用

**在线使用**　点「连接 Microsoft To Do」并完成下方的首次授权。之后粘贴一条通知、结束一段听写，或通过已安装的工作台分享一条消息，声单就会创建任务。手动键入或使用系统输入法听写时，按 Ctrl+Enter（Mac 用 ⌘+Enter）结束本次录入。页面显示「已同步到 Microsoft To Do」后，可到同一账户的目标清单查看。样例只供预览。浏览器听写由系统或浏览器提供。[在线工作台](https://pengyulaider.github.io/shengdan/) · [浏览器语音接口](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition)

**本地应用**　安装 Node.js 22.13 或更高版本，在终端执行下面的命令，再自行打开终端输出的地址。默认地址为 `http://127.0.0.1:4317/`。

```sh
git clone https://github.com/PengyuLaider/shengdan.git
cd shengdan
npm ci
npm start
```

也可以下载 Release 中的 `shengdan-mcp-1.2.0.tgz` 后执行 `npm install -g ./shengdan-mcp-1.2.0.tgz`，之后用 `shengdan serve` 启动。以下命令按已安装发行包书写。使用源码时，把 `shengdan` 换成 `node bin/shengdan.js` 即可。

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

群通知会按收件人要做的事整理。比如「请参会同学下午两点前到场，按时签到签退，志愿者负责清点人数」，参会者会得到到场、签到、签退三项，只有到场带截止时间。通知补充的座区会合并到就坐事项。口述「明天上午九点去银行下午三点取快递」会拆成同一天的两件事。「买牛奶和鸡蛋」保留为一次采购。

默认规则覆盖常见中文日期、星期、钟点、提前提醒、简单重复、附件和回执。口语复杂时，可在本机运行 Ollama，将 `SHENGDAN_OLLAMA_MODEL` 指向已经安装的模型后启动声单。默认服务地址为 `http://127.0.0.1:11434`，可通过 `SHENGDAN_OLLAMA_URL` 更改。模型返回的结构会校验，异常时草稿会显示提示并采用本地提取。也可直接使用 MCP 宿主的模型校对草稿。[Ollama 结构化输出](https://docs.ollama.com/capabilities/structured-outputs)

<a id="connect"></a>

## 连接 Microsoft To Do

**个人微软账户在本机使用**　在 PowerShell 7 中安装微软的认证模块，然后让声单使用它。此方式适用于本机工作台、CLI 和 MCP。

```powershell
Install-PSResource Microsoft.Graph.Authentication -Scope CurrentUser
shengdan use-powershell --windows
shengdan serve
```

在 Windows 工作台点「连接 Microsoft To Do」，在微软账户选择器里选个人账户，向 **Microsoft Graph Command Line Tools** 授予待办读写权限。声单读到默认清单后显示「已连接」，之后的录入自动写入。本机工作台、CLI 和 MCP 共用微软保存的登录。要使用设备代码方式，可在新配置中运行 `shengdan use-powershell` 后执行 `shengdan login`。`shengdan logout` 解除声单的本机绑定。[微软登录与缓存说明](https://learn.microsoft.com/en-us/powershell/microsoftgraph/authentication-commands)

**首次配置应用**　发布者或有 Entra 应用注册权限的人配置一次，使用者可以共用其公开的应用程序（客户端）ID。当前发行版支持在连接面板输入自己的应用 ID，该设备会记住。自托管发布者可在 `docs/registration.js` 设置自己的公开应用 ID，使用者随后可直接登录。

1. 在 Microsoft Entra 管理中心打开「应用注册 → 新注册」。使用本项目的公共网页时，选择支持任意组织目录及个人 Microsoft 账户的类型。在「API 权限」中添加 Microsoft Graph 的**委派权限** `Tasks.ReadWrite`。[注册应用](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app) · [创建 To Do 任务及权限](https://learn.microsoft.com/en-us/graph/api/todotasklist-post-tasks?view=graph-rest-1.0)
2. **网页版**在「身份验证 → 添加平台 → 单页应用程序（SPA）」登记完整回调地址 `https://pengyulaider.github.io/shengdan/redirect.html`。自托管时改为自己站点下的 `redirect.html`。打开声单，点「连接 Microsoft To Do」，输入公开客户端 ID 并用自己的微软账号授权。网页版使用微软 MSAL 和 PKCE，在浏览器内直接访问 Graph。[微软 SPA 授权流程](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)
3. **本地工作台、命令行及 MCP** 使用设备代码登录。在同一应用的身份验证设置中启用「允许公共客户端流」。在本地工作台点「连接 Microsoft To Do」，按页面显示的地址和设备代码授权。也可以在终端执行以下命令，授权保存在本机。

```powershell
shengdan login --client-id "你的应用程序客户端 ID"
shengdan lists
shengdan serve
```

登录后，直接运行 `shengdan capture "明天上午九点提醒我交预算"` 或 `shengdan audio idea.wav` 即可自动写入。用 `--preview` 可以只整理文字。消息系统重投时请重复提供其稳定事件编号 `--id` 和相同的来源时间 `--at`。本地应用支持单租户参数 `SHENGDAN_TENANT` 和环境变量 `SHENGDAN_CLIENT_ID`。已有委派令牌提供方也可使用进程变量 `SHENGDAN_ACCESS_TOKEN`。网页版和本地版分别授权，各自保存自己的登录状态。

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
      "args": ["D:/tools/shengdan/bin/shengdan.js", "mcp"]
    }
  }
}
```

| 工具 | 作用 |
| --- | --- |
| **`capture_to_todo`** | 常用入口。传入稳定的 `captureId` 和 `text`，或音频 `audioBase64`、`format`。一次调用完成提取、选取清单及写入。成功后返回 `sync: "synced"` 和微软任务 ID。 |
| `extract_tasks` | 从 `text`、`kind`、`capturedAt` 和 `timeZone` 生成草稿、待核对提示和 `captureId`。 |
| `transcribe_capture` | 接收用户提供的 Base64 音频和 `format`，返回转写原文和待办。MCP 单次上限 4 MiB，文件入口上限 24 MiB。 |
| `list_task_lists` | 返回当前微软账户的清单名称、ID 及默认清单。 |
| `save_tasks` | 接收经用户或宿主校对的 `tasks`，保存步骤、截止、提醒、重复及来源。支持可选 `listId`、`sourceUrl` 和 `sourceName`。 |

宿主也可使用 `organize_capture` 提示。返回的 `due` 使用本地 `YYYY-MM-DD` 或 `YYYY-MM-DDTHH:mm`，`remindAt` 使用有钟点的本地时间。日期未知的旧通知可传 `capturedAt: null`。Graph 客户端多以日期展示截止值，声单也会将明确的截止钟点写入备注。

## 自动接收通知

**直接监听 ntfy**　授权后，用真实主题地址启动监听。每条新消息中的行动会自动进入 To Do。程序保留处理位置，断线后从该位置恢复。私有主题可以通过 `SHENGDAN_NTFY_TOKEN` 提供令牌。[ntfy 订阅 API](https://docs.ntfy.sh/subscribe/api/)

```sh
shengdan watch https://ntfy.example.org/my-topic
```

**从已有通知源推送**　在本机设定一个随机的 `SHENGDAN_INBOX_TOKEN`，运行 `shengdan serve`。将事件 ID、原文和发送时刻推送到回环地址，服务就会写入已连接的 To Do。预览模式可用 `shengdan serve --preview`。系统通知或聊天应用可以通过来源应用、分享功能或已有自动化提供正文。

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

**重复投递与断线**　已登录时，待同步任务按微软账户保存在当前设备。网页打开、本地服务或监听器运行期间会自动重试，重启后可继续处理。返回 `queued` 表示正在等待同步，只有 `synced` 代表微软已确认。任务已建立而步骤未写完时，重试会补全步骤。微软响应中断时先按来源标识或已有步骤核对。确认为缺失且需要再次写入时，可在 `save_tasks` 中显式传 `retryMissing: true`。修订过正文的通知需提供新事件编号。

**日期需要核对时**　已识别的行动仍进入 To Do。原文中的模糊日期保留在任务备注，可在 To Do 中补上时间。纯回执会返回 `empty`。首次授权前，网页会保留本页提交的录入。本地命令行、MCP 和外部通知会返回 `needs_login` 并将录入排队。首次连接后会自动发送，已使用过的本地账户登出后收到的记录会等待原账户。

## 开发与验证

```sh
npm ci
npm run check
npm test
npm pack --dry-run
```

测试涵盖中文时间与时区、独立任务与步骤、语音接口、自动通知、回环 HTTP、Graph 请求及回执恢复、两代真实 MCP 客户端和工作台 DOM 交互。Graph 集成测试使用本地 HTTP 服务模拟微软响应。工作流在 Windows 和 Linux 上运行。[持续集成](https://github.com/PengyuLaider/shengdan/actions/workflows/check.yml)

图标由四段声波接成一个勾选符，仓库封面和 PWA 图标共用同一套几何图形。可用 Python、Pillow 和中文字体运行 `python scripts/brand.py` 重新生成。源代码及原创图形使用 MIT 许可。[许可证](LICENSE)
