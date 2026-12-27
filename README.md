# VsChat

在 VS Code 中通过微信或 QQ 聊天。支持文字、图片和文件收发，聊天记录保存在扩展宿主本地，两个通道的数据彼此隔离。

## 功能

- 微信扫码登录、QQ Bot 接入与断线重连。
- 多联系人切换、备注、引用回复和按联系人保存草稿。
- Chat、Output、Changes 三种显示模式，支持 Markdown 与代码复制。
- 图片粘贴、拖拽和预览，文件选择与另存为。
- 历史搜索、未读提醒，以及共用数据库的多窗口同步。
- 聊天导出、备份恢复、容量查看，以及可选的 Bark 推送。

## 安装

需要 VS Code 1.85 或更高版本。

1. 从 [GitHub Releases](https://github.com/PanicMaker/VsChat/releases/latest) 下载 `vschat.vsix`。
2. 在扩展面板菜单中选择 **从 VSIX 安装…**，安装后重载窗口。
3. 执行 **VsChat: Open Chat** 打开聊天面板。

使用 Remote SSH 时，请将插件安装到目标远程环境。后续可通过 **VsChat: Check for Updates** 检查更新，也可在设置中关闭自动检查。

## 配置通道

### 微信

将 `vschat.channel` 设为 `wechat`（默认），执行 **VsChat: Login** 并扫码登录。从微信收到消息后，在聊天面板选择对应联系人即可回复。

### QQ

1. 在 [QQ 开放平台](https://q.qq.com/) 创建机器人，配置单聊能力及事件权限，取得 AppID 和 AppSecret。
2. 执行 **VsChat: Configure QQ Bot**，输入凭据并按提示重载窗口。凭据保存在 VS Code SecretStorage。
3. 在 QQ 中先给机器人发送一条消息，再在 VsChat 中选择该联系人回复。

QQ 优先使用被动回复；额度用尽或过期时，会向所选联系人尝试发送主动消息。对方需在 QQ 允许机器人主动发送，实际投递仍受平台频控限制。

切换通道后需要重载窗口，不会覆盖另一通道的历史记录。

## 使用

- **发送消息**：默认 Enter 发送、Shift+Enter 换行，也可设置 Ctrl/Cmd+Enter 发送。
- **连续发送**　选定联系人后，文字按顺序发送，最多再排队 20 条。失败或结果不明时暂停，核实后可重试或移除此条。切换联系人或重载后，返回原会话手动继续剩余队列。附件上传时仍可起草文字。
- **插入表情**　点击 😊，用鼠标或方向键加 Enter 选择表情，Esc 关闭。表情会插入光标处或替换选中文字，可单独发送或与文字混发。
- **在线表情包**　在 😊 面板搜索“开心”“猫”等关键词。插件在本地匹配精选的 [Microsoft Fluent Emoji](https://github.com/microsoft/fluentui-emoji)（MIT），联网加载静态 PNG。选中后加入图片草稿，确认后再发送。
- **添加附件**：点击回形针选择图片或文件，也可粘贴、拖入图片；确认预览后发送。每次一个附件，图片最大 10 MiB，普通文件最大 20 MiB。附件发送时，已有文字保留为独立草稿。
- **QQ 视频**：消息卡片支持预览和另存为，最大 20 MiB。新视频会在扩展宿主后台缓存，缓存满后移除最早保存的视频。若链接已过期且没有缓存，需要对方重发。另存为按实际格式保留原文件。HEVC 等格式的兼容预览需要扩展宿主安装 FFmpeg，使用 Remote SSH 时请装在远程主机上。
- **发送状态**：服务端确认后清除对应草稿；失败时保留。结果“待确认”时先核实对方是否收到，避免重复发送。“已发送”不代表已读。
- **搜索与数据**：通过面板顶部的搜索、数据按钮查找历史或导出、备份。恢复前先预览，只追加记录，不覆盖现有消息。

导出、备份、恢复和清空历史作用于**当前通道全部联系人**，不只针对选中的联系人。备份可能包含附件下载及解密信息，请妥善保管。

## 常用设置

在 VS Code 设置中搜索 `vschat` 查看全部选项。

| 设置 | 用途 |
| --- | --- |
| `vschat.channel` | 选择 `wechat` 或 `qq` |
| `vschat.sendShortcut` | `enter` 或 `ctrlEnter` |
| `vschat.renderMarkdown` | 开关 Chat 模式的 Markdown 显示 |
| `vschat.proxyUrl` | 配置 HTTP 代理 |
| `vschat.barkUrl` | 配置 Bark 推送地址，留空关闭 |
| `vschat.autoUpdate` | 自动检查 GitHub Releases 更新 |
| `vschat.logLevel` | 日志级别：`debug`、`info`、`warn`、`error` |

配置 Bark 后，可执行 **VsChat: Test Push Notification** 验证通知。推送需要扩展保持运行。

## 数据与排障

历史记录保存在扩展的本地存储中。Remote SSH 通常位于远程主机的 `~/.vscode-server/data/User/globalStorage/panicmaker.vschat/`。多窗口同步仅适用于共用同一存储目录的窗口，不会跨机器同步；草稿不跨窗口同步。

出现连接或发送问题时，执行 **VsChat: Show Diagnostic Logs** 查看日志。反馈问题请附上插件版本、运行环境、复现步骤和相关错误，勿提交登录凭据或私人备份。

## 开发

使用 Node.js 24（与 CI 一致）：

```bash
git clone https://github.com/PanicMaker/VsChat.git
cd VsChat
npm ci
npm test
npm run build
```

在 VS Code 中按 F5 启动扩展开发宿主，或运行 `npm run watch` 持续编译。打包安装文件：

```bash
npx @vscode/vsce package
```

源码位于 `src/`，聊天界面位于 `webview/`，测试位于 `tests/`。开发记录见 `docs/`，版本变更见 [Releases](https://github.com/PanicMaker/VsChat/releases)。主分支 CI 通过测试、构建和打包后自动发布；发布前需更新 `package.json` 与锁文件中的版本号。

## 许可证

[MIT](LICENSE)
