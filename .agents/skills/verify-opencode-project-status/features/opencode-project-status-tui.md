# OpenCode TUI project-status board (`opencode-project-status`)

`opencode/tui/{plugin.js,status.js,compose.js,compose-dialog.js,suggest.js,runtime.js}` is an
OpenCode V2 **TUI** plugin that shows ongoing project rows from the shared board
as content of the host's default right sidebar (`sidebar.content`), provides a separate keyboard composer dialog for
dispatching a chosen row plus typed input to the active session, and offers
session-model prompt suggestions while typing in that dialog. `opencode/install-tui.mjs` installs it as its own
directory, separate from the server board plugin (`opencode/plugin.js` +
`opencode/install.mjs`, `omp-project-status`), and this feature drives the
installed copy through a fake TUI host in isolated temp HOME/XDG state.

## Sub-features

- `opencode-tui.board.filter` — read-only board data through the canonical
  resolver (`boardPath` option for tests/embedding, then
  `OMP_PROJECT_STATUS_BOARD`, then config `boardPath` under
  `$XDG_CONFIG_HOME/omp-project-status/config.json` or
  `~/.config/omp-project-status/config.json`, then an existing
  `$MOSHI_STATE_DIR/omp-project-status/board.json`, then default
  `$XDG_STATE_HOME/omp-project-status/board.json` or
  `~/.local/state/omp-project-status/board.json`). Rows with status
  `deleted`/`archived` (case-insensitive, trimmed), metadata
  `deleted: true`/`archived: true`, or operations membership
  (`metadata.kind === "operations"`, or project names `Reminders` /
  `Chief runtime`) are omitted; all other rows (`pending`, `active`, `blocked`,
  custom ongoing statuses) remain in board order within their category.
- `opencode-tui.render` — header `Project status · N` (displayed project row
  count, excluding hidden operations rows) in bold white `text.base`, one blank
  line, then rows grouped under category headings in the fixed order
  `Apps` (`portstamp`, `portstamp-bootc`, `goalie`), `Homelab` (`dctlab`), and
  `Dev Tooling` (every other project). `CATEGORIES` and `categoryForRow(row)` in
  `status.js` are the single deterministic mapping: classification uses the
  project name before the first colon, lowercased with `-`, `_`, and spaces
  normalized, and unmatched names fall into `Dev Tooling`. Rows are renumbered
  sequentially `#1`, `#2`, ... in display order across the sorted categories
  (each category keeps board order inside it); each block retains its real
  board `id`, `subject`, and `status` for actions, and compose still selects
  board rows by board id. Category headings are bold white `text.base` and wrap
  at narrow widths. Each row's first line is the shape-distinct tone glyph plus
  `#<index> <project name>` in plain-weight white `text.base` (`✗` error, `!`
  warning, `✓` success, `●` active, `○` neutral), with no per-segment
  `<b>`/`<strong>` anywhere inside item lines; bold is reserved for the panel
  title and category headings. The detail text after the first colon wraps
  below as slightly greyed `text.muted` secondary lines (the default sidebar's
  value color, matching white primary text and muted secondary values) with a
  two-column hanging indent (`  detail`); the first line carries only the
  glyph, `#<index>`, and the project name. There is no standalone `─` divider
  line anywhere: the host sidebar already draws its own section separators.
  There is no blank line between rows; one blank line separates category groups
  and one follows the header (no trailing spaces on any line); `statusLines`
  has no leading blank before the first category, and the one blank between
  groups is kept at every width, including below 20 columns, to preserve
  readability. Tones are deterministic by priority error > warning > success >
  active > neutral. Subject whitespace and embedded newlines/tabs collapse to
  single spaces.

  **Width and overflow policy.** `props.width` is the full sidebar width in
  columns when the host supplies it; the plugin's own box adds one column of
  padding on each side, so `contentWidth(width) = max(4, floor(width) - 2)` is
  the usable text width and is never subtracted twice. The fake TUI host injects
  `width` (42 by default); the real OpenCode host currently passes only
  `{sessionID}` to `sidebar.content`, and the live pane screenshot showed about
  27-28 visible columns, so the plugin's fallback `DEFAULT_PANEL_WIDTH` is the
  safe narrow default 28 (26 usable columns). A host-provided `width` is trusted
  and read reactively. Every emitted `text` node carries `wrapMode: "none"` so
  the host cannot re-wrap our already-wrapped lines, and every model line in
  `buildPanelModel`/`statusLines` is guaranteed to be at most `contentWidth`
  columns, including the glyph+space prefix (name/detail bodies use
  `maxWidth - 2`), wrapped headings, and the truncating header; no divider line
  is emitted. At width >= 36 all content wraps at word
  boundaries as before with no `…` truncation and no lost characters. Below 36,
  overflowing text becomes readable instead of double-wrapped: detail lines cap
  at 2 wrapped lines for width >= 24 and 1 line below 24; name lines keep short
  `#N name` labels intact and cap at 2 wrapped lines for long names; the last
  kept line gets a trailing `…` and, when trimming, breaks at the last `;`, `,`,
  or space boundary before the ellipsis so tokens are not cut when a boundary
  exists (only an unbreakable token wider than the line is split). Category
  headings stay bold and wrap by words (`Dev Tooling` fits 11+); the header
  truncates with `…`. Abbreviated lines carry `truncated: true` and the block
  carries `truncated: true`, but the block keeps the full `subject`, `name`, and
  `detail` for compose/actions, so only display text is abbreviated. Width
  changes are read reactively and re-wrap. Missing, empty, and deleted-only boards render header count 0,
  a blank line, and `No active rows.`; malformed JSON/schema/rows render header
  count 0, a blank line, `Project status unavailable` + `Board file is
  malformed.`; invalid config renders `Project status unavailable` + `Board
  config is invalid.` Messages and details wrap and never throw.
