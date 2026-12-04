[English](HANDOFF.md) | **简体中文**

# DSH 会话管理插件 — 交接文档

> 供下一个 agent 继续工作的完整上下文。读这一份即可接手。
> 包名 `dsh-session-manager`（v18 前叫 `dsh-session-delete`，显示名「会话管理」）。

## 一、任务与结果

**目标**：给 DSH（DeepSeek Harness）桌面版加"删除会话"能力——官方只有归档，没有删除。

**当前状态**：✅ 已完成并通过用户实测。

- 会话行悬停出现垃圾桶按钮，点击弹出应用风格确认框，确认后永久删除
- 删除后侧栏与归档列表**自动刷新**，无需重启、无需刷新页面
- **输入框不再被卡死**（这是整个过程中最难的一条）

**用户最后反馈**：「完全没有问题」（v12）→ 要求两处调整（v13）→ **v13 已验证通过**。

v13 的两处改动：
1. 确认弹窗两个按钮互换位置 ✅
2. 未归档的会话也开放删除 ✅

v14：**修复"删除后幽灵行出现在未分组/归档视图、要重启才消失"**。改动全在宿主侧，客户端未动（详见坑 9）。**用户已实测：「没有问题」✅**

v15：确认弹窗**去掉背景遮罩**（应用户要求）。`.dsh-sd-backdrop` 不再设 `background`（保留全屏透明命中层：点对话框外/Esc 关闭行为不变）；因失去压暗对比，卡片阴影从 `0 12px 32px .18` 加强为 `0 12px 36px .25 + 0 2px 8px .12`。仅改 client.js 的 CSS 与注释。

v16：弹窗卡片背景 `--dsw-alias-bg-overlay` → **`--dsw-alias-bg-layer-2`**（应用户要求"纯白 + 适配亮暗主题"）。该 token 是宿主 Modal（`dsh-client-ui-primitives/Modal.module.css` 的 `.dialog`）同款：亮色 = 纯白 `#fff`（neutral-bluish-00），暗色 = 浮层面色 `#2c2c2e`（neutral-bluish-850）。仅改 client.js 一行 CSS + 注释。**用户已验证 ✅**

v17：**插件显示名改为「会话管理」**（应用户要求）。`locale/{zh,en}.json` 的 title（zh：会话管理 / en：Session Manager）+ `package.json` 的 `meta.title`/`meta.description`/`description` 一并更新；三处旧文案都是 v1 时代"归档并删除"的过时描述，已改为现状（永久删除 + 即时刷新）。

v18（当前）：**包名也改为 `dsh-session-manager`**（应用户要求，v17 时曾保留包名）。这是一次完整改名，涉及六处联动，全部完成：

1. 源码目录 `C:\Users\MX\dsh-session-delete` → **`C:\Users\MX\dsh-session-manager`**
2. 源码内自标识 15 处（package.json name、cordis.patch.yml id/name、index.js 的 `export const name` 与日志前缀、client.js 的 ModuleLoader id / `style.dataset.plugin` / effect key / 日志前缀）——脚本替换，`node --check` 通过
3. profile `package.json`：dependencies 键 + link 路径 + bundles 列表
4. profile `pnpm-lock.yaml`：importers 段 3 行
5. junction 重建：`profiles\desktop\node_modules\dsh-session-manager` → 源码目录（旧的已 rmdir）
6. 宿主日志确认启动无错误（Host ready；`next-ui-diagnostic` 的 `plugins=false` 是"远程控制"对话框的 UI 探针，与插件无关）

**插槽 id 保留 `session-delete` 未改**（slot 占位符 id 是任意唯一名，改它无收益；HANDOFF 的 `cordis_inspect_query` 验证命令因此仍然有效）。

v19（当前）：**对话编辑重发 + 回滚 + 文件回滚（git-like 快照）**。功能与机制见"四、架构"新增小节。要点：

- **记录**：宿主监听 `session/event` 的 `tool/call`（执行**前**发布），对 `str_replace_editor`/`write`/`edit` 三类文件工具做改前快照 → `~/.dsh/file-history/<sessionId>/`（manifest.jsonl + blobs/<sha256>，按内容哈希去重；blob=null 表示当时文件不存在）
- **回滚**：`POST /api/session-files-restore {sessionId, keepSeq}` 撤销 seq > keepSeq 的全部文件修改（每 path 取其后第一次修改前的状态）
- **编辑重发**：每轮尾部按钮 → 预填该轮用户消息（`POST /api/session-turn-info`）→ fork 截到该轮前（`sessions.fork({atSeq: beforeSeq})`）+ 恢复文件 + openSession + prompt 重发 + 删原会话；**首轮编辑**无前缀可保留，改走 `sessions.create` 同工作区开新会话
- **回滚到此**：每轮尾部按钮 → 恢复文件（keepSeq=该轮尾 seq）→ fork（atSeq=该轮尾 seq）→ openSession → 删原会话
- **UI**：`conversation.chat.turnTail` 插槽（每轮结尾、内建"分支"按钮旁）两个图标按钮；确认对话框扩展支持 textarea（v19 前只有确认/取消）
- **护栏**：会话运行中（`running`）禁止编辑/回滚；非绝对路径不快照；单文件快照上限 8MB
- **已知限制**：终端命令（bash/pwsh）的文件修改无法跟踪回滚；快照只覆盖 v19 启用之后的会话活动；fork 产生新 sessionId（原会话删除、新会话顶替）；快照恢复会覆盖对话期间的手动改动（git-like 语义）

v20（当前）：**编辑/回滚按钮从轮尾插槽改挂到每条用户消息下、与内置「复制」并排**（用户指定位置）。要点：

- 该位置应用**没有插槽**（MessageIconActions 的 extraActions 只接了助手回合尾部），故改用 DOM 注入：锚点是稳定 data 属性——用户消息操作行是全界面唯一的 `[data-clock="start"]`，轮号取外层 `[data-chat-turn]`，并要求 `[data-chat-flow-kind="user"]`（排除 steering 注入消息）
- 按钮样式克隆内建 `.action` 规格（28px 方形、15px 图标、hover `interactive-bg-hover`），类名 `.dsh-sd-mactions`/`.dsh-sd-maction`
- React 重渲染会抹掉注入节点 → MutationObserver 观察后自动补挂（随插件 effect 生命周期清理）
- 语义调整：**铅笔=编辑重发**（改写这条消息，其后对话与文件回滚后重发）；**回转箭头=撤销此轮**（删除这条消息及其后对话，文件一并回滚，不重发）。首轮操作无前缀可保留 → 恢复全部文件 + `sessions.create` 开新会话
- turnTail 插槽注册已移除；对话框/编排链路/宿主端点不变

v21（当前）：**编辑改为消息原地内联编辑器**（布局参考 ZCode 项目的 ChatPromptEditor）。要点：

- 点铅笔 → 该条用户消息原地变成编辑框（圆角壳：附件 chips 区 + 自增高 textarea + 底部工具栏「可拖入文件或粘贴图片…」提示 + 取消/发送按钮）；原消息内容用 `.dsh-sd-editing > :not(.dsh-sd-editor)` 隐藏
- **附件支持**：粘贴图片、拖入文件（编辑器上 dragover/drop，高亮边框）；图片（png/jpeg/webp/gif）→ base64 内联 prompt content `{type:'image', mediaType, data, name}`；其他文件 → `fileUpload.upload(childId, file, name)` 取 receiptId → `{type:'file', receiptId}`；附件上限 10 个、单文件 8MB；chips：图片 48px 缩略图、文件 pill，右上角悬浮 × 移除
- **交互**：Enter 发送（`isComposing` 保护中文组字）、Shift+Enter 换行、Esc 取消、取消按钮/发送失败时编辑框保留可重试
- 发送链路：恢复文件 → fork/create → openSession → 上传非图片附件 → `session.prompt(attachments先、text后, 'queue')` → 删原会话
- 客户端 inject 新增 `fileUpload`（`fileUpload.upload(sessionId, File, name)` → `{receiptId}`）
- 自愈：React 重渲染抹掉编辑器节点时，scan() 检测到后自动退出编辑态（避免隐藏规则吞掉整条消息）

v22：轮末存档（turn/end 时把该轮修改文件的最新版以 `文件名-vN` 存进会话目录 history-file/）。**已被 v23 移除**——改为快照直接进会话目录 + 回滚消费版本。

v23（当前）：**快照移入会话目录 + 回滚消费版本**（应用户要求，替代 v22 的轮末版本存档）。要点：

- 快照位置改为 `<会话目录>/history-file/`（manifest.jsonl + blobs/）——随会话删除自动消失，session-delete 里的单独清理步骤已移除
- **v22 的轮末版本存档（-vN 文件）已整体移除**（archiveTurnFiles / turn/end 钩子）
- **回滚即消费**：`session-files-restore` 恢复完成后，把账本中 seq > keepSeq 的条目移除、只被它们引用的 blob 删除——history-file/ 里只保留未回滚的版本
- 旧位置 `~/.dsh/file-history` 在插件启动时一次性清理

v24（当前）：**撤销此轮回滚后，回滚的内容自动进入编辑框**。要点：

- ↺ 流程改为：恢复文件到该轮之前 → fork **保留这条消息本身**（`atSeq = info.userSeq`，只截掉它的响应及之后）→ 打开子会话 → 删原会话 → 轮询等新会话渲染出这条消息后**自动打开内联编辑框**（内容已预填）——用户可修改后重发（走正常编辑链路）或取消（消息保留在会话末尾、未获回复，可后续再处理）
- fork 子会话保留原事件 seq/turn，`data-chat-turn` 轮号不变，轮询选择器 `[data-chat-flow-kind="user"][data-chat-turn="N"]` 直接受益
- 编辑器打开逻辑拆为 `openEditor(flowItem, sessionId, info)`（✏️ 与回滚自动编辑共用）；首轮撤销不再需要 create 兜底（userSeq 始终存在）
- openUndo 弹窗文案与 ↺ 工具提示同步更新

v25（当前）：**撤销此轮回滚后，内容预填到底部输入框**（v24 的"保留消息+自动编辑框"方案被否——消息仍留在对话窗口里，且 fork 保留消息会留下"已完成，用时1秒"的合成尾迹）。要点：

