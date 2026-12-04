[English](README.md) | **简体中文**

# 会话管理（dsh-session-manager）

DSH（DeepSeek Harness）桌面版的会话管理插件：**永久删除会话、编辑重发、撤销回滚**，并给 AI 改过的文件建立 git 式快照——回滚对话时文件一并还原。

- 当前版本：**v1.0.22**（插件内部迭代号 v71）
- 目标平台：DSH 0.2.x（DeepSeek Harness 桌面版）
- 无第三方依赖、不联网、无用户配置项
- 逐版本的完整来龙去脉与踩坑记录见同目录 [`HANDOFF.zh-CN.md`](HANDOFF.zh-CN.md)

---

## 一、功能

### 1. 永久删除会话

- 侧栏会话行悬停 → 点 **🗑** → 确认后永久删除（磁盘数据、登记、快照一并清除）
- 侧栏与归档列表即时刷新，无需重启
- 删除**当前正打开**的会话时，会自动在同一个项目里新建一个空白会话并切换过去，窗口不残留已删内容

**批量删除**：点「工作区」标题行右侧（搜索、视图选项、添加工作区那一排）的清单图标进入多选模式。

- 每个会话行首出现复选框，**点整行即可勾选/取消**（多选模式下点行不会打开会话）
- 多选模式下，这一行变成四个图标：**全选 / 置顶（取消置顶）/ 删除 / 取消**（悬停有提示，提示里带数量）；**全选** 针对当前屏幕上显示的行，中间那枚图标把选中的会话全部置顶或取消置顶，`Esc`（或最后一枚）退出多选
- **删除 N** → 确认框列出将删除的标题 → 逐个删除
- 某个删除失败**不中断**其余：结束时的汇总会给出成功数，并列出最多 5 条失败原因
- 若选中项包含**当前打开的会话**，行为与单条删除一致：在同一项目里新建空白会话并切过去

### 2. 编辑重发（✏️）

悬停你发出的消息 → 点 **✏️** → 该消息原地变成编辑框：

- 原文自动预填，直接修改
- 支持拖入文件、粘贴图片（Ctrl+V），图片显示缩略图、文件显示名称条，均可移除
- `Enter` 发送 / `Shift+Enter` 换行 / `Esc` 取消；发送失败编辑框保留可重试
- 发送后：这条消息**之后**的对话与文件修改全部回滚，然后以新内容重新发送

### 3. 撤销此轮（↺）

悬停你发出的消息 → 点 **↺** → 确认后：

- 这条消息及其后的对话全部撤销，文件恢复到这条消息之前的状态
- 消息原文（含图片/文件附件）自动填入**底部输入框**，可直接改完用应用的发送键重发

### 4. 删除消息（🗑）

只截断对话，**文件保持不动**（不回滚、不预填输入框）。用于"这条说错了，删掉它但保留 AI 已经做的工作"。

> 消息操作行按钮顺序：`[复制] [↺撤销] [✏️编辑] [🗑删除]`。应用在该位置没有插槽，靠 DOM 注入实现。

### 5. 撤销回滚（输入框顶部一行提示，误操作兜底）

点 ↺ **撤销此轮**后，输入框卡片顶部会出现一行提示（样式同官方的计划/工具列表行：图标 + 标题 + 圆点 + 次要说明 + 右侧文字按钮）：

```
✓ 已撤销第 3 轮及之后的对话 · 文件已回滚              撤销
```

- **原会话先不删除**：插件 fork 出一个干净的子会话并切过去，原会话暂时保留（侧栏里隐藏，不干扰你）
- 点这一行的 **撤销** → 文件还原到回滚之前，并回到原会话；临时子会话被删除
- 一旦在子会话里**发出新消息** → 原会话连同它的文件备份**永久删除**（相当于确认这次回滚）
- 只保留**最近一次**回滚；不需要额外菜单入口，按钮就在这一行上

### 6. 文件快照（git 式）

- AI 每次要修改文件（`write` / `edit` / `str_replace_editor`）时，插件先把文件的**改前内容**快照存档
- 快照存放在 `<会话目录>/history-file/`（manifest 记账 + 按内容哈希去重的版本库），随会话删除自动清理
- 编辑重发 / 撤销回滚时，被撤销部分改过的文件自动恢复到对应时点；快照为空（AI 新建的文件）则删除该文件
- 回滚完成后只保留未消费的版本
- **回滚/编辑重发后备份不会丢**（v55）：这些操作会 fork 出新会话并删掉原会话，插件会把原会话的快照账本结转给新会话

---

## 二、安装 / 更新

