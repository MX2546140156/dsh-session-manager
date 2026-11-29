[English](INSTALL.md) | **简体中文**

# 会话管理插件（dsh-session-manager）安装与配置说明

> 适用版本：插件 v1.0.21 ｜ DSH（DeepSeek Harness）0.2.x
> 包名 `dsh-session-manager`，界面显示名「会话管理 / Session Manager」

---

## 一、这是什么

给 DSH 补上官方缺失的**会话管理**能力：

| 功能 | 位置 | 说明 |
|---|---|---|
| 永久删除会话 | 侧栏会话行 🗑 / 「…」菜单 → 删除会话 | 真正删磁盘数据，不是归档 |
| 批量删除 | 「工作区」标题行右侧的清单图标（搜索/视图选项/添加工作区那一排） | 多选模式：行首复选框、点整行勾选，标题行四个图标＝全选/置顶-取消置顶/删除/取消；某项失败不中断其余 |
| 编辑重发 ✏️ | 用户消息操作行 | 原地编辑后重发，其后对话与文件改动一起回滚 |
| 撤销此轮 ↺ | 用户消息操作行 | 截断对话 + 回滚文件，原文填回底部输入框 |
| 删除消息 🗑 | 用户消息操作行 | 只截断对话，**文件保留不动** |
| 文件快照 | 自动 | AI 改文件前自动存档，回滚时按 git 语义还原 |

消息操作行按钮顺序：`[复制] [↺撤销] [✏️编辑] [🗑删除]`（助手消息行只有复制，但同样常显）。

---

## 二、环境要求

- DSH 0.2.x（桌面版 DeepSeek Harness / DSH NEXT 均可；需带 Web 客户端，`dsh.client.platform = web`）
- **无第三方依赖**：不需要执行 `npm install`，不联网，拷过去就能装
- 插件用到的宿主服务（均由 DSH 内置提供，无需额外安装）：
  - 宿主侧：`webServer`、`workspaceRegistry`
  - 客户端：`slots`、`sessions`、`uiWorkspace`、`workspaces`、`fileUpload`

---

## 三、安装

### 方式 A：让 DSH 里的 AI 帮你装（推荐）