- ↺ 流程回归截断式 fork（`atSeq = beforeSeq`，回合边界，无合成尾迹）→ 打开子会话 → 删原会话
- **预填方式**：在 `openSession` **之前**写 `localStorage['dsh.conversation.' + childId] = JSON.stringify({draft: text, view: null, viewRequest: null})`——这是会话草稿 store（`dsh-client-store` defineStore，裸 state JSON 持久化）的持久层，composer 挂载创建 store 时水合，输入框即出现原文；用应用自己的发送键发出
- 时序关键：必须在 openSession 之前写（store 只在创建时水合一次）
- `openEditor` 仍由 ✏️ 使用（openEditorWhenReady 已删）

v26（当前）：**修复回滚后"已完成，用时X秒"残留**。根因：`turnInfo` 的 beforeSeq 取"用户消息的前一条事件"，但 `turn/start` 与用户消息之间常穿插其他事件（如 agent/inbox/spliced），导致 fork 边界落在**未闭合的轮次中间**——fork 的"闭合断尾"机制给这个断头轮补出合成的 turn/end（界面渲染为"已完成，用时1秒"行）。修复：beforeSeq 改取 **turn/start 之前**的事件（回合间边界），fork 前缀不再含未闭合轮次；编辑重发的恢复范围也随之完整覆盖整轮。已用真实日志验证截断前缀不含边界轮的 turn/start。

v27（当前）：**修复回滚后出现两条内容（排队气泡 + 输入框）**。根因：宿主 inbox 的排队消息由日志里的 `agent/inbox/spliced` 事件重建，fork 前缀中未消费的插入事件会被子会话继承为"排队中"气泡（用户连续快速测试时留下的排队残留被复制）。修复：回滚/编辑打开子会话后调用 `clearInheritedQueue(childId)`——枚举子会话 inbox 的 `next-turn` 条目并逐个 `session.updateQueue(item.id, {kind:'remove'})` 移除（回滚语义=撤销截断点之后的全部内容，继承的排队项属于被撤销的未来）。

v28（当前）：**删除当前打开的会话时，先在其所属工作区创建新会话并切换过去，再删除**——窗口切到空白新会话，不再残留已删会话的内容。非当前会话的删除行为不变。实现：插槽组件拿不到 pluginCtx，新增 `pluginServices` 桥（factory 级变量，apply 时赋值）供删除按钮访问 sessions/uiWorkspace/workspaces 服务。

v30（当前）：**用户消息操作行按钮顺序调整**（应用户要求）：编辑/撤销组从复制按钮之前移到**之后**——顺序为 [复制] [✏️编辑] [↺撤销]。

v31（当前）：**按钮顺序定为 [复制] [↺撤销] [✏️编辑]**（撤销在中间，应用户要求）。

v32（当前）：**修复"点编辑没反应"**。根因：enterEdit 在点击时捕获消息行节点，turn-info 是异步请求——React 在请求期间重渲染消息列表（时间戳刷新等即可触发）会替换行节点，编辑器被挂到**已脱离文档的旧节点**上，完全不可见且无报错。修复：

- 打开编辑框前按轮号**现查**活的消息行（不依赖点击时捕获的节点）
- openEditor 增加 **300ms 看门狗**（ensureAttached）：定时核对编辑器是否仍挂在活的行上，React 换节点/重置 class 时自动搬迁编辑器并重打 `dsh-sd-editing` 标记；teardown 时清理看门狗
- openEditor 包 try/catch，异常反馈到按钮（红+tooltip），不再静默

v33（当前）：**编辑链路全量诊断埋点**（v32 的静态修复未命中根因）。客户端编辑链路每一步（点击、guard、turn-info、编辑器挂载、看门狗搬迁、teardown、失败原因）通过新端点 `POST /api/session-debug` 写入 `~/.dsh/logs/session-manager-debug.log`；postJson 增加 8 秒超时防悬挂。**用法律先：让用户点一次 ✏️，然后读该日志定位真实卡点，再修复并移除埋点。**

v34（当前）：**修复点编辑报错（诊断日志定位）**。v33 埋点一次点击即命中：`edit openEditor threw: turn is not defined`——v24 把编辑器打开逻辑拆成 `openEditor(flowItem, sessionId, info)` 时，内部 state 对象仍用简写属性 `turn`，但该作用域已无此变量，内联编辑器自 v24 起一直点开即崩（ReferenceError）。修复：state 改为 `turn: info.turn`。诊断埋点暂保留，确认可用后移除。

v35（当前）：**文档更新 + 拆除诊断埋点**。编辑按钮确认可用（v34 修复生效）：

- 移除临时诊断端点 `/api/session-debug` 与客户端全部 `dbg` 调用；`postJson` 的 8 秒超时保留（防悬挂的永久改进）
- `package.json` / `locale/{zh,en}.json` 描述更新为完整功能集（删除/编辑重发/撤销回滚/文件快照）
- 新增 `README.zh-CN.md`：功能说明、已知限制、安装更新方式、目录结构、版本履历摘要
- `files` 打包清单加入 README.zh-CN.md

v36（当前）：**确认弹窗（回滚/删除共用）按钮顺序对调**：[取消] 在左，[确认/危险] 在右。

v37（当前）：**删除进"更多菜单" + 提示气泡统一**。要点：

- 新增菜单项插槽 `sidebar.workspaces.session.menu.item`（id `session-delete-menu`，order 500，排在归档之后）：**"删除会话"红色菜单行**（`DeleteSessionMenuItem`，纯文字、hover 用 interactive-bg-hover），点击走共享的 `openDeleteConfirm` → 确认弹窗。**行按钮保留**，两者并存
- 删除执行逻辑提取为 factory 级共享函数 `deleteSessionViaApi` / `openDeleteConfirm`（行按钮、菜单项共用）
- **原生 title 全部替换**为自绘深色提示气泡 `attachTooltip`（fixed 定位、挂按钮内部不进 body、悬停 500ms 显示——与内置 Tooltip 延迟一致；样式 token：tooltip-bg / tooltip-label，回退 label-primary / label-primary-foreground）。文案统一："删除会话：xxx"、"编辑消息"、"撤销此轮"；错误态仍临时用原生 title 显示 6 秒
- 红线遵守：不导入 primitives 的 Tooltip/MenuItemButton，视觉用 token 自绘

v38（当前）：**菜单图标 + 消除双气泡**。要点：

- "…"菜单里的"删除会话"补上垃圾桶图标（与置顶/重命名/归档的图标规格一致，15px）
- **删除行按钮不再挂任何 tooltip**：会话行整体是应用的 HoverCard 锚点（悬停整行都会出带标题/状态的卡片，内置按钮亦然），自绘气泡与之叠加就是用户截图里的"两个 tooltip"；删除入口已由菜单自解释。失败态仍临时用原生 title 6 秒
- 消息区的编辑/撤销按钮保留深色气泡（消息流没有 hover 卡片，无冲突）

v39（当前）：**菜单图标对齐 + 复刻"卡片让位"**。要点：

- 菜单项 CSS 完全对齐内置 `MenuItemButton`（Menu.module.css）：`.item` 34px 高/8px 内边距/gap 6/圆角 md；图标槽 14px、色 `--dsw-alias-menu-icon`（danger 跟 error）；danger 行 hover/focus 用 `interactive-bg-hover-danger`
- **行删除按钮恢复 tooltip**（"删除会话"，attachTooltip 挂一次）；自绘气泡样式对齐内置 Tooltip `.bubble`（13px/20px、padding 3px 7px、radius-sm、`--dsw-static-neutral-bluish-00` 字色、max-width 50vw）
- **"卡片让位"机制复刻**：内置 Tooltip 经 React Context（TooltipSuppression）把 HoverCard 置 suppressed（`!suppressed` 才渲染卡片）——插件接不进 Context，改为等效 CSS：启动时从 `document.styleSheets` 发现 HoverCard 卡片类（特征=规则含 `--dsw-hovercard-bg`），注入 `body:has(.dsh-sd-tip) <卡片类> { display:none !important }`——气泡存在期间卡片隐藏、消失即恢复，与内置"先消卡片再出提示"一致
- suppression 规则在 apply 的 effect 里安装（样式表未就绪则 1s 间隔重试至多 6 次）

v40（当前）：**用户消息操作行（复制/撤销/编辑）默认常显**。应用对"后面还有用户消息"的行设 `opacity:0`（悬停才显，仅最后一条常显），插件用一条 `div[data-clock="start"] { opacity: 1 !important }` 覆盖——`data-clock="start"` 是应用自己的标记（助手行用 `end`），不影响助手侧。

v41（当前）：**助手消息操作行也默认常显**（应用经 `[data-actions-reveal="hover"]` 控制，助手操作行标记为 `data-clock="end"`）。与 v40 的用户行覆盖一并生效。

v42（当前）：**消息行新增"删除消息"按钮**（排在编辑之后）：顺序变为 [复制] [↺撤销] [✏️编辑] [🗑删除]。语义与应用侧删除区分：

- **撤销此轮（↺）**：回滚文件 + 截断对话 + 消息文本预填底部输入框
- **删除消息（🗑）**：**只截断对话，文件完全不动**（不调 `/api/session-files-restore`、不预填输入框）；AI 已做的文件改动全部保留
- 实现：新增 `doDeleteMessage(sessionId, info)`（fork 截断 → 打开子会话 → 清继承队列 → 删原会话）与 `openDeleteMessage` 确认框（文案明确"文件不会被回滚"）；图标复用垃圾桶

v43（当前）：**三个确认弹窗文案统一**（问句 + 第二行说明的两行格式）：

| 弹窗 | 标题 | 内容 | 确认按钮 |
|---|---|---|---|
| 删除会话 | 删除会话 | 确认删除「xxx」吗？<br>会话数据将被永久删除，不可恢复。 | 删除 |
| 撤销此轮 | 撤销此轮 | 确认撤销此消息吗？<br>其后的对话与文件修改将回滚，消息内容会填入输入框。 | 撤销 |
| 删除消息 | 删除消息 | 确认删除此消息吗？<br>已修改文件将会保留，不会被删除/回滚。 | 删除 |

（描述区 `white-space: pre-line` 已支持 `\n` 换行渲染）

v44（当前）：**回滚确认框列出将被回滚的文件**。要点：