1. 插件源码目录：`C:\Users\MX\dsh-session-manager`（已通过 junction 挂入 profile）
2. 修改源码后**重启 DSH NEXT** 即生效
3. 需要重装 bundle 时：`plugin_manager(action: "install_bundle", target: "C:\Users\MX\dsh-session-manager")`
4. 分发给他人：打包含 `package.json`、`index.js`、`client.js`、`cordis.patch.yml`、`icon.svg`、`locale/{zh,en}.json`、`README.md`、`README.zh-CN.md`、`INSTALL.md`、`INSTALL.zh-CN.md` 即可；对方解压后让 DSH 里的 AI 执行 `install_bundle` 并重启

安装、配置、排障的完整说明见 [`INSTALL.zh-CN.md`](INSTALL.zh-CN.md)。

---

## 三、架构

```
┌─ 宿主 index.js（cordis 插件，inject: webServer + workspaceRegistry）
│   · 11 个 HTTP 端点（仅本地来源可调）
│   · 监听 session/event   → 写文件快照
│   · 监听 session/created → fork 子会话继承快照账本
│   · 启动后只读巡检 stray 会话（写日志，不动数据）
│
└─ 客户端 client.js（ModuleLoader 模块，inject: slots/sessions/uiWorkspace/workspaces/fileUpload）
    · 插槽：sidebar.workspaces.session.row.action / …menu.item / sidebar.footer.action / conversation.input.overlay / shell.overlay ×2
    · DOM 注入：用户消息操作行按钮（MutationObserver 增量补挂）
    · 内联编辑框 / 确认弹窗 / 进度提示 / 深色 tooltip（全部自绘，不导 Harness 包）
```

### HTTP 端点（index.js）

| 端点 | 作用 |
|---|---|
| `POST /api/session-delete` | 永久删除：①删目录（失败则**中止**，不摘登记）→ ②registry 收尾 → ③补发 `api-session/removed` → ④兜底清 workspace.json → ⑤清投影 |
| `POST /api/session-turn-info` | 读某轮的用户消息/附件/轮前边界（fork 截断点 `beforeSeq`）+ 受影响文件清单 |
| `POST /api/session-files-restore` | 把文件恢复到 `keepSeq` 时刻：优先快照账本，缺快照时用日志反向重建；同时记录"回滚前现场" |
| `POST /api/session-rollback-begin` | 撤销此轮后登记"待确认的撤销"（`childId → originalId`），原会话暂不删除 |
| `POST /api/session-rollback-list` | 列出全部待确认的撤销（客户端据此显示折叠条、隐藏原会话行、检测是否该收尾） |
| `POST /api/session-rollback-undo` | 撤销这次回滚：按**原会话**的回滚现场还原文件，并清掉待确认状态 |
| `POST /api/session-rollback-clear` | 清掉某条待确认状态（发出新消息、原会话被删等收尾场景） |
| `POST /api/session-files-undo-rollback` | 低层接口：直接按某会话的回滚现场还原文件（`session-rollback-undo` 内部复用同一实现） |
| `POST /api/session-history-carry` | fork 后把父会话快照账本结转给子会话（**删父会话前必须做**） |
| `POST /api/session-attachment` | 按 `sha256:` id 读回附件原字节（base64），读后重算摘要校验 |
| `POST /api/session-attach` | 把「磁盘上有、没登记」的会话补登记进工作区（防「未分组」stray） |

### 数据布局