- `opencode-tui.refresh` — watches the resolved board directory with `fs.watch`
  for create/change/rename/delete with a non-resetting debounce and an unref'd
  250 ms poll fallback that discovers missing parent directories. The board
  component effect also reads the reactive `sidebar.content` input
  `sessionID`, so a session/route change re-reads the board even with no file
  event. Component cleanup stops the watcher.
- `opencode-tui.runtime` — inside OpenCode, `solid-js` and
  `@opentui/solid/jsx-runtime` resolve to the host runtime modules.
  `runtime.js` provides a minimal compatible signal/effect/JSX subset only when
  those host modules are unavailable in plain Node (unit tests and the fake TUI
  host drive); the plugin still calls the real host slot, keymap, dialog, and
  router APIs.
- `opencode-tui.slots` — setup appends the board to `sidebar.content` with the
  host-provided `{ sessionID }` input, so it renders inside the host's default
  right sidebar (default width 28 when the host omits `width`; a supplied
  `width` is honored) instead of claiming a custom `session.panel`. The host `<leader>b` (`session.sidebar.toggle`) hides
  and shows the whole sidebar with the board inside it; showing it again
  restores the board. An `app` slot effect resets the plugin-owned collapsed
  signal on session routes so the board auto-shows on entering or changing
  sessions. A global keymap layer command `opencode-project-status.toggle`
  (palette title "Toggle project status board", bind `<leader>d`) toggles the
  plugin-owned collapsed state so the board hides and returns on the next press
  without touching host sidebar state; non-session routes show an info toast.
  No `session.panel` contribution and no `ui.panel.open` call are made.