- 宿主 `turnInfo` 新增 `files` 字段：复用与 `restoreFilesBefore` 同源的 `affectedFiles(sessionId, keepSeq)`（取 seq > keepSeq 中每路径最早一条），保证"列出的文件 = 实际会被回滚的文件"
- 客户端 `openUndo` 改为**先请求轮次信息再弹窗**（原来是确认后才请求）：文案 `确认回滚到本轮对话吗？以下已修改文件将会被回滚：\n<文件清单>`；清单最多显示 8 条，超出显示"…另有 N 个文件"；无文件时显示"（没有检测到已修改的文件）"
- `.dsh-sd-desc` 加 `max-height: 40vh; overflow-y: auto`，长清单不撑破弹窗

v45（当前）：**无文件时回滚弹窗只显示问句**——"确认回滚到本轮对话吗？"（不再显示"以下已修改文件将会被回滚："与"（没有检测到已修改的文件）"）。有文件时格式不变。

v46（当前，v47/v48 已撤销）：**修复"所有对话都看不到文件列表"**。根因（两个叠加，比表面深）：

1. **fork 的 seed 事件不触发 `session/event` 监听器**——fork 经 `Session.fromRestore` 直接回放日志（`dsh-session/lib/index.js` 的 append 路径才 emit），子会话继承来的文件修改**从未被快照**。实测：某会话 54 次文件类调用全部落在 seed 范围内，零快照
2. **快照存在会话目录里**——回滚/删除原会话时快照随目录消失，而 fork 子会话是新 id，从零开始

修复（以日志为权威来源，快照退为精确补充）：

- 新增 `collectLogChanges(sessionId)`：从会话日志读全部 `tool/call`（**含 fork 继承的 seed 事件**），提取绝对路径；`affectedFiles` 改为"日志 ∪ 账本"——文件清单不再依赖快照
- 新增 `reverseApplyFromLog(sessionId, keepSeq)`：无快照时从**当前磁盘内容**按 seq 倒序反向推算——`edit` 用 old/new 字符串换回、`str_replace_editor create` 反推为删除、`insert` 移除插入串；`write`（全量覆盖）无法反推，仅告警
- `restoreFilesBefore` 无账本时整体走日志重建；有账本时快照缺失的文件也用日志补上
- 实测验证：某真实会话日志扫出 54 条修改/27 个文件，按回滚点筛选准确；edit 类 30/30 可重建

**已知限制**：`write`（全量覆盖）在无快照时无法还原（弹窗仍会列出该文件，回滚时告警）；fork 前遗留的历史文件改动若为 write 类型则不可还原。

v47/v48：曾实现「提示词注入」（`conversation.composer.dock` + 包装 `shell.submit` 注入 `<injected-instructions>` 段）。**用户明确表示不要了，已整体还原到 v46 状态**。若要重做，备份在 `plugin-backups/dsh-session-delete-v48-prompt-inject-final-20261008/`。

v49（当前）：**回滚确认弹窗新增"同时回滚已修改的文件"勾选框**（默认选中）。要点：

- 勾选框只在**有文件受影响时**显示；无文件时只显示问句（沿用 v45 行为）
- 默认选中=保持原有行为（回滚对话+文件）；取消勾选=只回滚对话、文件保持不动
- 对话框组件 `SessionDeleteDialog` 新增 `checkbox: {label, initial}` 状态支持，`onConfirm(text, checked)` 把勾选态传给回调（仅设置了 checkbox 的弹窗会收到）
- `doUndoTurn(sessionId, info, restoreFiles = true)` 增加开关：false 时跳过 `/api/session-files-restore`
- **「删除消息」按钮保持截断语义不变**（用户确认）：DSH 会话日志为只追加结构（`surfaceOp` 仅 `append`，无删除语义），技术上无法在不破坏后续上下文的前提下删除中间单条消息；`feedback/message-delete` 是删除**用户反馈**的，与消息删除无关

**当前 v49 待用户重启 DSH NEXT 验收。**

v50（当前）：**修复「删掉的对话重启后出现在未分组」**。用户反馈现象，附带一份外部分析（结论：stray 不是删历史造成的，而是「目录存在但从未登记进 workspace.sessionIds」）。按该结论落地三件事：

- **① 侧栏隐藏「未分组」分组**（纯展示，不删任何数据）：`client.js` 注入 `div:has(> [data-row-key='workspace:']) { display: none }`。依据：官方 `groupByWorkspace()` 把 stray 收进 `key=""` 的组，组头行是容器首个子节点，属性值恰好为 `workspace:`；组内会话行同属该容器，隐藏容器即连组头带会话一起隐藏。开关 `SE_HIDE_UNGROUPED`，改 false 即恢复显示。选择器按 0.2.0 与 0.1.5 的 `ProjectRowItem` 实测核对过（`data-row-key: workspace:${group.key}`）
- **② 会话登记兜底**：新增宿主端点 `POST /api/session-attach`（body `{sessionId, workspaceId?}`），走 `workspaceRegistry.get()` / `resolveByPath()` + `workspace.attachSession()`，**绝不直接写 workspace.json**。客户端 `ensureRegistered()` 在「删除当前会话前开的替代会话」与「回滚/编辑重发的 fork 子会话」之后调用：先查快照是否已记账，未记账才发请求；cwd 没有对应 workspace 时只告警不阻断（`attached:false`）
- **③ 启动后只读巡检**：`collectStrays(ctx)` 每 5 秒后跑一次，把「磁盘上有、未登记、且 origin≠subagent」的会话写进宿主日志（`console.warn`），**不删、不归档、不改登记**。本机实测 11 条（全部 0 事件空壳，与外部分析的"从未产生消息"一致）
- **删除路径加固**：`/api/session-delete` 在「会话目录存在但 rm 失败」时**中止删除并返回 500**，不再继续 ②③④ 把登记摘干净。旧行为正是"目录还在、登记没了"→ 重启后变 stray 的唯一自造路径
- 测试：`C:\Users\MX\test-attach.mjs` 用假 ctx 装载宿主侧，覆盖 cwd 有/无工作区、已登记、非法 id、非本地来源、删除不存在会话六种情形，全部符合预期

v51（当前）：**编辑重发与撤销回填附件**（用户反馈：回滚/编辑时附带的图片没有回到编辑框）。根因是 turn-info 只挑 `type:'text'` 的块，图片/文件块被整体丢弃。要点：

- **日志里的附件本来就是持久引用**：`{type:'image', attachment:{attachmentId:'sha256:…', mediaType, name, width, height}}`；文件同理。对象按内容寻址存在 `DSH_HOME/attachments/v1/{objects,file-objects}/<ab>/<sha256>`，不可变，所以能原样读回
- **新端点 `POST /api/session-attachment`**（body `{attachmentId, kind}`）：只读磁盘、仅服务本地来源、读后**重算 sha256 校验**（防损坏对象被当原文回填），返回 base64。不用宿主 `attachments` 服务是因为它只提供 image 读取且需要 `ImageAttachmentRef` 全字段
- **`turnInfo` 新增 `userAttachments`**（`blockAttachment()` 提取），编辑框 `openEditor` 异步回填 chips：图片转 `File` + `URL.createObjectURL` 缩略图，文件同样转 `File` 供重发时 `fileUpload.upload`
- **撤销此轮**：草稿 store 只持久化 `{draft, view, viewRequest}`（无附件字段），塞多余键会被下一次持久化改写掉，所以附件改走**官方粘贴通道**——`injectAttachmentsIntoComposer()` 给 `[data-composer-input]`（Lexical 根节点）派发带 `DataTransfer` 的 paste 事件，命中官方 `clipboardData.items` → `intakeFiles` 分支，与用户手动 Ctrl+V 完全同路径。composer 未挂载时轮询等待（250ms × 40）
- 边界：附件对象已被清理/摘要不符时只少该附件、不阻断编辑；单件上限 8MB（`ATTACHMENT_READ_LIMIT`）
- 测试：`test-att2.mjs`（图片轮 turn-info → 读回 169949 字节、PNG 魔数校验通过；不存在/非法 id 分别 404/400）、`test-att3.mjs`（文件附件 506 字节内容正确；图文混合轮文本与附件并存）

v52（当前）：**长会话操作卡顿**（用户反馈：窗口上下文变长后，回滚/删除对话会卡一下）。实测定位在宿主端 `turn-info`：

- **根因**：`turnInfo` 用 `readSessionEvents` 全量 `JSON.parse` 整篇日志，且内部又调 `affectedFiles` → `collectLogChanges` 再整篇解析一遍——**同一请求解析了两趟**。6.31MB 的日志解压后 50.3MB / 25236 行，单趟全解析约 230ms，合起来 ~920ms
- **拆解实测**（`perf2.mjs`/`perf3.mjs`）：读文件 1ms、zstd 解压 88ms、全量 JSON.parse 229ms；而"只切行 + 正则挑 type/seq"仅 6ms，之后只精解析 4253 条 `tool/call` 只要 9ms
- **改法**：新增 `readSessionLogText`（按文件 mtime+size 缓存的解压文本，最多留 3 个会话）、`indexSessionEvents`（切行 + 扫 `"type":"` / `"seq":` 建轻量索引，结果同样缓存）、`parseIndexedEvent`（按需精解析单行）。`turnInfo` 只解析 `turn/start` 与首条 `user/message`；`affectedFiles`/`collectLogChanges`/`reverseApplyFromLog`/`restoreFilesBefore` 全部改为接收并复用同一份索引
- **结果**：6.31MB 会话 `turn-info` 924ms → 冷 280~340ms、缓存后 **15~75ms**；`restore` 第二次 84ms → **16ms**；删除路径本就 4~6ms（不受影响）
- 边界：冷启动那次仍要付 zstd 解压（单帧 6.31MB 解压 ~88ms 已是 zstd 下限）；之后同会话操作都命中缓存。测试用副本 `DSH_HOME`（`test-perf-del.mjs`/`test-restore2.mjs`）做破坏性验证，未触碰真实会话

v53（当前）：**长会话仍慢 → 定位到客户端等待链**（用户重启后反馈"还是慢"）。v52 只优化了宿主端，实测宿主已很快（点 ↺ → 冷 225ms、文件回滚 74ms、热 turn-info 14ms），所以剩下的卡顿来自客户端**阻塞式轮询**：