| 数据 | 位置 |
|---|---|
| 文件快照 | `%USERPROFILE%\.dsh\sessions\<项目编码>\<会话ID>\history-file\`<br>`manifest.jsonl` 每行 `{seq,turn,time,tool,path,blob}`；`blobs/<sha256>` 是改前内容，按内容哈希去重；`blob:null` = 改前文件不存在（AI 新建，回滚即删除）<br>`last-rollback.json` = 最近一次回滚的"回滚前现场"（`before` 每项 `{path, blob}`）+ 被消费的账本条目，供撤销回滚 |
| 附件对象 | `%USERPROFILE%\.dsh\attachments\v1\{objects,file-objects}\<ab>\<sha256>`（官方内容寻址，只读） |
| 工作区登记 | `%USERPROFILE%\.dsh\storages\workspace.json`（**只经 workspaceRegistry 服务改，绝不直写**） |
| 会话草稿（官方） | 浏览器 `localStorage` 的 `dsh.conversation.<会话ID>` = `{draft, view, viewRequest}`，**只有文本、没有附件** |
| 待发附件 | 浏览器 `localStorage` 的 `dsh-session-manager.pendingAttachments.<会话ID>` = `{text, descs, sentinel}`；重启/切换会话后按 `attachmentId` 读回字节重新注入，发出后自动清除 |
| 待确认的撤销 | `%USERPROFILE%\.dsh\storages\session-manager-rollback.json` = `{ [childId]: { originalId, keepSeq, turn, at } }`；`at` 是登记时刻，用于判断用户是否已在子会话发出新消息（`updatedAt` 越过它即收尾） |

> **快照为什么不在工作区里**：随会话目录生灭（删会话自动清干净），不污染项目、不被 git 追踪。`blobs/` 按哈希命名，文件对应关系看 manifest 的 `path` 字段。

### 关键机制

- **快照**：`session/event` 的 `tool/call` 在执行**前**发布 → 此刻读目标文件存 blob。fork 的 seed 事件走 `Session.fromRestore`，**不触发监听器** → 子会话的继承历史靠账本结转 + 日志反推兜底。
- **回滚/编辑重发 = fork + 删原会话**：DSH 无删除中间消息的 API（日志只追加），只能 fork 截断。fork 成本随前缀大小线性增长（50MB 会话撤到第 40 轮要宿主重建 11.7MB），属官方固有成本，插件侧加了进度提示。
- **日志解析**：zstd 多帧解压（文本缓存，按 mtime+size 失效，LRU 3 个会话）→ 按行扫 `"type":"` / `"seq":` 建轻量索引（也缓存）→ 只对需要的行做 `JSON.parse`。6.31MB 会话的 `turn-info` 从 924ms 降到热路径 15ms。
- **待发附件**：注入走官方 paste 通道（给 `[data-composer-input]` 派发带 `DataTransfer` 的 paste 事件），与用户手动 Ctrl+V 同一条路径；注入是单一出口 `injectPendingFor` + 在途锁，避免重复。

---

## 四、维护红线（改代码前必读）

1. **不要引入原生弹窗**（`window.confirm/alert/prompt`）——会卡死输入框（历史上最大的坑）。
2. **不要直写 workspace.json**——登记变更只能走 `workspaceRegistry` 服务，否则不推送、不刷新。
3. **不要导入 Harness 客户端包**（如 `@deepseek-ai/dsh-client-ui-primitives`）——要复刻就抄 markup/CSS/行为。
4. **删会话顺序不能变**：先删文件目录，再走 registry 收尾（顺序反了 detach 不生效、不推送）；目录删不掉就**中止**并保留登记（否则留下「目录在、登记无」的 stray）。
5. **fork 后必须结转快照账本**（删父会话之前）——否则每次操作丢光全部备份。
6. **不要向 `document.body` 追加节点**——UI 一律走插槽或挂已有容器。
7. **不要用 CSS `:has()` 做全页选择器**——长对话下样式重算会吃掉主线程几秒（v54 的教训）；用 JS 打内联样式。
8. DOM 注入的锚点用应用自己的稳定 data 属性：`[data-clock="start"]`（用户消息操作行）、`[data-chat-turn]`、`[data-chat-flow-kind="user"]`、`[data-composer-input]`（Lexical 输入框根）、`[data-composer-chip]`（输入框附件 chip）、`[data-row-key="workspace:"]`（stray 分组头）。**选择器主干不要是裸标签**。
9. **输入框里的附件是纯内存状态**（v56 的教训）：官方草稿 store 只持久化文本，往输入框塞附件后若想跨重启保留，必须自己另存一层。
10. **注入必须单出口**（v58 的教训）：多条异步路径各粘一遍会让附件翻倍；用 `injectInFlight` 锁 + 派发前后各查一次 chip。

---

## 五、版本演进

### 阶段概览

| 阶段 | 版本 | 内容 |
|---|---|---|
| 删除会话 | v1–v18 | 行删除按钮 + 自建确认框（v12 解决输入框卡死）；v14 修幽灵行；v17/v18 改名「会话管理」 |
| 编辑/回滚 | v19–v27 | fork 截断 + 文件快照（v19）；按钮挂到用户消息行（v20）；内联编辑器+附件（v21）；快照入会话目录+回滚消费版本（v23）；撤销预填输入框（v25）；回合边界修复（v26/v27） |
| 打磨 | v28–v49 | 删当前会话先开替代会话（v28）；按钮顺序/常显；删除消息（v42）；回滚文件清单+勾选框（v44/v49） |
| 加固 | v50 | 隐藏「未分组」分组；`/api/session-attach` 补登记；删目录失败即中止；stray 只读巡检 |
| 附件 | v51 | 编辑重发/撤销回填原消息的图片与文件（`/api/session-attachment`） |
| 性能 | v52–v54 | 日志轻量索引+缓存（924ms→15ms）；等待链移出关键路径；移除 `:has()` 全页重算、MutationObserver 增量化；fork 进度提示 |
| 备份 | v55 | 快照账本随 fork 结转（`/api/session-history-carry` + `session/created` 钩子）。实测同一份回滚：无账本 119 个文件无法还原 → 有账本 0 告警 |
| 附件持久化 | v56–v59 | 见下表 |