1. 把压缩包解压到任意固定目录，例如：
   `D:\plugins\dsh-session-manager\`（需要长期保留，不要放在临时目录）
2. 在 DSH 里新开一个会话，对 AI 说：

   > 安装本地插件，路径 `D:\plugins\dsh-session-manager`，用 plugin_manager 的 install_bundle。

3. AI 会执行等价于下面的操作：

   ```
   plugin_manager(action: "install_bundle", target: "D:\\plugins\\dsh-session-manager")
   ```

4. **重启 DSH**（完全退出再打开，不是刷新页面），插件即生效。

### 方式 B：手动注册（AI 不可用时）

1. 解压到固定目录（同上）。
2. 找到当前 profile 的 `package.json`：
   - Windows：`%USERPROFILE%\.dsh\profiles\desktop\package.json`
   - 或 DSH 界面「设置 → 关于/诊断」里显示的 profile 路径
3. 在 `dependencies` 中加一行（路径写你自己的解压位置，用正斜杠）：

   ```json
   "dsh-session-manager": "link:D:/plugins/dsh-session-manager"
   ```

4. 在 `dsh.profile.bundles` 数组里追加 `"dsh-session-manager"`。

   ```json
   "dsh": { "profile": { "bundles": [
     "@deepseek-ai/dsh-base",
     "@deepseek-ai/dsh-web-app",
     "dsh-session-manager"
   ]}}
   ```

5. 在 `<profile>\node_modules\` 下建一个**目录联接（junction）**指向源码目录，
   或直接执行 `npm install` 让 `link:` 依赖生成链接：

   ```powershell
   New-Item -ItemType Junction -Path "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-session-manager" -Target "D:\plugins\dsh-session-manager"
   ```

6. 重启 DSH。

> 优先用方式 A：`plugin_manager` 会自动处理依赖、链接和 bundle 注册，避免手写 profile 出错。

---

## 四、安装后怎么确认成功

1. 重启后侧栏任意会话行悬停 → 出现垃圾桶图标；「…」菜单里多一项红色「删除会话」。
2. 任意用户消息下方操作行 → 出现 `↺` 与 `✏️`（原本只有复制）。
3. 让 AI 查一下（可选）：

   ```
   plugin_manager(action: "list_plugins")
   ```
   列表里应有 `dsh-session-manager`，且为启用状态。
4. 插件列表/日志里显示名应为「会话管理」，描述包含「删除会话、编辑重发、撤销回滚…」。

---

## 五、配置项

**本插件没有用户可配置项**（`index.js` 未声明 `Config` schema）。装上即用，没有开关、没有设置页。

以下为**写死在代码里的行为参数**，仅供了解（要改需改源码并重启）：

| 参数 | 值 | 位置 |
|---|---|---|
| 源文件快照大小 | **不设上限**（读不到时告警并跳过） | `index.js` `recordToolCall` |
| 图片附件 | 单张 20 MB、单条最多 20 张、总量 200 MB（**对齐官方** `maxImageBytes` / `maxImagesPerMessage` / `maxMessageImageBytes` 默认值） | `client.js` `SE_IMAGE_MAX_*` |
| 普通文件附件 | 单件 200 MB 防护上限（官方对非图片文件无硬限制） | `client.js` `SE_FILE_MAX_BYTES` |
| 附件回填读取上限 | 200 MB | `index.js` `ATTACHMENT_READ_LIMIT` |
| 被快照的工具 | `str_replace_editor`、`write`、`edit` | `index.js` `FILE_TOOL_PATHS` |
| 插件 HTTP 路由 | `POST /api/session-delete`<br>`POST /api/session-attach`<br>`POST /api/session-attachment`<br>`POST /api/session-history-carry`<br>`POST /api/session-files-restore`<br>`POST /api/session-rollback-begin` / `-list` / `-undo` / `-clear`<br>`POST /api/session-files-undo-rollback`<br>`POST /api/session-turn-info` | `index.js` |

> 路由只监听本机（localhost/127.0.0.1 等），供插件自己的客户端调用，普通用户无需关心。

---

## 六、数据存放在哪里

- **文件快照**：`<会话目录>/history-file/`
  - `manifest.jsonl`：每行 `{seq, turn, time, tool, path, blob}`，记录改前状态
  - `blobs/<sha256>`：按内容哈希去重的内容库；`blob=null` 表示当时文件不存在（回滚时删除该文件）
  - 会话目录位于 `%USERPROFILE%\.dsh\sessions\<项目编码>\<会话编码>\`
  - **备份不写进工作区**，也不落地成同名文件——按内容哈希命名，对应关系看 manifest 的 `path`
  - **随会话删除自动清理**，不占额外空间
  - **回滚/编辑重发不会丢备份**（v55）：这些操作 fork 出新会话后，插件会把原会话的账本结转过来（`/api/session-history-carry`，另挂 `session/created` 钩子覆盖官方「分支」按钮）
  - `last-rollback.json`（v61/v62）：最近一次回滚的"回滚前现场"（`before: [{path, blob}]`）与被消费的账本条目；折叠条上的「撤销」用它还原文件，只保留最近一次
- **待确认的撤销**（v62）：`%USERPROFILE%\.dsh\storages\session-manager-rollback.json` = `{ [childId]: { originalId, keepSeq, turn, at } }`。撤销此轮后原会话先保留，登记在这里；在子会话发出新消息（`updatedAt` 越过 `at`）后，原会话与其文件备份永久删除
- **会话草稿**（撤销后预填输入框用）：浏览器 `localStorage` 的 `dsh.conversation.<sessionId>`，由 DSH 自身管理
- **待发附件**（v56，撤销后回填的图片/文件）：浏览器 `localStorage` 的 `dsh-session-manager.pendingAttachments.<sessionId>`，只存附件 id 与原文文本；重启后输入框挂载时按 id 读回字节重新注入，正式发出后自动删除。附件对象本身在 `%USERPROFILE%\.dsh\attachments\v1\`
- **旧版本残留**：v23 之前快照在 `%USERPROFILE%\.dsh\file-history`，插件启动时会自动删掉这个旧目录
- **未登记会话巡检**：启动 5 秒后做一次只读扫描，把「磁盘上有、却不在任何工作区里」的会话写进宿主日志（`console.warn`），**不删除任何数据**；用于排查侧栏「未分组」的来源

---

## 七、卸载

任选其一：

- 让 AI 执行：`plugin_manager(action: "remove_bundle", target: "dsh-session-manager")`
- 或手动：从 profile `package.json` 的 `dsh.profile.bundles` 和 `dependencies` 里删掉 `dsh-session-manager`，重启 DSH，再删除源码目录。

卸载**不会**删除已产生的 `history-file/`；它们在各自会话目录里，随会话删除而消失。

---

## 八、已知限制

1. **终端命令的文件修改无法回滚**：只有 `write` / `edit` / `str_replace_editor` 三个文件工具会被快照；bash/pwsh 里改的文件不跟踪。
2. **回滚会覆盖手动修改**：git 语义——恢复到快照时刻，对话期间你手动改的内容会被盖掉。
3. **快照只覆盖插件启用之后的活动**：装插件之前的会话没有历史可回滚。
4. **只快照绝对路径**：工具用相对路径时跳过。
5. **超大文件的快照会占用磁盘**：源文件快照不设大小上限（v60 起），所以改动几百 MB 的产物文件时，`history-file/blobs/` 也会存下同等大小的副本；回滚后只保留未消费的版本，删会话时整目录一起清掉。
6. **撤销回滚的窗口只到"发出下一条消息"为止**（v62）：撤销此轮后原会话先保留（侧栏隐藏），聊天区上方折叠条提供「撤销」；一旦在子会话里发出新消息，原会话与其文件备份**立即永久删除**，折叠条消失。`last-rollback.json` 只保留最近一次回滚的现场。
7. **附件回填的边界**（v51）：编辑重发与撤销会把原消息的图片/文件一并带回（图片经宿主读回原字节、重发时重新内联）。但附件对象若已被 DSH 清理或损坏（摘要校验不过），该附件会被跳过——只少这一个附件，不会阻断编辑。
8. **删除当前打开的会话**：会自动在同一项目里新建空白会话并切过去（窗口不残留已删内容）。
9. **极罕见的“幽灵行”**：若被删会话在本次运行中仍被宿主内存视为 live，重连后全量拉取可能带回该行，重启即清（宿主未提供移除 live 会话的公开 API，插件无法强制处理）。
10. 插件**界面文案为中文硬编码**（英文界面下按钮的 tooltip 等仍是中文；插件列表的标题/描述有中英双语）。
11. **「未分组」分组被隐藏**（v50）：这是官方的兜底分组，装的是「磁盘上有、却没登记进任何工作区」的游离会话。插件把它连组头一起隐藏，**不删任何数据**；这些会话文件仍在 `%USERPROFILE%\.dsh\sessions\` 下。要恢复显示，把 `client.js` 里的 `SE_HIDE_UNGROUPED` 改成 `false` 再重启。
12. **会话登记兜底不是万能**：新建/分叉后插件会补一次 `attachSession`，但若会话的 cwd 根本没有对应的工作区记录（例如在 `C:\Users\MX\.dsh\profiles\desktop` 里开的会话），只能记日志提醒，不会凭空创建文件夹。
13. **备份随会话走，不落地到工作区**：`history-file/` 在会话目录里，`blobs/` 用内容哈希命名，所以你**不会**在项目文件夹里看到备份文件。需要查看具体版本时看 `manifest.jsonl`（含 `path`），或改用插件提供的版本浏览器（见 HANDOFF 下一步方向）。
14. **v55 之前的会话历史无法追溯备份**：fork 子会话的账本此前不会结转，所以老会话里「继承来的那部分历史」没有备份，回滚时只能靠日志反推（`write` 覆盖的文件无法还原）。**从 v55 起不再发生**，但已经丢掉的历史备份无法找回。

---

## 九、故障排查

| 现象 | 处理 |
|---|---|
| 重启后侧栏没有垃圾桶 | 确认 profile 的 `bundles` 含 `dsh-session-manager`；确认 `node_modules\dsh-session-manager` 链接目标存在；看 DSH 启动日志有无插件加载报错 |
| 有垃圾桶但点消息没有 ↺/✏️ | 该会话需为插件启用后产生；确认 DSH 是桌面版/带 Web 客户端，且客户端插件已注入 |
| 回滚后文件没变 | 该文件不是由 `write`/`edit` 工具修改、或改动发生在插件安装前、或该轮没有产生过快照；终端命令改的也无法回滚。看宿主日志里有没有 `文件快照失败` 告警 |
| 安装时提示版本不兼容 | 插件无 `engines` 限制，通常不会；若 DSH 版本 < 0.2 建议先升级 |
| 想确认插件是否真的加载 | 让 AI 查 `plugin_manager list_plugins` 和 DSH 启动日志 |
| 侧栏突然不显示「未分组」里的会话 | v50 起默认隐藏该分组（纯展示，数据仍在）。需要显示就把 `client.js` 的 `SE_HIDE_UNGROUPED` 改成 `false` 并重启 |
| 删除会话报「会话目录未能删除…请重启后重试」 | 目录被宿主进程占用（会话在内存里仍是 live）。重启 DSH 后重试；这是 v50 的有意保护——宁可删不掉，也不留下「目录还在但登记没了」的 stray |
| 日志里出现「发现 N 个未登记进工作区的会话」 | 只读巡检的提示，不是错误。多为官方创建路径漏登记的空壳会话；插件不自动删除它们 |

---

## 十、文件清单

```
dsh-session-manager/
├── package.json       插件清单（bundle 补丁 + 客户端入口声明）
├── cordis.patch.yml   bundle 注册补丁（insert dsh-session-manager）
├── index.js           宿主侧：删除接口、会话登记、文件快照、回滚接口
├── client.js          客户端：按钮、内联编辑器、确认弹窗、流程编排、未分组隐藏
├── locale/zh.json     中文显示名与描述
├── locale/en.json     英文显示名与描述
├── icon.svg           插件图标
├── README.md          功能说明（面向使用者）
├── README.zh-CN.md    中文版
├── INSTALL.md         安装/配置/排障
├── INSTALL.zh-CN.md   中文版（本文件）
├── HANDOFF.md         开发记录（英文）
├── HANDOFF.zh-CN.md   中文版
└── test/              端点测试与执行入口（`npm test`）
```
