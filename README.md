# opencode-project-status

OpenCode-only project status board integration: an OpenCode V2 server plugin
(`project_status` tool and `/project-status` command), an OpenCode V2 TUI
sidebar-content plugin, and their install/uninstall scripts.

This repo was split from `nephilus/omp-project-status` and is maintained
separately. The omp extension, Pi migration CLI, and Chief pilot live in
`nephilus/omp-project-status`. This repo carries its own copy of the shared
board store (`src/board.js`) and board actions (`src/board-actions.js`); it does
not import from `omp-project-status`.

- No daemon, no server, no shared-state service: one readable JSON file on disk.
- Server plugin `opencode/plugin.js` registers the `project_status` tool
  (`list`, `upsert`, `delete`) and the `/project-status` command, gated to the
  current Chief session.
- TUI plugin `opencode/tui/` shows ongoing board rows inside the host's default
  right sidebar (`sidebar.content` slot) with theme-aware styling, auto-show on
  session routes, the host `<leader>b` sidebar toggle plus a `<leader>d` board
  toggle, and a separate keyboard composer dialog that dispatches a chosen row
  plus typed input to the active session.
- Dependency-free Node.js (>= 22), MIT licensed.

## Quick start

```sh
npm test
npm run example
```

## Board path resolution

Both the tool/command plugin and the TUI panel read and (for the tool) write
the same canonical board path through `src/board.js`:

