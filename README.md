**English** | [简体中文](README.zh-CN.md)

# Session Manager (dsh-session-manager)

The session management plugin for the DSH (DeepSeek Harness) desktop app: **permanently delete sessions, edit & resend, undo rollback**, plus git-style snapshots of the files the AI changes — rolling back a conversation restores the files along with it.

- Current version: **v1.0.22** (internal plugin iteration v71)
- Target platform: DSH 0.2.x (DeepSeek Harness desktop)
- No third-party dependencies, no network access, no user configuration
- For the full version-by-version history and pitfalls, see [`HANDOFF.md`](HANDOFF.md) in the same directory

---

## I. Features

### 1. Permanently delete a session

- Hover a session row in the sidebar → click **🗑** → after confirming, the session is permanently deleted (disk data, registration, and snapshots are all cleared)
- The sidebar and archive list refresh immediately, no restart needed
- When deleting the session **currently open**, a blank session is automatically created in the same project and switched to, so no trace of the deleted content is left in the window

**Batch delete**: click the checklist icon in the section header row (right side, next to search / view options / add workspace) to enter selection mode.

- Every session row gets a checkbox at its leading edge; **click the row itself to toggle it** (the row does not open while in selection mode)
- While in selection mode that row becomes four icons: **select all / pin-unpin / delete / cancel** (hover for tooltips, which also carry the count); **select all** acts on the rows currently on screen, the middle icon pins or unpins every selected session, and `Esc` (or the last icon) leaves selection mode
- **Delete N** → a confirm dialog lists the titles to be deleted → they are deleted one by one
- A failed delete **does not stop the rest**: the summary at the end reports how many succeeded, and lists up to 5 failure reasons
- If the selection includes the **currently open** session it behaves like single delete: a blank session is created in the same project and switched to

### 2. Edit & resend (✏️)

Hover a message you sent → click **✏️** → the message turns into an inline editor in place:

- The original text is pre-filled, edit it directly
- Supports dropping files and pasting images (Ctrl+V); images show a thumbnail, files show a name chip, and both can be removed
- `Enter` sends / `Shift+Enter` newline / `Esc` cancels; if sending fails the editor stays so you can retry
- After sending: the conversation **after** this message and all file modifications are rolled back, then the new content is sent

### 3. Undo this turn (↺)

Hover a message you sent → click **↺** → after confirming:

- This message and all later conversation are undone, and files are restored to the state before this message
- The original message text (including image/file attachments) is pre-filled into the **bottom input box**, so you can edit it and resend with the app's send button

### 4. Delete message (🗑)

Truncates the conversation only, **files are left untouched** (no rollback, no pre-filling the input box). Use it for "this message was wrong, delete it but keep the work the AI already did".

> Message action row button order: `[Copy] [↺Undo] [✏️Edit] [🗑Delete]`. The app has no slot at that position, so this is implemented via DOM injection.

### 5. Undo the rollback (a one-line notice at the top of the input box, a safety net for mistakes)

After clicking ↺ **Undo this turn**, a notice row appears at the top of the input card (styled like the official plan/tool list rows: icon + title + dot + secondary description + text button on the right):

```
✓ Undid turn 3 and everything after · files rolled back              Undo
```