- `opencode-tui.compose` — global keymap command
  `opencode-project-status.compose` (title "Compose from project status", group
  "Project", palette `true`, bind `<leader>v`, distinct from toggle and from
  host `<leader>p` media binding). On a session route it reads the board, filters
  to visible rows, and selects one by command argument (row id `#N`/`N` or
  unique subject prefix) or by `ui.dialog.select` over visible rows with
  `{ value: String(row.id), title: rowLabel(row) }` options (the real host
  renders option `title` and resolves the picked option's `value`, so `label`
  is not used; fallback: validated `ui.dialog.prompt` titled "Project row id").
  It then opens its own prompt dialog with the row subject as title and
  placeholder "What do you want to do with this project?" through
  `ui.dialog.show` (`compose-dialog.js`; fallback `ui.dialog.prompt` when
  `ui.dialog.show/clear` or the runtime primitives are unavailable), builds
  `${subject}\nStatus: ${status}\n${description}\n\n${input}`, and calls
  `client.session.prompt({ sessionID, text, delivery: "queue" })` on
  `ui.router.current()`. This posts a real user turn to the session prompt
  endpoint (`POST /api/session/:sessionID/prompt`), not the one-shot
  `session.generate` side-question API; the `Session.Inbox.Delivery` enum
  accepts `steer` or `queue` and defaults to `steer` when omitted, so `queue`
  is passed to admit a mid-turn submission and deliver it when the current
  work finishes. On success it writes only
  `metadata.lastDispatch = { at, sessionID }` on the chosen row via
  `writeBoard` (subject, status, description, owner, other metadata keys, and
  every other row preserved; atomic `0600` board write). The suggestion
  controller starts right before the compose input dialog and stops in a
  `finally` (including cancel and dialog errors). Success toast includes
  the row id. Cancel at the row select or input prompt shows an info "Compose
  cancelled." toast and does not call `session.prompt`; empty input shows an
  info "Nothing to send." toast; an unmatched select value (including an
  undefined option value or unknown id) shows a warning with the value and no
  send; a host with neither `dialog.select` nor `dialog.prompt` shows an error
  toast; non-session route shows a warning toast and no dialog or send; a
  missing `session.prompt` shows an error "The session prompt API is
  unavailable." toast and never falls back to `session.generate`; a
  `session.prompt` error shows an error toast and leaves the board unchanged;
  unknown row argument shows a warning toast and no send.