1. `boardPath` option (tests/embedding only)
2. `OMP_PROJECT_STATUS_BOARD` environment variable
3. `boardPath` in `$XDG_CONFIG_HOME/omp-project-status/config.json` or
   `~/.config/omp-project-status/config.json` (relative paths resolve from the
   config file's directory)
4. Default compatibility order:
   - `$MOSHI_STATE_DIR/omp-project-status/board.json` when that file already
     exists (Moshi state compatibility)
   - `$XDG_STATE_HOME/omp-project-status/board.json` or
     `~/.local/state/omp-project-status/board.json`

Writes create a missing board directory with mode `0700`, then atomically
replace the JSON file via a same-directory temporary file with mode `0600` and
`fsync` + `rename`. Existing parent directories are not chmodded. The file is
plain readable JSON; do not put secrets in row subjects or descriptions.

Single-writer / last-write-wins: atomic replacement prevents partial files, but
there is no lock between concurrent writers.

Example config (`$XDG_CONFIG_HOME/omp-project-status/config.json`):

```json
{
  "boardPath": "~/.local/state/omp-project-status/board.json"
}
```

## Server plugin: `project_status` tool and `/project-status` command

`opencode/plugin.js` is a zero-dependency OpenCode V2 plugin exporting
`{ id: "omp-project-status", async setup(ctx) {} }`. The legacy plugin id and
installed file names are kept for live host compatibility with the existing
install.

Tool `project_status`:

| `action` | Required fields | Result |
| --- | --- | --- |
| `list` | — | Readable board text plus details (`boardPath`, `rows`, `count`, `updatedAt`, `nextId`) |
| `upsert` | `subject` when creating | Updates row `id` or creates a row with the next id; defaults new `status` to `pending`; preserves `owner` and `metadata` on update |
| `delete` | `id` | Deletes an existing row |

Command `/project-status` shows the same readable board text via
`ctx.ui.notify(text, "info")` when available, otherwise writes it to stdout,
and returns the text.

### Chief-session gating

The OpenCode plugin is loaded for every OpenCode session (including workers and
subagents), so the tool and command only act for the current Chief session. The
plugin reads `$MOSHI_STATE_DIR/chief.json` or
`~/.local/state/moshi/chief.json` read-only and compares the session id in
explicit live Chief fields (`chief.sessionId`, `chief.sessionID`,
`chief.session_id`, `chief.session`, or top-level fallbacks
`chiefSessionId`/`chiefSessionID`/`sessionId`/`sessionID`/`session_id`/`session`)
against the OpenCode `context.sessionID` (or command invocation `sessionID`).

Session ids under `ended[]`, `nextTask`, or arbitrary task records never
authorize a session. Missing, malformed, or mismatched `chief.json` and a
missing/mismatched session id are a silent no-op: the tool returns
`{ content: "" }`, the command returns `""` with no notify/stdout, nothing is
written, and `chief.json` is never modified.

### Install / uninstall

Install/uninstall only runs with an explicit target; nothing is written to a
real HOME unless passed explicitly:

```sh
node opencode/install.mjs install --target-home <dir>
node opencode/install.mjs uninstall --target-home <dir>
# or: node opencode/install.mjs install --config-dir <opencode-config-dir>
```

`--target-home <dir>` resolves the OpenCode config directory as
`$XDG_CONFIG_HOME/opencode` when `XDG_CONFIG_HOME` is set, else
`<dir>/.config/opencode`. Installed layout:

- `<config>/plugins/omp-project-status.js` — plugin source with its import
  rewritten to the installed helper (portable, no repo path dependency).
- `<config>/lib/omp-project-status/board-actions.js` — copy of
  `src/board-actions.js`.
- `<config>/lib/omp-project-status/board.js` — copy of `src/board.js`.

Install is idempotent (`created` then `unchanged`); existing files with
different content are refused, not overwritten. Uninstall removes only files
whose content matches the installed plugin/helper, removes empty helper
directories it leaves behind, is idempotent (`absent` on rerun), and leaves
unrelated OpenCode files untouched.

## TUI sidebar plugin: `opencode-project-status`

`opencode/tui/{plugin.js,status.js,compose.js,compose-dialog.js,suggest.js,runtime.js}` is an
OpenCode V2 TUI plugin installed into its own directory by
`opencode/install-tui.mjs` (it never touches the server plugin files above). The board rendering is read-only;
the separate compose command records `metadata.lastDispatch` on the row after a
successful dispatch:

```sh
node opencode/install-tui.mjs install --target-home <dir>
node opencode/install-tui.mjs uninstall --target-home <dir>
# or: node opencode/install-tui.mjs install --config-dir <opencode-config-dir>
```

Installed layout under `<config>/plugins/opencode-project-status/`:
`tui.js` (default export `{ id: "opencode-project-status", setup(ctx) }`),
`status.js`, `compose.js`, `compose-dialog.js`, `suggest.js`, `runtime.js`, and a copy of canonical
`board.js`.
Install is explicit-target only, writes atomic `0600` files in `0700` dirs, is
idempotent, refuses foreign/modified files, and uninstall removes only its own
files and empty dirs.

Behavior:

- **Sidebar content and auto-show** — registers the `sidebar.content`
  contribution, so the project board is part of the host's default right
  sidebar rather than a custom `session.panel`; the fallback width is the safe
  live narrow default 28 when the host omits `width` (a supplied `width` is
  trusted as the full sidebar width). The host's own
  `<leader>b` (`session.sidebar.toggle`) now hides and restores the sidebar with
  the project board inside it; hiding the sidebar and showing it again brings
  the board back. An `app` slot effect resets the plugin's collapsed state on
  session routes so the board auto-shows when entering or changing sessions.
  No `ui.panel.open` or `session.panel` claim is used.
- **Toggle** — global keymap command `opencode-project-status.toggle`
  (palette: **Toggle project status board**), bound to `<leader>d`, collapses
  and restores the project board inside the sidebar without touching the host
  sidebar state; pressing it twice never leaves a dead state. Non-session
  routes show an info toast.
- **Compose** — global keymap command `opencode-project-status.compose`
  (palette: **Compose from project status**, group `Project`), bound to
  `<leader>v` (`<leader>d` is the board toggle and `<leader>p` is already the
  host media binding; `<leader>v` is free in OpenCode v2.5.1 defaults). Running
  it on a session route picks a visible board row: pass a row id (`#2` or `2`)
  or unique subject prefix as the command argument, otherwise the plugin opens
  its own `ui.dialog.select` row list with `{ value, title }` options (the real
  host renders option `title` and resolves the picked option's `value`; it
  falls back to a validated "Project row id" `ui.dialog.prompt` when select is
  unavailable). It then opens its own dialog via `ui.dialog.show` titled with
  the row subject and placeholder "What do you want to do with this project?",
  separate from the main TUI composer (falling back to `ui.dialog.prompt` when
  the host lacks dialog show/clear or the runtime primitives). The custom
  dialog's render tree is built with the host `@opentui/solid` primitives
  (`createElement`/`setProp`/`insertNode`/`insert`/`effect`), its single-line
  textarea is focused after layout, and `Enter` submits only through the
  textarea's own `onKeyDown` handler (no global or modal submit command, and
  specifically never the host's `dialog.prompt.submit` id, which a Moshi prompt
  arriving can trigger). Escape is handled by a modal layer scoped to the
  compose textarea so another host dialog is never cancelled by it. The dialog
  also guards against a Moshi gateway pasting or typing into the focused compose
  textarea: content changes without a preceding owner edit key (or an owner
  Tab/word suggestion accept) are captured as an incoming message and stripped
  back to a shadow owner draft, `onPaste` is prevented, and a rapid keydown
  burst of at least 12 characters in 250 ms is treated as injected and
  captured too. An Enter that follows injected content or a burst is blocked
  with `preventDefault`/`stopPropagation`, never calls `session.prompt`,
  restores the owner draft, and shows an info toast
  "Incoming message while composing - draft kept; press Enter again to send. It
  will open when this dialog closes (Esc twice cancels compose)."; the next
  deliberate Enter sends only the restored owner draft. When the compose dialog
  closes on any path, each captured Moshi message is presented in a separate
  prefilled dialog titled "Incoming message" (focused at the end, no compose
  suggestions): Enter sends the text as a plain user turn through
  `client.session.prompt({ sessionID, text, delivery: "queue" })` with no row
  prefix, and Esc cancels with no send. Multiple bursts queue and present in
  order (immediate identical repeats dedupe), a burst during an incoming dialog
  queues for the next dialog without altering the current textarea, and the
  compose result includes `incoming: { sent, text }` (plus `incomingMessages`)
  only when an incoming message was captured. If the host
  closes or replaces the dialog externally (for example a Moshi prompt pushed
  on top), compose interrupts with `{ ok: false, reason: "interrupted" }`
  without sending the partial draft and without calling `dialog.clear()` on the
  interrupting dialog; the typed text stays intact and on the result, and the
  old textarea handlers are inert after the dialog settles. On submit it sends
  `${subject}\nStatus: ${status}\n${description}\n\n${input}` as a real user
  turn through `client.session.prompt({ sessionID, text, delivery: "queue" })`
  (the session prompt endpoint, not the one-shot `session.generate`
  side-question API) and updates only that row's
  `metadata.lastDispatch = { at, sessionID }` (all other fields and metadata
  keys are preserved, and the board write stays atomic). The API's delivery
  enum accepts `steer` or `queue` and defaults to `steer` when omitted; the
  plugin passes `queue` so a submission mid-turn is admitted and delivered when
  the current work finishes. Cancel at the row select or input prompt shows an
  info toast and sends nothing; an unmatched select value shows a warning with
  the value; a host with neither select nor prompt dialog shows an error toast;
  empty input shows an info toast; a non-session route shows a warning toast; a
  missing `session.prompt` shows "The session prompt API is unavailable." as an
  error toast with no fallback to `session.generate`; a `session.prompt` error
  shows an error toast and leaves the board unchanged.