### v50 起明细

| 版本 | 内容 |
|---|---|
| v50 | 隐藏侧栏「未分组」分组；新建/分叉会话补登记；删除失败时不再留下 stray |
| v51 | 编辑重发与撤销回填原消息的图片/文件附件 |
| v52 | 长会话提速：日志轻量索引 + 文本/索引缓存，`turn-info` 不再重复解析两趟 |
| v53 | 再提速：清排队/回填附件移出关键路径（原来最多阻塞 3s/10s），轮询粒度 250ms→50ms |
| v54 | 修复长会话卡顿主因：移除两处 CSS `:has()` 全页重算、MutationObserver 改增量扫描；回滚加进度提示 |
| v55 | 修复文件备份丢失：fork 时结转父会话快照账本 |
| v56 | 回填的附件可跨重启存活：待发附件单独持久化，输入框挂载时按 id 重新注入 |
| v57 | 修复「切换会话再切回，回填的图片消失」：识别会话切换/输入框重建后重新注入（不覆盖用户手删） |
| v58 | 修复「回填后图片翻倍」：注入收敛为单一出口 + 在途锁 + 派发前二次确认 |
| v59 | 修复「纯图片消息发出后又切回被重复回填」：以会话 `updatedAt` 作哨兵判断草稿是否已发出 |
| v60 | 限制对齐官方：图片 20 张 / 20MB / 200MB 总量（原自定 10 个 / 8MB）；源文件快照取消 8MB 上限（改分块摘要 + 复制，避免大文件整个读进内存） |
| v61 | 误操作兜底：回滚时记录"回滚前现场"（`last-rollback.json`），提供撤销入口；被消费的账本与 blob 保留到下一次回滚 |
| v62 | 撤销改为**延迟删除 + 撤销入口**：撤销此轮后原会话先保留（侧栏隐藏），在子会话发出新消息后原会话与其备份永久删除。移除 v61 的会话菜单项 |
| v63 | 撤销提示改为**输入框卡片顶部一行**（对齐官方计划/工具列表行的视觉），不再用浮在聊天区上方的白色卡片，避免遮挡内容 |
| v64 | 调整这一行的左右留白：左 14px（对齐官方正文左边界）、右 12px，分隔线内缩不再贴边 |
| v65 | 回滚/删除期间的等待提示改用**内置 notice**（`inputActions.notify`，官方输入框提示条），移除自绘转圈浮层 |
| v66 | 侧栏**批量删除**：底部清单图标进入多选（行首复选框、点整行勾选、全选/清空），确认框列标题后逐个删除并汇总失败项 |
| v67 | 批量删除入口从侧栏底部挪到**「工作区」标题行**（与搜索/视图选项/添加工作区并排）；多选模式下该行换成 `全选 / 删除 N / ×` |
| v68 | 批量工具栏改成**图标**（全选/置顶/删除/取消）并新增**批量置顶与取消置顶**；修复多选时「工作区」标题右移（被隐藏的搜索位其实是把标题顶到左边的撑杆） |
| v69 | 批量工具栏按钮与内置头部图标完全对齐（28×28 点击区、`radius-sm`、16px 图标、hover 背景、focus ring、4px 间距）；置顶按钮复用列表里的 `IconPinFill` 图形 |
| v70 | 置顶按钮改回官方状态约定——**实心=已置顶、空心=未置顶**（与 `PinSessionMenuItem` 同一对图标），两个状态一眼可分 |
| v71 | 修复「重启 DSH 后出现两个一样的会话」：待确认撤销是否还有效改为**宿主按磁盘判定**，不再由客户端判断——启动早期客户端会话列表还是空的，会把有效记录误清，原会话不再隐藏，两份都露出来 |

---

## 六、验证与测试

- **语法**：`node --check index.js && node --check client.js`
- **测试套件**：`npm test`（或 `node test/run-all.mjs`）。每个用例都在系统临时目录里自建 `DSH_HOME`，**绝不碰真实会话**；任何断言失败都会让整轮退出码非零。
  - `test/rollback-pending.test.mjs` —— 待确认撤销的登记/列表/撤销/清理（14 条断言）：撤销后文件回到回滚前；重复撤销 404；非法 id 400
  - `test/undo-rollback.test.mjs` —— 回滚后再撤销（14 条断言）：记录回滚前现场、blob 在回滚后仍保留、AI 新建的文件回滚时删除/撤销时恢复、只保留最近一次记录
  - `test/snapshot-limit.test.mjs` —— 源文件快照不设大小上限（9 条断言）：10MB 文件照样快照、blob 内容与 sha256 文件名一致、无 `.tmp-` 残留、无告警
