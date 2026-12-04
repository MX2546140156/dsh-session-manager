// dsh-session-manager — client 侧入口（浏览器端模块）。
//
// 三个功能面：
//   ① `sidebar.workspaces.session.row.action` — 会话行悬停操作区的「删除」按钮。
//   ② `shell.overlay` — 自建确认对话框（支持文本编辑）。
//   ③ 用户消息操作行的「编辑」「回滚」按钮（v19 为轮尾插槽，v20 改挂到
//      每条用户消息下、与内置「复制」并排——应用在该位置没有提供插槽，
//      MessageIconActions 的 extraActions 只接到了助手回合尾部）。
//
// 应用没有提供弹窗 API，原生 window.confirm 会卡死输入框（实测），所以对话框
// 按宿主 Modal 的形态自建：透明命中层 + 居中卡片、主题 token 取色、
// Esc 与点对话框外关闭、焦点进出。
//
// ③ 的挂载方式（v20）：DOM 注入，锚点是稳定 data 属性——用户消息操作行是
// 全界面唯一的 [data-clock="start"]（内建操作行的 time 元素分 start/end，
// start 仅用户消息使用），轮号取自外层 [data-chat-turn]，并要求
// [data-chat-flow-kind="user"]（排除 steering 注入消息）。按钮样式按内建
// .action 的规格克隆（28px 方形、15px 图标、hover 用 interactive-bg-hover）。
// React 重渲染会抹掉注入节点，MutationObserver 检测到后自动补挂。
//
// 编辑重发 / 回滚的实现（全部走应用正规通道，不改状态机）：
//   会话截断 = sessions.fork({atSeq}) 造前缀子会话（应用自己的分支机制）
//   文件回滚 = POST /api/session-files-restore（宿主按快照恢复）
//   编辑重发 = 恢复文件到该轮之前 + fork 截到该轮前 + openSession + prompt 重发
//   撤销此轮 = 恢复文件到该轮之前 + fork 截到该轮前 + openSession（不重发）
//   首轮     = 没有前缀可保留 → 恢复全部文件 + sessions.create 开新会话
//   收尾     = 删除原会话（复用已验证的 /api/session-delete）
//
// 会话 id 一律取自 sessions 服务的 mainView 保留标记，不按标题匹配。
//
// 规范约束：不读取其他插件 DOM、样式只用 --dsw-alias-* token；
// ③ 注入的是应用自身渲染的操作行（无插槽可用，用户明确指定此位置）。

// 复用原插件的垃圾桶图标
const SE_TRASH_SVG = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9L12 4M6.5 6.8v4.4M9.5 6.8v4.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`

const SE_ICON_FAIL = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
</svg>`

// v66：批量选择（清单 + 勾）
const SE_BATCH_SVG = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<path d="M6 4.2h7M6 8h7M6 11.8h7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
<path d="M2.1 3.9l.85.85 1.55-1.7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M2.1 7.7l.85.85 1.55-1.7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="3.3" cy="11.8" r="1.05" fill="currentColor"/>
</svg>`

// v66：行首复选框里的勾
const SE_CHECK_MARK_SVG = `<svg viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<path d="M2.2 6.3l2.4 2.4 5.1-5.4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`

// v68：批量工具栏图标（16×16，与官方 headerActions 里的 iconButton 同尺寸）
//   全选：方框内打勾（与"进入批量"的清单图标区分开）
const SE_SELECT_ALL_SVG = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<rect x="2.2" y="2.6" width="11.6" height="10.8" rx="2.2" stroke="currentColor" stroke-width="1.2"/>
<path d="M5.1 8.1l1.9 1.9 3.9-4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`

//   置顶：复用会话列表/菜单里那套图钉（primitives 的 IconPinFill / IconPinOutline，
//   路径数据逐字照抄）。官方约定是 **已置顶=实心、未置顶=空心**，
//   见 ui-workspace 的 PinnedIndicator 与 PinSessionMenuItem
const SE_PIN_FILL_SVG = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" stroke-width="1">
<path d="M9.96976 1.70572L13.1554 3.93629L10.9019 8.12317L11.5158 11.605L10.7192 12.7427L2.52767 7.00693L3.3243 5.86922L6.80612 5.25528L9.96976 1.70572Z" fill="currentColor" stroke="currentColor" stroke-linejoin="round"/>
<path d="M6.05285 9.47511C6.27284 9.16094 6.70586 9.08458 7.02003 9.30457C7.3342 9.52455 7.41055 9.95757 7.19057 10.2717L3.98587 14.4708L3.21223 13.9291L6.05285 9.47511Z" fill="currentColor"/>
</svg>`

const SE_PIN_OUTLINE_SVG = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" stroke-width="1">
<path d="M9.96976 1.70572L13.1554 3.93629L10.9019 8.12317L11.5158 11.605L10.7192 12.7427L2.52767 7.00693L3.3243 5.86922L6.80612 5.25528L9.96976 1.70572Z" stroke="currentColor" stroke-linejoin="round"/>
<path d="M6.05285 9.47511C6.27284 9.16094 6.70586 9.08458 7.02003 9.30457C7.3342 9.52455 7.41055 9.95757 7.19057 10.2717L3.98587 14.4708L3.21223 13.9291L6.05285 9.47511Z" fill="currentColor"/>
</svg>`

const SE_PENCIL_SVG = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<path d="M11.2 2.6a1.5 1.5 0 0 1 2.1 2.1L6.2 11.8l-2.9.9.9-2.9 7-7.2z" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M10.1 3.7l2.1 2.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
</svg>`

const SE_RESTORE_SVG = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<path d="M2.6 6.4A5.5 5.5 0 1 1 2.5 8.3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
<path d="M2.3 3v3.2h3.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`

const SE_CSS = `
/* 与内置 iconButton 同规格：16x16、label-tertiary 起、hover 转 label-primary */
.dsh-sd-btn {
  appearance: none;
  border: none;
  background: none;
  cursor: pointer;
  color: var(--dsw-alias-label-tertiary);
  width: 16px;
  height: 16px;
  padding: 0;
  border-radius: 4px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.dsh-sd-btn:hover { color: var(--dsw-alias-label-primary); }
.dsh-sd-btn:focus-visible {
  outline: 1px solid var(--dsw-alias-border-l2, currentColor);
  outline-offset: 1px;
}
.dsh-sd-btn svg { width: 16px; height: 16px; display: block; }
.dsh-sd-btn.dsh-sd-del:hover { color: var(--dsw-alias-state-error-primary); }
.dsh-sd-btn[aria-busy="true"] { opacity: .5; cursor: progress; }
.dsh-sd-btn.dsh-sd-failed { color: var(--dsw-alias-state-error-primary); }

/* v63/v64：撤销提示——输入框卡片顶部的一行，样式对齐官方「计划列表」行
   （工具/计划行：16px 图标 + 标题 + 圆点 + 次要说明 + 右侧文字动作，
   无底色无阴影，仅底部一条分隔线）。

   v64：左右留白对齐官方编辑框的实测尺寸——
   · 官方 .uV2eYG_input 的 padding 是 4px 8px 0 14px，正文左边界 14px
   · 官方 .uV2eYG_row（底部 +／权限／发送那行）是 2px 8px 6px
   · 卡片本身无左右内边距，且子元素之间有 gap: 12px
   所以这里取「左 14px 对齐正文、右 12px（按钮自带 2px 内边距 → 文字 14px）」，
   视觉上左右对称；不再靠 margin 叠间距，交给卡片的 gap。 */
.dsh-sd-rollback-row {
  box-sizing: border-box;
  position: relative;
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin: 0;
  padding: 0 12px 9px 14px;
  color: var(--dsw-alias-label-secondary);
  font-size: var(--dsh-content-font-size-secondary, 13px);
  line-height: 20px;
}
/* 分隔线内缩到与内容同宽，不贴卡片两侧边缘 */
.dsh-sd-rollback-row::after {
  content: '';
  position: absolute;
  left: 14px;
  right: 12px;
  bottom: 0;
  height: 1px;
  background: var(--dsw-alias-border-l2);
}
.dsh-sd-rollback-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-sd-rollback-icon svg { width: 16px; height: 16px; display: block; }
.dsh-sd-rollback-title {
  flex: none;
  max-width: 60%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-primary);
}
.dsh-sd-rollback-sep {
  flex: none;
  width: 2px;
  height: 2px;
  margin: 0 2px;
  border-radius: 1px;
  background: var(--dsw-alias-label-caption);
}
.dsh-sd-rollback-note {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-sd-rollback-action {
  flex: none;
  margin-left: auto;
  padding: 0 2px;
  border: none;
  background: none;
  cursor: pointer;
  color: var(--dsw-alias-link);
  font: inherit;
  font-size: var(--dsh-content-font-size-secondary, 13px);
  line-height: 20px;
}
.dsh-sd-rollback-action:hover { text-decoration: underline; text-underline-offset: 3px; }
.dsh-sd-rollback-action:focus-visible {
  outline: 1px solid var(--dsw-alias-link);
  outline-offset: 1px;
  border-radius: 2px;
}

/* ── v66：侧栏批量删除 ──────────────────────────────────────────────────
   进入批量模式后：每个会话行首出现复选框（放进官方行首 16px 的状态格，
   不改变行结构），点击整行即切换选择；底部动作区换成"删除 N / 取消"。 */

/* 行首复选框：15px 方格，盖住原来的状态点（不透明底色），选中填主题色 */
.dsh-sd-row-check {
  pointer-events: none;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  border-radius: 4px;
  border: 1.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-base));
  transition: background-color .12s, border-color .12s;
}
.dsh-sd-row-check[data-checked="true"] {
  background: var(--dsw-alias-brand-primary);
  border-color: var(--dsw-alias-brand-primary);
}
.dsh-sd-row-check svg {
  width: 9px;
  height: 9px;
  display: block;
  color: #fff;
  opacity: 0;
}
.dsh-sd-row-check[data-checked="true"] svg { opacity: 1; }

/* 批量模式：整行可点；选中行高亮 */
.dsh-sd-batch-mode [data-row-key^="session:"] { cursor: pointer; }
.dsh-sd-batch-mode [data-row-key^="session:"][data-batch-selected="true"] {
  background: var(--dsw-alias-interactive-bg-hover);
  border-radius: var(--dsw-radius-md, 8px);
}

/* 标题栏里的批量入口（v67–v69）：注入到官方「工作区」标题行的 headerActions，
   与搜索/视图选项/添加工作区并排。

   尺寸/交互全部对齐官方那三个按钮（WorkspaceBrowser 模块的 iconButton 类）：
     width/height 28px、radius --dsw-radius-sm、图标 16px、
     常态色 --dsw-alias-label-secondary、
     hover background: --dsw-alias-interactive-bg-hover、
     focus-visible 用 --dsw-focus-ring-* 且 offset -2px。
   容器间距 4px，与 headerActions 自身的 gap 一致。 */
.dsh-sd-header-batch {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
.dsh-sd-batch-toggle,
.dsh-sd-batch-all,
.dsh-sd-batch-pin,
.dsh-sd-batch-confirm,
.dsh-sd-batch-cancel {
  appearance: none;
  border: none;
  background: none;
  cursor: pointer;
  color: var(--dsw-alias-label-secondary);
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: var(--dsw-radius-sm);
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.dsh-sd-batch-toggle:hover,
.dsh-sd-batch-all:hover,
.dsh-sd-batch-pin:hover,
.dsh-sd-batch-cancel:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-sd-batch-confirm { color: var(--dsw-alias-state-error-primary); }
.dsh-sd-batch-confirm:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-sd-batch-toggle svg,
.dsh-sd-batch-all svg,
.dsh-sd-batch-pin svg,
.dsh-sd-batch-confirm svg,
.dsh-sd-batch-cancel svg { width: 16px; height: 16px; display: block; }
.dsh-sd-batch-toggle:disabled,
.dsh-sd-batch-all:disabled,
.dsh-sd-batch-pin:disabled,
.dsh-sd-batch-confirm:disabled {
  cursor: default;
  opacity: .4;
  background: none;
}
.dsh-sd-batch-toggle:focus-visible,
.dsh-sd-batch-all:focus-visible,
.dsh-sd-batch-pin:focus-visible,
.dsh-sd-batch-confirm:focus-visible,
.dsh-sd-batch-cancel:focus-visible {
  outline: var(--dsw-focus-ring-width, 1px) solid
    var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}

/* v65：进度提示的兜底样式。正常路径走官方输入框 notice（内置组件），
   只有桥接不可用（例如输入框尚未挂载）时才用这块自绘卡片，因此不再画转圈
   动画——静态文字一条，避免和系统观感冲突。 */
.dsh-sd-progress {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}
.dsh-sd-progress-card {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 10px 16px;
  border-radius: 10px;
  background: var(--dsw-specific-input-major, var(--dsw-alias-bg-layer-2));
  color: var(--dsw-alias-label-secondary);
  box-shadow: var(--dsw-elevation-soft, 0 6px 20px rgba(0, 0, 0, .12));
  font-size: 13px;
  line-height: 20px;
}

/* 确认对话框：透明命中层 + 居中卡片，形态对齐宿主 Modal。
   v15：应用户要求去掉背景遮罩（不再压暗页面），但命中层仍全屏——
   点对话框外的任意位置依旧关闭，Esc 也依旧关闭。
   v16：卡片背景换成 --dsw-alias-bg-layer-2（宿主 Modal 同款 token）：
   亮色主题 = 纯白 #fff，暗色主题 = 浮层面色 #2c2c2e，随主题自适应。 */
.dsh-sd-backdrop {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.dsh-sd-dialog {
  box-sizing: border-box;
  width: 100%;
  max-width: 420px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  box-shadow: 0 12px 36px rgba(0, 0, 0, .25), 0 2px 8px rgba(0, 0, 0, .12);
  padding: 18px 20px 16px;
  font-size: 14px;
  line-height: 22px;
}
.dsh-sd-dialog:focus { outline: none; }
.dsh-sd-title {
  margin: 0 0 8px;
  font-size: 15px;
  line-height: 22px;
  font-weight: 600;
}
.dsh-sd-desc {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
  white-space: pre-line;
  overflow-wrap: break-word;
  /* 文件清单可能较长：限制高度并允许滚动，弹窗不失控 */
  max-height: 40vh;
  overflow-y: auto;
}
.dsh-sd-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 18px;
}
.dsh-sd-action {
  appearance: none;
  cursor: pointer;
  font-size: 13px;
  line-height: 20px;
  padding: 5px 14px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-primary);
}
.dsh-sd-action:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, .12)); }
.dsh-sd-action:focus-visible {
  outline: 1px solid var(--dsw-alias-border-l2, currentColor);
  outline-offset: 1px;
}
.dsh-sd-action.dsh-sd-danger {
  color: var(--dsw-alias-state-error-primary);
  border-color: var(--dsw-alias-state-error-primary);
}

/* 编辑模式的文本域（v19） */
.dsh-sd-textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 120px;
  max-height: 320px;
  resize: vertical;
  font: inherit;
  line-height: 20px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  padding: 8px 10px;
  outline: none;
}
.dsh-sd-textarea:focus-visible {
  outline: 1px solid var(--dsw-alias-border-l3, currentColor);
  outline-offset: 0;
}

/* 用户消息操作行的编辑/回滚按钮（v20）。
   尺寸/配色完全克隆内建 MessageIconActions 的 .action 规格，保证并排视觉一致 */
.dsh-sd-mactions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.dsh-sd-maction {
  width: calc(28px + var(--dsh-content-font-delta, 0px));
  height: calc(28px + var(--dsh-content-font-delta, 0px));
  border-radius: var(--dsw-radius-sm);
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
  background: none;
  border: none;
  justify-content: center;
  align-items: center;
  padding: 6px;
  display: inline-flex;
}
.dsh-sd-maction svg {
  width: calc(15px + var(--dsh-content-font-delta, 0px));
  height: calc(15px + var(--dsh-content-font-delta, 0px));
  display: block;
}
.dsh-sd-maction:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-secondary);
}
.dsh-sd-maction[aria-busy='true'] {
  opacity: .5;
  cursor: progress;
}
.dsh-sd-maction[aria-busy='true'] {
  opacity: .5;
  cursor: progress;
}
.dsh-sd-maction.dsh-sd-failed {
  color: var(--dsw-alias-state-error-primary);
}

/* 用户消息操作行（复制/撤销/编辑）默认常显。
   应用对"后面还有用户消息"的行设 opacity:0、悬停才显（只有最后一条常显）；
   这里直接覆盖为始终可见。data-clock="start" 是应用自己的标记（助手行用
   "end"），只影响用户消息，不碰助手操作行。 */
div[data-clock="start"] {
  opacity: 1 !important;
}

/* 助手消息操作行（复制/分支等）同样默认常显：应用经 [data-actions-reveal=hover]
   控制其显隐，这里一并覆盖。 */
[data-actions-reveal="hover"] div[data-clock="end"],
div[data-clock="end"] {
  opacity: 1 !important;
}

/* 深色提示气泡（对齐内置 Tooltip.module.css 的 .bubble 规格） */
.dsh-sd-maction,
.dsh-sd-btn {
  position: relative;
}
.dsh-sd-tip {
  position: fixed;
  z-index: 400;
  pointer-events: none;
  width: max-content;
  max-width: 50vw;
  background: var(--dsw-alias-tooltip-bg);
  color: var(--dsw-static-neutral-bluish-00);
  font-size: 13px;
  line-height: 20px;
  padding: 3px 7px;
  border-radius: var(--dsw-radius-sm);
  white-space: pre-line;
  overflow-wrap: break-word;
  box-shadow: 0 6px 16px rgba(0, 0, 0, .2);
}

/* "更多"菜单里的删除项（规格对齐内置 MenuItemButton 的 .item/.danger） */
.dsh-sd-menu-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  box-sizing: border-box;
  min-height: 34px;
  padding: 6px 8px;
  border: none;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  cursor: pointer;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-primary);
  text-align: left;
  user-select: none;
}
.dsh-sd-menu-item:hover,
.dsh-sd-menu-item:focus-visible {
  background: var(--dsw-alias-interactive-bg-hover-danger);
  outline: none;
}
.dsh-sd-menu-danger {
  color: var(--dsw-alias-state-error-primary);
}
.dsh-sd-menu-icon {
  display: inline-flex;
  flex: none;
  width: 14px;
  height: 14px;
  align-items: center;
  justify-content: center;
}
.dsh-sd-menu-icon svg {
  width: 14px;
  height: 14px;
  display: block;
}

/* 确认对话框里的勾选框（v49，回滚文件开关） */
.dsh-sd-check {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  cursor: pointer;
  user-select: none;
}
.dsh-sd-check-box {
  width: 15px;
  height: 15px;
  flex: none;
  cursor: pointer;
  accent-color: var(--dsw-alias-state-business-primary);
  margin: 0;
}
.dsh-sd-check-label {
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-secondary);
}

/* 内联编辑器（v21，布局参考 ZCode ChatPromptEditor：圆角壳 + 附件区 + 底部工具栏） */
.dsh-sd-editing > :not(.dsh-sd-editor) {
  display: none !important;
}
.dsh-sd-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
  padding: 12px;
}
.dsh-sd-editor:focus-within {
  border-color: var(--dsw-alias-link);
}
.dsh-sd-editor.dsh-sd-drag {
  border-color: var(--dsw-alias-link);
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-sd-edit-textarea {
  width: 100%;
  box-sizing: border-box;
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  line-height: 20px;
  resize: none;
  outline: none;
  min-height: 40px;
  max-height: 40vh;
  overflow-y: auto;
}
.dsh-sd-edit-bar {
  display: flex;
  align-items: center;
  gap: 8px;
}
.dsh-sd-edit-hint {
  font-size: 12px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-sd-edit-actions {
  display: inline-flex;
  gap: 8px;
  margin-left: auto;
}
.dsh-sd-send {
  appearance: none;
  cursor: pointer;
  border: none;
  border-radius: 8px;
  padding: 5px 16px;
  font-size: 13px;
  line-height: 20px;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
.dsh-sd-send:hover { opacity: .85; }
.dsh-sd-send:focus-visible {
  outline: 1px solid var(--dsw-alias-link);
  outline-offset: 1px;
}
.dsh-sd-send[aria-busy='true'] {
  opacity: .5;
  cursor: progress;
}
.dsh-sd-atts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.dsh-sd-att {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.dsh-sd-att.dsh-sd-att-img {
  width: 48px;
  height: 48px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid var(--dsw-alias-border-l2);
}
.dsh-sd-att-thumb {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.dsh-sd-att-name {
  font-size: 12px;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  padding: 4px 8px;
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-sd-att-remove {
  position: absolute;
  top: -6px;
  right: -6px;
  width: 16px;
  height: 16px;
  border-radius: 999px;
  border: none;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  font-size: 11px;
  line-height: 1;
  background: var(--dsw-alias-label-primary);
  color: var(--dsw-alias-bg-base);
}
`