- `opencode-tui.suggest` — compose-dialog prompt autosuggestions owned by
  this repo as a thin layer (`suggest.js`) using the session's current model,
  not a vendored upstream plugin. Right before the compose input
  `ui.dialog.prompt`, a controller polls `renderer.currentFocusedEditor` every
  80 ms and tracks `plainText`; after `autocompleteDelay` (default 600 ms,
  numeric `context.options.autocompleteDelay` honored) of idle time on a draft
  of at least 3 non-whitespace characters it builds a prompt with the row
  subject/status/description plus the draft and calls
  `client.experimental.generate.text({ prompt, model }, { signal })` where
  `model` comes from `ui.model.current()` as
  `{ providerID, id: modelID, variant? }` (missing model skips silently).
  Requests use a per-call `AbortController`; a keystroke aborts and reschedules,
  and stale replies are dropped unless the draft still matches. Replies parse to
  a single-line suffix (first non-empty line, wrapping quotes/backticks
  stripped, must start with the draft or become a continuation-only suffix with
  a joining space, bounded to 240 chars, repeated-draft/empty/`NONE` rejected).
  Ghost text renders at
  `x = editor.x + visualCursor.visualCol`, `y = editor.y + visualCursor.visualRow`,
  clipped to `editor.x + editor.width - x`. The custom prompt dialog built by
  `compose-dialog.js` attaches the ghost as a static absolute-positioned box
  child of the dialog root and toggles its `visible`/position/text props with
  render effects, so it paints above the textarea in the dialog portal without
  using a dynamic `insert(root, memo)` child: the real host `insert` clears all
  sibling children of the parent when its accessor resolves to undefined, which
  previously removed the dialog header/textarea on the first key that hid the
  ghost. When the host falls back to `ui.dialog.prompt`, a lazily registered
  `app` slot overlay is used instead. Both overlays are built with host
  `@opentui/solid` primitives (`createElement(tag)` takes only the tag, props
  come from `setProp`, static children from `insertNode`, text updates from
  `insert`, visibility/position from `effect`) and
  `opentui:runtime-module:solid-js` (`createSignal`) loaded by dynamic `import()`
  in a try/catch (import failure leaves suggestions off and never throws out of
  compose); tests inject `context.suggestionRuntime` with no `opentui:` imports
  in Node. Typing a space/next character hides the ghost by setting `visible`
  false while the dialog's static children stay mounted. A
  lazily registered modal keymap layer (priority 10) is enabled only while a
  suggestion is visible; its factory reads the ghost signal unconditionally so
  the host keymap layer effect tracks it even when registered before the
  controller starts: `tab` accepts all (`setText(draft + rest)`,
  `gotoBufferEnd`), `alt+right,alt+f,ctrl+right` accepts the next word plus
  trailing space and re-renders the remainder, `escape` dismisses the
  suggestion and returns handled while the dialog stays open; with no visible
  suggestion the layer is disabled so `Esc` still cancels the dialog and
  `Enter` is untouched. `stop()` clears timers, aborts the request, hides the
  overlay, and disables the layer; slot/layer registration is reused across
  composes. The custom dialog registers a priority-1 modal layer targeting its
  textarea's own `onKeyDown` Enter handler (no modal submit keymap layer and
  never the host's `dialog.prompt.submit` command id) and a priority-1
  escape-cancel layer targeted at the compose textarea, both disabled reactively
  when the dialog finishes. A host-driven dialog close (another dialog such as a
  Moshi prompt being pushed on top, or a host clear while compose is open)
  interrupts compose: it resolves without calling `dialog.clear()` (so the
  interrupting host dialog stays open), never sends the partial draft, keeps
  the typed text on the interrupted result, and toasts that the draft was not
  sent. Once settled, the old textarea handlers are inert, so a host dialog
  stacked on top cannot be affected by late input or Enter delivered to the
  old compose textarea.

  **Moshi content-burst guard rule (custom compose dialog).** The dialog
  keeps a shadow `ownerDraft` updated only by owner-originated edits: a
  textarea content change is owner-originated only when it follows an owner
  edit keydown (printable/space/backspace/delete/tab, no ctrl/meta/alt) in the
  same turn, or a programmatic suggestion accept initiated by the owner's
  Tab/word key. Any content change with no preceding edit key (a terminal
  paste or a Moshi gateway programmatic insert) is treated as injected: the
  injected delta versus `ownerDraft` (trimmed) is captured into the dialog's
  `incomingMessages` queue instead of being discarded, the textarea is
  immediately restored to `ownerDraft` via `setText`, and the next Enter is not
  a submit. `onPaste` is also prevented, marks the dialog as injected, and
  never lets pasted text into the draft. Enter submit is additionally blocked
  when the recent owner-attributed edits added at least
  `HIJACK_BURST_MIN_CHARS = 12` characters within
  `HIJACK_BURST_WINDOW_MS = 250` ms (a rapid gateway typing burst; normal human
  typing is far below this rate); that burst delta versus the pre-burst draft
  is captured too. A blocked Enter calls `preventDefault`/`stopPropagation`,
  never calls `session.prompt`, keeps the dialog open, restores the
  owner/pre-burst draft, and shows an info toast `Incoming message while
  composing - draft kept; press Enter again to send. It will open when this
  dialog closes (Esc twice cancels compose).` The injected marker then clears,
  so a deliberate second Enter submits the restored owner draft only. Normal
  owner typing followed by Enter still submits immediately.

  **Incoming message dialog (legitimate Moshi message preserved).** Each
  captured injected delta is queued once per distinct immediate text (an
  identical immediate repeat from a multi-chunk paste dedupes against the last
  queued message). After the compose dialog closes on any result path
  (submitted, cancelled via Esc, interrupted, prompt error, empty input), the
  caller opens a separate custom dialog titled `Incoming message` for each
  captured message, after the compose dialog is fully settled and cleared so
  its Enter cannot leak into compose. The dialog prefills the textarea with the
  captured text, sets `ownerDraft` to it without treating the programmatic
  prefill as injected, and focuses the end so the owner can press Enter to send
  as-is or edit first. Enter submits the text (trimmed, no row
  subject/status prefix) through `client.session.prompt({ sessionID, text,
  delivery: "queue" })`; Esc cancels with no send. No compose suggestion
  controller, ghost node, or suggestion keymap is attached in message mode.
  The same provenance guard applies: an injected burst while the incoming
  dialog is open is captured into the queue for the next dialog and the current
  textarea is restored to the current message text. `composeFromProjectStatus`
  returns `incoming: { sent, text }` plus `incomingMessages` (array of outcomes)
  only when at least one incoming message was captured; no-incoming return
  shapes are unchanged.
