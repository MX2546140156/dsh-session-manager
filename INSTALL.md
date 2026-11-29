**English** | [简体中文](INSTALL.zh-CN.md)

# Session Manager plugin (dsh-session-manager) installation and configuration

> Applies to: plugin v1.0.21 | DSH (DeepSeek Harness) 0.2.x
> Package name `dsh-session-manager`, UI display name "会话管理 / Session Manager"

---

## 1. What this is

Fills the **session management** gap that the official DSH lacks:

| Feature | Location | Notes |
|---|---|---|
| Permanently delete session | Sidebar session row 🗑 / "…" menu → Delete session | Really deletes the on-disk data, not an archive |
| Batch delete | Checklist icon in the section header (next to search / view options / add workspace) | Selection mode: checkbox per row, click a row to toggle, then the four header icons = select all / pin-unpin / delete / cancel; failures don't stop the rest |
| Edit & resend ✏️ | User message action row | Edit in place and resend, rolling back both the conversation after it and the file changes |
| Undo this turn ↺ | User message action row | Truncates the conversation + rolls back files, and puts the original text back into the bottom input box |
| Delete message 🗑 | User message action row | Truncates the conversation only, **files are left untouched** |
| File snapshot | Automatic | Archives files automatically before the AI changes them, and restores them with git semantics on rollback |

Button order in the message action row: `[Copy] [↺ Undo] [✏️ Edit] [🗑 Delete]` (assistant message rows only have Copy, but it is likewise always visible).

---

## 2. Requirements

- DSH 0.2.x (desktop DeepSeek Harness / DSH NEXT both work; it must have the Web client, `dsh.client.platform = web`)
- **No third-party dependencies**: no `npm install` needed, no network access, just copy it over and it installs
- Host services used by the plugin (all built into DSH, no extra installation required):
  - Host side: `webServer`, `workspaceRegistry`
  - Client: `slots`, `sessions`, `uiWorkspace`, `workspaces`, `fileUpload`

---

## 3. Installation

### Option A: let the AI inside DSH install it for you (recommended)

