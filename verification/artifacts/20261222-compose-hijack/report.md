# Compose dialog Moshi burst hijack fix

Run id: `20261222-compose-hijack`
Base: `origin/main` `7da1f36` (`fix(tui): remove sidebar divider, restore type hierarchy, guard compose dialog (#12)`)
Branch: `fix/compose-dialog-moshi-race`

## Goal

Owner-reported bug (2026-12-22): a Moshi prompt arriving while the owner is
typing halfway in the `<leader>v` compose dialog still hijacks, pastes, and
enters. The fix must stop injected content and its Enter from submitting or
altering the owner draft while keeping normal typing and submit unchanged.

## Root cause found

PR #12 removed the shared `dialog.prompt.submit` command layer and made a
host-driven dialog close interrupt compose without sending. That covered a Moshi
prompt that opens through the host dialog API: the host bundle's dialog stack
`replace` calls every existing `onClose` before pushing the new dialog (host
`/usr/lib/opencode/opencode` 183778514, plugin dialog wrapper `show`/`replace`
at 183879534). It did not cover the path the owner hit: Moshi's gateway injects
text directly into the focused compose textarea (a paste/content change) and
then presses Enter. The host textarea inserts pasted text in `handlePaste`
without any `onKeyDown` (host 172662528 / 173178937), and normal terminal
keystrokes reach `onKeyDown` then insert text. Our Enter handler submitted
whatever the textarea contained, so the injected text was appended to the
owner's draft (or became the draft) and the following Enter called `submit()`,
which called `session.prompt` and cleared the dialog. There is also no plugin
API to inspect the host dialog stack (`$gt` wrapper at 183879534 exposes only
show/set/clear/alert/confirm/prompt/select), so a stacked-dialog ownership check
inside the textarea is not available; settled handlers are made inert instead.

## Fix

`opencode/tui/compose-dialog.js` now keeps a shadow `ownerDraft` and applies a
content-provenance/burst rule:

- Owner-originated content change: follows an owner edit keydown
  (printable/space/backspace/delete/tab, no ctrl/meta/alt) in the same turn, or
  a programmatic suggestion accept initiated by the owner's Tab/word key
  (`compose.js` calls the guard's `noteOwnerEdit()` before accepting).
- Injected content change: any change with no preceding edit key (terminal
  paste, programmatic Moshi insert) is immediately reverted to `ownerDraft` via
  `setText`, and the next Enter is blocked.
- `onPaste` prevents pasted text from entering the draft and marks the dialog
  as injected.
- Rapid keydown burst: if owner-attributed changes added at least 12 chars in
  the last 250 ms, Enter is treated as a gateway typing burst, the textarea is
  restored to the pre-burst draft `burstBaseDraft`, and submit is blocked.
  Normal human typing is far below that rate.
- Blocked Enter calls `preventDefault`/`stopPropagation`, never calls
  `session.prompt`, keeps the dialog open, restores the owner/pre-burst draft,
  and shows an info toast `Incoming message while composing - draft kept; press
  Enter again to send.`. The injected marker clears, so a deliberate second
  Enter sends the restored owner draft only.
- After the dialog settles (submit, cancel, or host-driven interrupt), old
  textarea `onKeyDown`/`onContentChange` handlers are inert, so a host dialog
  stacked on top cannot be affected by late input or Enter to the old compose
  textarea.

The host close/interrupt path from PR #12 is unchanged (`{ ok: false, reason:
"interrupted", draft }`, no `dialog.clear()` on the interrupting dialog).
The stock `ui.dialog.prompt` fallback path is host-owned and not guarded for a
concurrent Moshi prompt; its live behavior remains NOT VERIFIED.

Rule stated in
`.agents/skills/verify-opencode-project-status/features/opencode-project-status-tui.md`
under "Moshi content-burst guard rule (custom compose dialog)" and documented
in README Compose.

## Before / after (fake TUI host drive)

Before: injecting a focused-textarea content change without a keystroke then
dispatching Enter submitted the composed prompt (and cleared the dialog).

After (`verify/opencode-tui-drive.log`):

```text
COMPOSE_DIALOG_HIJACK host_submit_layer=false host_submit_sent=false sent_on_moshi=0 result=interrupted draft="finish the beta" draft_kept=true clear_calls=1
COMPOSE_DIALOG_HIJACK_STACK old_handlers_inert=true sent_on_moshi=0 toast_unchanged=true dialog_on_top="Moshi prompt"
COMPOSE_DIALOG_HIJACK_ENTER blocked=true sent_on_moshi=0 draft_kept="hello" toast="Incoming message while composing - draft kept; press Enter again to send." clear_calls=0
COMPOSE_DIALOG_HIJACK_OWNER_ENTER ok=true sentTail="hello" hijack_sent=false clear_calls=1
COMPOSE_DIALOG_HIJACK_JSON={"injected":{"ownerDraft":"hello","restoredDraft":"hello","sentOnMoshi":0,"blockedToast":"Incoming message while composing - draft kept; press Enter again to send.","blockedVariant":"info","clearDelta":0},"ownerEnter":{"ok":true,"sentTail":"hello","hijackSent":false,"clearCalls":1}}
```

## Commands run

```sh
npm test
# 69 tests passed, 0 failed