- `opencode-tui.install` / `uninstall` — `opencode/install-tui.mjs` requires an
  explicit `--target-home` or `--config-dir`; `--target-home` resolves
  `$XDG_CONFIG_HOME/opencode` when set, else `<target-home>/.config/opencode`.
  It writes
  `plugins/opencode-project-status/{board.js,status.js,compose.js,compose-dialog.js,suggest.js,runtime.js,tui.js}`
  atomically as `0600` files in a `0700` directory and rewrites `status.js` and
  `compose.js` source imports from `../../src/board.js` to `./board.js`
  (`suggest.js` and `compose-dialog.js` are copied unchanged). Reinstall reports
  `unchanged`; foreign/modified files are refused. Uninstall removes only
  matching own files and empty directories it leaves, reports `absent` on
  rerun, and leaves server plugin/helper files, unrelated plugin directories,
  and omp/Pi sentinel files untouched.

## How to get to it (user POV)

```sh
node opencode/install-tui.mjs install --target-home <temp-home>
# or: node opencode/install-tui.mjs install --config-dir <opencode-config-dir>
```

Start OpenCode; in a session, the `Project status` board appears automatically
inside the default right sidebar (`sidebar.content`) for the active session and
shows ongoing board rows grouped under `Apps`, `Homelab`, and `Dev Tooling`
white bold headings, each with a sequentially renumbered `#<index> <name>`
white plain-weight line and slightly greyed muted wrapped detail lines below
(no divider line and no blank lines between rows). Press the host `<leader>b`
(`session.sidebar.toggle`) to hide the
sidebar and press it again to bring the sidebar and board back. Press
`<leader>d` (default leader `ctrl+x`) or run **Project status: Toggle project
status board** from the command palette to hide/show just the project board
inside the sidebar. Press `<leader>v` or run
**Compose from project status** from the command palette to pick a visible
board row, type in the plugin's own dialog (not the main TUI composer), and
send the row context plus input to the active session; the row gains
`metadata.lastDispatch = { at, sessionID }` on success. The board is read from
the shared path resolution above; point `OMP_PROJECT_STATUS_BOARD` or the shared
config at the board file. Uninstall with
`node opencode/install-tui.mjs uninstall --target-home <temp-home>` (or
`--config-dir`).

## Driving it with the fake OpenCode V2 TUI host

Preconditions: `verify.sh doctor` exit 0. Run
`bash .agents/skills/verify-opencode-project-status/scripts/verify.sh drive opencode-tui`.

The driver uses `<scratch>/opencode-tui/{home,config,state}` with temp `HOME`,
`XDG_CONFIG_HOME`, `XDG_STATE_HOME`, and `OMP_PROJECT_STATUS_BOARD`. It seeds
server plugin/helper and unrelated TUI plugin sentinels plus omp/Pi sentinels,
then:

1. Runs `opencode/install-tui.mjs install --target-home <temp-home>` twice
   (created then unchanged), saving installed files in
   `verify/opencode-tui-installed-files.txt`.
