# Compose dialog keeps the draft and preserves the incoming Moshi message

Run id: `20261222-compose-incoming`
Base: `origin/main` `5a6de00` (`fix(tui): block Moshi content bursts in compose dialog (#13)`)
Branch: `fix/compose-dialog-incoming-queue`

## Goal

Owner feedback on PR #13 (2026-12-22): "But the moshi message is legitimate
too." PR #13's guard protected the owner draft by stripping incoming Moshi text
and blocking its Enter, which dropped the Moshi message. The guard must keep
the draft AND preserve the incoming legitimate message so the owner can read
and answer it after composing.

## Design

- Keep the existing content-provenance / burst guard: injected content changes
  with no owner keystroke and Enter after an injected burst never alter or
  submit the owner's draft.
- Capture instead of discard: when an injected change arrives, compute the
  textarea delta against `ownerDraft` (trimmed) and push it onto the dialog's
  `incomingMessages` queue. Rapid keydown bursts captured at blocked Enter use
  the delta against the pre-burst draft. Identical immediate repeats dedupe
  (multi-chunk paste of the same message). The textarea is restored to
  `ownerDraft`, and the info toast says `Incoming message while composing -
  draft kept; press Enter again to send. It will open when this dialog closes
  (Esc twice cancels compose).` The owner's next Enter still sends only the
  owner draft.
- On any compose dialog close path (submitted, cancelled via Esc, interrupted,
  prompt error, empty input), `composeFromProjectStatus` opens a separate
  legitimate dialog per captured message only after the compose dialog is
  settled and cleared. It reuses the custom dialog machinery in message mode:
  title `Incoming message`, textarea prefilled programmatically with the
  captured text without being flagged injected, owner draft initialized to
  that text, focus at the end, no suggestion controller/ghost/keymap. Enter
  sends the trimmed text as a real user turn through
  `client.session.prompt({ sessionID, text, delivery: "queue" })` with no row
  subject/status prefix; Esc cancels with no send.
- Multiple bursts queue and present one after another. A burst while an
  incoming dialog is open uses the same guard, captures the delta into the
  queue for the next dialog, and does not alter the current textarea.
- `composeFromProjectStatus` returns `incoming: { sent, text }` plus
  `incomingMessages` (all outcomes) only when an incoming message was captured;
  no-incoming return shapes are unchanged.

## Files changed

- `opencode/tui/compose-dialog.js`: incoming queue/dedupe, delta capture,
  toast wording, programmatic prefill/message-mode focus at end, incoming
  messages returned on every settled dialog result.
- `opencode/tui/compose.js`: `promptIncomingMessages` loop for queued messages,
  delivery after compose closes on every result path, plain user-turn send,
  `incoming` / `incomingMessages` return fields.
- `test/opencode-tui-plugin.test.js`: updated content-burst and keydown-burst
  tests plus new Esc-cancel, two-burst queue/dedupe, and burst-during-incoming
  tests (72 tests total).
- `.agents/skills/verify-opencode-project-status/scripts/opencode-tui-drive.mjs`
  and `checks.mjs`, `render-sidebar-proof.mjs`, `verify.sh`: drive the incoming
  message dialog journey, assert logs/JSON, capture `incoming-message.png`, and
  check it.
- `.agents/skills/verify-opencode-project-status/SKILL.md`, `features/*`,
  `README.md`: updated behavior, toast, queue/message dialog, and proof docs.
- `verification/artifacts/20261222-compose-incoming/`: this report, fake-host
  verify logs, and visual proof.

## Before / after (fake TUI host drive)