- **主因**：`clearInheritedQueue` 最多 12×250ms=3s、`injectAttachmentsIntoComposer` 最多 40×250ms=10s，两者都 `await` 在 `openSession` 之后、**删原会话之前**——直接堵在用户看到"操作完成"的关键路径上
- **改法**：新增 `runDetached(label, task)`，把这两件事改成 fire-and-forget（失败只 `console.warn`，不阻断删除）。撤销/删除消息/编辑重发三条链路都改：关键路径只余 `restore → fork → openSession → delete`
- **轮询粒度**：`promptChild`/`clearInheritedQueue` 从 250ms 改 50ms（上限放宽到 400/200 次，总时长不变），避免"实际只等 10ms 却被凑成 250ms"
- **埋点**：`mark()`/`reportPerf()` 逐步计时，`console.info` 输出「撤销此轮 总耗时 Nms → 文件回滚=… | fork=… | openSession=… | 删原会话=…」；`openUndo` 额外打印"点 ↺ → 确认框"耗时。**埋点只写 console，不落盘、不上报**，定位完可整体删除
- 实测（副本 `DSH_HOME`）：turn-info 冷 225ms / 热 14ms；restore noop 12ms、真实回滚 74ms；删除 4~6ms
- 若重启后仍感觉卡：请用户操作一次，然后看 DevTools Console 里 `[dsh-session-manager]` 的耗时明细，即可确定是哪一段

v54（当前）：**"总是慢三五秒"的真正原因**（用户反馈 v53 后依旧）。v53 只处理了等待链，但没抓住两处持续性的主线程开销 + 一个不可压缩的宿主成本：

1. **CSS `:has()` 全页样式重算（最大元凶）**：`div:has(> [data-row-key='workspace:'])` 的选择器主干是**裸 `div`**——浏览器要为页面上每个 div 求 `:has()`，且 DOM 一变整棵样式树失效重算。长对话上万个节点 + 流式输出高频变动，直接被样式计算吃掉几秒。`body:has(.dsh-sd-tip)` 抑制规则同理（气泡存在期间持续生效）
   - 改法：**彻底移除两处 `:has()`**。「未分组」改为 JS 打内联 `display:none`（`hideUngroupedGroups()`，只匹配一次 `[data-row-key="workspace:"]`）；hover 卡片抑制改为气泡出现时给卡片元素打内联样式、消失时还原（`suppressHoverCard`/`restoreHoverCard`）。内联样式不参与选择器匹配
2. **MutationObserver 全量扫描**：原来每次 DOM 变动都 `querySelectorAll('div[data-clock="start"]')` 扫**整篇文档**。改为只扫 MutationRecord 的 `addedNodes` 子树、合并到 rAF、跳过自己的注入节点（防自激）
3. **`fork` 是不可压缩的宿主成本**：官方 `sessions.fork()` 要在宿主里重建"截断点之前"的全部事件再落盘。实测 188 轮 / 50MB 的会话：撤到第 5 轮复制 2.6MB、第 20 轮 6.9MB、第 40 轮 11.7MB，越往前越慢。**插件无法缩短**，所以改为给出反馈——新增 `SessionProgress`（`shell.overlay` order 900），fork 期间显示「正在回滚对话… / 正在截断对话… / 正在打开新会话…」，不再让用户面对"点了没反应"
4. 顺手：`injectAttachmentsIntoComposer` 的 250ms 轮询也降到 50ms

**结论**：1、2 是能真正提速的部分（去掉后不再有持续性卡顿）；3 是天花板——在 188 轮的长对话里往前回滚，永远会有 1~3 秒的宿主重建成本，现在至少有了明确的进度提示。

v55（当前）：**文件备份几乎为空 → 定位到「fork 不结转快照账本」**（用户反馈：文件回滚要的备份怎么在工作区/历史文件夹里看不到）。排查结论：**这是功能缺陷，不是位置问题**。

- **取证**：用户当前会话 `session-864ec35b`（AppProjects）头信息 `parentSession=session-68a968b2…`、`isSeeded:true`；它的事件时间戳从 **2026-10-07** 一直延续到今天，证明 seq 0~25235 全是 fork 继承来的历史。该会话有 **1391 次**写文件工具调用（`edit` 1226 / `write` 161），但 `history-file/manifest.jsonl` **只有 12 条**，且全部 seq ≥ 25236（= fork 之后的半小时）
- **根因**：fork 的 seed 事件经 `Session.fromRestore` 回放，**不触发 `session/event` 监听器**；而插件自己的回滚/编辑重发/删除消息都是「fork 子会话 → 删父会话」，**父会话的 history-file 随目录一起删除**。于是每操作一次就把此前攒的全部备份丢光。代码注释里写的 `/api/session-history-carry` 此前**从未实现**（只有注释，无端点、无调用）
- **改法**：① 实现 `POST /api/session-history-carry`（`{fromSessionId, toSessionId, maxSeq}`），把源账本 `seq <= maxSeq` 的条目 + 引用的 blob 合并进子会话 `history-file/`（blob 按内容哈希命名，天然去重；幂等，重复调用不重复记账）；② 客户端 fork 成功后、**删父会话之前**显式调用；③ 另挂宿主 `session/created` 钩子（跳过 `origin=subagent`），让官方「分支」按钮等任何带 `parentSession` 的种子会话也自动继承
- **实测价值**（`test-carry-value.mjs`，两份日志完全相同、只差账本）：无账本 → `来源=log 恢复=35 告警=119`（119 个文件因「`write` 覆盖，缺快照」无法还原）；**有账本 → `来源=manifest 恢复=12 告警=0`**
- **其他验证**：`test-carry.mjs`（maxSeq 过滤、幂等、全量结转、非法 id 400、非本地来源 403）、`test-hook.mjs`（fork 子会话继承 13 条并正确按 `inheritedEventCount-1` 截断、子代理/无父/父不存在三种情况均安全跳过）
- **遗留**：用户那条会话在 v55 之前已经丢失的备份**无法找回**（父目录已删）；v55 起不再发生。另外备份始终在会话目录、不写工作区，`blobs/` 是哈希名——这是设计，已在 README/INSTALL 写清

v56（当前）：**撤销后回填输入框的图片，关掉 DSH 重启后丢失**（用户反馈：只有文字保留）。根因很直接：

- 官方会话草稿 store 只持久化 `{draft, view, viewRequest}`（`dsh.conversation.<id>`，纯文本，见 `dsh-client-ui-conversation` 的 `createConversationStore`）。v51 注入附件走的是「给 `[data-composer-input]` 派发合成 paste」，只把附件放进输入框的**内存**状态 → 重启即失
- **改法**：给待发附件单开一层持久层 `dsh-session-manager.pendingAttachments.<sessionId>`，存 `{text, descs}`（`descs` 只存 `attachmentId/kind/name/mediaType`，字节仍按需从 `/api/session-attachment` 读）。输入框挂载时（`MutationObserver` 的 rAF 批次 + 启动后 0/800/2500ms 各试一次）按 id 读回字节、用**同一条 paste 通道**重新注入
- **状态判定**（`restorePendingAttachments`，实测 11/11 通过）：
  - 输入框已有 `[data-composer-chip]` → 已注入过，跳过（避免和用户手动删附件打架）
  - 本页注入过 → 5 秒宽限期内不判定；之后若 chip 与文本都空 → 视为已发出，删记录
  - 未注入过 + `payload.text !== ''` 但输入框文本为空 → 草稿已被发出/清空，删记录
  - 未注入过 + `payload.text === ''`（原消息只有图片）→ 照常注入（否则纯图片草稿会被误判成"已发出"）
- 兼容旧格式（纯数组）的读取；`clearPendingAttachments` 同时清 Set/Map，避免内存泄漏
- 测试：`C:\Users\MX\test-pending.mjs` 复刻同一套判定逻辑，覆盖 8 个场景 11 条断言

v57（当前）：**切换会话再切回来，回填的图片消失；再重启又出现**（用户反馈）。这是 v56 留下的坑：

- **根因**：v56 用 `injectedThisPage` 做「本页只注入一次」的标记。但**切换会话会重建输入框**，chip 随旧 DOM 一起销毁；标记还在，`restorePendingAttachments` 就直接跳过 → 切回来永远不补。重启后标记清空，于是又能看到一次
- **改法**：加两个识别信号，命中就重置注入标记再注入
  - `lastComposerSession`：当前输入框所属会话变了 = 会话切换（**放在待办判断之前**更新，否则切到无待办的会话会把基准卡住）
  - `injectedHost`：记录当初注入到哪个输入框元素，元素变了 = 输入框被 React 重建（同会话内的重建也能覆盖）
- **保留的行为**：同一个输入框内用户手动删掉 chip → 元素没变、标记还在 → **不会反复补回**（v56 的初衷）
- **保险丝**：`setInterval` 每 1200ms 检查一次（仅当 `pendingSessions` 非空；无待办立即返回），避免「输入框复用、没有 childList 变动」时 MutationObserver 漏触发
- 测试：`test-pending.mjs` 扩到 10 个场景 11 条断言，新增「切到 B → 切回 A 必须重新注入」「同会话元素重建」「切换后文本已清空则作废」等

v58（当前）：**回滚回填后图片翻倍**（用户反馈：原来 1~2 张，回填后 2~4 张）。v57 引入的并发缺陷：

- **根因**：注入有两个来源——① 撤销流程 `doUndoTurn` 里自己调 `injectAttachmentsIntoComposer(descs)`；② 观察器/1.2s 轮询的 `restorePendingAttachments()`。注入是异步的（要按 `attachmentId` 读回字节），两条路径都能通过"还没注入过"的检查，于是**各粘一遍**，附件数翻倍
- **改法**：收敛成**单一出口** `injectPendingFor(sessionId, host)`
  - `injectInFlight`（Set）在途锁：同一会话同时只允许一个注入在跑，第二个直接返回
  - **派发前二次确认**：读字节前后各查一次 `[data-composer-chip]`（异步窗口内可能已被别的路径注入）
  - `doUndoTurn` 不再自己派发 paste，只 `savePendingAttachments()` + `ensurePendingInjected(childId)`（等输入框挂载后走同一出口）
  - 旧函数 `injectAttachmentsIntoComposer` 删除，避免再出现第二条注入路径