- **Compose suggestions** — while the compose input dialog is open, the focused
  dialog textarea is watched for changes; after `autocompleteDelay` (default
  600 ms) of idle time on a draft of at least 3 non-whitespace characters, the
  plugin asks the session's current model (`ui.model.current()` mapped to a
  `{ providerID, id, variant? }` ref) through
  `client.experimental.generate.text` for a continuation of the draft given the
  row's subject/status/description. In the custom dialog the ghost is a static
  absolute-positioned box child of the dialog root, toggled `visible` and moved
  with a render effect so it paints over the textarea; when falling back to
  `ui.dialog.prompt` it is an `app` slot overlay (`opentui:runtime-module:%40opentui%2Fsolid`
  and `opentui:runtime-module:solid-js` inside OpenCode; suggestions stay off
  when those host modules are unavailable). `Tab` accepts the whole suggestion,
  `Alt+→` / `Alt+F` / `Ctrl+→` accepts the next word, and `Esc` dismisses the
  suggestion without cancelling the dialog. The modal keymap layer is enabled
  only while a suggestion is visible, so `Tab`/`Esc` keep their normal dialog
  behavior otherwise; `Enter` is untouched. The layer factories read the ghost
  signal unconditionally (the host keymap layer effect only tracks signals it
  reads). The ghost is not inserted with a dynamic Solid `Show` memo at the
  dialog root: the host's `insert(parent, dynamic)` clears every child of the
  parent (including the static header/textarea siblings) when the accessor
  resolves to undefined, which made the dialog vanish on the first key that
  hid the ghost. Aborted/stale replies, short or whitespace drafts, a missing
  session model, and generation errors stay silent and never block compose.