2. Runs `scripts/opencode-tui-drive.mjs`, which imports the installed
   `.../plugins/opencode-project-status/tui.js` default plugin and builds a
   fake TUI host matching the real API surface (`ui.slot` placement validation,
   reactive `ui.router.current`, host right-pane sidebar visibility and
   `<leader>b` toggle modeling (an open panel closes and restores the sidebar;
   otherwise sidebar visibility flips), optional `ui.panel` compatibility stub
   that the plugin must not call, `ui.toast.show`, `keymap.layer`, real-shaped
   `context.theme` semantic tokens). It verifies slot registration
   (`append=app`, `append=sidebar.content`, no `session.panel`), keymap
   command, no board on home route, auto-show on session route, host
   `<leader>b` sidebar off/on restoring the board, `<leader>d` toggle off/on
   restoring the board, auto-show on route change after a toggle-off, styled
   category-grouped rendering with theme token assertions on real JSX props,
   deleted/archived and operations-row exclusion, category headings in
   Apps/Homelab/Dev Tooling order, sequential `#<index> <name>` first lines,
   newline/tab collapse, word wrapping with no per-row blank spacer,
   narrow-width re-wrap of headings/names/details within content width with
   hanging indent, clause-boundary `…` truncation and `truncated` flags below 36
   columns while blocks keep full subjects, reactive width change back to wide,
   no trailing spaces, missing-theme fallback (same text and header/heading-only
   bold hierarchy, no hardcoded colors), no session id rendering nothing,
   missing/malformed boards, reactive
   board file refresh (watcher), session-change refresh (watcher disabled), and
   the compose journey with the sidebar hidden to prove compose is independent
   of sidebar state, with fake `ui.dialog.select`,
   `ui.dialog.prompt`, a `client.session.prompt` capture stub, and a
   `client.session.generate` spy that must stay uncalled, mirroring the real
   `{value,title}` select option shape and resolving the picked `option.value`
   or `undefined` on cancel (select and argument row paths, prompt-fallback row
   id, `{ sessionID, text, delivery: "queue" }` payload with
   subject/status/description/blank/input, `metadata.lastDispatch` update
   preserving fields, cancel/empty/unmatched-value warning/no-dialog error/
   unknown/non-session/session.prompt-error/missing-session.prompt behavior),
   plus the compose suggestion journey (`COMPOSE_SUGGEST_REQUEST`,
   `COMPOSE_SUGGEST_GHOST`, `COMPOSE_SUGGEST_ACCEPT`: request uses the session
   model with row context and draft, ghost text at the cursor cell, modal layer
   enabled, Tab accepts into the editor and sends the accepted text through
   `session.prompt`) and the custom dialog journey (`COMPOSE_DIALOG_OPEN`,
   `COMPOSE_DIALOG_TAB`, `COMPOSE_DIALOG_WORD`, `COMPOSE_DIALOG_ESC`,
   `COMPOSE_DIALOG_SPACE`, `COMPOSE_DIALOG_ENTER`: dialog-tree ghost relative
   to root, Tab and word accept, Esc dismisses only the suggestion without
   closing, typing a space hides the ghost without closing/glitching, and
   Enter submits only from the dialog textarea's own `onKeyDown`; a simulated
   host `dialog.prompt.submit` dispatch and a pushed Moshi dialog interrupt
   without sending or clearing the host dialog and keep the typed draft; old
   handlers stay inert after the host dialog stacks on top; and
   `COMPOSE_DIALOG_HIJACK_ENTER` / `COMPOSE_DIALOG_HIJACK_OWNER_ENTER` inject a
   Moshi content change with no keystroke into the focused textarea, capture it
   as an incoming message, block its Enter with no `session.prompt` call and an
   info toast, keep `"hello"`, then send only `"hello"` on the owner's next
   Enter; `COMPOSE_DIALOG_INCOMING_INIT` / `COMPOSE_DIALOG_INCOMING_ENTER`
   prove the separate prefilled `Incoming message` dialog opens after compose
   closes, focuses the end, runs no suggestions, and sends the Moshi text as a
   plain user turn with `delivery: "queue"` on Enter;
   `COMPOSE_DIALOG_INCOMING_ESC` proves Esc on the incoming dialog cancels with
   no send even after compose was cancelled; `COMPOSE_DIALOG_INCOMING_QUEUE`
   proves two bursts present in order with duplicate dedupe; and
   `COMPOSE_DIALOG_INCOMING_BURST_DURING` proves a burst during the incoming
   dialog is queued for the next dialog without altering the current
   textarea), writing board
   fixtures with the installed `board.js`.