- **测试**：`test-pending.mjs` 加到 14 条断言，其中 `⑪ 三路并发只注入一次`（`Promise.all` 同时调三次 → `dispatchCount === 1`）、`⑫ 注入后重复调用 → 0`
- 已知边界：**纯图片**草稿（原消息没有文字）在"已发出后又切回该会话"时会被再回填一次——因为没有文字可用来判断草稿是否已被发出；有文字的草稿不会（`payload.text !== '' && text === ''` 直接作废记录）

v59（当前）：**解决上一条遗留的纯图片边界**（用户要求）。思路是不再靠文本推断，而是找一条权威的"是否已发出"信号：

- **信号来源（读官方源码确认）**：`updatedAt = Math.max(header.createdAt, metadata.lastPromptAt)`（`dsh-api-session-controller/lib/index.js` 的 `updatedAt()`）；而 `lastPromptAt` 只在 `applySessionListMetadata()` 里被推进——条件是 `event.type === 'user/message' && event.data.source.kind === 'user'`。也就是说 **`updatedAt` 只在用户提交消息时前进**，队列增删、agent 活动都不会碰它
- **做法（哨兵）**：注入成功时把当时的 `updatedAt` 写进记录 `sentinel`；之后任何一次恢复检查，只要 `当前 updatedAt > sentinel + 250ms` 就判定"这条草稿已发出"，**删除记录而不是回填**。纯图片草稿没有文字，这是唯一可靠判据
- **实现**：`sessionUpdatedAt(sessionId)` 读 `sessions.list` 快照的 `byId[id].updatedAt`；`stampPendingSentinel()` 在 `injectPendingFor()` 派发成功后写回；`restorePendingAttachments()` 把哨兵判定放在 chip/文本判定**之前**（发出后立即生效）
- **向后兼容**：旧记录没有 `sentinel`（或注入前就重启了）→ 退回原来的文字判定，不会误清
- **测试**：`test-pending.mjs` 加到 21 条断言，新增「纯图片注入后哨兵已写入」「发出后切回 → clear」「未发出切回 → inject」「有文字未发出切回 → inject（哨兵不能误伤）」「无哨兵纯图片 → inject」

v60（当前）：**限制对齐官方**（用户质疑"为什么是 8MB、为什么限制 10 个"）。查证结论：这两个数是 v21 自定的保守值，**不是官方限制**，而且比官方更严。

- **官方实际限制**（`dsh-attachment-local` 的 `LocalAttachmentStore.Config` 默认值，本机 profile 未覆盖）：`maxImageBytes = 20MB`、`maxImagesPerMessage = 20`、`maxMessageImageBytes = 200MB`
- **改法（附件）**：`client.js` 用 `SE_IMAGE_MAX_BYTES / SE_IMAGE_MAX_COUNT / SE_IMAGE_MAX_TOTAL_BYTES` 替换原来的 10 个 / 8MB；图片按官方三项校验，非图片文件只留 200MB 防护上限（官方对文件无硬限制）。`index.js` 的 `ATTACHMENT_READ_LIMIT` 8MB → 200MB
- **改法（源文件快照）**：删除 `FILE_HISTORY_BLOB_LIMIT`，**不再按大小跳过**（原来 >8MB 直接不快照 → 大文件改了没法回滚）。为避免大文件整个读进内存，新增 `hashFileSync()` 分块（1MB）算 sha256；快照改为「先 `copyFileSync` 到临时文件 → 算摘要 → 改名」——保证 blob 内容与文件名（sha256）一致，避免"算完摘要、复制前文件又被改"的错位；异常路径清理临时文件
- **文档**：README/INSTALL 的参数表与已知限制同步（含"超大文件快照会占用等量磁盘"的新边界）
- 注意：HANDOFF 里 v19/v21/v51 段落中的 "8MB/10 个" 是**历史记录**，保留不改

v61（当前）：**回滚可撤销（B 方案）**。起因：用户问"快照是不是 git 形式"，核对后发现回滚是**破坏性**的——`seq > keepSeq` 的账本条目与只被它们引用的 blob 当场删除，回滚错了没法找回（git 有 reflog，这里没有）。

- **B 方案**：只保留**最近一次**回滚的撤销数据，覆盖"手滑点错"这个最常见场景，成本几乎为零
- **记录现场**：`restoreFilesBefore` 在改动文件**之前**，对每个将被还原的路径调用 `blobForFile()` 把**当前内容**存成 blob（文件不存在记 `null`），连同被消费的账本条目写进 `history-file/last-rollback.json`（`{version, at, keepSeq, before:[{path,blob}], consumed:[...]}`）。无快照走日志反推的路径（fork 子会话常见）也补了同样的记录
- **保留 blob**：回滚时的 GC 现在把 `keepEntries ∪ before ∪ consumed` 引用的 blob 都留下，只清真正无引用的；顺带清理 `.tmp-` 残留
- **撤销入口**：`POST /api/session-files-undo-rollback {sessionId}` 按 `before` 还原（`blob:null` → 删除文件），撤销后立即删除记录（只能撤一次）；客户端加在会话行「…」菜单「撤销上次回滚」（`sidebar.workspaces.session.menu.item` order 510），结果用自建对话框提示（新增 `hideCancel` 支持单按钮提示框）
- **语义边界**：只还原文件，**对话不回退**——回滚已 fork 截断并删掉原会话，宿主没有"取消 fork"的 API；这一点在对话框文案和文档里都写明
- **重构**：`recordToolCall` 里"复制到临时文件→算摘要→改名"的逻辑抽成 `blobForFile()`，快照与回滚记录共用
- **测试**：`test-undo-rollback.mjs` 15 条断言——回滚到 v1、现场记录含 v3、blob 保留、撤销回 v3、重复撤销 404、新建文件"回滚删除/撤销恢复"、新回滚覆盖旧记录

v62（当前）：**撤销改成聊天区折叠条，原会话延后删除**（用户要求："撤销操作后直接把撤销对话内容折叠起来，直到发起新对话彻底删除文件和对话，不用新增撤销菜单，在折叠处放撤销按钮"）。

- **A 方案**：撤销此轮不再立刻删原会话。fork 出子会话并切过去后，**原会话保留**（侧栏里用 CSS 隐藏它的行），聊天区上方出现折叠条：`已撤销第 N 轮及之后的对话，文件已回滚（可撤销）` + 「撤销」按钮
- **收尾（永久删除）**：在子会话里发出新消息时，原会话与其 `history-file` 一并删除。判据仍是 `updatedAt = max(createdAt, lastPromptAt)`——`lastPromptAt` 只在用户提交消息时推进，所以 `updatedAt > 登记时刻 at + 250ms` 即"已发出"
- **撤销**：`POST /api/session-rollback-undo {childId}` 按**原会话**的 `last-rollback.json` 还原文件 → 客户端 `openSession(originalId)` → 删除子会话 → 刷新状态（折叠条消失、原会话行重新出现）
- **状态存储**：`~/.dsh/storages/session-manager-rollback.json` = `{ [childId]: { originalId, keepSeq, turn, at } }`；新端点 `session-rollback-begin / -list / -clear / -undo`
- **客户端**：`RollbackBar`（`shell.overlay` order 950）按输入框实际位置贴在上面（500ms 量一次 + resize，不用常驻 rAF）；`refreshRollbackState()` 轮询（有待办 1.5s、否则 6s），同时负责隐藏原会话行与收尾判断。**移除了 v61 的会话菜单项**（`UndoRollbackMenuItem`），`hideCancel` 仍保留给提示框用
- **重构**：把 v61 端点里的还原逻辑抽成 `applyLastRollback(dir)`，`session-files-undo-rollback` 与 `session-rollback-undo` 共用
- **边界**：撤销前手动删掉子会话 → 轮询发现 row 不存在会清记录，原会话恢复显示；`restoreFiles=false`（不勾选回滚文件）时没有 `last-rollback.json`，撤销只回对话并给告警
- **测试**：`test-rollback-pending.mjs` 14 条断言——登记/列表/撤销（文件回到回滚前）/重复撤销 404/清理/非法 id

v63（当前）：**撤销提示的 UI 改成计划列表那种行**（用户截图反馈：浮在输入框上方的白色卡片既遮挡聊天内容、观感也不符，要求"改成计划列表那种形式"）。

- **问题**：v62 用 `shell.overlay` + `position: fixed`，按 `[data-composer-input]` 的矩形往上偏移 42px——而 DSH 的输入框是浮在聊天区上的，往上挪必然盖住最后一行消息
- **改法**：不再用浮层，改为**注入输入框卡片顶部的一行**（`[data-composer-card]` 的 firstElementChild），占据卡片内的正常流位置
- **样式对齐官方计划/工具行**（参考 `dsh-client-ui-tool` 的 `ToolRow`：`o3BgMG_row` 的 16px 图标 + 标题 + `.sep` 圆点 + `.summary` 次要文本）：无底色、无阴影、无圆角，底部一条 `--dsw-alias-border-l2` 分隔线；标题用 `label-primary`，说明用 `label-tertiary`，右侧「撤销」用 `--dsw-alias-link` 文字按钮（hover 下划线）
- **图标**：自绘勾选清单 SVG（`SE_CHECKLIST_SVG`），对齐官方 `IconChecklistOutlineRegular` 的观感
- **重挂**：React 重渲染会抹掉注入节点，由 `scan()` 的 rAF 批次调用 `syncRollbackRow()` 补挂；结构只建一次，之后只更新标题文本
- 移除了 v62 的 `RollbackBar` 组件、`shell.overlay` 注册与 `rollbackListeners`（不再需要 React 订阅）
- 端点与状态存储不变（v62 的 `session-rollback-*`）

v64：**这一行的左右留白太靠边**（用户截图反馈："两边的按钮、内容太靠边"）。原来只给了 `padding: 0 2px 6px`。

- 从官方 `dsh-client-ui-conversation` 的 CSS 里读出 compose 卡片真实几何（类名前缀 `uV2eYG_`）：
  - `.uV2eYG_card`：`padding-top:8px; gap:12px;`，**无左右内边距**，子元素各自带留白
  - `.uV2eYG_input`：`padding: 4px 8px 0 14px` → 正文左边界 **14px**
  - `.uV2eYG_row`（底部 +／权限／发送）：`padding: 2px 8px 6px` → 左右 8px