1. Extract the archive to any fixed directory, for example:
   `D:\plugins\dsh-session-manager\` (it has to be kept long term, so do not put it in a temporary directory)
2. Open a new session in DSH and tell the AI:

   > Install the local plugin at path `D:\plugins\dsh-session-manager`, using plugin_manager's install_bundle.

3. The AI will run the equivalent of the following:

   ```
   plugin_manager(action: "install_bundle", target: "D:\\plugins\\dsh-session-manager")
   ```

4. **Restart DSH** (fully quit and reopen, not a page refresh) and the plugin takes effect.

### Option B: manual registration (when the AI is unavailable)

1. Extract to a fixed directory (same as above).
2. Find the `package.json` of the current profile:
   - Windows: `%USERPROFILE%\.dsh\profiles\desktop\package.json`
   - or the profile path shown in the DSH UI under "Settings → About/Diagnostics"
3. Add one line to `dependencies` (write your own extraction location, using forward slashes):

   ```json
   "dsh-session-manager": "link:D:/plugins/dsh-session-manager"
   ```

4. Append `"dsh-session-manager"` to the `dsh.profile.bundles` array.

   ```json
   "dsh": { "profile": { "bundles": [
     "@deepseek-ai/dsh-base",
     "@deepseek-ai/dsh-web-app",
     "dsh-session-manager"
   ]}}
   ```

5. Create a **directory junction** under `<profile>\node_modules\` that points to the source directory,
   or simply run `npm install` and let the `link:` dependency create the link:

   ```powershell
   New-Item -ItemType Junction -Path "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-session-manager" -Target "D:\plugins\dsh-session-manager"
   ```

6. Restart DSH.

> Option A is preferable: `plugin_manager` handles the dependencies, links and bundle registration automatically, avoiding mistakes from hand-editing the profile.

---

## 4. How to confirm the installation succeeded

1. After restarting, hover any session row in the sidebar → a trash-can icon appears; the "…" menu gains an extra red "Delete session" item.
2. In the action row below any user message → `↺` and `✏️` appear (originally there was only copy).
3. Ask the AI to check (optional):

   ```
   plugin_manager(action: "list_plugins")
   ```
   The list should contain `dsh-session-manager`, and it should be in the enabled state.
4. In the plugin list / logs the display name should be "会话管理 / Session Manager", and the description should contain "删除会话、编辑重发、撤销回滚…".

---

## 5. Configuration options

**This plugin has no user-configurable options** (`index.js` declares no `Config` schema). It works as soon as it is installed; there are no switches and no settings page.

The following are **behavioral parameters hardcoded in the code**, given for information only (changing them means editing the source and restarting):

| Parameter | Value | Location |
|---|---|---|
| Source file snapshot size | **No upper limit** (warns and skips when it cannot be read) | `index.js` `recordToolCall` |
| Image attachments | 20 MB each, at most 20 per message, 200 MB in total (**matching the official** `maxImageBytes` / `maxImagesPerMessage` / `maxMessageImageBytes` defaults) | `client.js` `SE_IMAGE_MAX_*` |
| Regular file attachments | 200 MB defensive limit per file (the official has no hard limit for non-image files) | `client.js` `SE_FILE_MAX_BYTES` |
| Attachment refill read limit | 200 MB | `index.js` `ATTACHMENT_READ_LIMIT` |
| Tools that are snapshotted | `str_replace_editor`, `write`, `edit` | `index.js` `FILE_TOOL_PATHS` |
| Plugin HTTP routes | `POST /api/session-delete`<br>`POST /api/session-attach`<br>`POST /api/session-attachment`<br>`POST /api/session-history-carry`<br>`POST /api/session-files-restore`<br>`POST /api/session-rollback-begin` / `-list` / `-undo` / `-clear`<br>`POST /api/session-files-undo-rollback`<br>`POST /api/session-turn-info` | `index.js` |

> The routes listen only on the local machine (localhost/127.0.0.1 and so on) and are called by the plugin's own client; ordinary users do not need to care about them.

---

## 6. Where the data is stored

- **File snapshots**: `<session directory>/history-file/`
  - `manifest.jsonl`: each line is `{seq, turn, time, tool, path, blob}`, recording the state before the change
  - `blobs/<sha256>`: a content store deduplicated by content hash; `blob=null` means the file did not exist at that moment (it is deleted on rollback)
  - Session directories live in `%USERPROFILE%\.dsh\sessions\<project-code>\<session-code>\`
  - **Backups are not written into the workspace**, nor do they land as files of the same name — they are named by content hash, and the mapping is in the manifest's `path`
  - **Cleaned up automatically when the session is deleted**, taking no extra space
  - **Rollback / edit & resend do not lose backups** (v55): after these operations fork a new session, the plugin carries the original session's ledger over (`/api/session-history-carry`, plus a `session/created` hook that overrides the official "branch" button)
  - `last-rollback.json` (v61/v62): the "scene before rollback" of the most recent rollback (`before: [{path, blob}]`) together with the ledger entries consumed by it; the "Undo" on the collapse bar uses it to restore files, and only the most recent one is kept
- **Pending undo** (v62): `%USERPROFILE%\.dsh\storages\session-manager-rollback.json` = `{ [childId]: { originalId, keepSeq, turn, at } }`. After "undo this turn" the original session is kept for now and registered here; once a new message is sent in the child session (`updatedAt` passes `at`), the original session and its file backups are deleted permanently
- **Session drafts** (used to prefill the input box after an undo): the browser `localStorage` key `dsh.conversation.<sessionId>`, managed by DSH itself
- **Pending attachments** (v56, the images/files refilled after an undo): the browser `localStorage` key `dsh-session-manager.pendingAttachments.<sessionId>`, storing only the attachment ids and the original text; after a restart, when the input box mounts, the bytes are read back by id and reinjected, and they are deleted automatically once actually sent. The attachment objects themselves are in `%USERPROFILE%\.dsh\attachments\v1\`
- **Leftovers from old versions**: before v23 snapshots lived in `%USERPROFILE%\.dsh\file-history`; the plugin deletes this old directory automatically when it starts
- **Unregistered-session scan**: 5 seconds after startup a one-off read-only scan writes the sessions that "exist on disk but are not in any workspace" into the host log (`console.warn`), **deleting no data at all**; it is there to investigate where the sidebar's "Ungrouped" comes from

---

## 7. Uninstall

Choose either one:

- Ask the AI to run: `plugin_manager(action: "remove_bundle", target: "dsh-session-manager")`
- Or manually: remove `dsh-session-manager` from `dsh.profile.bundles` and `dependencies` in the profile's `package.json`, restart DSH, then delete the source directory.

Uninstalling does **not** delete the `history-file/` directories already produced; they live in their respective session directories and disappear when the session is deleted.

---

## 8. Known limitations

1. **File changes made by terminal commands cannot be rolled back**: only the three file tools `write` / `edit` / `str_replace_editor` are snapshotted; files changed in bash/pwsh are not tracked.
2. **Rollback overwrites manual changes**: git semantics — it restores to the moment of the snapshot, so whatever you changed by hand during the conversation gets overwritten.
3. **Snapshots only cover activity after the plugin is enabled**: sessions from before the plugin was installed have no history to roll back.
4. **Only absolute paths are snapshotted**: a tool call that uses a relative path is skipped.
5. **Snapshots of very large files take disk space**: source file snapshots have no size limit (since v60), so when you change a product file of several hundred MB, `history-file/blobs/` stores a copy of the same size as well; after a rollback only the unconsumed versions are kept, and the whole directory is cleaned up when the session is deleted.
6. **The window for undoing a rollback lasts only until "the next message is sent"** (v62): after "undo this turn" the original session is kept for now (hidden from the sidebar), and a collapse bar above the chat area offers "Undo"; as soon as a new message is sent in the child session, the original session and its file backups are **deleted permanently at once** and the collapse bar disappears. `last-rollback.json` keeps only the scene of the most recent rollback.
7. **The limits of attachment refilling** (v51): edit & resend and undo carry the original message's images/files back along with them (images are read back byte for byte through the host and re-inlined when resending). But if an attachment object has already been cleaned up by DSH or is corrupted (fails the digest check), that attachment is skipped — only that one attachment is missing, and the edit is not blocked.
8. **Deleting the session you currently have open**: a blank session is created in the same project automatically and switched to (no trace of the deleted content is left in the window).
9. **Extremely rare "ghost rows"**: if a deleted session is still regarded as live in host memory during this run, a full fetch after reconnecting may bring that row back, and a restart clears it (the host provides no public API for removing a live session, so the plugin cannot force it).
10. The plugin's **UI copy is hardcoded in Chinese** (with an English interface the button tooltips and so on are still Chinese; the plugin list title/description is bilingual Chinese and English).
11. **The "Ungrouped" group is hidden** (v50): it is the official fallback group and holds the orphan sessions that "exist on disk but are not registered in any workspace". The plugin hides it together with its group header, **deleting no data**; those session files are still under `%USERPROFILE%\.dsh\sessions\`. To show it again, change `SE_HIDE_UNGROUPED` in `client.js` to `false` and restart.
12. **The session-registration fallback is not a cure-all**: after creating/forking, the plugin makes one extra `attachSession` call, but if a session's cwd has no corresponding workspace record at all (for example a session opened in `C:\Users\MX\.dsh\profiles\desktop`), it can only log a reminder and will not conjure up a folder.
13. **Backups travel with the session and do not land in the workspace**: `history-file/` is in the session directory and `blobs/` is named by content hash, so you will **not** see backup files in the project folder. To inspect a particular version, look at `manifest.jsonl` (which contains `path`), or use the version browser the plugin provides (see HANDOFF for the next-step direction).
14. **Session history from before v55 cannot be backed up retroactively**: forked child sessions' ledgers were not carried over before this, so "the inherited part of the history" in old sessions has no backup, and on rollback you can only reconstruct it from the logs (files overwritten by `write` cannot be restored). **This no longer happens as of v55**, but history backups that were already lost cannot be recovered.

---

## 9. Troubleshooting

| Symptom | What to do |
|---|---|
| No trash can in the sidebar after restarting | Confirm the profile's `bundles` contains `dsh-session-manager`; confirm the link target of `node_modules\dsh-session-manager` exists; check the DSH startup log for plugin loading errors |
| The trash can is there but messages have no ↺/✏️ | The session must be one created after the plugin was enabled; confirm DSH is the desktop build / has the Web client and that the client plugin has been injected |
| Files did not change after a rollback | The file was not modified by the `write`/`edit` tools, or the change happened before the plugin was installed, or that turn produced no snapshot; changes made by terminal commands cannot be rolled back either. Check the host log for a "文件快照失败" (file snapshot failed) warning |
| An incompatible-version message appears during installation | The plugin has no `engines` restriction, so normally it does not; if the DSH version is < 0.2, upgrade first |
| You want to confirm whether the plugin really loaded | Ask the AI to check `plugin_manager list_plugins` and the DSH startup log |
| The sidebar suddenly stops showing the sessions in "Ungrouped" | Since v50 that group is hidden by default (display only, the data is still there). To show it, change `SE_HIDE_UNGROUPED` in `client.js` to `false` and restart |
| Deleting a session reports "会话目录未能删除…请重启后重试" (the session directory could not be deleted… please restart and retry) | The directory is held by the host process (the session is still live in memory). Restart DSH and retry; this is a deliberate safeguard in v50 — better not to delete it than to leave behind a stray where "the directory is still there but the registration is gone" |
| The log shows "发现 N 个未登记进工作区的会话" (found N sessions not registered into any workspace) | That is a notice from the read-only scan, not an error. It is mostly hollow sessions that the official creation path forgot to register; the plugin does not delete them automatically |

---

## 10. File list

```
dsh-session-manager/
├── package.json       plugin manifest (bundle patch + client entry declaration)
├── cordis.patch.yml   bundle registration patch (insert dsh-session-manager)
├── index.js           host side: delete endpoint, session registration, file snapshots, rollback endpoints
├── client.js          client: buttons, inline editor, confirmation dialog, flow orchestration, Ungrouped hiding
├── locale/zh.json     Chinese display name and description
├── locale/en.json     English display name and description
├── icon.svg           plugin icon
├── README.md          feature description (user-facing)
├── README.zh-CN.md    Chinese version
├── INSTALL.md         this file (installation/configuration/troubleshooting)
├── INSTALL.zh-CN.md   Chinese version
├── HANDOFF.md         development log (English)
├── HANDOFF.zh-CN.md   Chinese version
└── test/              endpoint tests + runner (`npm test`)
```