- `test/client-smoke.test.mjs` —— 客户端模块无浏览器构建冒烟（12 条断言）：顶层与工厂函数无异常、返回 apply/inject、批量删除的注册代码在位、未使用原生 confirm/alert
- **破坏性测试一律用副本 DSH_HOME**（`fs.cpSync` 复制 `sessions/` + `storages/` 后 `process.env.DSH_HOME=tmp`），绝不碰真实会话。
- **日志**：宿主 `~/.dsh/logs/desktop-next.log`（及按日 `.jsonl`），插件行都带 `[dsh-session-manager]` 前缀；客户端埋点只写浏览器 Console（`reportPerf` 输出各步耗时），不落盘。

---

## 七、已知限制

1. **终端命令**（bash/pwsh）造成的文件修改无法跟踪与回滚。
2. 回滚会把文件恢复为快照时的状态，对话期间对同一文件的**手动修改会被覆盖**（git 语义）。
3. 快照只覆盖插件启用之后的会话活动，且**只认绝对路径**；源文件快照不设大小上限（v60 起），改动超大文件时 `blobs/` 会占用等量磁盘。
4. 附件限制**对齐官方**：图片单张 20 MB、单条最多 20 张、总量 200 MB（`maxImageBytes` / `maxImagesPerMessage` / `maxMessageImageBytes` 默认值）；普通文件单件 200 MB 防护上限。
5. 快照按**内容哈希**命名存在 `history-file/blobs/` 里（不落地成同名文件，也不写入工作区），对应关系看 `manifest.jsonl` 的 `path`；`blob:null` 表示改前文件不存在。
6. **v55 之前已随 fork 丢失的历史备份无法找回**；v55 起不再发生。
7. **回滚的撤销窗口只到"发出下一条消息"为止**：`last-rollback.json` 与待确认状态都只保留最近一次；在子会话里发出新消息后，原会话与其文件备份立即永久删除，撤销按钮消失。若在撤销前手动删掉子会话，待确认状态会自动清理，原会话恢复显示（可手动删除）。
8. 极罕见的「幽灵行」：被删会话若在宿主内存中仍 live，重连后可能回显，重启即清（宿主未提供移除 live 会话的公开 API）。
9. **「未分组」分组默认隐藏**（`SE_HIDE_UNGROUPED` 开关在 `client.js`）：它装的是官方创建路径漏登记的 stray，隐藏是纯展示、不删数据；组内会话仍在磁盘上。
10. 界面文案中文硬编码（插件列表的标题/描述有中英双语）。
11. 长会话回滚的 fork 重建耗时（1~3 秒级）是官方成本，插件只能给进度提示。
12. 待发附件的跨重启恢复依赖附件对象仍在磁盘（`attachments/v1`）；若被外部清理，重启后只少那个附件、不阻断发送。

---

## 八、目录结构

```
dsh-session-manager/
├── index.js           宿主侧：删除/登记/快照/回滚端点 + 事件监听
├── client.js          客户端：按钮、编辑框、弹窗、进度提示、附件回填
├── cordis.patch.yml   bundle 声明
├── package.json       插件清单（bundle 补丁 + 客户端入口）
├── locale/{zh,en}.json 插件显示名与描述
├── icon.svg           图标
├── README.md          本文件（功能 + 架构 + 维护红线）
├── README.zh-CN.md    中文版
├── INSTALL.md         安装/配置/排障
├── INSTALL.zh-CN.md   中文版
├── HANDOFF.md         逐版本开发记录与踩坑（最详细）
├── HANDOFF.zh-CN.md   中文版
├── test/              端点测试与执行入口（`npm test`）
├── LICENSE            MIT 许可
├── .gitignore
└── .gitattributes     统一 LF，避免 Windows 换行符污染 diff
```

---

## 九、下一步方向（按价值排序）

1. **文件版本浏览器**：列出某文件的全部备份版本（时间/轮次/预览），手动挑版恢复——数据已齐（manifest + blobs），缺的只是界面。
2. 文案本地化：宿主 `ctx.locale` 服务可注册词条，跟随界面语言。
3. 终端命令的文件跟踪：回合级工作目录快照（成本高，需权衡）。

---

## 十、许可

[MIT](LICENSE) © 2026 MX2546140156