- 改法：`padding: 0 12px 9px 14px` —— 左边 14px 与正文对齐，右边 12px 加按钮自身 2px 内边距 = 文字距边 14px，左右视觉对称
- 分隔线改为 `::after` 绝对定位（`left:14px; right:12px`），不再用 `border-bottom` 贴到卡片两侧边
- 去掉 `margin-bottom: 6px`：卡片本身有 `gap: 12px`，再叠 margin 会过大；改为交给 gap
- 补 `flex: none`，避免卡片变高时这一行被压缩
- **坑**：这个 CSS 在 `client.js` 里是模板字符串，注释里写反引号（\`）会截断字符串导致 `SyntaxError`，注释中不要用反引号

v65：**回滚等待提示改用内置组件**（用户反馈："那个转圈动画效果不好，改成 dsh 内置的组件提示"）。

- **调研结论**：客户端插件拿不到 `Toast`/`TextShimmer`（不能 import Harness 包），也没有 toast 服务（`cordis_inspect_list` 的 client Service 目录里只有 layout/locale/sessions/slots/theme/timer/uiWorkspace/workspaces）。**唯一可用的内置提示是输入框的 `InputActions.notify(level, text)`**——它渲染官方 notice 条（`InputBar` 里 `notice?.level === 'info'` 的节点，自带圆角底色、`margin-bottom:6px`、12px 字号）
- **桥接**：注册 `conversation.input.overlay`（scope: session 的列表插槽，standardProps 含 `inputActions` / `sessionId`）一个返回 `null` 的组件 `SessionProgressBridge`，把当前会话的 `notify` 写到**模块级** `seNotice`。注意必须用模块级对象——第一版在闭包里又声明了一个同名 `const`，遮蔽后桥接写不进去，等于没生效
- **改法**：`seSetProgress(text)` 在桥接可用时调 `notify('info', text)`，自绘浮层只在桥接不可用时兜底（并去掉了 spinner 动画与 `@keyframes`）
- **清除**：info 级 notice **没有主动清除 API**（`notices` store 只在 `notify` / 状态机 `notice` 效果里被 set，全程没有 set(null)）。利用两点规避：① notice 是**按会话**的，回滚成功后切到子会话，原会话的提示条自然不可见；② 失败路径改发 `error` 级（error 级官方走 toast、不渲染常驻条，同时把残留 info 条替换掉）；③ 从折叠条撤销回到原会话时，用 `notifyWhenReady(originalId, '已撤销回滚…')` 等桥接切过去再改写文案，避免残留"正在…"
- 兼容：桥接不可用（`inputActions` 没传或输入框未挂载）时自动回退到自绘卡片，功能不丢

v66：**侧栏批量删除**（用户要求："做侧栏批量删除会话功能吧"）。

- **入口**：`sidebar.footer.action`（设置项旁边的 list 插槽）。一个图标按钮两态切换：空闲＝清单图标（"批量删除会话"），激活＝`全选 / 删除 N / ×`
- **为什么不用 `sidebar.workspaces.session.row.leading`**：该插槽只在 `!row.archived && !row.blank && showStatus === false` 时渲染（有活跃状态时那一格让给状态点），复选框会时隐时现。改为**把复选框 DOM 注入同一个 16px 行首格**（`row.firstElementChild`，始终存在），并用不透明底色盖住原状态点
- **点行选择**：`document` 的 capture 阶段 click 监听匹配 `[data-row-key^="session:"]`，`preventDefault` + `stopPropagation` 后切换选中——多选模式下点行不会打开会话。注入的复选框自身 `pointer-events: none`，保证只有一条切换路径
- **状态**：模块级 `seBatch = { active, selected: Set }` + `seBatchListeners`，**只在内存**（不持久化），避免重启后残留"幽灵选择"；退出激活态时 `seSetBatch` 会清空选中
- **重挂**：React 重渲染会抹掉注入节点，所以 `syncBatchRows()` 同时挂在 mutation 的 rAF 批次（仅激活时）与状态监听上；observer 里跳过 `.dsh-sd-row-check` 的新增以免自激
- **删除**：逐个复用已验证的 `/api/session-delete`（含"删目录失败则中止、不制造 stray"的保护）。**某项失败不中断**其余，结束时若失败会弹汇总框，列出成功数与最多 5 条原因
- **进度/收尾**：`seSetProgress('正在删除 i/n…')` 走内置 notice（v65）；结束后用 `seNoticeTransient`（error 级 → 一次性 Toast）顺带替换掉残留的 info 常驻条——这是目前唯一能"清除"提示条的手段
- **Esc**：退出多选；但插件自己的对话框打开时（`seDialog !== null`）不响应，交给对话框
- **测试**：`test/client-smoke.test.mjs` —— 用 Node `vm` + `window`/`document`/React 桩加载 `client.js`，断言顶层与工厂函数无异常、返回 `apply`/`inject`、批量删除的注册代码在位、未使用原生 `confirm/alert`

v67：**批量删除入口挪到「工作区」标题行**（用户要求："把批量多选按钮挪到上面图里右边的位置，跟搜索排序添加工作区并排"）。

- **为什么用 DOM 注入而不是插槽**：那一行（左边「工作区」、右边搜索/视图选项/添加工作区）**没有 list 插槽**。`sidebar.workspaces` 是 `single` 且已被应用的浏览器占用，`sidebar.workspaces.session.row.leading` 是每行的。所以注入到 `[class*="_headerActions"]`（官方右侧图标组）
- **从 CSS 读到两条官方约束**：`_headerActions` 有 `max-width:60px; overflow:hidden`（正好放两个 16px 图标按钮），图标是 **16×16**、`gap:4px`。所以注入时用内联样式把 `maxWidth` 放开，按钮尺寸对齐 16×16
- **多选模式**：这一行换成 `全选 / 删除 N / ×`，同时用内联 `display:none` 把官方三个控件与搜索位临时隐藏（退出时按原样恢复）——36px 高的行放不下更多东西。与邮件类应用"多选时工具栏换一套"的做法一致
- **容器查找**：`[class*="_headerActions"]` 子串匹配（class 带构建哈希）；兜底 `[class*="_sectionHeader"]`，但**仅在含 `[class*="_searchSlot"]`（宽态）时**使用，避免侧栏收成 rail 时把按钮塞进窄栏
- **重挂**：React 重渲染会抹掉注入节点，所以在 mutation 的 rAF 批次里补挂（每批一次 `querySelector`），另加 1.5s 低频兜底；清理时移除节点并把动过的 `display` 全部还原
- v66 的 `sidebar.footer.action` 注册与 `SidebarBatchAction` React 组件**已移除**（侧栏底部恢复应用原样）
- **测试**：`test/client-smoke.test.mjs` 改为断言 `syncBatchHeader` 与 `_headerActions` 选择器在位，不再断言旧的底部注册

v68：**批量工具栏改图标 + 批量置顶**（用户带图反馈："「工作区」三个字位置变了"，以及"把全选、删除按钮改成图标，中间再插个置顶/取消置顶图标"）。

- **「工作区」右移的 bug**：v67 用 `display:none` 隐藏搜索位，而那个位置带 `flex:1; margin-left:auto`——它才是把标题顶到左边的撑杆，删掉标题就右移了。改为只做视觉隐藏（`visibility:hidden` + `pointer-events:none`），仍占 flex 空间；清理时两个属性一起还原
- **图标化**：四个控件统一成 16×16 图标按钮，对齐官方 `_iconButton`（`width:16px;height:16px`、`var(--dsw-radius-xs)`）；提示里带数量（如「删除选中的 3 个会话」）。删除用 `--dsw-alias-state-error-primary` 着色以示破坏性；禁用态 `opacity:.35`
- **顺序**：全选 → 置顶/取消置顶 → 删除 → 取消
- **批量置顶**：`workspaces` 客户端服务其实有 `pinSession(sessionId)` / `unpinSession(sessionId)`，只是 Inspect 的服务目录没列全；已在 `dsh-api-workspace-controller/lib/client.js` 里核对（`class WorkspaceController ... super(ctx, "workspaces")`）。每次调用返回完整的 `pinnedSessionIds`
- **置顶顺序**：宿主是"最近置顶的排在前面"，所以按选中顺序 A、B、C 逐个置顶会变成 C、B、A。循环改为**反序**执行，视觉顺序保持不变
- **置顶状态**：读 `workspaces.list.getSnapshot().pinnedSessionIds`（与侧栏浏览器同源）。选中的全部已置顶时，图标翻成"取消置顶"，动作为取消
- 进度与收尾复用内置 notice 路径（`seSetProgress` → `seNoticeTransient`），与批量删除一致

v69：**工具栏按钮对齐内置头部图标**（用户反馈："按钮的hover状态和间距都没有，要对齐内置那几个按钮，置顶按钮要复用列表里的"）。

- 从 `WorkspaceBrowser` 的 CSS 读到真实规格：头部图标是 **28×28** 点击区（`radius: --dsw-radius-sm`）、内部 **16px** 图标、`color: --dsw-alias-label-secondary`、`:hover { background: --dsw-alias-interactive-bg-hover }`；`focus-visible` 用 `--dsw-focus-ring-*` 且 `outline-offset: -2px`；行自身的 `gap` 是 **4px**
- 我们之前是 16×16 且 hover 只变色，所以显得又挤又平。现在尺寸/圆角/图标大小/hover 背景/focus ring 全部一致，容器保持 4px 间距（与相邻按钮的间距节奏相同）
- **置顶图形**：不再是自绘图钉，直接用 `dsh-client-ui-primitives` 里 `IconPinFillRegular` 的原始路径（也就是会话列表 `PinnedIndicator` 用的同一个图形），路径数据逐字照抄。置顶/取消置顶两态共用同一个图形，动作与数量放在 tooltip 里
- 删除按钮保留 `--dsw-alias-state-error-primary` 作为常态色，以示破坏性

v70：**置顶图标两态**（用户带图反馈："置顶和未置顶的图标不对"）。

- v69 两态用了同一个实心图钉，所以按钮看不出选中项当前是否已置顶，只有 tooltip 不同——这是我理解「复用列表里的」时理解偏了
- 官方约定是从 `PinSessionMenuItem`（以及行内 hover 置顶按钮）读到的：**`pinned ? IconPinFillRegular : IconPinOutlineRegular`**，即图标表示**当前状态**，动作交给文案/tooltip
- 据此修正：全部选中项已置顶时渲染 `SE_PIN_FILL_SVG`，否则渲染 `SE_PIN_OUTLINE_SVG`（两套路径均逐字照抄 `IconPinFill` / `IconPinOutline`，与列表像素级一致）；tooltip 仍是「置顶（N 个）」/「取消置顶（N 个）」
- 部分已置顶时显示空心图钉、点击把其余补上置顶——与会话菜单的单条规则一致

v71（当前）：**「重启 DSH 后出现两个一样的会话」**（用户反馈："现在回滚对话会开新的会话，直接fork出来，关闭重启dsh会出现两个一样的会话"）。

- **根因**：`finalizeSettledRollbacks` 把「快照里查不到子会话」当成「用户手动删掉了」，于是清掉待确认记录。而启动早期客户端的会话列表还是空的（`byId` = {}），第一轮轮询就把一条完全有效的记录抹掉了。记录没了，原会话就不再被隐藏，侧栏里两份都露出来
- **修法——判活移到宿主**：`/api/session-rollback-list` 改为用**磁盘**判断（`findSessionDir`）子会话与原会话是否还在，只剔除真的不存在的条目，并把裁剪后的 map 落盘。客户端不再依据空快照做决定
- **客户端**：`byId` 里查不到现在一律视为「还没加载完」，记录保留（`survivors.push`），所以原会话会一直隐藏，直到用户发出新消息或撤销回滚
- **测试**：`test/rollback-pending.test.mjs` 扩到 18 条断言——删掉子会话目录后列表自动剔除并改写状态文件；删掉原会话目录同样剔除


**工作方式（用户指定）**：以后每次插件更新，用户都会**重启 DSH NEXT 验收**——改完必须提醒重启；v18/v19 用户明确授权由 agent 代为重启。

**不要自行提交（用户 2026-11-29 明确要求）**：改动一律留在工作区，等用户明确说「提交」时，再把这一批改动**合并成一个** commit 提交；中间不要产生零碎提交，也不要擅自 push。

---

## 二、环境

| 项 | 值 |
|---|---|
| DSH_HOME | `C:\Users\MX\.dsh` |
| DSH_PROFILE | `desktop` |
| DSH_PROFILE_DIR | `C:\Users\MX\.dsh\profiles\desktop` |
| 应用 | `C:\Users\MX\AppData\Local\Programs\DSH NEXT\DSH NEXT.exe` |
| 全局 dsh（CLI，用于 `--dump-config`） | `C:\Users\MX\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh`（0.1.5-rc.2） |
| 应用内置 dsh | 0.2.0-rc.2（在 asar 内，磁盘读不到） |

**重要**：应用与全局 dsh 版本不同。插件运行在**应用内置的 0.2.0-rc.2** 上；查 API 契约要用 `cordis_inspect_query`（查活实例），不要读全局包源码当作准。

---

## 三、交付物

### 插件源码
`C:\Users\MX\dsh-session-manager\`（工作区内，符合规范要求）

| 文件 | 作用 |
|---|---|
| `package.json` | 声明 `dsh.bundle.patch` + `dsh.client`（platform: web, immediately: true） |
| `cordis.patch.yml` | insert 一行 `dsh-session-manager` |
| `index.js` | **宿主侧**：`POST /api/session-delete`，删文件 + 走服务清登记 |
| `client.js` | **客户端**：删除按钮（插槽）+ 自建确认对话框（插槽） |
| `icon.svg` | 插件图标（垃圾桶） |
| `locale/{en,zh}.json` | 插件显示名/描述 |

### profile 集成
`C:\Users\MX\.dsh\profiles\desktop\package.json`：
```json
"dependencies": {
  "dsh-model-manager": "link:C:/Users/MX/.dsh/plugin/dsh-model-manager",
  "dsh-session-manager": "link:C:/Users/MX/dsh-session-manager"
},
"dsh": { "profile": { "bundles": [
  "@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app",
  "dsh-model-manager", "dsh-session-manager"
]}}
```
`node_modules/dsh-session-manager` 是指向源码目录的 **junction**，所以改源码后重启即生效，无需重装。

### 历史版本备份
`C:\Users\MX\.dsh\plugin-backups\` 下有 v1–v13 全部快照（每个是完整可回滚的一套文件）。

### 旧插件（已弃用）
`C:\Users\MX\.dsh\plugin\dsh-session-enhance`（v1 时代的 DOM 注入方案，已被 v13 取代，未删除）

---

## 四、架构（v13）

### 客户端两个插槽贡献

**① `sidebar.workspaces.session.row.action`** — 删除按钮
- 插槽 owner props 直接给 `sessionId` 和 `displayTitle`（**关键：id 是现成的，不需要靠标题猜**）
- 与内置的归档（order 100）、置顶（order 200）并排，order 300
- 样式规格抄内置 iconButton：16×16、`--dsw-alias-label-tertiary`、hover 转 `--dsw-alias-label-primary`、删除按钮 hover 转 error 色

**② `shell.overlay`** — 自建确认对话框
- `shell.overlay` 是"frame-wide floating layer, above every column"（插槽目录原文），适合放遮罩层
- 遮罩 `fixed inset-0`，居中卡片，配色全用 `--dsw-alias-*` token
- 实现的行为：Esc 关闭、点遮罩关闭、打开时聚焦对话框、关闭后焦点归还触发元素
- `role="dialog"` + `aria-modal="true"`
- 两个插槽条目各自渲染，用**模块级状态**（`seDialog` + 订阅者 Set）传递"要确认哪个会话"

### 宿主侧删除流程（顺序关键）

```
POST /api/session-delete  { sessionId }
  ① 删会话目录（含全部格式代次）
  ② settleViaRegistry：
      · registry.unarchiveSession(sessionId)  → 清归档集合
      · entity.detachSession(sessionId)       → 清工作区成员
  ③ ctx.emit("api-session/removed", sessionId)   ← v14 新增，关键
  ④ dropFromWorkspaceRegistry（兜底直接改 workspace.json）
  ⑤ dropProjection（删 storages/session_projcache/sessions/<id>.json）