/**
 * v50：「未分组」分组隐藏（纯展示层，不删任何数据）。
 *
 * 官方 groupByWorkspace() 把「出现在会话列表里、却不在任何 workspace.sessionIds
 * 里」的会话收进 key="" 的兜底分组，界面显示「未分组」。这类 stray 是官方创建
 * 路径漏登记产生的（create() 只在给了 workspaceId 时才 attachSession）——插件
 * 删会话时已把会话目录整个移除，目录不存在就不可能变成 stray，所以「删掉的对话
 * 重启后回到未分组」实际是另一条路径留下的、没登记的空壳/孤儿，只是被误当成
 * 被删的那条。
 *
 * 隐藏选择器依据（0.1.5 与 0.2.0 实测一致）：分组容器 div 的首个子节点是组头行
 * `[data-row-key="workspace:<groupKey>"]`；stray 组 key 为空 → 属性值恰好是
 * `workspace:`。组内会话行与组头同属该容器，隐藏容器即连同组头与组内会话一起
 * 隐藏。workspace.json、会话日志、归档集合一律不动。
 *
 * 想恢复显示，把开关改成 false 即可（样式规则随之不再注入）。
 */
const SE_HIDE_UNGROUPED = true

// ── 对话框状态（模块级，供两个插槽条目共享）──────────────────────────────
//
// 删除按钮与确认框是两个独立的插槽条目，各自渲染，所以用一份模块级状态
// 在它们之间传递"该确认哪个会话"。订阅者异常被隔离，不影响其它订阅者。

let seDialog = null
const seDialogListeners = new Set()

function seSetDialog(next) {
  seDialog = next
  for (const fn of [...seDialogListeners]) {
    try { fn() } catch { /* 隔离单个订阅者异常 */ }
  }
}

// ── 进度提示状态（模块级，供内置 notice 桥接与 shell.overlay 兜底使用）────
// 长会话 fork 期间显示"正在回滚…"，避免用户以为点了没反应。
// v65：优先走内置 notice（seNotice，见 SessionProgressBridge）；桥接不可用时
// 才回退到自绘卡片。
let seProgress = null
const seProgressListeners = new Set()

/** 内置 notice 的可用性（桥接组件挂载后才有 notify） */
const seNotice = { notify: null, sessionId: null }

/**
 * 用 error 级发一条**短暂**提示：官方对 error 级只弹 Toast（自动消失），
 * 同时把残留的 info 常驻条替换掉——这是目前唯一能"清掉"提示条的办法。
 */
function seNoticeTransient(text) {
  if (seNotice.notify === null) return
  try { seNotice.notify('error', text) } catch { /* 忽略 */ }
}

const seNoticeError = seNoticeTransient

function seSetProgress(next) {
  seProgress = next
  // 有内置桥接就把文案交给官方 notice，不再自绘。
  // 清除：info 级 notice 没有主动清除 API，但它是**按会话**的——回滚成功后
  // 已切到子会话，原会话的提示条自然不再可见；失败路径由 seNoticeError 覆盖。
  if (seNotice.notify !== null && next !== null) {
    seNotice.notify('info', next)
  }
  for (const fn of [...seProgressListeners]) {
    try { fn() } catch { /* 隔离单个订阅者异常 */ }
  }
}

// ── 批量删除状态（v66，模块级，供侧栏底部按钮与行首复选框共用）────────────
// 只在内存里（刷新即退出批量模式），不持久化：避免下次启动时残留"幽灵选择"。
const seBatch = { active: false, selected: new Set() }
const seBatchListeners = new Set()

function seSetBatch(next) {
  if (typeof next.active === 'boolean') seBatch.active = next.active
  if (next.selected instanceof Set) seBatch.selected = next.selected
  if (!seBatch.active) seBatch.selected = new Set()
  for (const fn of [...seBatchListeners]) {
    try { fn() } catch { /* 隔离单个订阅者异常 */ }
  }
}

function seBatchToggle(sessionId) {
  if (!sessionId) return
  const next = new Set(seBatch.selected)
  if (next.has(sessionId)) next.delete(sessionId)
  else next.add(sessionId)
  seSetBatch({ selected: next })
}

function seBatchEnter() {
  seSetBatch({ active: true, selected: new Set() })
}

function seBatchExit() {
  seSetBatch({ active: false })
}