3. Runs `opencode/install-tui.mjs uninstall` twice; checks remove matching
   files/dir only, leave server plugin/helper + unrelated plugin + omp/Pi
   sentinels intact, and report `absent` on rerun.

`checks.mjs opencode-tui` asserts step exits, layout/modes/import rewrite for
`status.js`, `compose.js`, and `tui.js`, install/idempotence, drive output
(registration in `sidebar.content` with no `session.panel`/`ui.panel.open`,
compose command keymap metadata, host sidebar off/on restoring the board,
`<leader>d` toggle off/on restoring the board, auto-show on session routes and
route change, compose with the sidebar hidden, compose session.prompt
dispatch/cancel/non-session/error/missing-prompt/fallback journeys, compose
dialog suggestions model/ghost/Tab-accept journey, custom-dialog
Tab/word/Esc/space/Enter and Moshi-prompt hijack-guard + content-burst +
incoming-message queue journey,
styled
header/category-heading/tone/name/detail JSX props and theme colors (no
divider line, no row `<b>`/`<strong>`, header/headings/name white base, detail
muted), filtered/ordered category groups with sequential
`#<index> <name>` first lines, hidden operations rows and count, no per-row
blank spacer, width re-wrap without content loss, missing-theme fallback,
empty/malformed, watcher/session refresh, board modes), and uninstall
cleanup/idempotence.

## Gotchas

- The TUI installer is deliberately separate from `opencode/install.mjs`; do
  not install TUI files into the server plugin's `lib/omp-project-status` or
  overwrite `plugins/omp-project-status.js`. Uninstall leaves server files
  untouched.
- Never run either installer against real `~/.config/opencode`; tests and
  drives use temp HOME/XDG targets only.
- The fake TUI host exercises the real documented V2 TUI plugin contract
  (`@opencode/plugin/tui` slot/keymap/router/dialog/panel context) but is not a
  live OpenCode TUI process. The host binary `/usr/lib/opencode/opencode` shows
  `bi` at `184451378` rendering `sidebar.content` at `184452033` with input
  `{sessionID}`, sidebar width `Rp=42` at `183864515`, the session layout
  state machine `Ce` at `184460389` (`panel` when a plugin panel is open,
  `sidebar` for the host sidebar, `terminal`, else none) and `pt` at
  `184460501` for `session.sidebar.toggle` (default `<leader>b` at
  `173367926`), which closes a plugin panel and toggles the sidebar; plugin
  `ui.slot` accepts arbitrary one-placement claims at `183877700`/`183878700`
  and has no plugin API to set sidebar visibility. Integrating as
  `sidebar.content` makes `<leader>b` hide and restore the board naturally.