VERIFY_RUN_ID=20261222-compose-hijack \
  bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
# 136 assertions passed, 0 failed; doctor, unit tests, opencode, opencode-tui,
# visual-proof, cleanup all green

~/.agents/pstack/enforce/capture-proof terminal \
  --input verification/artifacts/20261222-compose-hijack/verify/opencode-tui-drive.log \
  --out verification/artifacts/20261222-compose-hijack/visual-proof/hijack-guard.png \
  --title "compose dialog: Moshi burst + Enter does not submit"

node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict
# evidence OK
```

## Pass/fail checklist

- [x] Root cause traced to focused-textarea paste/content change + Enter keydown
  path (host textarea paste has no keydown; host dialog stack has no plugin
  inspection API).
- [x] Custom compose dialog strips injected content changes with no preceding
  edit key, reverts `ownerDraft`, and blocks the following Enter with an info
  toast; never calls `session.prompt` for injected content.
- [x] `onPaste` prevented and marked injected; paste cannot enter compose draft.
- [x] Rapid keydown content burst (>= 12 chars in 250 ms) blocked and restored to
  pre-burst draft.
- [x] Deliberate second owner Enter sends the restored owner draft only
  (`hello`, not Moshi text).
- [x] Normal owner typing + Enter still submits unchanged; suggestion accept
  edits are attributed to the owner; existing tests pass.
- [x] Host stacked-dialog case: old textarea handlers inert after interrupt;
  host `dialog.prompt.submit` still not registered.
- [x] Fake host unit tests extended (69 tests) and drive journey extended
  (`COMPOSE_DIALOG_HIJACK_ENTER`, `OWNER_ENTER`, `STACK`, JSON) plus checks.
- [x] Feature file, feature map, SKILL evidence docs, README Compose section
  updated with the guard rule and limits.
- [x] Visual proof captured: `visual-proof/hijack-guard.png`, plus existing
  `sidebar-board.png` and `verify-drive.png`; `visual-proof/index.md` documents
  capture commands, timestamps, sources, and limits.
- [x] `git diff --check` clean; `enforce/evidence-check.mjs commits --strict`
  green; local commit only, no push, no `~/.config/opencode` edits, no sudo, no
  `~/.moshi`/`~/.pi` reads, no live board writes.

## NOT VERIFIED

- Live OpenCode TUI injection was not reproduced outside the fake TUI host: the
  live Moshi gateway paste/typing path, live OpenCode TUI rendering/focus, and
  live `~/.config/opencode` plugin reload remain owner/Chief host steps. The
  fake host models the real host textarea contract (content change with no
  keydown, paste events, host dialog stack replace calling `onClose`).
- Fallback `ui.dialog.prompt` path: a concurrent Moshi prompt against the stock
  host prompt dialog is host-owned and NOT VERIFIED here.
- Real OpenCode server runtime attempt still records the sandbox localhost bind
  denial in `verify/opencode-real-runtime-server.log`.
- Independent verifier verdict is pending; PR body keeps `pending` until a fresh
  independent verifier PASS is recorded.