- **The original session is not deleted at first**: the plugin forks a clean child session and switches to it; the original session is kept for now (hidden in the sidebar so it doesn't get in your way)
- Click **Undo** on this row → files are restored to the state before the rollback, and you return to the original session; the temporary child session is deleted
- As soon as you **send a new message** in the child session → the original session and its file backups are **permanently deleted** (equivalent to confirming this rollback)
- Only the **most recent** rollback is kept; no extra menu entry is needed, the button is on this row

### 6. File snapshots (git-style)

- Every time the AI is about to modify a file (`write` / `edit` / `str_replace_editor`), the plugin first archives a snapshot of the file's **pre-change content**
- Snapshots live in `<session directory>/history-file/` (a manifest ledger + a version store deduplicated by content hash) and are cleaned up automatically when the session is deleted
- On edit & resend / undo rollback, files changed by the undone part are automatically restored to the corresponding point in time; if the snapshot is empty (a file the AI created), the file is deleted
- After a rollback completes, only unconsumed versions are kept
- **Backups are no longer lost after a rollback / edit & resend** (v55): these operations fork a new session and delete the original one, and the plugin carries the original session's snapshot ledger over to the new session

---

## II. Installation / Update

1. Plugin source directory: `C:\Users\MX\dsh-session-manager` (already mounted into the profile via a junction)
2. After changing the source, **restart DSH NEXT** for it to take effect
3. When the bundle needs reinstalling: `plugin_manager(action: "install_bundle", target: "C:\Users\MX\dsh-session-manager")`
4. To distribute to others: package `package.json`, `index.js`, `client.js`, `cordis.patch.yml`, `icon.svg`, `locale/{zh,en}.json`, `README.md`, `README.zh-CN.md`, `INSTALL.md`, `INSTALL.zh-CN.md`; the recipient unzips it, has the AI inside DSH run `install_bundle`, and restarts

For complete instructions on installation, configuration, and troubleshooting, see [`INSTALL.md`](INSTALL.md).

---

## III. Architecture

```
┌─ Host index.js (cordis plugin, inject: webServer + workspaceRegistry)
│   · 11 HTTP endpoints (callable only from local origins)
│   · Listens to session/event   → writes file snapshots
│   · Listens to session/created → forks a child session that inherits the snapshot ledger
│   · After startup, read-only inspection of stray sessions (writes logs, does not touch data)
│
└─ Client client.js (ModuleLoader module, inject: slots/sessions/uiWorkspace/workspaces/fileUpload)
    · Slots: sidebar.workspaces.session.row.action / …menu.item / sidebar.footer.action / conversation.input.overlay / shell.overlay ×2
    · DOM injection: user message action row buttons (incremental attach via MutationObserver)
    · Inline editor / confirm dialog / progress notice / dark tooltip (all hand-drawn, no Harness package imports)
```

### HTTP endpoints (index.js)

| Endpoint | Purpose |
|---|---|
| `POST /api/session-delete` | Permanent deletion: ① delete the directory (on failure **abort**, do not unregister) → ② registry cleanup → ③ re-emit `api-session/removed` → ④ fall back to clearing workspace.json → ⑤ clear projections |
| `POST /api/session-turn-info` | Read a turn's user message/attachments/pre-turn boundary (the fork truncation point `beforeSeq`) + the list of affected files |
| `POST /api/session-files-restore` | Restore files to the moment `keepSeq`: prefer the snapshot ledger, and reverse-rebuild from the log when snapshots are missing; also records the "pre-rollback scene" |
| `POST /api/session-rollback-begin` | After undo this turn, register the "pending confirmation undo" (`childId → originalId`); the original session is not deleted for now |
| `POST /api/session-rollback-list` | List all pending undos (the client uses this to show the inline rollback notice row, hide the original session row, and detect when to wrap up) |
| `POST /api/session-rollback-undo` | Undo this rollback: restore files from the **original session**'s rollback scene, and clear the pending state |
| `POST /api/session-rollback-clear` | Clear one pending state (wrap-up cases such as a new message being sent or the original session being deleted) |
| `POST /api/session-files-undo-rollback` | Lower-level interface: restore files directly from a session's rollback scene (`session-rollback-undo` reuses the same implementation internally) |
| `POST /api/session-history-carry` | After a fork, carry the parent session's snapshot ledger over to the child session (**must be done before deleting the parent session**) |
| `POST /api/session-attachment` | Read an attachment's original bytes back by its `sha256:` id (base64), re-hashing to verify after reading |
| `POST /api/session-attach` | Register "on-disk but unregistered" sessions into the workspace (prevents "Ungrouped" strays) |

### Data layout

| Data | Location |
|---|---|
| File snapshots | `%USERPROFILE%\.dsh\sessions\<project code>\<session ID>\history-file\`<br>`manifest.jsonl` with one `{seq,turn,time,tool,path,blob}` per line; `blobs/<sha256>` is the pre-change content, deduplicated by content hash; `blob:null` = the file didn't exist before the change (created by the AI, so rollback deletes it)<br>`last-rollback.json` = the "pre-rollback scene" of the most recent rollback (`before`, each entry `{path, blob}`) + the consumed ledger entries, used to undo the rollback |
| Attachment objects | `%USERPROFILE%\.dsh\attachments\v1\{objects,file-objects}\<ab>\<sha256>` (official content addressing, read-only) |
| Workspace registration | `%USERPROFILE%\.dsh\storages\workspace.json` (**only ever modified through the workspaceRegistry service, never written directly**) |
| Session drafts (official) | Browser `localStorage` `dsh.conversation.<session ID>` = `{draft, view, viewRequest}`, **text only, no attachments** |
| Pending attachments | Browser `localStorage` `dsh-session-manager.pendingAttachments.<session ID>` = `{text, descs, sentinel}`; after a restart or session switch the bytes are read back by `attachmentId` and re-injected, and cleared automatically once sent |
| Pending undos | `%USERPROFILE%\.dsh\storages\session-manager-rollback.json` = `{ [childId]: { originalId, keepSeq, turn, at } }`; `at` is the registration time, used to decide whether the user has already sent a new message in the child session (once `updatedAt` passes it, wrap up) |

> **Why snapshots are not inside the workspace**: they live and die with the session directory (deleting a session cleans them up automatically), so they don't pollute the project and aren't tracked by git. `blobs/` are named by hash; see the manifest's `path` field for the file mapping.

### Key mechanisms

- **Snapshots**: a `session/event` `tool/call` is emitted **before** execution → at that moment the target file is read and stored as a blob. Forked seed events go through `Session.fromRestore` and **do not trigger the listeners** → a child session's inherited history relies on ledger carry-over plus log-based reconstruction as a fallback.
- **Rollback / edit & resend = fork + delete the original session**: DSH has no API for deleting middle messages (the log is append-only), so forking with truncation is the only way. Fork cost grows linearly with prefix size (undoing a 50MB session back to turn 40 makes the host rebuild 11.7MB); this is an inherent official cost, so the plugin adds a progress notice.
- **Log parsing**: zstd multi-frame decompression (text cached, invalidated by mtime+size, LRU of 3 sessions) → line scan for `"type":"` / `"seq":` to build a lightweight index (also cached) → `JSON.parse` only the lines needed. `turn-info` on a 6.31MB session went from 924ms down to 15ms on the hot path.
- **Pending attachments**: injection goes through the official paste channel (dispatches a paste event carrying `DataTransfer` at `[data-composer-input]`), the same path as the user pressing Ctrl+V manually; injection has a single exit point, `injectPendingFor`, plus an in-flight lock, to avoid duplicates.

---

## IV. Maintenance hard rules (read before changing code)

1. **Do not introduce native dialogs** (`window.confirm/alert/prompt`) — they hang the input box (the biggest pitfall in history).
2. **Do not write workspace.json directly** — registration changes must go through the `workspaceRegistry` service, otherwise nothing is pushed and nothing refreshes.
3. **Do not import Harness client packages** (e.g. `@deepseek-ai/dsh-client-ui-primitives`) — if you need something, copy the markup/CSS/behavior.
4. **The deletion order must not change**: delete the file directory first, then do the registry cleanup (reversed, detach doesn't take effect and nothing is pushed); if the directory can't be deleted, **abort** and keep the registration (otherwise you leave a stray where "the directory exists but nothing is registered").
5. **After a fork the snapshot ledger must be carried over** (before deleting the parent session) — otherwise every operation loses all backups.
6. **Do not append nodes to `document.body`** — all UI must go through slots or attach to existing containers.
7. **Do not use the CSS `:has()` selector as a page-wide selector** — in long conversations the style recalculation eats the main thread for seconds (the v54 lesson); use JS to set inline styles instead.
8. Anchor DOM injection on the app's own stable data attributes: `[data-clock="start"]` (user message action row), `[data-chat-turn]`, `[data-chat-flow-kind="user"]`, `[data-composer-input]` (Lexical input root), `[data-composer-chip]` (composer attachment chip), `[data-row-key="workspace:"]` (stray group header). **The main body of a selector must not be a bare tag.**
9. **Attachments in the input box are purely in-memory state** (the v56 lesson): the official draft store only persists text, so if you put attachments in the input box and want them to survive a restart, you must persist them yourself in a separate layer.
10. **Injection must have a single exit point** (the v58 lesson): several async paths each pasting once would double the attachments; use an `injectInFlight` lock and check the chip once before and once after dispatching.

---

## V. Version evolution

### Phase overview

| Phase | Versions | Content |
|---|---|---|
| Session deletion | v1–v18 | Row delete button + custom confirm dialog (v12 fixed the input box hang); v14 fixed ghost rows; v17/v18 renamed to "Session Manager" |
| Edit / rollback | v19–v27 | Fork truncation + file snapshots (v19); buttons attached to the user message row (v20); inline editor + attachments (v21); snapshots moved into the session directory + rollback consumes versions (v23); undo pre-fills the input box (v25); turn boundary fixes (v26/v27) |
| Polish | v28–v49 | Deleting the current session opens a replacement first (v28); button order / always shown; delete message (v42); rollback file list + checkboxes (v44/v49) |
| Hardening | v50 | Hide the "Ungrouped" group; `/api/session-attach` re-registration; abort as soon as directory deletion fails; read-only stray inspection |
| Attachments | v51 | Edit & resend / undo refill the original message's images and files (`/api/session-attachment`) |
| Performance | v52–v54 | Lightweight log index + cache (924ms→15ms); wait chain moved off the critical path; removed the `:has()` page-wide recalculation, incremental MutationObserver; fork progress notice |
| Backups | v55 | Snapshot ledger carried over on fork (`/api/session-history-carry` + the `session/created` hook). Measured on the same rollback: without the ledger 119 files could not be restored → with the ledger 0 warnings |
| Attachment persistence | v56–v59 | See the table below |

### Details since v50

| Version | Content |
|---|---|
| v50 | Hide the sidebar's "Ungrouped" group; register new/forked sessions; no more strays left behind when deletion fails |
| v51 | Edit & resend and undo refill the original message's image/file attachments |
| v52 | Faster long conversations: lightweight log index + text/index caches, `turn-info` no longer parses twice |
| v53 | Even faster: clearing the queue/filling in attachments moved off the critical path (previously blocked up to 3s/10s), polling granularity 250ms→50ms |
| v54 | Fixed the main cause of long-conversation lag: removed two page-wide CSS `:has()` recalculations, changed MutationObserver to incremental scanning; added a progress notice to rollback |
| v55 | Fixed lost file backups: carry over the parent session's snapshot ledger on fork |
| v56 | Refilled attachments survive a restart: pending attachments are persisted separately and re-injected by id when the input box mounts |
| v57 | Fixed "switch sessions and switch back, and the refilled images disappear": detect session switches/input box rebuilds and re-inject (without overwriting user deletions) |
| v58 | Fixed "images double after refilling": injection consolidated into a single exit point + in-flight lock + a second check before dispatching |
| v59 | Fixed "an image-only message is sent, then on switching back it is refilled again": use the session's `updatedAt` as a sentinel to tell whether the draft has already been sent |
| v60 | Limits aligned with official: 20 images / 20MB / 200MB total (previously a custom 10 / 8MB); the 8MB cap on source-file snapshots removed (chunked hashing + copying instead, to avoid reading large files entirely into memory) |
| v61 | Safety net for mistakes: record the "pre-rollback scene" on rollback (`last-rollback.json`), and provide an undo entry; consumed ledger entries and blobs are kept until the next rollback |
| v62 | Undo changed to **delayed deletion + an undo entry**: after undo this turn the original session is kept first (hidden in the sidebar), and the original session and its backups are permanently deleted once a new message is sent in the child session. Removed the v61 session menu item |
| v63 | The undo notice changed to **one row at the top of the input card** (matching the visual of the official plan/tool list rows), instead of a white card floating above the chat area that covered content |
| v64 | Adjusted this row's left/right padding: 14px on the left (aligned with the official body text's left edge), 12px on the right; the divider is inset and no longer flush with the edge |
| v65 | The wait notice during rollback/deletion now uses the **built-in notice** (`inputActions.notify`, the official composer notice bar); removed the hand-drawn spinner overlay |
| v66 | **Batch delete** in the sidebar: a checklist button in the sidebar foot turns on selection mode (a checkbox per row, click a row to toggle, select all/clear), then one confirm dialog deletes them one by one with a per-item failure summary |
| v67 | Batch-delete entry moved from the sidebar foot into the **section header row** (next to search / view options / add workspace); in selection mode that row hosts `Select all / Delete N / ×` |
| v68 | Selection toolbar became **icons** (select all / pin / delete / cancel) and gained **batch pin & unpin**; fixed the「工作区」title sliding right in selection mode (the hidden search slot was the flex spacer that kept it left) |
| v69 | Selection-toolbar buttons now match the shipped header icons exactly (28×28 hit area, `radius-sm`, 16px glyph, hover background, focus ring, 4px gap); the pin button reuses the list's `IconPinFill` artwork |
| v70 | The pin button follows the official state convention — **filled = pinned, outline = not pinned** (same pair of glyphs `PinSessionMenuItem` uses), so the two states are now distinguishable |
| v71 | Fixed 「two identical sessions after restarting DSH」: whether the pending rollback is still alive is now decided by the **host** (does the directory exist on disk), not by the client — during startup the client's session list is still empty, so it used to clear a valid record, stop hiding the original session, and leave both copies visible |

---

## VI. Verification and testing

- **Syntax**: `node --check index.js && node --check client.js`
- **Test suite**: `npm test` (or `node test/run-all.mjs`). Every case builds its own throwaway `DSH_HOME` under the system temp directory, so **real sessions are never touched**, and any failed assertion makes the run exit non-zero.
  - `test/rollback-pending.test.mjs` — the pending-undo registry (14 assertions): begin / list / undo (files go back to their pre-rollback content) / duplicate undo → 404 / clear / invalid ids
  - `test/undo-rollback.test.mjs` — rollback then undo (14 assertions): the pre-rollback snapshot is recorded, blobs survive the rollback, a file the AI created is deleted on rollback and restored on undo, only the latest record is kept
  - `test/snapshot-limit.test.mjs` — source-file snapshots have no size cap (9 assertions): a 10 MB file is still snapshotted, the blob's content matches its sha256 name, no `.tmp-` leftovers, no warnings
  - `test/client-smoke.test.mjs` — the client module builds without a browser (12 assertions): top level and factory run clean, `apply`/`inject` are returned, the batch-delete registrations are present, and no native `confirm/alert` is used
- **Destructive tests always point `DSH_HOME` at a temp copy** (`fs.cpSync` of `sessions/` + `storages/`, then `process.env.DSH_HOME = tmp`); real sessions are never touched.
- **Logs**: host `~/.dsh/logs/desktop-next.log` (plus daily `.jsonl`); every plugin line carries the `[dsh-session-manager]` prefix; client instrumentation only writes to the browser Console (`reportPerf` prints the timing of each step) and never touches disk.

---

## VII. Known limitations

1. File modifications made by **terminal commands** (bash/pwsh) cannot be tracked or rolled back.
2. Rollback restores files to their state at snapshot time, so **manual modifications** to the same file during the conversation **are overwritten** (git semantics).
3. Snapshots only cover session activity after the plugin was enabled, and **only absolute paths are recognized**; source-file snapshots have no size cap (since v60), so modifying very large files makes `blobs/` occupy an equivalent amount of disk.
4. Attachment limits are **aligned with official**: 20 MB per image, at most 20 images per message, 200 MB total (the `maxImageBytes` / `maxImagesPerMessage` / `maxMessageImageBytes` defaults); plain files have a 200 MB per-file guard limit.
5. Snapshots are named by **content hash** and stored under `history-file/blobs/` (they don't land as same-named files, nor are they written into the workspace); see `path` in `manifest.jsonl` for the mapping; `blob:null` means the file didn't exist before the change.
6. **Historical backups already lost to forks before v55 cannot be recovered**; this no longer happens from v55 on.
7. **The undo window for a rollback only lasts until "the next message is sent"**: both `last-rollback.json` and the pending state keep only the most recent one; once a new message is sent in the child session, the original session and its file backups are permanently deleted immediately and the undo button disappears. If you manually delete the child session before undoing, the pending state is cleaned up automatically and the original session reappears (you can delete it manually).
8. The extremely rare "ghost row": if a deleted session is still live in host memory, it may reappear after reconnecting; a restart clears it (the host provides no public API for removing live sessions).
9. **The "Ungrouped" group is hidden by default** (the `SE_HIDE_UNGROUPED` switch in `client.js`): it holds the strays that the official creation path failed to register; hiding is display-only and deletes no data — the sessions in that group are still on disk.
10. UI text is hardcoded in Chinese (the plugin list's title/description are bilingual).
11. The fork rebuild time for long-conversation rollbacks (on the order of 1–3 seconds) is an official cost; the plugin can only show a progress notice.
12. Cross-restart recovery of pending attachments depends on the attachment objects still being on disk (`attachments/v1`); if they are cleaned up externally, after a restart only that attachment is missing and sending is not blocked.

---

## VIII. Directory structure

```
dsh-session-manager/
├── index.js           Host side: delete/registration/snapshot/rollback endpoints + event listeners
├── client.js          Client side: buttons, editor, dialogs, progress notices, attachment refill
├── cordis.patch.yml   Bundle declaration
├── package.json       Plugin manifest (bundle patch + client entry)
├── locale/{zh,en}.json Plugin display name and description
├── icon.svg           Icon
├── README.md          This file (features + architecture + maintenance hard rules)
├── README.zh-CN.md    Chinese version
├── INSTALL.md         Installation/configuration/troubleshooting
├── INSTALL.zh-CN.md   Chinese version
├── HANDOFF.md         Version-by-version development log and pitfalls (the most detailed)
├── HANDOFF.zh-CN.md   Chinese version
├── test/              Endpoint tests + runner (`npm test`)
├── LICENSE            MIT license
├── .gitignore
└── .gitattributes     Unified LF, to keep Windows line endings from polluting diffs
```

---

## IX. Next steps (ordered by value)

1. **File version browser**: list every backup version of a file (time/turn/preview) and pick one to restore manually — the data is all there (manifest + blobs), only the UI is missing.
2. Text localization: the host's `ctx.locale` service can register entries and follow the UI language.
3. File tracking for terminal commands: turn-level working-directory snapshots (expensive, needs a tradeoff).

---

## X. License

[MIT](LICENSE) © 2026 MX2546140156