Before (PR #13): injecting a focused-textarea content change with no keystroke
stripped it back to `hello` and discarded the text. The next Enter sent `hello`
and the Moshi message was gone.

After (`verify/opencode-tui-drive.log`):

```text
COMPOSE_DIALOG_HIJACK_ENTER blocked=true sent_on_moshi=0 draft_kept="hello" toast="Incoming message while composing - draft kept; press Enter again to send. It will open when this dialog closes (Esc twice cancels compose)." clear_calls=0
COMPOSE_DIALOG_HIJACK_OWNER_ENTER ok=true sentTail="hello" hijack_sent=false clear_calls=1
COMPOSE_DIALOG_INCOMING_INIT title="Incoming message" prefilled="Moshi prompt text that must never send" focused=true generate_calls=0
COMPOSE_DIALOG_INCOMING_ENTER sent=true text="Moshi prompt text that must never send" rowPrefix=false delivery=queue clear_calls=2
COMPOSE_DIALOG_INCOMING_ESC sent=0 cancelled=true compose_cancelled=true clear_calls=2
COMPOSE_DIALOG_INCOMING_QUEUE bursts=2 deduped=true presented=2 sent=2 text1="Moshi first queued message" text2="Moshi second queued message" clear_calls=3
COMPOSE_DIALOG_INCOMING_BURST_DURING text_kept="Moshi outer message" queued="Moshi follow-up during incoming" sent=2 clear_calls=3
```

## Commands run

```sh
npm test
# 72 tests passed, 0 failed

env VERIFY_RUN_ID=20261222-compose-incoming \
  bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
# exit 0; doctor, unit tests, opencode, opencode-tui, visual-proof, cleanup;
# 138 assertions passed, 0 failed

~/.agents/pstack/enforce/capture-proof terminal \
  --input verification/artifacts/20261222-compose-incoming/verify/opencode-tui-drive.log \
  --out verification/artifacts/20261222-compose-incoming/visual-proof/incoming-message.png \
  --title "compose keeps draft and delivers the Moshi message after close"

node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict
# evidence OK

git diff --check
# clean
```

## Pass/fail checklist

- [x] Provenance/burst guard still protects the compose draft: injected content
  changes and Enter after injected content never alter or submit the draft.
- [x] Injected text captured (not discarded) as trimmed delta versus
  `ownerDraft`, with rapid keydown burst delta versus pre-burst draft.
- [x] Info toast explains draft kept + press Enter again + message opens when
  dialog closes (Esc twice cancels compose).
- [x] Compose close on any path processes queued incoming messages after the
  compose dialog is settled/cleared, never while focused.
- [x] Separate dialog titled `Incoming message` prefilled with the captured
  text, owner draft initialized to it, focused at end; programmatic prefill not
  flagged as injected.
- [x] Enter submits plain text via `client.session.prompt({ sessionID, text,
  delivery: "queue" })` with no row prefix; Esc cancels with no send.
- [x] No compose suggestion controller/ghost/keymap in message mode; generated
  suggestion calls stay unchanged.
- [x] Multiple bursts queue and present in order; immediate identical repeats
  dedupe; burst during incoming dialog queues for next without altering current
  textarea.
- [x] `composeFromProjectStatus` returns `incoming: { sent, text }` +
  `incomingMessages` only when captured; no-incoming return shape unchanged.
- [x] Unit tests (72) and fake-host drive/checks journeys extended and green.
- [x] README, feature doc, SKILL evidence docs updated.
- [x] Fresh verify run `20261222-compose-incoming` exit 0 (138 assertions) with
  scratch HOME; existing builder run dirs untouched.
- [x] `visual-proof/incoming-message.png` + `visual-proof/index.md` captured
  from drive log; terminal-style fake-host render.
- [x] `git diff --check` clean; `enforce/evidence-check.mjs commits --strict`
  green; local commit only, no push, no `~/.config/opencode` writes, no sudo,
  no `~/.moshi`/`~/.pi` reads, no live board writes.

## NOT VERIFIED

- Live OpenCode/Moshi terminal injection was not reproduced outside the fake
  TUI host. The live Moshi gateway content-change/paste path, live OpenCode TUI
  dialog rendering/focus, and live `~/.config/opencode` plugin reload remain
  owner/Chief host steps. The fake host models the host textarea contract
  (content change with no keydown, paste events, host dialog stack replace
  calling `onClose`, dialog show/clear).
- Stock `ui.dialog.prompt` fallback path remains host-owned and unguarded for a
  concurrent Moshi prompt.
- Real OpenCode server runtime attempt still records the sandbox localhost bind
  denial in `verify/opencode-real-runtime-server.log`.
- Independent verifier verdict is pending; PR body keeps pending wording until
  a fresh independent verifier PASS is recorded.