window.__ModuleLoader__.load({
  id: 'dsh-session-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    // 插件客户端服务桥（apply 时赋值）：插槽组件拿不到 pluginCtx，经此访问
    let pluginServices = null

    // ── 删除会话（共享逻辑：行按钮与菜单项都走这里）─────────────────────

    /**
     * v50：确保新建/分叉出来的会话已经登记进某个 workspace。
     *
     * 官方 create() 只在调用方给了 workspaceId 时才 attachSession；只给 cwd
     * （或什么都不给，落到 defaultCwd）的创建会落盘却不登记，重启后就是侧栏
     * 「未分组」里的 stray。插件自己开的替代会话、回滚 fork 都走这里补一道
     * 校验：宿主侧 /api/session-attach 用 workspaceRegistry 实体方法收尾，
     * 绝不直接写 workspace.json。
     *
     * @returns {Promise<boolean>} 是否已确认登记（失败只告警，不阻断主流程）
     */
    async function ensureRegistered(sessionId, workspaceId) {
      if (!sessionId) return false
      try {
        const items = pluginServices?.workspaces?.list?.getSnapshot?.()?.items ?? []
        const listed = items.some((w) => (w.sessionIds ?? []).includes(sessionId))
        if (listed) return true
        // 草稿行可能还没出现在快照里，交给宿主按 cwd 解析工作区
        const resp = await fetch('/api/session-attach', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, workspaceId: workspaceId ?? null }),
        })
        const json = await resp.json().catch(() => ({}))
        if (!resp.ok || !json.ok) throw new Error(json.error || `HTTP ${resp.status}`)
        if (!json.attached) {
          console.warn('[dsh-session-manager] 会话未能登记进工作区（cwd 没有对应 workspace）：', sessionId, json.reason ?? '')
          return false
        }
        return true
      } catch (e) {
        console.warn('[dsh-session-manager] 会话登记校验失败：', e)
        return false
      }
    }

    /** 永久删除一个会话；若删除的是当前打开的会话，先在同项目开新会话切换过去 */
    async function deleteSessionViaApi(sessionId) {
      const svc = pluginServices
      if (svc?.sessions && svc?.uiWorkspace) {
        const snapshot = svc.sessions.list.getSnapshot()
        const row = Object.values(snapshot.byId).find((r) => r.id === sessionId)
        if (row && (row.retainedBy?.mainView ?? 0) > 0) {
          try {
            const ws = svc.workspaces.list.getSnapshot().items.find((w) => (w.sessionIds ?? []).includes(sessionId))
            const created = await svc.sessions.create(ws ? { workspaceId: ws.workspaceId } : {})
            const newId = typeof created === 'string' ? created : (created?.sessionId ?? created?.id ?? null)
            if (newId) {
              await ensureRegistered(newId, ws?.workspaceId) // v50：替代会话必须登记，否则重启后进「未分组」
              await svc.uiWorkspace.openSession(newId)
            }
          } catch (e) {
            console.warn('[dsh-session-manager] 创建替代会话失败，仅删除：', e)
          }
        }
      }
      const resp = await fetch('/api/session-delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      })
      const json = await resp.json().catch(() => ({}))
      if (!resp.ok || !json.ok) throw new Error(json.error || `HTTP ${resp.status}`)
      console.info('[dsh-session-manager] 已删除会话', sessionId, json)
    }

    /** 弹出删除确认框；确认后执行删除，失败时调用 onFailed 展示 */
    function openDeleteConfirm(sessionId, displayTitle, onFailed) {
      const title = String(displayTitle || '')
      seSetDialog({
        title: '删除会话',
        description: `确认删除${title ? '「' + title + '」' : '此会话'}吗？\n会话数据将被永久删除，不可恢复。`,
        confirmLabel: '删除',
        onConfirm: async () => {
          try {
            await deleteSessionViaApi(sessionId)
          } catch (e) {
            console.error('[dsh-session-manager] 删除失败：', e)
            onFailed?.(String(e && e.message ? e.message : e))
          }
        },
      })
    }

    // ── 批量删除（v66）─────────────────────────────────────────────────
    //
    // 入口：侧栏「工作区」标题行右侧的图标按钮（与搜索/视图选项/添加工作区并排，
    // v67 起从底部动作区挪上来）→ 进入批量模式。
    // 模式内：会话行首出现复选框，**点整行即 toggle**（capture 阶段拦截，
    // 不让它去打开会话）；底部动作区变成「已选 N / 删除 N / 取消」。
    // 确认走插件自绘对话框（禁用原生 confirm），执行时逐个复用已验证的
    // /api/session-delete（含"删目录失败则中止、不制造 stray"的保护）。

    /** 从会话列表快照取标题用于确认框（拿不到就退回 id 末尾） */
    function batchTitles(ids) {
      const out = []
      try {
        const snapshot = pluginServices?.sessions?.list?.getSnapshot?.()
        const byId = snapshot?.byId ?? {}
        for (const id of ids) {
          const row = byId[id]
          const title = String(row?.displayTitle ?? row?.title ?? '').trim()
          out.push(title || `会话 ${String(id).slice(-6)}`)
        }
      } catch {
        for (const id of ids) out.push(`会话 ${String(id).slice(-6)}`)
      }
      return out
    }

    /** 确认框：列出将删除的会话（最多 6 条，其余折叠成"等 N 个"） */
    function openBatchDeleteConfirm() {
      const ids = [...seBatch.selected]
      if (ids.length === 0) return
      const titles = batchTitles(ids)
      const shown = titles.slice(0, 6).map((t) => `· ${t}`).join('\n')
      const more = titles.length > 6 ? `\n… 等 ${titles.length} 个` : ''
      seSetDialog({
        title: `删除 ${ids.length} 个会话`,
        description: `确认删除以下 ${ids.length} 个会话吗？\n会话数据将被永久删除，不可恢复。\n\n${shown}${more}`,
        confirmLabel: `删除 ${ids.length} 个`,
        onConfirm: () => { void runBatchDelete(ids) },
      })
    }

    /** 逐个删除；失败不中断（继续删其余），最后汇总 */
    async function runBatchDelete(ids) {
      const failures = []
      let done = 0
      for (let i = 0; i < ids.length; i += 1) {
        seSetProgress(`正在删除 ${i + 1}/${ids.length}…`)
        try {
          await deleteSessionViaApi(ids[i])
          done += 1
        } catch (e) {
          failures.push({ id: ids[i], message: String(e && e.message ? e.message : e) })
        }
      }
      seSetProgress(null)
      seBatchExit()
      // v65：错误/完成用 error 级发——官方只弹一次性 Toast，
      // 同时把进度期间的 info 常驻条替换掉，不会留下"正在删除 9/9…"。
      if (failures.length === 0) {
        seNoticeTransient(`已删除 ${done} 个会话`)
        console.info(`[dsh-session-manager] 批量删除完成：${done} 个`)
        return
      }
      const detail = failures.slice(0, 5).map((f) => `· ${f.message}`).join('\n')
      seNoticeTransient(`删除完成：成功 ${done} 个，失败 ${failures.length} 个`)
      seSetDialog({
        title: '部分会话删除失败',
        description: `成功 ${done} 个，失败 ${failures.length} 个。\n失败原因（最多显示 5 条）：\n\n${detail}`,
        confirmLabel: '知道了',
        hideCancel: true,
      })
      console.warn('[dsh-session-manager] 批量删除有失败项：', failures)
    }

    /** 侧栏当前渲染出来的会话 id（顺序即可见顺序） */
    function visibleSessionIds() {
      const out = []
      const rows = document.querySelectorAll('[data-row-key^="session:"]')
      for (const row of rows) {
        const id = String(row.getAttribute('data-row-key') ?? '').slice('session:'.length)
        if (id) out.push(id)
      }
      return out
    }

    /** 全选 / 清空（按当前可见行） */
    function toggleBatchSelectAll() {
      const ids = visibleSessionIds()
      if (ids.length === 0) return
      const allSelected = ids.every((id) => seBatch.selected.has(id))
      seSetBatch({ selected: allSelected ? new Set() : new Set(ids) })
    }

    /** 当前置顶集合（Host 侧的 pinnedSessionIds，随快照推送） */
    function pinnedSet() {
      try {
        const snapshot = pluginServices?.workspaces?.list?.getSnapshot?.()
        return new Set(snapshot?.pinnedSessionIds ?? [])
      } catch {
        return new Set()
      }
    }

    /**
     * 批量置顶 / 取消置顶（v68）。
     * 官方 `workspaces` 服务有 pinSession / unpinSession（一次一个，返回完整
     * pinnedSessionIds），置顶顺序是"最近置顶的在前"，所以置顶时**反序**调用，
     * 让选中项的视觉顺序保持不变。
     */
    async function batchTogglePin() {
      const ids = [...seBatch.selected]
      if (ids.length === 0) return
      const svc = pluginServices
      const pinned = pinnedSet()
      const allPinned = ids.every((id) => pinned.has(id))
      const method = allPinned ? 'unpinSession' : 'pinSession'
      if (typeof svc?.workspaces?.[method] !== 'function') {
        seNoticeTransient('当前 DSH 版本不支持置顶接口')
        return
      }
      seSetProgress(allPinned ? `正在取消置顶 ${ids.length} 个会话…` : `正在置顶 ${ids.length} 个会话…`)
      const ordered = allPinned ? ids : [...ids].reverse()
      const failures = []
      let ok = 0
      for (const id of ordered) {
        try {
          await svc.workspaces[method](id)
          ok += 1
        } catch (e) {
          failures.push(`${id}: ${e && e.message ? e.message : e}`)
        }
      }
      seSetProgress(null)
      seNoticeTransient(allPinned ? `已取消置顶 ${ok} 个会话` : `已置顶 ${ok} 个会话`)
      if (failures.length > 0) console.warn('[dsh-session-manager] 批量置顶失败项：', failures)
    }


    // ── 标题栏里的批量入口（v67 / v68）──────────────────────────────────
    //
    // 入口从侧栏底部挪到「工作区」标题行右侧（用户要求与搜索/视图选项/添加
    // 工作区并排）。官方在这一行没有 list 插槽，所以走 DOM 注入：
    //   · 容器：`[class*="_headerActions"]`（官方右侧图标组；有 max-width:60px
    //     的硬上限，注入前用内联样式放开）
    //   · 空闲态：一个 16×16 图标按钮（与官方 iconButton 同尺寸）
    //   · 批量态（v68）：四个 16×16 图标 —— 全选 / 置顶-取消置顶 / 删除 / 取消。
    //     官方那三个按钮临时隐藏；搜索位只降透明度不参与点击（**不能 display:none**，
    //     它带着 `flex:1 + margin-left:auto`，是标题左对齐的撑杆，删掉标题会右移）。
    //
    // 注意：容器 class 名带构建哈希（`XXXX_headerActions`），所以用子串匹配；
    // 找不到时退到 `[class*="_sectionHeader"]` 整行，功能不至于消失。

    let batchToggleCleanup = null

    function findBatchHeaderHost() {
      const actions = document.querySelector('[class*="_headerActions"]')
      if (actions) return actions
      // 兜底：整行标题栏，但只在宽态（有搜索位）时用——侧栏收成 rail 时
      // 不该把批量按钮塞进那条窄栏里
      const header = document.querySelector('[class*="_sectionHeader"]')
      if (header && header.querySelector('[class*="_searchSlot"]')) return header
      return null
    }

    /** 构建/刷新标题栏里的批量控件 */
    function syncBatchHeader() {
      const host = findBatchHeaderHost()
      let box = document.querySelector('.dsh-sd-header-batch')
      if (!host) {
        if (box) box.remove()
        return
      }
      if (!box) {
        box = document.createElement('div')
        box.className = 'dsh-sd-header-batch'
        box.addEventListener('click', (ev) => {
          const button = ev.target && ev.target.closest ? ev.target.closest('button') : null
          if (!button || !box.contains(button)) return
          ev.preventDefault()
          ev.stopPropagation()
          if (button.classList.contains('dsh-sd-batch-toggle')) { seBatchEnter(); return }
          if (button.classList.contains('dsh-sd-batch-all')) { toggleBatchSelectAll(); return }
          if (button.classList.contains('dsh-sd-batch-pin')) { void batchTogglePin(); return }
          if (button.classList.contains('dsh-sd-batch-confirm')) { openBatchDeleteConfirm(); return }
          if (button.classList.contains('dsh-sd-batch-cancel')) { seBatchExit() }
        })
      }
      if (box.parentElement !== host) host.appendChild(box)
      // 官方容器默认 max-width:60px，只够两个图标；放开才能放下我们的控件
      if (host.style.maxWidth !== 'none') host.style.maxWidth = 'none'
      // 批量态：官方那三个按钮临时隐藏，给我们的图标腾位置
      for (const child of host.children) {
        if (child === box) continue
        const want = seBatch.active ? 'none' : ''
        if (child.style.display !== want) child.style.display = want
      }
      // 搜索位**不能 display:none**：它带 `flex:1 + margin-left:auto`，是标题
      // 左对齐的撑杆，删掉「工作区」就会右移（v67 的 bug）。改为只做视觉隐藏，
      // 同时禁掉指针事件，避免多选时误触搜索。
      const searchSlot = host.parentElement?.querySelector('[class*="_searchSlot"]')
      if (searchSlot) {
        const visibility = seBatch.active ? 'hidden' : ''
        const pointerEvents = seBatch.active ? 'none' : ''
        if (searchSlot.style.visibility !== visibility) searchSlot.style.visibility = visibility
        if (searchSlot.style.pointerEvents !== pointerEvents) searchSlot.style.pointerEvents = pointerEvents
      }

      const count = seBatch.selected.size
      const ids = visibleSessionIds()
      const allSelected = ids.length > 0 && ids.every((id) => seBatch.selected.has(id))
      const pinned = pinnedSet()
      const selectedIds = [...seBatch.selected]
      const allPinned = selectedIds.length > 0 && selectedIds.every((id) => pinned.has(id))
      const signature = seBatch.active ? `on:${count}:${allSelected}:${allPinned}` : 'off'
      if (box.dataset.signature === signature) return
      box.dataset.signature = signature
      if (batchToggleCleanup) { batchToggleCleanup(); batchToggleCleanup = null }
      box.textContent = ''
      const cleanupAll = []
      const iconButton = (className, label, svg, disabled = false) => {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = className
        button.setAttribute('aria-label', label)
        button.innerHTML = svg
        button.disabled = disabled
        const detach = attachTooltip(button, () => label)
        if (detach) cleanupAll.push(detach)
        return button
      }

      if (!seBatch.active) {
        const button = iconButton('dsh-sd-batch-toggle', '批量删除会话', SE_BATCH_SVG)
        box.appendChild(button)
        batchToggleCleanup = () => { for (const fn of cleanupAll) fn() }
        return
      }
      const all = iconButton(
        'dsh-sd-batch-all',
        allSelected ? '取消全选' : '全选当前可见会话',
        SE_SELECT_ALL_SVG,
        ids.length === 0,
      )
      // 官方约定：已置顶=实心图钉，未置顶=空心图钉（图标表示**当前状态**，
      // 动作由 tooltip 说明——与 PinSessionMenuItem 的 icon 选择一致）
      const pin = iconButton(
        'dsh-sd-batch-pin',
        allPinned ? `取消置顶（${count} 个）` : `置顶（${count} 个）`,
        allPinned ? SE_PIN_FILL_SVG : SE_PIN_OUTLINE_SVG,
        count === 0,
      )
      const confirm = iconButton(
        'dsh-sd-batch-confirm',
        count > 0 ? `删除选中的 ${count} 个会话` : '删除选中的会话',
        SE_TRASH_SVG,
        count === 0,
      )
      const cancel = iconButton('dsh-sd-batch-cancel', '退出批量选择', SE_ICON_FAIL)
      box.append(all, pin, confirm, cancel)
      batchToggleCleanup = () => { for (const fn of cleanupAll) fn() }
    }

    // ── 深色提示气泡（对齐内置 Tooltip 视觉，替代原生 title）────────────
    // 内置 Tooltip 是 primitives 组件，插件不能导入 Harness 包，故自绘：
    // fixed 定位气泡挂在按钮内部（不向 document.body 追加节点），悬停 500ms
    // 后显示——与内置的延迟一致。
    //
    // "卡片让位"：内置 Tooltip 打开时会把行 hover 卡片抑制掉（React Context
    // 机制，插件接不进）。等效复刻——运行时从样式表发现 HoverCard 卡片类
    // （特征：规则里含 --dsw-hovercard-bg），气泡存在期间用 body:has() 隐藏
    // 该卡片；气泡消失即恢复。与内置一致：先消卡片、再出提示、不双显。
    const SE_TOOLTIP_DELAY = 500

    // v54：不再用 `body:has(.dsh-sd-tip) …` 抑制 hover 卡片。
    // 那种写法让浏览器在**气泡存在期间**为整棵样式树反复求 `:has()`，长对话上
    // 这是显著的主线程开销。改为：气泡出现时用 JS 找到卡片元素、直接打内联
    // display:none；气泡消失时还原。只影响 0~1 个元素，不参与选择器匹配。
    let hoverCardSelector = null
    const suppressedCards = new Set()

    function installHoverCardSuppression() {
      if (hoverCardSelector !== null) return true
      for (const sheet of document.styleSheets) {
        let rules
        try {
          rules = sheet.cssRules
        } catch {
          continue
        }
        for (const rule of rules) {
          if (rule.selectorText && rule.cssText && rule.cssText.includes('--dsw-hovercard-bg')) {
            hoverCardSelector = rule.selectorText.split(',')[0].trim()
            return true
          }
        }
      }
      return false
    }

    function suppressHoverCard() {
      if (hoverCardSelector === null) return
      let cards
      try {
        cards = document.querySelectorAll(hoverCardSelector)
      } catch {
        return
      }
      for (const card of cards) {
        if (card.style.display === 'none') continue
        suppressedCards.add(card)
        card.style.display = 'none'
      }
    }

    function restoreHoverCard() {
      for (const card of suppressedCards) {
        try {
          card.style.display = ''
        } catch { /* 节点可能已卸载 */ }
      }
      suppressedCards.clear()
    }

    function attachTooltip(button, getText) {
      const show = () => {
        const text = getText()
        if (!text) return
        hide()
        const el = document.createElement('div')
        el.className = 'dsh-sd-tip'
        el.textContent = text
        el.style.visibility = 'hidden'
        button.appendChild(el)
        const rect = button.getBoundingClientRect()
        const tipRect = el.getBoundingClientRect()
        let left = rect.left + rect.width / 2 - tipRect.width / 2
        left = Math.max(8, Math.min(left, window.innerWidth - tipRect.width - 8))
        el.style.left = `${Math.round(left)}px`
        el.style.top = `${Math.round(rect.bottom + 6)}px`
        el.style.visibility = ''
        tooltipState.el = el
        suppressHoverCard()
      }
      const hide = () => {
        window.clearTimeout(tooltipState.timer)
        tooltipState.timer = 0
        if (tooltipState.el) {
          tooltipState.el.remove()
          tooltipState.el = null
        }
        restoreHoverCard()
      }
      const tooltipState = { el: null, timer: 0 }
      button.addEventListener('mouseenter', () => {
        tooltipState.timer = window.setTimeout(show, SE_TOOLTIP_DELAY)
      })
      button.addEventListener('mouseleave', hide)
      button.addEventListener('blur', hide)
      button.addEventListener('mousedown', hide)
    }

    // ── 删除按钮（会话行操作区）─────────────────────────────────────────

    function SessionDeleteAction(props) {
      const sessionId = props.sessionId
      const title = String(props.displayTitle || '')
      const [busy, setBusy] = React.useState(false)
      const [failed, setFailed] = React.useState(false)
      const [errText, setErrText] = React.useState('')
      const buttonRef = React.useRef(null)

      // 深色气泡提示（文案与"归档会话"等内置项同风格）；hover 卡片会为气泡
      // 让位（body:has 抑制规则），不会双显。失败态临时用原生 title 6 秒。
      React.useEffect(() => {
        const button = buttonRef.current
        if (!button) return undefined
        return attachTooltip(button, () => '删除会话')
      }, [])

      const doDelete = React.useCallback(async () => {
        setBusy(true)
        try {
          await deleteSessionViaApi(sessionId)
          setBusy(false)
        } catch (e) {
          console.error('[dsh-session-manager] 删除失败：', e)
          setBusy(false)
          setFailed(true)
          setErrText(String(e && e.message ? e.message : e))
          window.setTimeout(() => setFailed(false), 4000)
        }
      }, [sessionId])

      const onClick = React.useCallback((ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        if (busy || !sessionId) return
        openDeleteConfirm(sessionId, title, (message) => {
          setFailed(true)
          setErrText(message)
          window.setTimeout(() => setFailed(false), 4000)
        })
      }, [busy, sessionId, title])

      return h('button', {
        ref: buttonRef,
        type: 'button',
        className: `dsh-sd-btn dsh-sd-del${failed ? ' dsh-sd-failed' : ''}`,
        'aria-busy': busy ? 'true' : 'false',
        'aria-label': `删除会话${title ? '：' + title : ''}`,
        title: failed ? `删除失败：${errText}` : undefined,
        onClick,
        dangerouslySetInnerHTML: { __html: failed ? SE_ICON_FAIL : SE_TRASH_SVG },
      })
    }

    // ── 确认对话框（shell.overlay）─────────────────────────────────────

    // ── 进度提示（v54/v65）────────────────────────────────────────────
    //
    // v65：不再自绘转圈卡片，改用**内置的输入框提示条**。
    // 官方 InputActions 有 `notify(level, text)`，会在输入框卡片里渲染一个
    // 原生 notice（自带圆角底色与主题色，见 InputBar 的 notice 节点）；
    // 这正是 DSH 自己的「命令结果/业务通知」展示方式，观感与系统一致。
    //
    // 桥接方式：在 `conversation.input.overlay`（scope: session 的列表插槽，
    // 标准 props 里带 inputActions / sessionId）注册一个返回 null 的组件，
    // 把当前会话的 notify 暴露给模块级变量——这是客户端插件唯一能拿到
    // InputActions 的合规途径（不能 import Harness 包，也没有 toast 服务）。
    //
    // 清理：info 级 notice 没有"主动清除"的 API，但它是**按会话**的，
    // 回滚期间切换会话（openSession(childId)）后原会话的 notice 自然不再可见；
    // 失败路径统一改用 error 级（error 走 toast，且会把残留的 info 条替换掉）。
    //
    // 注：seNotice 是模块级的（定义见 seSetProgress 附近），这里不能再声明一个
    // 同名局部变量——否则会遮蔽模块级对象，桥接永远写不到它。

    function SessionProgressBridge(props) {
      const { inputActions, sessionId } = props
      React.useEffect(() => {
        if (!inputActions || typeof inputActions.notify !== 'function') return undefined
        const sid = sessionId ?? null
        seNotice.notify = (level, text) => {
          try { inputActions.notify(level, text) } catch { /* 忽略 */ }
        }
        seNotice.sessionId = sid
        return () => {
          if (seNotice.sessionId === sid) {
            seNotice.notify = null
            seNotice.sessionId = null
          }
        }
      }, [inputActions, sessionId])
      return null
    }

    function SessionProgress() {
      const [text, setText] = React.useState(seProgress)
      React.useEffect(() => {
        const sync = () => setText(seProgress)
        seProgressListeners.add(sync)
        sync()
        return () => { seProgressListeners.delete(sync) }
      }, [])
      // 有内置桥接时不再渲染任何东西（提示已交给官方 notice）
      if (text === null || seNotice.notify !== null) return null
      return h(
        'div',
        { className: 'dsh-sd-progress' },
        h(
          'div',
          { className: 'dsh-sd-progress-card' },
          h('span', { className: 'dsh-sd-progress-text' }, text),
        ),
      )
    }

    function SessionDeleteDialog() {
      const [state, setState] = React.useState(seDialog)
      const [editorText, setEditorText] = React.useState('')
      const [checked, setChecked] = React.useState(true)

      React.useEffect(() => {
        const sync = () => {
          setState(seDialog)
          setEditorText(seDialog?.editor?.initial ?? '')
          setChecked(seDialog?.checkbox?.initial !== false)
        }
        seDialogListeners.add(sync)
        sync()
        return () => { seDialogListeners.delete(sync) }
      }, [])

      const dialogRef = React.useRef(null)
      const returnFocusRef = React.useRef(null)
      const isOpen = state !== null

      // 打开时记住触发元素并把焦点移进对话框；关闭时还回去。
      // 键盘可操作、焦点不丢，是宿主 Modal 的用户依赖行为。
      React.useEffect(() => {
        if (!isOpen) return undefined
        returnFocusRef.current = document.activeElement
        const id = window.setTimeout(() => {
          const area = dialogRef.current?.querySelector('textarea')
          if (area) {
            area.focus()
            const end = area.value.length
            area.setSelectionRange(end, end)
          } else {
            dialogRef.current?.focus()
          }
        }, 0)
        return () => {
          window.clearTimeout(id)
          const back = returnFocusRef.current
          if (back && typeof back.focus === 'function' && back.isConnected) back.focus()
        }
      }, [isOpen])

      if (state === null) return null

      const onKeyDown = (ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault()
          ev.stopPropagation()
          seSetDialog(null)
        }
      }

      const confirm = () => {
        const run = state.onConfirm
        const isEditor = state.editor != null
        const hasCheckbox = state.checkbox != null
        seSetDialog(null)
        if (typeof run === 'function') run(isEditor ? editorText : undefined, hasCheckbox ? checked : undefined)
      }

      return h('div', {
        className: 'dsh-sd-backdrop',
        // 点命中层（对话框外任意位置）关闭；点卡片不关闭
        onMouseDown: (ev) => { if (ev.target === ev.currentTarget) seSetDialog(null) },
        onKeyDown,
      }, h('div', {
        ref: dialogRef,
        className: 'dsh-sd-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': state.title,
        tabIndex: -1,
      }, [
        h('h2', { key: 'title', className: 'dsh-sd-title' }, state.title),
        h('p', { key: 'desc', className: 'dsh-sd-desc' }, state.description),
        state.editor != null ? h('textarea', {
          key: 'editor',
          className: 'dsh-sd-textarea',
          value: editorText,
          placeholder: state.editor.placeholder ?? '',
          onChange: (ev) => setEditorText(ev.target.value),
        }) : null,
        state.checkbox != null ? h('label', { key: 'checkbox', className: 'dsh-sd-check' }, [
          h('input', {
            key: 'box',
            type: 'checkbox',
            className: 'dsh-sd-check-box',
            checked,
            onChange: (ev) => setChecked(ev.target.checked),
          }),
          h('span', { key: 'label', className: 'dsh-sd-check-label' }, state.checkbox.label ?? ''),
        ]) : null,
        h('div', { key: 'footer', className: 'dsh-sd-footer' }, [
          state.hideCancel === true ? null : h('button', {
            key: 'cancel',
            type: 'button',
            className: 'dsh-sd-action',
            onClick: (ev) => { ev.preventDefault(); ev.stopPropagation(); seSetDialog(null) },
          }, '取消'),
          h('button', {
            key: 'confirm',
            type: 'button',
            className: 'dsh-sd-action dsh-sd-danger',
            onClick: (ev) => { ev.preventDefault(); ev.stopPropagation(); confirm() },
          }, state.confirmLabel || '确认'),
        ]),
      ]))
    }

    // ── 删除菜单项（"更多"菜单里，与置顶/重命名/归档并列）────────────────

    const SE_MENU_TRASH_SVG = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9L12 4M6.5 6.8v4.4M9.5 6.8v4.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`

    // ── 撤销回滚的行内提示（v63）──────────────────────────────────────────
    // v62 用的是浮在输入框上方的白色卡片，既遮住聊天内容、观感也和官方不一致。
    // v63 改成**输入框卡片顶部的一行**，按官方「计划列表」那种列表行来做：
    // 16px 图标 + 标题 + 圆点分隔 + 次要说明 + 右侧文字按钮，无底色、无阴影，
    // 底部一条分隔线与输入区隔开。
    //
    // 为什么用 DOM 注入：官方只提供 `conversation.input.overlay`（浮层插槽），
    // 没有"卡片内行内区域"的插槽；而这一行必须占据卡片内的正常流位置。
    // React 重渲染会把它抹掉，因此由 scan() 的 rAF 批次负责补挂。

    // 模块级状态：待确认的撤销列表 + 隐藏的原会话行
    const rollbackState = { items: [], loadedAt: 0 }
    let rollbackTimer = 0

    function setRollbackItems(items) {
      rollbackState.items = items
      rollbackState.loadedAt = Date.now()
      syncHiddenSessionRows(items)
      syncRollbackRow()
    }

    // 隐藏原会话行（纯展示）：原会话仍保留在磁盘上，撤销或收尾后自动消失
    function syncHiddenSessionRows(items) {
      const ids = items.map((it) => it.originalId).filter(Boolean)
      let style = document.querySelector('style[data-plugin="dsh-session-manager-rollback"]')
      if (ids.length === 0) {
        if (style) style.remove()
        return
      }
      if (!style) {
        style = document.createElement('style')
        style.dataset.plugin = 'dsh-session-manager-rollback'
        document.head.appendChild(style)
      }
      style.textContent = ids
        .map((id) => `[data-row-key="session:${id}"] { display: none !important; }`)
        .join('\n')
    }

    // 计划列表那种行的图标（勾选清单），与官方 todo 行的 IconChecklist 观感一致
    const SE_CHECKLIST_SVG = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<path d="M6 4.2h7M6 8h7M6 11.8h7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
<path d="M2.1 3.9l.85.85 1.55-1.7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M2.1 7.7l.85.85 1.55-1.7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="3.3" cy="11.8" r="1.05" fill="currentColor"/>
</svg>`

    /**
     * 把「已撤销」提示挂成输入框卡片顶部的一行（v63）。
     * 没有待确认记录时移除该行；结构只建一次，之后只更新文案。
     */
    function syncRollbackRow() {
      const card = document.querySelector('[data-composer-card]')
      let row = document.querySelector('.dsh-sd-rollback-row')
      const currentId = currentSessionIdFromSnapshot()
      const mine = rollbackState.items.find((it) => it.childId === currentId) ?? null
      if (!mine || !card) {
        if (row) row.remove()
        return
      }
      if (!row) {
        row = document.createElement('div')
        row.className = 'dsh-sd-rollback-row'
        row.setAttribute('role', 'status')
        const icon = document.createElement('span')
        icon.className = 'dsh-sd-rollback-icon'
        icon.innerHTML = SE_CHECKLIST_SVG
        const title = document.createElement('span')
        title.className = 'dsh-sd-rollback-title'
        const sep = document.createElement('span')
        sep.className = 'dsh-sd-rollback-sep'
        sep.setAttribute('aria-hidden', 'true')
        const note = document.createElement('span')
        note.className = 'dsh-sd-rollback-note'
        note.textContent = '文件已回滚'
        const action = document.createElement('button')
        action.type = 'button'
        action.className = 'dsh-sd-rollback-action'
        action.textContent = '撤销'
        action.addEventListener('click', (ev) => {
          ev.preventDefault()
          ev.stopPropagation()
          const target = rollbackState.items.find((it) => it.childId === currentSessionIdFromSnapshot())
          if (target) void undoRollbackAction(target)
        })
        row.append(icon, title, sep, note, action)
      }
      const turn = typeof mine.turn === 'number' ? mine.turn : null
      const titleEl = row.querySelector('.dsh-sd-rollback-title')
      if (titleEl) {
        titleEl.textContent = turn === null ? '已撤销此轮对话' : `已撤销第 ${turn} 轮及之后的对话`
      }
      // 位置：输入区**正上方**。用「输入区在卡片里的直接子节点」当锚点，
      // 而不是"卡片的第一个子节点"——React 重排时前者稳定、后者会来回抢位置。
      const input = card.querySelector('[data-composer-input]')
      let anchor = input
      while (anchor && anchor.parentElement !== card) anchor = anchor.parentElement
      if (anchor) {
        if (row.nextElementSibling !== anchor || row.parentElement !== card) {
          card.insertBefore(row, anchor)
        }
      } else if (row.parentElement !== card) {
        card.appendChild(row)
      }
    }

    function currentSessionIdFromSnapshot() {
      try {
        const snapshot = pluginServices?.sessions?.list?.getSnapshot?.()
        const row = Object.values(snapshot?.byId ?? {}).find((r) => (r.retainedBy?.mainView ?? 0) > 0)
        return row?.id ?? null
      } catch {
        return null
      }
    }

    /**
     * 等内置提示桥接切到目标会话后再写文案（切换会话是异步的，桥接要重新挂载）。
     * 超过 timeoutMs 静默放弃——提示只是锦上添花，不能影响主流程。
     */
    function notifyWhenReady(expectedSessionId, text, timeoutMs = 2500) {
      const deadline = Date.now() + timeoutMs
      const attempt = () => {
        if (seNotice.notify !== null && seNotice.sessionId === expectedSessionId) {
          try { seNotice.notify('info', text) } catch { /* 忽略 */ }
          return
        }
        if (Date.now() < deadline) window.setTimeout(attempt, 120)
      }
      attempt()
    }

    async function postJsonQuiet(path, body) {      const resp = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await resp.json().catch(() => ({}))
      if (!resp.ok || !json.ok) throw new Error(json.error || `HTTP ${resp.status}`)
      return json
    }

    /** 撤销：还原文件 → 打开原会话 → 删除子会话 → 刷新状态 */
    async function undoRollbackAction(item) {
      try {
        const res = await postJsonQuiet('/api/session-rollback-undo', { childId: item.childId })
        const originalId = res.originalId
        if (originalId) await pluginServices.uiWorkspace.openSession(originalId)
        try {
          await postJsonQuiet('/api/session-delete', { sessionId: item.childId })
        } catch (e) {
          console.warn('[dsh-session-manager] 删除临时会话失败（可手动删除）：', e)
        }
        await refreshRollbackState()
        const n = Array.isArray(res.restored) ? res.restored.length : 0
        // v65：回到原会话后覆盖它残留的"正在…"提示条（内置 notice 没有清除 API，
        // 只能改写文案）。等桥接切到原会话再写，否则会写到刚被删掉的子会话上。
        if (originalId) notifyWhenReady(originalId, `已撤销回滚，文件已还原${n > 0 ? `（${n} 个）` : ''}`)
        console.info(`[dsh-session-manager] 已撤销回滚：还原 ${n} 个文件，回到原会话`)
      } catch (e) {
        console.warn('[dsh-session-manager] 撤销回滚失败：', e)
      }
    }

    async function refreshRollbackState() {
      try {
        const res = await postJsonQuiet('/api/session-rollback-list', {})
        const items = Array.isArray(res.items) ? res.items : []
        setRollbackItems(items)
        await finalizeSettledRollbacks(items)
        return items
      } catch {
        return []
      }
    }

    /**
     * 收尾：子会话里出现用户新消息（updatedAt 越过登记时刻）→ 原会话永久删除。
     * updatedAt = max(createdAt, lastPromptAt)，lastPromptAt 只在用户提交消息时推进。
     *
     * v71：**不再因为"快照里查不到子会话"就清记录**。启动早期会话列表往往还没
     * 加载完，byId 是空的，那样会把有效记录当成孤儿清掉——原会话于是不再被隐藏，
     * 重启后出现两份一样的会话。子会话是否还在，由宿主按磁盘判定（见
     * /api/session-rollback-list 的 prune）。
     */
    async function finalizeSettledRollbacks(items) {
      if (items.length === 0) return
      let snapshot
      try {
        snapshot = pluginServices?.sessions?.list?.getSnapshot?.()
      } catch {
        return
      }
      const byId = snapshot?.byId ?? {}
      const survivors = []
      for (const item of items) {
        const row = byId[item.childId]
        if (!row) {
          // 列表还没就绪（或该会话暂时不在快照里）：保持原样，继续隐藏原会话
          survivors.push(item)
          continue
        }
        const settled = typeof item.at === 'number' && typeof row.updatedAt === 'number'
          && row.updatedAt > item.at + 250
        if (!settled) {
          survivors.push(item)
          continue
        }
        try {
          await postJsonQuiet('/api/session-delete', { sessionId: item.originalId })
          await postJsonQuiet('/api/session-rollback-clear', { childId: item.childId })
          console.info('[dsh-session-manager] 已发出新消息，原会话与文件备份已永久删除')
        } catch (e) {
          console.warn('[dsh-session-manager] 收尾删除原会话失败：', e)
          survivors.push(item)
        }
      }
      if (survivors.length !== items.length) setRollbackItems(survivors)
    }

    function DeleteSessionMenuItem(props) {
      const sessionId = props.sessionId
      const title = String(props.displayTitle || '')
      return h('div', {
        className: 'dsh-sd-menu-item dsh-sd-menu-danger',
        role: 'menuitem',
        tabIndex: -1,
        onClick: (ev) => {
          ev.preventDefault()
          ev.stopPropagation()
          if (!sessionId) return
          openDeleteConfirm(sessionId, title, null)
        },
      }, [
        h('span', {
          key: 'icon',
          className: 'dsh-sd-menu-icon',
          dangerouslySetInnerHTML: { __html: SE_MENU_TRASH_SVG },
        }),
        h('span', { key: 'label' }, '删除会话'),
      ])
    }

    // ── 用户消息操作：编辑重发 / 撤销此轮（v20，DOM 注入到内置复制按钮前）──
    //
    // 数据链路（对应宿主端点与会话服务）：
    //   文件回滚  POST /api/session-files-restore {sessionId, keepSeq}
    //   轮次信息  POST /api/session-turn-info   {sessionId, turn}
    //   会话截断  sessions.fork({sessionId, atSeq}) → 前缀子会话（应用自己的分支）
    //   首轮操作  无前缀可保留 → sessions.create 同工作区开新会话
    //   重发      openSession 后经 sessions.binding(child).session.prompt 发送
    //   收尾      POST /api/session-delete 删除原会话（含登记/事件/历史清理）
    //
    // 按钮语义（挂在用户消息下、复制按钮前）：
    //   铅笔 = 编辑重发：改写这条消息，其后对话与文件修改回滚后重发
    //   回转 = 撤销此轮：删除这条消息及其后的对话，文件修改一并回滚
    //
    // 已知边界：终端命令（bash/pwsh）造成的文件修改无法回滚；恢复会覆盖对话
    // 期间的手动改动；steering 注入消息不显示按钮（只挂 data-chat-flow-kind=user）。

    function injectTurnActions(pluginCtx) {
      const postJson = async (path, body) => {
        const controller = new AbortController()
        const timer = window.setTimeout(() => controller.abort(), 8000)
        try {
          const resp = await fetch(path, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
            signal: controller.signal,
          })
          const json = await resp.json().catch(() => ({}))
          if (!resp.ok || !json.ok) throw new Error(json.error || `HTTP ${resp.status}`)
          return json
        } finally {
          window.clearTimeout(timer)
        }
      }

      // 打开的聊天就是 mainView 保留的会话——应用自己定位"当前会话"同款方式
      const currentSessionRow = () => {
        const snapshot = pluginCtx.sessions.list.getSnapshot()
        return Object.values(snapshot.byId).find((r) => (r.retainedBy?.mainView ?? 0) > 0) ?? null
      }

      // v53：50ms 轮询 + 共 20s 上限。原来 250ms × 12 次（3s）：绑定的建立通常在
      // 几十毫秒内完成，粗粒度轮询会把"等 10ms"放大成"等 250ms"。
      const promptChild = async (childId, content) => {
        for (let attempt = 0; attempt < 400; attempt++) {
          const session = pluginCtx.sessions.binding?.(childId)?.session
          if (session && typeof session.prompt === 'function') {
            const result = await session.prompt(content, 'queue')
            if (result && result.ok === false) throw new Error(result.error?.message || '发送失败')
            return
          }
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        throw new Error('新会话未能就绪，重发失败')
      }

      // 清空子会话继承的排队消息：fork 前缀里未消费的 inbox 插入事件会被子会话
      // 重建为"排队中"的气泡行（对话窗口里多出一条待发消息）。回滚语义是"撤销
      // 截断点之后的全部内容"，这些继承的排队项都属于被撤销的未来，一律移除。
      const clearInheritedQueue = async (childId) => {
        for (let attempt = 0; attempt < 200; attempt++) {
          const session = pluginCtx.sessions.binding?.(childId)?.session
          if (session && typeof session.updateQueue === 'function') {
            const queued = session.projections?.faceOf?.('inbox')?.getSnapshot()?.['next-turn'] ?? []
            for (const item of queued) {
              try {
                await session.updateQueue(item.id, { kind: 'remove' })
              } catch { /* 已被消费的条目按 no-op 处理 */ }
            }
            return
          }
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
      }

      // v53 性能埋点：只写 console（不落盘、不上报），用来定位"卡一下"到底卡在哪。
      // 宿主端日志解析 v52 已降到 ~15ms，如果仍慢，瓶颈就在客户端等待链。
      const PERF = []
      const mark = (label) => { PERF.push({ label, t: performance.now() }) }
      const reportPerf = (name) => {
        if (PERF.length < 2) { PERF.length = 0; return }
        const rows = []
        for (let i = 1; i < PERF.length; i++) {
          rows.push(`${PERF[i].label}=${(PERF[i].t - PERF[i - 1].t).toFixed(0)}ms`)
        }
        console.info(
          `[dsh-session-manager] ${name} 总耗时 ${(PERF[PERF.length - 1].t - PERF[0].t).toFixed(0)}ms → ${rows.join(' | ')}`,
        )
        PERF.length = 0
      }

      // 开一个"保留 beforeSeq 及其之前"的新会话；beforeSeq 为 null（首轮）则开全新会话
      const openTruncatedChild = async (sessionId, beforeSeq) => {
        const items = pluginCtx.workspaces.list.getSnapshot().items
        const ws = items.find((w) => (w.sessionIds ?? []).includes(sessionId))
        if (typeof beforeSeq === 'number') {
          const childId = await pluginCtx.sessions.fork({ sessionId, atSeq: beforeSeq })
          if (!childId) throw new Error('未能创建回滚会话')
          // v50：fork 只在源会话能解析到 workspace 时才自动登记；源本身是 stray
          // 时子会话同样没登记 → 重启后进「未分组」。这里补一道校验。
          await ensureRegistered(childId, ws?.workspaceId)
          // v55：把父会话的快照账本结转给子会话。
          // fork 的 seed 事件不触发插件的 session/event 监听器，所以子会话对继承
          // 来的历史一条备份都没有；而本流程随后会删掉父会话目录（连同它的
          // history-file）。不结转的话，每操作一次就把之前攒的文件备份全丢光。
          // 必须在删父会话之前做。
          try {
            const carried = await postJson('/api/session-history-carry', {
              fromSessionId: sessionId,
              toSessionId: childId,
              maxSeq: beforeSeq,
            })
            console.info(
              `[dsh-session-manager] 快照账本已结转：新增 ${carried.carried ?? 0} 条 / ${carried.blobs ?? 0} 个 blob（累计 ${carried.total ?? '?'} 条）`,
            )
          } catch (e) {
            console.warn('[dsh-session-manager] 快照账本结转失败（后续回滚将退化为日志反推）：', e)
          }
          return childId
        }
        const created = await pluginCtx.sessions.create(ws ? { workspaceId: ws.workspaceId } : {})
        const childId = typeof created === 'string' ? created : (created?.sessionId ?? created?.id ?? null)
        if (!childId) throw new Error('未能创建新会话')
        await ensureRegistered(childId, ws?.workspaceId)
        return childId
      }

      // v51：撤销此轮后，把这条消息原本的图片/文件也送进底部输入框。
      //
      // 为什么不用 localStorage：会话草稿 store 只持久化 `{draft, view, viewRequest}`
      // ——纯文本，没有附件字段，`dsh.conversation.<id>` 里塞多余键在下一次
      // 持久化时会被改写丢掉。附件必须走应用自己的输入通道。
      //
      // 通道：给 `[data-composer-input]`（Lexical 编辑器根节点）派发一个带
      // DataTransfer 的 paste 事件。官方 paste 命令读 `clipboardData.items` 里的
      // 文件并调 intakeFiles——与用户手动 Ctrl+V 粘贴图片完全同一条路径，
      // 不依赖任何未公开的 React 状态。
      //
      // 时序：composer 挂载后才拿得到节点，所以轮询等待；消息文本已在
      // openSession 之前写入草稿 store，这里只补附件。
      //
      // ── v56：附件要能跨重启存活 ────────────────────────────────────────
      // 上面那条通道只把附件放进输入框的**内存**状态，官方草稿 store 不持久化附件，
      // 所以「撤销 → 图片进输入框 → 关掉 DSH → 重开」只剩文字。这里给附件单开
      // 一层持久层：把附件描述（attachmentId/kind/name）存进 localStorage，
      // 重启后输入框挂载时再按 id 读回字节、用同一条 paste 通道注回去。
      const PENDING_PREFIX = 'dsh-session-manager.pendingAttachments.'
      const pendingSessions = new Set() // 有待发附件、尚未发出的会话
      const injectedThisPage = new Set() // 本页已注入过，避免与用户手动删除附件打架
      const injectedAt = new Map() // 注入时刻，用于"发出判定"的宽限期
      const injectedHost = new Map() // 注入到哪个输入框元素（元素变了 = 输入框被重建）
      let lastComposerSession = null // 上一次观察到的输入框所属会话（用于识别切换）

      // 存的是 { text, descs, sentinel }：
      //   · text     = 当初预填的原文，用来区分「原消息本来就没文字」和「草稿已被清空」
      //   · sentinel = 注入那一刻该会话的 updatedAt（= max(createdAt, lastPromptAt)）。
      //     lastPromptAt 只在**用户提交消息**（user/message + source.kind=user）时推进，
      //     所以「当前 updatedAt > sentinel」就等价于「这条草稿已经发出去了」——
      //     这是纯图片消息（没有文字可判断）唯一可靠的信号。
      const savePendingAttachments = (sessionId, descs, text) => {
        if (!sessionId || !Array.isArray(descs) || descs.length === 0) return
        try {
          localStorage.setItem(
            PENDING_PREFIX + sessionId,
            JSON.stringify({ text: String(text ?? ''), descs, sentinel: null }),
          )
          pendingSessions.add(sessionId)
        } catch (e) {
          console.warn('[dsh-session-manager] 待发附件持久化失败：', e)
        }
      }

      const loadPendingAttachments = (sessionId) => {
        try {
          const raw = localStorage.getItem(PENDING_PREFIX + sessionId)
          if (!raw) return { text: '', descs: [], sentinel: null }
          const parsed = JSON.parse(raw)
          if (Array.isArray(parsed)) return { text: '', descs: parsed, sentinel: null } // 兼容旧格式
          return {
            text: typeof parsed?.text === 'string' ? parsed.text : '',
            descs: Array.isArray(parsed?.descs) ? parsed.descs : [],
            sentinel: typeof parsed?.sentinel === 'number' ? parsed.sentinel : null,
          }
        } catch {
          return { text: '', descs: [], sentinel: null }
        }
      }

      /** 会话的 updatedAt（= max(createdAt, lastPromptAt)），读不到返回 null。 */
      const sessionUpdatedAt = (sessionId) => {
        try {
          const row = pluginCtx.sessions.list.getSnapshot()?.byId?.[sessionId]
          return typeof row?.updatedAt === 'number' ? row.updatedAt : null
        } catch {
          return null
        }
      }

      /** 注入成功后把哨兵写回记录，作为「之后是否已发出」的基准。 */
      const stampPendingSentinel = (sessionId) => {
        const at = sessionUpdatedAt(sessionId)
        if (at === null) return
        try {
          const payload = loadPendingAttachments(sessionId)
          if (payload.descs.length === 0) return
          localStorage.setItem(
            PENDING_PREFIX + sessionId,
            JSON.stringify({ text: payload.text, descs: payload.descs, sentinel: at }),
          )
        } catch { /* 忽略 */ }
      }

      const clearPendingAttachments = (sessionId) => {
        try {
          localStorage.removeItem(PENDING_PREFIX + sessionId)
        } catch { /* 忽略 */ }
        pendingSessions.delete(sessionId)
        injectedThisPage.delete(sessionId)
        injectedAt.delete(sessionId)
        injectedHost.delete(sessionId)
      }

      // 启动时把「还有待发附件」的会话捞进内存集合（没有值时零开销）
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i)
          if (key && key.startsWith(PENDING_PREFIX)) pendingSessions.add(key.slice(PENDING_PREFIX.length))
        }
      } catch { /* 忽略 */ }

      const pasteFilesIntoComposer = (host, files) => {
        const dt = new DataTransfer()
        for (const file of files) dt.items.add(file)
        host.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
        )
      }

      // v58：注入必须**单一路径 + 在途锁**。
      //
      // 之前有两个注入源——撤销流程自己注一次、观察器/轮询的恢复又注一次；而注入是
      // 异步的（要按 attachmentId 读回字节），两边都能通过"还没注入过"的检查，
      // 于是各粘一遍：1~2 张图变成 2~4 张。现在只有 injectPendingFor 会派发 paste，
      // 且同一会话同时只允许一个在途注入。
      const injectInFlight = new Set()

      /** 唯一的注入出口：读回字节 → 二次确认 → 派发一次 paste。返回实际注入数。 */
      const injectPendingFor = async (sessionId, host) => {
        if (!sessionId || !host) return 0
        if (injectInFlight.has(sessionId)) return 0
        injectInFlight.add(sessionId)
        try {
          // 二次确认：可能已被别的路径注入（或用户自己贴了）
          if (host.querySelector('[data-composer-chip]')) {
            injectedThisPage.add(sessionId)
            injectedHost.set(sessionId, host)
            if (!injectedAt.has(sessionId)) injectedAt.set(sessionId, Date.now())
            return 0
          }
          const payload = loadPendingAttachments(sessionId)
          if (payload.descs.length === 0) {
            clearPendingAttachments(sessionId)
            return 0
          }
          const files = []
          for (const desc of payload.descs) {
            const att = await attachFromHistory(desc)
            if (att) files.push(att.file)
          }
          if (files.length === 0) {
            console.warn('[dsh-session-manager] 待发附件读回失败（对象可能已被清理）：', payload.descs.length)
            return 0
          }
          // 读字节是异步的：这期间输入框可能已经挂上附件了，再确认一次
          if (!host.isConnected) return 0
          if (host.querySelector('[data-composer-chip]')) {
            injectedThisPage.add(sessionId)
            injectedHost.set(sessionId, host)
            injectedAt.set(sessionId, Date.now())
            return 0
          }
          pasteFilesIntoComposer(host, files)
          injectedThisPage.add(sessionId)
          injectedHost.set(sessionId, host)
          injectedAt.set(sessionId, Date.now())
          // v59：记下注入时刻的 updatedAt 作为哨兵，之后它一旦推进就说明草稿已发出
          stampPendingSentinel(sessionId)
          console.info(`[dsh-session-manager] 已回填 ${files.length} 个待发附件`)
          return files.length
        } catch (e) {
          console.warn('[dsh-session-manager] 回填待发附件失败：', e)
          return 0
        } finally {
          injectInFlight.delete(sessionId)
        }
      }

      // v56：输入框挂载后，把该会话「待发附件」注回去（重启后的恢复路径）。
      //
      // 判定顺序很重要：
      //   · 输入框已经有 chip  → 说明已注入过，跳过（否则会跟用户手动删附件打架）
      //   · 文本为空且没有 chip → 说明草稿已发出/清空，待发附件使命完成，删掉记录
      //   · 文本非空、没有 chip → 正是重启后的场景，按 id 读回字节注入
      const restorePendingAttachments = async () => {
        if (pendingSessions.size === 0) return
        const host = document.querySelector('[data-composer-input]')
        if (!host) return
        const sessionId = currentSessionRow()?.id
        if (!sessionId) return
        // v57：会话切换 / 输入框重建时，之前注入的 chip 已随旧 DOM 销毁，
        // 必须把"已注入"标记重置，否则切回来就再也不注入了（重启才恢复）。
        // 放在待办判断之前——切到没有待办附件的会话也要更新基准。
        if (lastComposerSession !== sessionId) {
          for (const sid of [lastComposerSession, sessionId]) {
            if (!sid) continue
            injectedThisPage.delete(sid)
            injectedAt.delete(sid)
            injectedHost.delete(sid)
          }
          lastComposerSession = sessionId
        }
        if (!pendingSessions.has(sessionId)) return
        const payload = loadPendingAttachments(sessionId)
        // v59：哨兵判定。updatedAt = max(createdAt, lastPromptAt)，而 lastPromptAt 只在
        // 用户提交消息（user/message + source.kind=user）时推进——所以它一旦越过
        // 「注入那一刻」的基准，就说明这条草稿已经发出去了。纯图片消息没有文字可
        // 判断，这是唯一可靠的信号；放在 chip/文本判定之前，发出后立即生效。
        if (payload.sentinel !== null) {
          const current = sessionUpdatedAt(sessionId)
          if (current !== null && current > payload.sentinel + 250) {
            console.info('[dsh-session-manager] 该草稿已发出，清除待发附件记录')
            clearPendingAttachments(sessionId)
            return
          }
        }
        const hasChips = host.querySelector('[data-composer-chip]') !== null
        const text = String(host.textContent ?? '').trim()
        // 已经有附件：说明注入成功（或用户自己贴了），记住别再重复注
        if (hasChips) {
          injectedThisPage.add(sessionId)
          injectedHost.set(sessionId, host)
          if (!injectedAt.has(sessionId)) injectedAt.set(sessionId, Date.now())
          return
        }
        // 本页注入过、且还是同一个输入框元素：等宽限期后若 chip 与文本都没了，
        // 视为"已发出/已清空"。元素变了则说明输入框被重建 → 需要重新注入。
        if (injectedThisPage.has(sessionId) && injectedHost.get(sessionId) === host) {
          const at = injectedAt.get(sessionId) ?? 0
          if (Date.now() - at > 5000 && text === '') clearPendingAttachments(sessionId)
          return
        }
        if (payload.descs.length === 0) {
          clearPendingAttachments(sessionId)
          return
        }
        // 原文有文字、但输入框已经空了 → 草稿被发出或清空，记录作废。
        // （原文本来就没文字时不走这条：那种情况输入框天然是空的，仍需注入。）
        if (payload.text !== '' && text === '') {
          clearPendingAttachments(sessionId)
          return
        }
        await injectPendingFor(sessionId, host)
      }

      // 撤销后立刻回填：等输入框挂载（最多 4s），然后走**同一条**注入路径。
      // 不再自己派发 paste——否则会和观察器/轮询的恢复注入撞车，图片翻倍。
      const ensurePendingInjected = async (sessionId, timeoutMs = 4000) => {
        const deadline = Date.now() + timeoutMs
        while (Date.now() < deadline) {
          if (!pendingSessions.has(sessionId)) return // 已发出/已作废
          const host = document.querySelector('[data-composer-input]')
          if (host && currentSessionRow()?.id === sessionId) {
            if (host.querySelector('[data-composer-chip]')) return
            const injected = await injectPendingFor(sessionId, host)
            if (injected > 0 || injectedThisPage.has(sessionId)) return
          }
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
      }

      // 撤销此轮（v25）：文件恢复到该轮之前 → fork 截掉这条消息及其后 → 打开
      // 新会话 → 删原会话 → 这条消息的文本**预填进底部输入框**，用应用自己的
      // 发送键重新发出即可。
      // 预填方式：写入会话草稿的持久层 dsh.conversation.<sessionId>（裸 state
      // JSON），必须在 openSession 之前写——composer 挂载创建 store 时才水合。
      // fork 截在回合边界（beforeSeq），不再产生"已完成"合成尾迹。
      // restoreFiles=false 时只回滚对话、文件保持不动（v49 弹窗勾选框）。
      // v53：清排队与回填附件原来是**阻塞等待**：
      // 分别最多轮询 12×250ms(3s) 和 40×250ms(10s)。它们都排在 openSession 之后、
      // 删原会话之前，用户看到的就是"点完卡一会儿"。实际上：
      //   · 清排队只要子会话绑定就绪，晚几百毫秒做也来得及（气泡是异步出现的）；
      //   · 回填附件只影响输入框内容，更不该挡住收尾。
      // 改为后台任务：关键路径只等 fork + openSession，其余 fire-and-forget，
      // 失败也只记日志（不阻断删除原会话）。
      const runDetached = (label, task) => {
        void (async () => {
          try {
            await task()
          } catch (e) {
            console.warn(`[dsh-session-manager] ${label}失败（不影响主流程）：`, e)
          }
        })()
      }

      // v54：长会话回滚的"正在处理"提示。
      //
      // 官方 sessions.fork() 要在宿主里重建"截断点之前"的全部事件再落盘——撤回到
      // 越早的轮次，前缀越大：实测 188 轮的会话撤到第 40 轮要复制 11.7MB，整篇
      // 50MB 的会话甚至接近全量。这段是宿主串行工作量，插件无法缩短，但**必须给出
      // 反馈**——否则用户看到的是"点了没反应、三五秒后才跳"，以为卡死。
      //
      // 渲染走 shell.overlay 插槽（不向 document.body 追加节点，遵守插件规范）。
      const showProgress = (text) => seSetProgress(text)
      const hideProgress = () => seSetProgress(null)

      const doUndoTurn = async (sessionId, info, restoreFiles = true) => {
        PERF.length = 0
        mark('开始')
        showProgress('正在回滚对话…')
        try {
          if (restoreFiles) {
            await postJson('/api/session-files-restore', {
              sessionId,
              keepSeq: typeof info.beforeSeq === 'number' ? info.beforeSeq : -1,
            })
            mark('文件回滚')
          }
          showProgress('正在截断对话…')
          const childId = await openTruncatedChild(sessionId, info.beforeSeq)
          mark('fork')
          const text = info.userText ?? ''
          if (text.trim()) {
            try {
              localStorage.setItem(`dsh.conversation.${childId}`, JSON.stringify({ draft: text, view: null, viewRequest: null }))
            } catch (e) {
              console.warn('[dsh-session-manager] 输入框预填失败：', e)
            }
          }
          showProgress('正在打开新会话…')
          // v62（A 方案）：登记"待确认的撤销"。原会话**先不删除**——
          // 聊天区上方会出现折叠条，用户可以点「撤销」把文件与对话一起还原；
          // 一旦在这个子会话里发出新消息，原会话及其文件备份才会被永久删除。
          let rollbackRegistered = false
          try {
            await postJson('/api/session-rollback-begin', {
              childId,
              originalId: sessionId,
              keepSeq: typeof info.beforeSeq === 'number' ? info.beforeSeq : -1,
              turn: info.turn,
            })
            rollbackRegistered = true
          } catch (e) {
            console.warn('[dsh-session-manager] 登记待确认撤销失败，退化为直接删除原会话：', e)
          }
          await pluginCtx.uiWorkspace.openSession(childId)
          mark('openSession')
          // 登记失败时保持旧行为（直接删掉原会话），避免侧栏留下一个无法撤销的重复会话
          if (!rollbackRegistered) {
            runDetached('删除原会话', async () => {
              await postJson('/api/session-delete', { sessionId })
            })
          }
          // 以下两件事移出关键路径（见上方注释）
          runDetached('清空继承排队', () => clearInheritedQueue(childId))
          if (Array.isArray(info.userAttachments) && info.userAttachments.length > 0) {
            // v56：先把附件描述持久化，再注入。这样即使注入失败、或用户此刻关掉
            // DSH，重启后仍能按 attachmentId 读回字节重新注入（官方草稿 store
            // 只存文本，输入框里的附件是纯内存状态）。
            // v58：注入只走 ensurePendingInjected → injectPendingFor 这一条路径，
            // 不再在这里直接派发 paste（否则会与观察器/轮询的恢复注入撞车）。
            savePendingAttachments(childId, info.userAttachments, text)
            runDetached('回填附件', () => ensurePendingInjected(childId))
          }
          // v62：原会话保留，等用户发出新消息再收尾删除（finalizeSettledRollbacks）
          runDetached('刷新撤销状态', () => refreshRollbackState())
          mark('登记待确认')
          reportPerf('撤销此轮')
        } catch (e) {
          // v65：失败时用 error 级覆盖 info 提示条（官方 error 级走 toast，
          // 常驻条被替换掉，用户也能看到真实原因）
          seNoticeError(`回滚失败：${e && e.message ? e.message : e}`)
          throw e
        } finally {
          hideProgress()
        }
      }

      // 删除消息（v42）：只截断对话，**不动任何文件**——不调用文件恢复、
      // 不预填输入框。截断点同撤销（回合边界），子会话打开后删除原会话。
      const doDeleteMessage = async (sessionId, info) => {
        PERF.length = 0
        mark('开始')
        showProgress('正在截断对话…')
        try {
          const childId = await openTruncatedChild(sessionId, info.beforeSeq)
          mark('fork')
          showProgress('正在打开新会话…')
          await pluginCtx.uiWorkspace.openSession(childId)
          mark('openSession')
          runDetached('清空继承排队', () => clearInheritedQueue(childId))
          await postJson('/api/session-delete', { sessionId })
          mark('删原会话')
          reportPerf('删除消息')
        } finally {
          hideProgress()
        }
      }

      let busy = false
      const setBusy = (value) => {
        busy = value
        for (const el of document.querySelectorAll('.dsh-sd-maction')) {
          el.setAttribute('aria-busy', value ? 'true' : 'false')
        }
      }
      const fail = (button, e) => {
        console.error('[dsh-session-manager] 操作失败：', e)
        if (button) {
          button.classList.add('dsh-sd-failed')
          button.title = `操作失败：${e && e.message ? e.message : e}`
          window.setTimeout(() => {
            button.classList.remove('dsh-sd-failed')
            button.removeAttribute('title')
          }, 6000)
        }
      }

      const guard = (tag, button) => {
        if (busy) {
          return null
        }
        const row = currentSessionRow()
        if (!row?.id) {
          return null
        }
        if (row.running) {
          fail(button, new Error('会话正在运行，请等当前回合结束'))
          return null
        }
        return row.id
      }

      // ── 内联编辑（v21）：点击铅笔后，消息原地变成编辑框 ──────────────────
      // 布局参考 ZCode 的 ChatPromptEditor：附件 chips 区 + 自增高 textarea +
      // 底部工具栏（左提示、右 取消/发送）。支持拖入文件与粘贴图片：
      //   图片（png/jpeg/webp/gif）→ base64 内联进 prompt content
      //   其他文件 → fileUpload.upload(childId, …) 取 receiptId 进 prompt content
      let editing = null

      const teardownEdit = () => {
        if (!editing) return
        editing.stopWatchdog?.()
        editing.flowItem.classList.remove('dsh-sd-editing')
        editing.editor.remove()
        for (const att of editing.files) {
          if (att.objectUrl) URL.revokeObjectURL(att.objectUrl)
        }
        editing = null
      }

      const readFileBase64 = (file) => new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          const result = String(reader.result ?? '')
          const index = result.indexOf(',')
          resolve(index === -1 ? '' : result.slice(index + 1))
        }
        reader.onerror = () => reject(new Error(`读取失败：${file.name}`))
        reader.readAsDataURL(file)
      })

      // ── v51：把历史附件读回编辑框 ─────────────────────────────────────────
      // 日志里的图片/文件只是持久引用（sha256:…），文本之外的内容此前一律丢失。
      // 素材按内容寻址存在 DSH_HOME/attachments/v1 下、对象不可变，所以能原样
      // 读回：图片走宿主 /api/session-attachment 取 base64（浏览器碰不到该目录），
      // 文件沿用 fileUpload 的既有语义——回填时只要能重发即可。
      const base64ToFile = (base64, name, mediaType) => {
        const binary = atob(base64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        return new File([bytes], name, { type: mediaType ?? 'application/octet-stream' })
      }

      /** 把 turn-info 返回的附件描述读成编辑框可用的 att 对象；失败返回 null */
      const attachFromHistory = async (desc) => {
        try {
          const resp = await postJson('/api/session-attachment', {
            attachmentId: desc.attachmentId,
            kind: desc.kind,
          })
          const file = base64ToFile(resp.base64, desc.name, desc.kind === 'image' ? desc.mediaType : null)
          return {
            file,
            name: desc.name,
            image: desc.kind === 'image',
            mediaType: desc.kind === 'image' ? (desc.mediaType ?? 'image/png') : null,
            base64: desc.kind === 'image' ? resp.base64 : null,
            objectUrl: desc.kind === 'image' ? URL.createObjectURL(file) : null,
          }
        } catch (e) {
          console.warn('[dsh-session-manager] 历史附件读回失败：', desc.attachmentId, e)
          return null
        }
      }

      // v60：附件限制对齐官方（`dsh-attachment-local` 的 Config 默认值，本机 profile
      // 未覆盖）：图片单张 20MB、单条消息最多 20 张、图片总量 200MB。
      // 之前是自定的 10 个 / 8MB，比官方更严——第 11 张、9MB 的图都会被拒。
      // 非图片文件官方没有硬限制，这里只挡明显的异常值（超过 200MB 的单文件）。
      const SE_IMAGE_MAX_BYTES = 20 * 1024 * 1024
      const SE_IMAGE_MAX_COUNT = 20
      const SE_IMAGE_MAX_TOTAL_BYTES = 200 * 1024 * 1024
      const SE_FILE_MAX_BYTES = 200 * 1024 * 1024
      const SE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

      const addEditorFiles = async (fileList) => {
        if (!editing) return
        for (const file of fileList) {
          const isImage = SE_IMAGE_TYPES.includes(file.type)
          if (isImage) {
            const imageCount = editing.files.filter((att) => att.image).length
            if (imageCount >= SE_IMAGE_MAX_COUNT) {
              editing.setHint(`图片最多 ${SE_IMAGE_MAX_COUNT} 张`)
              continue
            }
            if (file.size > SE_IMAGE_MAX_BYTES) {
              editing.setHint(`图片超过 ${SE_IMAGE_MAX_BYTES / 1024 / 1024}MB：${file.name || '未命名'}`)
              continue
            }
            const imageBytes = editing.files
              .filter((att) => att.image)
              .reduce((sum, att) => sum + (att.file?.size ?? 0), 0)
            if (imageBytes + file.size > SE_IMAGE_MAX_TOTAL_BYTES) {
              editing.setHint(`图片总量超过 ${SE_IMAGE_MAX_TOTAL_BYTES / 1024 / 1024}MB`)
              continue
            }
          } else if (file.size > SE_FILE_MAX_BYTES) {
            editing.setHint(`文件超过 ${SE_FILE_MAX_BYTES / 1024 / 1024}MB：${file.name || '未命名'}`)
            continue
          }
          const att = {
            file,
            name: file.name || '图片.png',
            image: isImage,
            mediaType: isImage ? file.type : null,
            base64: null,
            objectUrl: isImage ? URL.createObjectURL(file) : null,
          }
          if (isImage) {
            try {
              att.base64 = await readFileBase64(file)
            } catch (e) {
              editing.setHint(e.message)
              continue
            }
          }
          editing.files.push(att)
        }
        editing.renderChips()
      }

      const enterEdit = async (turn, button) => {
        const sessionId = guard('edit', button)
        if (!sessionId) return
        setBusy(true)
        let info
        try {
          info = await postJson('/api/session-turn-info', { sessionId, turn })
        } catch (e) {
          setBusy(false)
          fail(button, e)
          return
        }
        setBusy(false)
        try {
          // 用轮号**现查**消息行：点击到请求返回之间 React 可能已重渲染，
          // 点击时捕获的节点可能已被替换（挂上去就"隐身"了）
          const flowItem =
            document.querySelector(`[data-chat-flow-kind="user"][data-chat-turn="${turn}"]`) ??
            button.closest('[data-chat-flow-kind="user"][data-chat-turn]')
          if (!flowItem || !flowItem.isConnected) {
            fail(button, new Error('未定位到该消息'))
            return
          }
          openEditor(flowItem, sessionId, info)
        } catch (e) {
          fail(button, e)
        }
      }

      // 在指定的消息行上打开内联编辑框（enterEdit 与回滚后的自动编辑共用）
      const openEditor = (flowItem, sessionId, info) => {
        if (editing) teardownEdit()

        const editor = document.createElement('div')
        editor.className = 'dsh-sd-editor'
        const chips = document.createElement('div')
        chips.className = 'dsh-sd-atts'
        const textarea = document.createElement('textarea')
        textarea.className = 'dsh-sd-edit-textarea'
        textarea.value = info.userText ?? ''
        textarea.placeholder = '输入修改后的消息'
        const bar = document.createElement('div')
        bar.className = 'dsh-sd-edit-bar'
        const hint = document.createElement('span')
        hint.className = 'dsh-sd-edit-hint'
        hint.textContent = '可拖入文件或粘贴图片，Enter 发送，Shift+Enter 换行'
        const actions = document.createElement('div')
        actions.className = 'dsh-sd-edit-actions'
        const cancelBtn = document.createElement('button')
        cancelBtn.type = 'button'
        cancelBtn.className = 'dsh-sd-action'
        cancelBtn.textContent = '取消'
        const sendBtn = document.createElement('button')
        sendBtn.type = 'button'
        sendBtn.className = 'dsh-sd-send'
        sendBtn.textContent = '发送'
        actions.append(cancelBtn, sendBtn)
        bar.append(hint, actions)
        editor.append(chips, textarea, bar)

        const state = {
          flowItem,
          turn: info.turn,
          sessionId, info, editor, textarea, sendBtn,
          files: [],
        }
        state.setHint = (message) => {
          hint.textContent = message
          window.setTimeout(() => {
            if (editing === state) hint.textContent = '可拖入文件或粘贴图片，Enter 发送，Shift+Enter 换行'
          }, 4000)
        }
        state.renderChips = () => {
          chips.textContent = ''
          editing.files.forEach((att, index) => {
            const chip = document.createElement('div')
            chip.className = att.image ? 'dsh-sd-att dsh-sd-att-img' : 'dsh-sd-att'
            if (att.image && att.objectUrl) {
              const img = document.createElement('img')
              img.className = 'dsh-sd-att-thumb'
              img.src = att.objectUrl
              img.alt = att.name
              chip.appendChild(img)
            } else {
              const name = document.createElement('span')
              name.className = 'dsh-sd-att-name'
              name.textContent = att.name
              name.title = att.name
              chip.appendChild(name)
            }
            const remove = document.createElement('button')
            remove.type = 'button'
            remove.className = 'dsh-sd-att-remove'
            remove.textContent = '×'
            remove.setAttribute('aria-label', '移除附件')
            remove.addEventListener('click', (ev) => {
              ev.stopPropagation()
              if (!editing) return
              editing.files.splice(index, 1)
              if (att.objectUrl) URL.revokeObjectURL(att.objectUrl)
              editing.renderChips()
            })
            chip.appendChild(remove)
            chips.appendChild(chip)
          })
          chips.style.display = editing.files.length > 0 ? '' : 'none'
        }
        editing = state

        // v51：把这条消息原本带的图片/文件一并回填（此前只回填文本）。
        // 异步读回，读不到的（对象已被清理/损坏）只是少一个 chip，不阻断编辑。
        const history = Array.isArray(info.userAttachments) ? info.userAttachments : []
        if (history.length > 0) {
          void (async () => {
            for (const desc of history) {
              if (editing !== state) return // 期间已被取消/重开
              const att = await attachFromHistory(desc)
              if (!att || editing !== state) continue
              state.files.push(att)
              state.renderChips()
            }
          })()
        }

        textarea.addEventListener('input', () => {
          textarea.style.height = 'auto'
          textarea.style.height = Math.min(textarea.scrollHeight, window.innerHeight * 0.4) + 'px'
        })
        textarea.addEventListener('keydown', (ev) => {
          if (ev.key === 'Escape') {
            ev.preventDefault()
            ev.stopPropagation()
            teardownEdit()
            return
          }
          // 中文输入法组字过程中的 Enter 不触发发送
          if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
            ev.preventDefault()
            void submitEdit()
          }
        })
        textarea.addEventListener('paste', (ev) => {
          const files = [...(ev.clipboardData?.files ?? [])]
          if (files.length > 0) {
            ev.preventDefault()
            void addEditorFiles(files)
          }
        })
        editor.addEventListener('dragover', (ev) => {
          if (![...(ev.dataTransfer?.types ?? [])].includes('Files')) return
          ev.preventDefault()
          ev.dataTransfer.dropEffect = 'copy'
          editor.classList.add('dsh-sd-drag')
        })
        editor.addEventListener('dragleave', () => editor.classList.remove('dsh-sd-drag'))
        editor.addEventListener('drop', (ev) => {
          ev.preventDefault()
          editor.classList.remove('dsh-sd-drag')
          const files = [...(ev.dataTransfer?.files ?? [])]
          if (files.length > 0) void addEditorFiles(files)
        })
        cancelBtn.addEventListener('click', () => teardownEdit())
        sendBtn.addEventListener('click', () => void submitEdit())

        flowItem.classList.add('dsh-sd-editing')
        flowItem.appendChild(editor)
        editing.renderChips()
        textarea.focus()
        textarea.style.height = Math.min(textarea.scrollHeight, window.innerHeight * 0.4) + 'px'
        textarea.setSelectionRange(textarea.value.length, textarea.value.length)

        // 看门狗：React 重渲染可能替换消息行节点（class 也会被重置）。
        // 定时核对编辑器是否还挂在"活的"消息行上，不在就搬迁过去——
        // 否则编辑框会挂在已脱离文档的旧节点上，表现为"点编辑没反应"。
        const ensureAttached = () => {
          if (editing !== state) return
          const live = document.querySelector(`[data-chat-flow-kind="user"][data-chat-turn="${info.turn}"]`)
          if (!live || !live.isConnected) return
          if (live !== state.flowItem) {
            state.flowItem.classList.remove('dsh-sd-editing')
            state.flowItem = live
            live.appendChild(state.editor)
          } else if (!live.contains(state.editor)) {
            live.appendChild(state.editor)
          }
          if (!live.classList.contains('dsh-sd-editing')) live.classList.add('dsh-sd-editing')
        }
        const watchdog = window.setInterval(ensureAttached, 300)
        state.stopWatchdog = () => window.clearInterval(watchdog)
      }

      const submitEdit = async () => {
        if (!editing || busy) return
        const text = editing.textarea.value
        const files = [...editing.files]
        if (!text.trim() && files.length === 0) return
        const { sessionId, info, sendBtn, textarea } = editing
        setBusy(true)
        sendBtn.setAttribute('aria-busy', 'true')
        textarea.setAttribute('readonly', 'readonly')
        try {
          PERF.length = 0
          mark('开始')
          showProgress('正在回滚对话…')
          await postJson('/api/session-files-restore', {
            sessionId,
            keepSeq: typeof info.beforeSeq === 'number' ? info.beforeSeq : -1,
          })
          mark('文件回滚')
          showProgress('正在截断对话…')
          const childId = await openTruncatedChild(sessionId, info.beforeSeq)
          mark('fork')
          showProgress('正在打开新会话…')
          await pluginCtx.uiWorkspace.openSession(childId)
          mark('openSession')
          // v53：清排队移出关键路径（原来最多阻塞 3s）；重发本身不依赖它
          runDetached('清空继承排队', () => clearInheritedQueue(childId))
          const parts = []
          for (const att of files) {
            if (att.image) {
              parts.push({ type: 'image', mediaType: att.mediaType, data: att.base64, name: att.name })
            } else {
              const uploaded = await pluginCtx.fileUpload.upload(childId, att.file, att.file.name)
              const receiptId = uploaded?.receiptId ?? uploaded?.value?.receiptId
              if (!receiptId) throw new Error(`文件上传失败：${att.name}`)
              parts.push({ type: 'file', receiptId })
            }
          }
          mark('上传附件')
          if (text.trim()) parts.push({ type: 'text', text })
          await promptChild(childId, parts)
          mark('发送')
          teardownEdit()
          await postJson('/api/session-delete', { sessionId })
          mark('删原会话')
          reportPerf('编辑重发')
          setBusy(false)
        } catch (e) {
          // 失败保持编辑框打开，可修改后重试
          setBusy(false)
          sendBtn.setAttribute('aria-busy', 'false')
          textarea.removeAttribute('readonly')
          fail(sendBtn, e)
        } finally {
          hideProgress()
        }
      }

      // 撤销此轮：先取轮次信息（含将被回滚的文件清单）再弹确认框
      const openUndo = async (turn, button) => {
        const sessionId = guard('undo', button)
        if (!sessionId) return
        if (editing) teardownEdit()
        setBusy(true)
        let info
        const tTurn = performance.now()
        try {
          info = await postJson('/api/session-turn-info', { sessionId, turn })
        } catch (e) {
          setBusy(false)
          fail(button, e)
          return
        }
        // v53 埋点：点 ↺ 到确认框出现之间的真实耗时（用户感知的"卡"就在这段）
        console.info(
          `[dsh-session-manager] 撤销确认框准备 ${(performance.now() - tTurn).toFixed(0)}ms（turn-info + 受影响文件扫描）`,
        )
        setBusy(false)
        const files = Array.isArray(info.files) ? info.files : []
        const shown = files.slice(0, 8)
        const more = files.length - shown.length
        // 无文件时只留问句，不显示"以下已修改文件…"那行
        const description = shown.length === 0
          ? '确认回滚到本轮对话吗？'
          : `确认回滚到本轮对话吗？以下已修改文件将会被回滚：\n${shown.join('\n')}${more > 0 ? `\n…另有 ${more} 个文件` : ''}`
        // 勾选框：默认选中=回滚文件；取消勾选则只回滚对话、保留文件
        const checkbox = files.length === 0
          ? null
          : { label: '同时回滚已修改的文件', initial: true }
        seSetDialog({
          title: '撤销此轮',
          description,
          confirmLabel: '撤销',
          checkbox,
          onConfirm: async (text, checked) => {
            setBusy(true)
            try {
              await doUndoTurn(sessionId, info, checked !== false)
              setBusy(false)
            } catch (e) {
              setBusy(false)
              fail(button, e)
            }
          },
        })
      }

      // 删除消息（v42）：只删除这条消息及其后的对话，文件保持不动
      const openDeleteMessage = (turn, button) => {
        const sessionId = guard('delete', button)
        if (!sessionId) return
        if (editing) teardownEdit()
        seSetDialog({
          title: '删除消息',
          description: '确认删除此消息吗？\n已修改文件将会保留，不会被删除/回滚。',
          confirmLabel: '删除',
          onConfirm: async () => {
            setBusy(true)
            try {
              const info = await postJson('/api/session-turn-info', { sessionId, turn })
              await doDeleteMessage(sessionId, info)
              setBusy(false)
            } catch (e) {
              setBusy(false)
              fail(button, e)
            }
          },
        })
      }

      const makeButton = (kind, turn) => {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'dsh-sd-maction'
        button.setAttribute('aria-busy', busy ? 'true' : 'false')
        if (kind === 'edit') {
          button.setAttribute('aria-label', '编辑重发这条消息')
          button.innerHTML = SE_PENCIL_SVG
          attachTooltip(button, () => '编辑消息')
          button.addEventListener('click', (ev) => {
            ev.preventDefault()
            ev.stopPropagation()
            void enterEdit(turn, button)
          })
        } else if (kind === 'delete') {
          button.setAttribute('aria-label', '删除这条消息（不回滚文件）')
          button.innerHTML = SE_TRASH_SVG
          attachTooltip(button, () => '删除消息')
          button.addEventListener('click', (ev) => {
            ev.preventDefault()
            ev.stopPropagation()
            openDeleteMessage(turn, button)
          })
        } else {
          button.setAttribute('aria-label', '撤销这条消息及其后的对话')
          button.innerHTML = SE_RESTORE_SVG
          attachTooltip(button, () => '撤销此轮')
          button.addEventListener('click', (ev) => {
            ev.preventDefault()
            ev.stopPropagation()
            void openUndo(turn, button)
          })
        }
        return button
      }

      // 在未处理的用户消息操作行（复制按钮后）插入按钮组
      // （编辑态的存活由 openEditor 的看门狗维护，这里只负责补挂按钮）
      //
      // v54：支持传入 root 做**增量扫描**。原来每次 DOM 变动都对整个 document
      // 跑 querySelectorAll('div[data-clock="start"]')——长对话有几千个节点、
      // 且流式输出时 DOM 每秒变动几十次，主线程被反复全量扫描，表现为"卡三五秒"。
      // 现在只扫 MutationRecord 真正涉及的子树。
      const scan = (root = document) => {
        const rows = root.querySelectorAll('div[data-clock="start"]')
        for (const row of rows) {
          if (row.querySelector('.dsh-sd-mactions')) continue
          const owner = row.closest('[data-chat-flow-kind="user"][data-chat-turn]')
          if (!owner) continue
          const turn = Number(owner.getAttribute('data-chat-turn'))
          if (!Number.isSafeInteger(turn) || turn < 1) continue
          const copyButton = row.querySelector('button')
          const group = document.createElement('span')
          group.className = 'dsh-sd-mactions'
          // 顺序（应用户要求）：复制 → 撤销（中间）→ 编辑 → 删除
          group.appendChild(makeButton('undo', turn))
          group.appendChild(makeButton('edit', turn))
          group.appendChild(makeButton('delete', turn))
          if (copyButton) copyButton.after(group)
          else row.appendChild(group)
        }
      }

      // v54：「未分组」分组的隐藏（替代原来的 CSS `div:has(> …)`）。
      //
      // 为什么换掉 CSS `:has()`：那条规则的选择器主干是裸 `div`，浏览器要为
      // 页面上**每一个** div 求 `:has()`，且 DOM 一变就整棵样式树失效重算。
      // 长对话上万个节点 + 流式输出高频变动 → 主线程被样式重算吃掉几秒，
      // 正是"总是慢三五秒"的根因。
      //
      // 新做法：只用一次 attribute 选择器找到组头行（`data-row-key="workspace:"`,
      // key 为空即 stray 组），给它的父容器打内联 display:none。内联样式优先级
      // 足够、且不参与选择器匹配，浏览器无需为其它节点重算。
      const hideUngroupedGroups = (root = document) => {
        const heads = root.querySelectorAll('[data-row-key="workspace:"]')
        for (const head of heads) {
          const section = head.parentElement
          if (!section || section.dataset.dshSdHidden === '1') continue
          section.dataset.dshSdHidden = '1'
          section.style.display = 'none'
        }
      }

      // v66：批量模式的行首复选框。
      //
      // 复选框塞进官方的**行首 16px 状态格**（行元素的第一个 span），
      // 布局完全不变；批量模式下用 CSS 把该格里原有的状态点淡出。
      // 复选框自身 pointer-events:none——点击一律由行级 capture 监听器处理，
      // 避免"点框"和"点行"两条路径重复切换。
      const syncBatchRows = (root = document) => {
        const on = seBatch.active
        document.documentElement.classList.toggle('dsh-sd-batch-mode', on)
        const rows = root.querySelectorAll('[data-row-key^="session:"]')
        for (const row of rows) {
          const key = row.getAttribute('data-row-key') ?? ''
          const id = key.slice('session:'.length)
          if (!id) continue
          if (!on) {
            row.removeAttribute('data-batch-selected')
            const stale = row.querySelector('.dsh-sd-row-check')
            if (stale) stale.remove()
            continue
          }
          const selected = seBatch.selected.has(id)
          if (selected) row.setAttribute('data-batch-selected', 'true')
          else row.removeAttribute('data-batch-selected')
          const cell = row.firstElementChild
          if (!cell) continue
          let box = cell.querySelector('.dsh-sd-row-check')
          if (!box) {
            box = document.createElement('span')
            box.className = 'dsh-sd-row-check'
            box.setAttribute('aria-hidden', 'true')
            box.innerHTML = SE_CHECK_MARK_SVG
            cell.appendChild(box)
          }
          box.dataset.checked = selected ? 'true' : 'false'
        }
      }

      // React 重渲染会抹掉注入节点；观察 DOM 变化自动补挂。
      //
      // v54：三处收紧，避免长对话下反复全量扫描主线程：
      //   ① 只扫 MutationRecord 涉及的子树（增量），不再整篇 querySelectorAll；
      //   ② 合并到下一帧（rAF）而不是 microtask——流式输出时 DOM 每秒变动几十
      //      次，rAF 天然把同帧内的多次变动合并成一次扫描；
      //   ③ 只关心「新增了节点」的记录（字符/属性变化与我们无关），进一步减免。
      let rafId = 0
      const pendingScopes = new Set()
      const observer = new MutationObserver((records) => {
        let sawAddition = false
        for (const record of records) {
          if (record.addedNodes.length === 0) continue
          sawAddition = true
          for (const node of record.addedNodes) {
            if (node.nodeType !== 1) continue
            // 我们自己的按钮插入会再次触发 observer，跳过以免自激
            if (node.classList?.contains('dsh-sd-mactions')) continue
            if (node.classList?.contains('dsh-sd-row-check')) continue
            pendingScopes.add(node)
          }
        }
        if (!sawAddition || pendingScopes.size === 0) return
        if (rafId !== 0) return
        rafId = window.requestAnimationFrame(() => {
          rafId = 0
          const scopes = [...pendingScopes]
          pendingScopes.clear()
          for (const scope of scopes) {
            if (!scope.isConnected) continue
            try {
              scan(scope)
              if (SE_HIDE_UNGROUPED) hideUngroupedGroups(scope)
            } catch (e) {
              console.warn('[dsh-session-manager] 注入扫描异常：', e.message)
            }
          }
          // v56：输入框可能刚挂载 → 补注重启前遗留的待发附件（无待办时立即返回）
          if (pendingSessions.size > 0) void restorePendingAttachments()
          // v63：撤销提示行被 React 重渲染抹掉、或切换了会话 → 重新贴合当前会话
          syncRollbackRow()
          // v66：批量模式下新出现的会话行也要补复选框
          if (seBatch.active) syncBatchRows()
          // v67：标题栏被应用重渲染抹掉注入控件时立刻补挂（一次 querySelector）
          if (!document.querySelector('.dsh-sd-header-batch')) syncBatchHeader()
        })
      })
      observer.observe(document.body, { childList: true, subtree: true })
      scan()
      if (SE_HIDE_UNGROUPED) hideUngroupedGroups()

      // v66：批量模式的两条全局监听
      //   ① click 的 capture 阶段拦截会话行点击 → 切换选择，而不是打开会话；
      //   ② Esc 退出批量模式（与官方弹层一致的习惯）。
      const onBatchClickCapture = (ev) => {
        if (!seBatch.active) return
        const target = ev.target
        if (!target || typeof target.closest !== 'function') return
        const row = target.closest('[data-row-key^="session:"]')
        if (!row) return
        const id = String(row.getAttribute('data-row-key') ?? '').slice('session:'.length)
        if (!id) return
        ev.preventDefault()
        ev.stopPropagation()
        seBatchToggle(id)
      }
      const onBatchKeyDown = (ev) => {
        if (!seBatch.active || ev.key !== 'Escape') return
        // 对话框自己处理 Esc；只在没有对话框时退出批量模式
        if (seDialog !== null) return
        ev.preventDefault()
        ev.stopPropagation()
        seBatchExit()
      }
      document.addEventListener('click', onBatchClickCapture, true)
      document.addEventListener('keydown', onBatchKeyDown, true)
      // 状态变化 → 立刻刷新行首复选框与标题栏入口
      const syncBatchSubscriber = () => { syncBatchRows(); syncBatchHeader() }
      seBatchListeners.add(syncBatchSubscriber)
      syncBatchRows()
      syncBatchHeader()
      // 标题栏是应用自己渲染的，可能比插件晚挂载/被重渲染：低频兜一次（很轻，
      // 只有一次 querySelector，找不到就直接返回）
      const batchHeaderTimer = window.setInterval(() => {
        if (!document.querySelector('.dsh-sd-header-batch')) syncBatchHeader()
      }, 1500)
      // v56：页面加载时输入框可能已经挂好（不会再有 DOM 变动触发），主动试一次
      if (pendingSessions.size > 0) {
        window.setTimeout(() => { void restorePendingAttachments() }, 0)
        window.setTimeout(() => { void restorePendingAttachments() }, 800)
        window.setTimeout(() => { void restorePendingAttachments() }, 2500)
      }
      // v57：保险丝——切换会话时若输入框是复用而非重建（可能没有 childList 变动），
      // 光靠 MutationObserver 可能漏掉。只要还有待发附件就低频补一次（无待办时立即返回）。
      const pendingTimer = window.setInterval(() => {
        if (pendingSessions.size > 0) void restorePendingAttachments()
      }, 1200)
      return () => {
        observer.disconnect()
        window.clearInterval(pendingTimer)
        window.clearInterval(batchHeaderTimer)
        if (rafId !== 0) window.cancelAnimationFrame(rafId)
        pendingScopes.clear()
        // v66：清理批量模式的全局监听与状态
        document.removeEventListener('click', onBatchClickCapture, true)
        document.removeEventListener('keydown', onBatchKeyDown, true)
        seBatchListeners.delete(syncBatchSubscriber)
        if (seBatch.active) seBatchExit()
        document.documentElement.classList.remove('dsh-sd-batch-mode')
        // v67：移除标题栏里注入的控件，并把被隐藏的官方按钮恢复
        if (batchToggleCleanup) { batchToggleCleanup(); batchToggleCleanup = null }
        const injected = document.querySelector('.dsh-sd-header-batch')
        if (injected) {
          for (const child of injected.parentElement?.children ?? []) {
            if (child !== injected) child.style.display = ''
          }
          const slot = injected.parentElement?.parentElement?.querySelector('[class*="_searchSlot"]')
          if (slot) {
            slot.style.visibility = ''
            slot.style.pointerEvents = ''
          }
          injected.remove()
        }
      }
    }

    return {
      inject: ['slots', 'sessions', 'uiWorkspace', 'workspaces', 'fileUpload'],
      apply(pluginCtx) {
        pluginServices = pluginCtx
        pluginCtx.effect(() => {
          const style = document.createElement('style')
          style.dataset.plugin = 'dsh-session-manager'
          style.textContent = SE_CSS
          document.head.appendChild(style)
          return () => style.remove()
        }, 'dsh-session-manager: styles')
        pluginCtx.slots.inject('sidebar.workspaces.session.row.action', () => pluginCtx.slots.register({
          name: 'sidebar.workspaces.session.row.action',
          id: 'session-delete',
          order: 300,
        }, SessionDeleteAction))
        pluginCtx.slots.inject('sidebar.workspaces.session.menu.item', () => pluginCtx.slots.register({
          name: 'sidebar.workspaces.session.menu.item',
          id: 'session-delete-menu',
          order: 500,
        }, DeleteSessionMenuItem))
        // v67：批量删除入口改为注入「工作区」标题行（v66 曾在 sidebar.footer.action，
        // 应用户要求挪到搜索/视图选项/添加工作区那一行，见 syncBatchHeader）
        // v63：撤销提示改为输入框卡片顶部的一行（DOM 注入，由 scan 批次补挂），
        // 不再占用 shell.overlay。
        // v65：把输入框的官方 notify 桥接出来——回滚/删除期间的"正在…"提示
        // 交给内置 notice（输入框卡片内的提示条），不再自绘转圈浮层。
        pluginCtx.slots.inject('conversation.input.overlay', () => pluginCtx.slots.register({
          name: 'conversation.input.overlay',
          id: 'session-manager-notice-bridge',
          order: 900,
        }, SessionProgressBridge))
        // 轮询待确认的撤销：用于显示提示行、隐藏原会话行、以及在用户发出新消息后收尾。
        // 没有待办时请求也很轻（一个小 JSON），但只在有记录时才保持轮询。
        pluginCtx.effect(() => {
          let stopped = false
          const tick = async () => {
            if (stopped) return
            const items = await refreshRollbackState()
            const delay = items.length > 0 ? 1500 : 6000
            rollbackTimer = window.setTimeout(tick, delay)
          }
          void tick()
          return () => {
            stopped = true
            window.clearTimeout(rollbackTimer)
            rollbackTimer = 0
          }
        }, 'dsh-session-manager: rollback-pending')
        pluginCtx.slots.inject('shell.overlay', () => pluginCtx.slots.register({
          name: 'shell.overlay',
          id: 'session-delete-confirm',
          order: 100,
        }, SessionDeleteDialog))
        // v54：长会话回滚的进度提示（order 更高，盖在对话框之上）
        pluginCtx.slots.inject('shell.overlay', () => pluginCtx.slots.register({
          name: 'shell.overlay',
          id: 'session-manager-progress',
          order: 900,
        }, SessionProgress))
        pluginCtx.effect(() => injectTurnActions(pluginCtx), 'dsh-session-manager: turn-actions')
        // hover 卡片让位规则：样式表就绪后安装（失败重试）
        pluginCtx.effect(() => {
          let attempts = 0
          const tryInstall = () => {
            attempts += 1
            if (installHoverCardSuppression()) return
            if (attempts < 6) window.setTimeout(tryInstall, 1000)
          }
          tryInstall()
        }, 'dsh-session-manager: hovercard-suppress')
      },
    }
  },
})