- **Rendering** — header `Project status · N` in bold white `text.base` (N is
  the number of displayed rows), one blank line, then rows grouped under bold
  white `text.base` category headings in the
  order `Apps` (`portstamp`, `portstamp-bootc`, `goalie`), `Homelab` (`dctlab`),
  and `Dev Tooling` (every other project, including `hc-tidy`, `chief-ops`,
  `agent-sandbox`, `bootstrap-agentic-dev`, `pstack-setup`,
  `injection-sentinel`, `omp-project-status`, and `opencode-project-status`).
  Classification uses the project name before the first `:` with case and
  `-`/`_`/space normalization. Rows are renumbered sequentially `#1`, `#2`, ...
  in display order after category sorting (the board id remains on the block
  and compose still selects by board id). Each row's first line is the tone
  glyph plus `#<index> <project name>` in white base text with no per-segment
  bold (`✗` error, `!` warning, `✓` success, `●` active, `○` neutral); bold is
  used only for the panel header and category headings. Detail text wraps below
  as slightly greyed muted secondary lines like the default sidebar's value
  color, with a two-column hanging indent. There is no standalone `─` divider
  line (the host sidebar already draws its own section separators) and no blank
  line between rows; one blank line separates the header and category groups.
  Rows with status
  `deleted`/`archived` (or metadata flags) and operations rows (`metadata.kind
  === "operations"`, `Reminders`, `Chief runtime`) are omitted from display and
  count. Every emitted line fits within the sidebar usable width
  (`contentWidth(width) = max(4, floor(width) - 2)`, subtracting the plugin
  box's one-column left/right padding once; fallback width 28 for the narrow
  live pane, 26 usable columns). Emitted `text` nodes use `wrapMode: "none"` so
  the host cannot re-wrap them. At width >= 36 all content wraps
  at word boundaries as before; below 36 overflow becomes readable with
  ellipsis instead of double-wrapping: detail caps at 2 wrapped lines for width
  >= 24 and 1 line narrower, long names cap at 2 wrapped lines, short `#N name`
  labels stay intact, and the last kept line ends in `…` at the last `;`, `,`,
  or space boundary before it (full subject/name/detail stay on the block and
  abbreviated lines/blocks carry `truncated: true`). Category headings stay
  bold and wrap by words, the header truncates with `…`, one blank line stays
  between category groups at every width, width changes re-wrap reactively,
  and typography stays plain item lines with bold only on the header and
  headings. Missing/empty/
  deleted-only boards show `No active rows.`; malformed boards show `Project
  status unavailable` and a safe detail line without throwing. All colors come
  from `context.theme` semantic tokens; missing/partial themes omit colors and
  keep the header/category-heading bold hierarchy.
- **Refresh** — watches the resolved board directory with debounce plus poll
  fallback and re-reads on reactive `sidebar.content` input `sessionID`
  changes. Read-only: no board writes, no change to Chief-session gating.

## State format

```json
{
  "version": 1,
  "updatedAt": "2026-12-20T00:05:00.000Z",
  "nextId": 3,
  "rows": [
    {
      "id": 1,
      "subject": "example: current state",
      "status": "pending",
      "description": "Waiting on review; next step is to merge after checks pass.",
      "owner": "",
      "metadata": { "source": "example" },
      "updatedAt": "2026-12-20T00:02:00.000Z"
    }
  ]
}
```

Row fields: `id` (positive integer), `subject` (status line such as
`project-name: concise current state`), `status`, `description`, `owner`,
`metadata`, `updatedAt`.

## Verification

The project-local verification skill drives the real installed plugin through a
fake OpenCode V2 server host and the installed TUI plugin through a fake OpenCode
V2 TUI host in temp HOME/XDG state, then renders terminal visual proof. See
`.agents/skills/verify-opencode-project-status/SKILL.md`.

```sh
VERIFY_RUN_ID=20261221-opencode-project-status-initial \
  bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
```

Live OpenCode server/TUI runtime loading, live TUI screenshots, live compose
prompt send, and applying the install to a real `~/.config/opencode` are owner
host steps and NOT VERIFIED in the sandbox; live send is verified by the owner
after reinstall (this repo verifies it through the fake TUI host only).