- **Compose dialog hijack fix.** The custom dialog used to register a
  priority-1 modal layer with the host's own `dialog.prompt.submit` command id.
  That id is shared with the host's prompt dialogs, so when a Moshi prompt
  arrived (a host prompt dialog opening / host submit dispatch), the host's
  submit path could run our command and finish our dialog early with the
  partial draft. On top of that, the dialog's `onClose` callback treated every
  host-driven close as a cancel and called `dialog.clear()`, which could also
  clear the incoming Moshi dialog. Now the compose dialog registers no
  `dialog.prompt.submit` command at all: Enter is handled only by the compose
  textarea's `onKeyDown` handler (no shift/ctrl/meta) with
  `preventDefault`/`stopPropagation`, the escape layer is scoped to the compose
  textarea, and a host-driven close interrupts compose (`{ ok: false, reason:
  "interrupted" }`, draft preserved on the result and in the textarea) without
  sending or clearing the host dialog. The host dialog stack also calls
  `onClose` for every existing dialog when `dialog.show` replaces the stack
  (host bundle `replace` at `/usr/lib/opencode/opencode` 183778514; plugin
  dialog wrapper `show` -> `replace` at 183879534), so a host-pushed dialog
  interrupts us; old textarea handlers check `settled` and are inert. A live
  Moshi gateway that injects terminal input into the focused compose textarea
  without going through the dialog API is covered by the content-burst guard
  rule above: a content change with no preceding edit keydown is captured into
  the incoming-message queue and stripped to the owner shadow draft, rapid
  keydown bursts of >= 12 chars in 250 ms are blocked and captured, and
  `onPaste` is prevented. After compose closes, the captured legitimate Moshi
  message opens in its own prefilled `Incoming message` dialog (no row prefix,
  no suggestions, Enter sends through `session.prompt`, Esc cancels); multiple
  bursts queue and present in order, and a burst during the incoming dialog
  queues for the next dialog without changing the current textarea. The fake
  host and drive simulate a host `dialog.prompt.submit` dispatch, a pushed
  Moshi dialog with old-handler inertness, and focused-textarea content changes
  with no keystroke plus Enter to lock this down. The fallback `ui.dialog.prompt` path (host-owned
  prompt dialog) is not guarded against a concurrent Moshi prompt; its live
  concurrent behavior is NOT VERIFIED.
- The fake TUI host injects an optional reactive `width` into the
  `sidebar.content` render input to exercise re-wrap; the real host binary
  passes only `{sessionID}` to `sidebar.content`, not `width`, so the board
  falls back to `DEFAULT_PANEL_WIDTH = 28` (26 usable columns) to fit the live
  narrow pane. If a future host supplies `width`, it is the full sidebar width
  (the plugin subtracts its own 1+1 box padding once via `contentWidth`).
  `runtime.js` uses the Node fallback only because
  `solid-js`/`@opentui/solid` host modules are absent outside OpenCode.
  `suggest.js` dynamically imports the real `opentui:runtime-module:*`
  specifiers and stays off when they fail; Node tests/drive inject
  `context.suggestionRuntime` so no `opentui:` import resolves in Node. The
  real host runtime's `createElement(tag)` ignores extra prop arguments, the
  plugin dialog error boundary clears the dialog on render/update errors, and
  the host keymap layer effect only tracks signals actually read, and the
  dynamic `insert(parent, accessor)` reconciler clears all children of the
  parent when the accessor becomes undefined; unit/drive fakes mirror those
  contracts (host binary evidence: `createElement` at
  `/usr/lib/opencode/opencode` 173347277, `insert`/`Z`/`j` at 173342412 /
  173343600, `createComponent` at 171306169, plugin dialog error boundary `Xh`
  at 183880850 / onCrash at 183875423, keymap layer effect `hn` at 181883030,
  Solid `Show` accessor at 173296392, host prompt dialog `CD` at 183788458,
  keymap dispatch `ze` at 181837025 and conditions at 181830886).
- Live OpenCode TUI runtime loading/render of this plugin, the live compose
  prompt send, and live `~/.config/opencode` apply are owner host steps and
  **NOT VERIFIED** in this sandbox. The owner verifies the live send after
  reinstall; this repo verifies it through the fake TUI host only. The
  `drive opencode` real-runtime attempt records the sandbox localhost bind
  denial (`permission denied 127.0.0.1:0`, stderr `Standalone server exited
  before reporting readiness`); the TUI drive is fake-host + install/uninstall
  evidence only.