```

**① 必须在 ② 之前**：`detachSession` 内部按 `sessionPath(id) === record.path` 过滤成员；文件还在时路径仍匹配，等于没改动、不会推送快照。先删文件，该 id 才失效并被剔除，那次变更才是真实的。

**③ 为什么必须有**：客户端的会话列表（`sessions.list` store）只在连接建立时全量拉取一次（`handleConnected` → `refreshList`），此后**只**靠 `api-session/added|removed` 事件增删行。应用内部处置会话对象时走 `session/disposed → ctx.emit("api-session/removed")`；插件直接删文件不触发任何宿主事件，客户端基线里那行就永远留着，直到重启重拉。v14 由插件补发同一事件（api-remotes 在转发白名单里，参数为字符串 id 即可），客户端 `handleSessionRemoved` 同步摘行，侧栏所有视图（含归档过滤、搜索）立即更新。对未知 id 发此事件是安全的（客户端按"摘除不存在的行"处理）。

---

## 五、踩过的坑（**下一个 agent 务必先读**）

### 坑 1：原生弹窗会卡死输入框 ⚠️ 最重要

**现象**：删除后输入框无法输入，界面正常但打字没反应，必须重启应用。

**根因**：插件用了 `window.confirm()` / `window.alert()`。原生模态在 Electron 渲染进程里留下阻塞状态。

**解决**：换成自建对话框（`shell.overlay`），彻底不用原生弹窗。

**证据**：用户实测「输入框没有问题了，果然跟弹窗有关系」。

**推论**：**在这个环境里不要在插件中使用任何 `window.confirm/alert/prompt`。**

### 坑 2：直接改 workspace.json 不会刷新界面

**现象**：删除后归档列表里那一行还在，重启才消失。

**根因**：客户端侧栏是**响应式**的——宿主工作区状态变化会推送新快照。但直接写 `workspace.json` 属于文件层写入，宿主不经过自己的状态机，**不会推送**。

**解决**：通过宿主 `workspaceRegistry` 服务做真实变更（`unarchiveSession` / `detachSession`），触发快照推送。

### 坑 3：会话日志文件名有版本段

**现象**：插件按 `session.jsonl.zstd` 找文件，大量会话找不到。

**实际格式**：`session.jsonl.zstd`（v0）、`session.v3.jsonl.zstd`、`session.v4.jsonl.zstd`——同目录可并存多代。

**解决**：用正则 `^session(?:\.v(\d+))?\.jsonl\.zstd$` 匹配，取版本号最大者。

### 坑 4：按标题匹配会导致误删

**现象**：删除时删错了对象。

**根因**：标题会变（LLM 自动生成）、会重复（实测两个会话都叫「你好」）、占位行（「新会话」）根本没有对应文件。

**解决**：改用插槽 props 里的 `sessionId` 精确定位。

### 坑 5：DSH 没有删除会话的 API

确认过：会话控制器只有 `list/search/create/selectModel/modelCatalog/rename/fork/prompt/cancel/page/follow`；工作区服务只有 `archiveSession/unarchiveSession`。**任何"删除"都必须直接删文件**。

### 坑 6：插件 HTTP 路由需要浏览器上下文

`/api/*` 路由从外部（PowerShell/curl）访问会 403「Browser access is disabled」——这不是 bug，是从页面内调用才有效。用无头浏览器测试时**必须带 token**，否则所有 `/api` 都 403（我为此误判过一次）。

### 坑 7：归档本身不能替代删除

归档只是把会话移出侧栏（加进 `archivedSessionIds`），**文件一个字节都不删**。这也是用户最初要做删除插件的原因。

### 坑 8：写文件时容易打进乱码 token

我在用 `write` 工具写这个插件时多次打进 `cosm`、`ijs`、`目标 وك`、`perpetual` 之类的杂串。**每次写完必须 `node --check` 验证**，并用脚本扫描可疑串。文件编码本身没问题（UTF-8，无 U+FFFD），是生成时的杂串。

### 坑 9：客户端会话列表只在重连时全量拉取，平时只认 added/removed 事件 ⚠️ v14 根因

**现象**：删除后侧栏（未分组/归档视图）仍留着那一行，重启 DSH 才消失。

**根因**：客户端 `sessions.list` store（`dsh-api-session-controller` 客户端）只在 `handleConnected`（重连）时 `refreshList()` 全量拉取；运行期间行的增删**只**由 `api-session/added|removed` 转发事件驱动。应用自己的删除路径是 `session/disposed → emit("api-session/removed")`——但我们绕开状态机直接删文件，宿主没有任何事件发出，客户端基线永远不更新。`unarchiveSession`/`detachSession` 的推送只更新归档集合与工作区成员快照（`useWorkspaces`），**不触及会话列表 store**；被 detach 的会话因"不属于任何工作区"掉进未分组桶，于是幽灵出现在"未分组（归档视图）"里。

**解决**：v14 删完文件后由插件 `ctx.emit("api-session/removed", sessionId)` 补发（api-remotes 白名单转发 → 客户端 `handleSessionRemoved` 同步摘行）。

**附带发现**：
- `dropProjection` 一直清的是不存在的 `session_projcache.json`；实际布局是**目录** `storages/session_projcache/sessions/<sessionId>.json`。v14 已改对。
- 客户端 `sessions` 服务（服务名 `"sessions"`，`rootCtx.reflect.provide("sessions", ...)`）有公开的 `refresh()`（重拉基线），HANDOFF 旧结论"客户端没有刷新列表的公开入口"不准确——但 v14 不用它：对仍活着的宿主会话，重拉反而可能把幽灵行带回来；emit removed 事件才是与应用自身一致的通道。
- 宿主 `SessionStore` 无公开移除 API（`detachEntered` 是模块私有），live 会话无法由插件强制处置。


---

## 六、关键 API 契约（已核实）

### 客户端服务（`cordis_inspect_query` platform=client）

```
workspaces.archiveSession(sessionId, { stopActivity? })
workspaces.unarchiveSession(sessionId)
workspaces.insertSessionBefore(workspaceId, sessionId, beforeSessionId?)
uiWorkspace.openSession(target) / openWorkspace(workspaceId) / startSession(workspaceId?)
layout.selectPanel(panelId | null)
```

### 宿主服务
```
workspaceRegistry.list() : Workspace[]        // entity.sessionIds / detachSession()
workspaceRegistry.unarchiveSession(sessionId: SessionId)
```
契约原文（`unarchiveSession`）：
> "Unarchiving runs no session-existence check because removing an id cannot
>  introduce a new unknown one, so an entry whose session is gone still resolves."

**这条很关键**：即使会话文件已删，`unarchiveSession` 也能安全清掉归档登记。

### 插槽（`sidebar.workspaces.session.row.action`）
```
registration: { id, order?, label? }
ownerProps:   { sessionId: SessionId, displayTitle: string }
standardProps: useResource / useWorkspaces / usePanelInfo / useSessions / ...
```

### v19/v20 新增契约
```
// 客户端插槽
（v19 曾用 conversation.chat.turnTail，v20 改 DOM 注入，已移除——该位置无插槽可用）
DOM 注入锚点：用户消息操作行 = div[data-clock="start"]（全界面唯一）；
外层 [data-chat-flow-kind="user"][data-chat-turn] 提供轮号；按钮类
.dsh-sd-mactions / .dsh-sd-maction（规格克隆内建 .action）
shell.overlay                对话框 state 新增 editor: {initial, placeholder}，
                             onConfirm 在编辑模式收到当前文本

// 客户端服务
sessions.fork({sessionId, atSeq, increaseTitle?, onCreated?}) → Promise<childId>
sessions.create({workspaceId}) → 新会话
sessions.binding(id)?.session.prompt([{type:'text',text}], 'queue')
uiWorkspace.openSession(childId)
workspaces.list.getSnapshot().items  // items[].sessionIds 找所属工作区

// 宿主端点（本插件）
POST /api/session-files-restore {sessionId, keepSeq}
POST /api/session-turn-info     {sessionId, turn} → {userSeq, userText, beforeSeq}

// 会话事件（宿主 ctx.on('session/event', (session, event) => …)）
tool/call:  event.data = {turn, step, callId, name, arguments}   // arguments 是 JSON 字符串！
            在工具执行前发布——此刻快照才是"改前"状态
user/message: 事件**不带**轮次字段，轮次由 turn/start {turn} 界定；
              data.content[].text 拼接为正文，data.source.kind==='user' 过滤
会话日志:  多帧 zstd（魔数 28 B5 2F FD 切帧逐帧解压），zstdDecompressSync 只解第一帧
```

---

## 七、验证状态与已知风险

**已验证**（用户实测确认，v13 及以前）：

1. ✅ 删除已归档会话 → 侧栏与归档列表自动刷新，无需重启
2. ✅ 删除未归档会话（v13 放开）→ 正常
3. ✅ **删除当前正在浏览的会话** → 正常（这是长期无法在隔离环境复现的路径，用户已实测通过）
4. ✅ **输入框不再被卡死**（自建对话框替代原生弹窗后彻底解决）

**v17 待验收**（locale + package.json 文案，重启 DSH NEXT 生效）：

- ⏳ 插件列表里显示名为「会话管理」（英文界面 Session Manager），描述为现状文案

**v16 已验证**（用户实测「没有问题」，v15 无遮罩观感同时确认）：

- ✅ 删除后侧栏（含未分组桶与归档过滤视图）立即消失该行，无需重启

**剩余注意点**：

1. **对话框视觉未逐像素对照**：配色全用 `--dsw-alias-*` token，深浅色主题都自适应，但没和宿主 Modal 逐像素比对过。如需微调，参考宿主实现：`dsh-client-ui-workspace/lib/client.js` 中 `deleteTarget` 那个 Modal（约 2529 行）的 props 形态。
2. **不要引入原生弹窗**：任何 `window.confirm/alert/prompt` 都会重现输入框卡死。
3. **不要试图改 DSH 状态机**：客户端服务目录里没有可用来刷新列表的公开入口（`refreshSnapshot` 是控制器内部方法，服务代理上拿不到）。列表刷新只能靠"走宿主服务产生真实注册表变更"这条正规通道。

---

## 八、安装与验证方法

### 安装/更新
```powershell
# 源码目录是 junction 目标，改完重启应用即生效
# 若需重新安装 bundle：
plugin_manager(action: "install_bundle", target: "C:\Users\MX\dsh-session-manager")
```

### 检查是否生效（无需审批）
```
cordis_inspect_query(platform=client, provider=Slots,
  method=listSubTree, input={root: "sidebar.workspaces.session.row.action"})
→ occupants 里应出现 id: "session-delete", order: 300
```

### 语法校验
```powershell
node --check C:\Users\MX\dsh-session-manager\client.js
node --check C:\Users\MX\dsh-session-manager\index.js
```

### 隔离测试环境搭法（供复现）
```powershell
$test='C:\Users\MX\.dsh-test'
# 1. 建 profile：缓存包引用 @deepseek-ai/dsh-base + dsh-web-app + dsh-session-manager
# 2. node_modules 里建 junction 指向 C:\Users\MX\dsh-session-manager
# 3. 复制真实 sessions / storages / .credentials.yaml
# 4. 启动：
$env:DSH_HOME=$test
$env:NODE_PATH='C:\Users\MX\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\node_modules'
node 'C:\Users\MX\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\lib\bin.js' --profile test --port 0 --no-open
```
**注意**：无头浏览器必须用返回的 `?token=` URL，否则所有 `/api` 403。

### 造测试会话（zstd 多帧格式）
头必须**单独压缩成一帧**，否则报 `first frame is not exactly one header line`：
```js
Buffer.concat([
  zstdCompressSync(JSON.stringify(header) + '\n'),   // 头单独一帧
  zstdCompressSync(events.join('\n') + '\n'),        // 事件另起帧
])
```
头字段：`{type:'session', version:4, id, createdAt, cwd, isSeeded:false, delegationDepth:0, agentPreset:'standard'}`

---

## 九、规范约束（来自 cordis-plugin-development 技能）

- ✅ 用官方插槽贡献 UI（`ctx.slots.inject` + `register`）
- ✅ 资源用 `ctx.effect` 注册并清理
- ✅ 只用 `--dsw-alias-*` 主题 token（字面色仅用于插画）
- ✅ 可选服务用 `inject` / `ctx.inject` 声明
- ❌ 不向 `document.body` 追加节点
- ❌ 不导入 Harness 客户端包（如 `@deepseek-ai/dsh-client-ui-primitives`）——要抄就抄 markup/CSS/行为
- ❌ 不读取其他插件的 DOM / 样式
- 安装优先用 `plugin_manager`，不手写 profile（除非用户明确要求）

---

## 十、下一步建议

**当前唯一待办**：无（v46 已生效；提示词注入功能按用户要求撤销）。

若后续要扩展，可行的方向：

1. **文件版本历史浏览器**：列出某文件的所有快照版本（时间、来源轮次、内容预览），支持手动挑版恢复——数据都在 history-file/ 里，缺的只是界面。
2. **文案本地化**：插件界面文案目前硬编码中文。宿主用 `ctx.locale` 服务（`bind(ns)`），插件可注册自己的词条以跟随界面语言。
3. **终端命令的文件跟踪**：bash/pwsh 造成的修改目前无法回滚；如需覆盖，可考虑回合级工作目录快照（成本较高，需权衡）。
4. **批量删除**：插槽目前是每个会话行独立按钮；如需多选删除，需要在 `shell.overlay` 里做一个带列表的对话框。

**已知的残余边界**（v14 之后仍存在，属应用设计而非插件缺陷）：

- 若被删会话在宿主内存中仍是 live（本次运行期间被激活过 agent），行会被事件即时摘掉，但**重连后的全量基线拉取**可能把它带回来（宿主 corpus 对 live 会话无条件收录）——表现为极罕见场景下"重连后幽灵复现"，重启即清。宿主 `SessionStore` 无公开移除 API，插件无法强制处置 live 会话。

**红线（改动时务必遵守）**：

- 不要引入任何原生弹窗（`window.confirm/alert/prompt`）——会重现输入框卡死
- 不要试图改 DSH 状态机或从客户端服务强行刷新列表——只能靠宿主服务产生真实变更
- 不要导入 Harness 客户端包；要抄就抄 markup/CSS/行为
- 删文件的顺序不能变：**先删文件，再走 registry 服务收尾**（顺序反了 detach 不生效、不推送）