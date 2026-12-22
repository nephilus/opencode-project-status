# Independent verifier report — compose keeps draft and queues incoming Moshi message

Verdict: PASS

Repo: `/home/donomarchym/Work/opencode-project-status`
Branch: `fix/compose-dialog-incoming-queue`
Head verified: `d497f0f`
Base: `origin/main` `5a6de00` (`fix(tui): block Moshi content bursts in compose dialog (#13)`)
Role: independent verifier (read-only except this report-only commit)

## Goal checked

The compose-dialog Moshi hijack guard must keep the owner's draft safe and
capture each incoming Moshi message instead of discarding it. After compose
closes (submit/cancel/interrupt) a separate `Incoming message` dialog opens
prefilled with the captured text (no suggestions). Enter sends it as a plain
user turn via `session.prompt({sessionID, text, delivery:"queue"})` with no row
prefix; Esc cancels with no send. Multiple bursts queue and present in order; a
burst during the incoming dialog queues for the next dialog and does not alter
the current textarea. The return shape stays backward compatible and adds
`incoming: {sent,text}` plus `incomingMessages` only when messages were
captured.

## Checklist

### 1. Diff scope — PASS

Command:

```sh
git diff --name-status origin/main..HEAD
git diff --name-only origin/main..HEAD | grep -Ev '^(opencode/tui/(compose-dialog|compose)\.js|test/opencode-tui-plugin\.test\.js|\.agents/skills/verify-opencode-project-status/|README\.md|verification/artifacts/20261222-compose-incoming/)'
git diff --check origin/main..HEAD
```

Output:

```text
M opencode/tui/compose-dialog.js
M opencode/tui/compose.js
M test/opencode-tui-plugin.test.js
M .agents/skills/verify-opencode-project-status/... (SKILL.md, features, scripts)
M README.md
A verification/artifacts/20261222-compose-incoming/... (67 files total)
outside allowed? -> NONE
diff-check-clean
```

Changed paths are only `opencode/tui/compose-dialog.js`,
`opencode/tui/compose.js`, `test/opencode-tui-plugin.test.js`,
`.agents/skills/verify-opencode-project-status/*`, `README.md`, and
`verification/artifacts/20261222-compose-incoming/*`. Untracked `pr-body-*.md`
and the pre-existing untracked `verification/artifacts/20261222-compose-hijack-verify/`
artifacts were not modified. The fresh verification run wrote only its own
untracked `verification/artifacts/20261222-compose-incoming-verify/` dir.

### 2. Behaviour — PASS

Read the full diff of `opencode/tui/compose-dialog.js` and
`opencode/tui/compose.js` and the current HEAD files.

- (a) PR #13 guard semantics unchanged: `handleContentChange` still classifies
  a change as owner-originated only after a same-turn owner edit key or an
  owner-initiated suggestion accept (`noteOwnerEdit`). An injected change sets
  `lastChangeInjected = true`, restores the shadow `ownerDraft` via
  `restoreDraft`, keeps the dialog open, and does not submit.
  `onPaste` is still prevented. Blocked Enter still calls
  `preventDefault`/`stopPropagation`, makes no `session.prompt` call, restores
  the draft, and shows an info toast. `HIJACK_BLOCKED_MESSAGE` now reads
  `Incoming message while composing - draft kept; press Enter again to send. It will open when this dialog closes (Esc twice cancels compose).`
- (b) Injected text is captured, not discarded: `injectedDelta(text, ownerDraft)`
  trims the delta, `recordIncoming` pushes it once, and immediate identical
  repeats dedupe against `incomingMessages.at(-1)`. Restoring the textarea
  does not re-capture because `restoring` is set and a no-diff echo is ignored.
- (c) Capture covers both injected content-change bursts
  (`handleContentChange` records `injectedDelta(text, ownerDraft)`) and
  blocked-Enter-with-injected-text (`onKeyDown` Enter records
  `injectedDelta(draftText(), burstBaseDraft)` for rapid keydown bursts or
  `injectedDelta(draftText(), ownerDraft)` otherwise).
- (d) The incoming dialog opens only after compose settles: `finish()` flips
  `settled`, disables layers, calls `dialog.clear()`, then resolves with
  `incomingMessages`; `composeFromProjectStatus` awaits that promise before
  `deliverIncoming()` calls `promptIncomingMessages`. The incoming dialog is
  opened with `initialText`, `ownerDraft` starts at that text, `onReady` calls
  `restoreDraft(initialText)` without marking it injected, and a no-diff echo
  guard prevents misclassification. Focus lands at the end (`gotoBufferEnd`,
  falling back to `gotoLineEnd`). No suggestion controller, ghost node, or
  suggestion keymap is attached in message mode (it does not call
  `createSuggestionController` or pass `getGhostNode`).
- (e) Enter in the incoming dialog submits `result.text.trim()` through
  `client.session.prompt({ sessionID, text, delivery: "queue" })` with no
  `Subject`/`Status` prefix. `promptIncomingMessages` does not call
  `writeBoard` or update `metadata.lastDispatch` for a plain incoming message,
  which is appropriate because no board row was composed. Esc resolves
  `cancelled` with no send and an info toast. Editing to empty then Enter shows
  `Nothing to send.` and records `{sent:false,text:""}` with no send.
- (f) Queue order and burst during incoming dialog: `promptIncomingMessages`
  shifts queued messages in FIFO order and appends any `result.incomingMessages`
  captured during the current dialog to `pending`. An injected burst while the
  incoming dialog is open is captured against the current `ownerDraft`, the
  textarea is restored to the current message, and the burst presents as the
  next dialog.
- (g) Return shape backward compatible: `withIncoming` adds `incoming` and
  `incomingMessages` only when `outcomes.length > 0`; no-incoming branches
  return the original objects unchanged.
- (h) Suggestion flow still works for compose: the compose path still creates
  and starts the suggestion controller, wires `noteOwnerEdit` around
  `acceptAll`/`acceptWord`, passes the dialogue ghost, and stops suggestions in
  `finally`. Tests and drive assertions for suggestions pass.
- (i) No double-send path or prompt-error leak: `settled` makes old textarea
  handlers inert and `dialog.clear()` happens before resolving; incoming
  `session.prompt` errors are caught per message, toasted as
  `Incoming message failed`, and recorded as `{sent:false,text}` without
  throwing or double-sending.

### 3. Tests and drive — PASS

`npm test`:

```text
ℹ tests 72
ℹ pass 72
ℹ fail 0
```

Fresh verify in scratch HOME (builder run dir not overwritten):

```sh
env VERIFY_RUN_ID=20261222-compose-incoming-verify \
  bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
```

Output ended with:

```text
ASSERTIONS: 138 passed, 0 failed
cleaned scratch /tmp/verify-opencode-project-status-20261222-compose-incoming-verify
EXIT:0
```

The fresh drive log
`verification/artifacts/20261222-compose-incoming-verify/verify/opencode-tui-drive.log`
contains the hijack plus incoming journey (owner types hello, injected burst
stripped back to `hello` with toast, Moshi Enter blocked and owner Enter sends
only `hello`, separate prefilled `Incoming message` dialog opens and sends the
Moshi text as a plain `delivery: "queue"` turn, Esc cancels with no send,
two-burst queue with dedupe, and burst during incoming dialog queued without
altering the current textarea):

```text
COMPOSE_DIALOG_HIJACK_ENTER blocked=true sent_on_moshi=0 draft_kept="hello" toast="Incoming message while composing - draft kept; press Enter again to send. It will open when this dialog closes (Esc twice cancels compose)." clear_calls=0
COMPOSE_DIALOG_HIJACK_OWNER_ENTER ok=true sentTail="hello" hijack_sent=false clear_calls=1
COMPOSE_DIALOG_INCOMING_INIT title="Incoming message" prefilled="Moshi prompt text that must never send" focused=true generate_calls=0
COMPOSE_DIALOG_INCOMING_ENTER sent=true text="Moshi prompt text that must never send" rowPrefix=false delivery=queue clear_calls=2
COMPOSE_DIALOG_INCOMING_ESC sent=0 cancelled=true compose_cancelled=true clear_calls=2
COMPOSE_DIALOG_INCOMING_QUEUE bursts=2 deduped=true presented=2 sent=2 text1="Moshi first queued message" text2="Moshi second queued message" clear_calls=3
COMPOSE_DIALOG_INCOMING_BURST_DURING text_kept="Moshi outer message" queued="Moshi follow-up during incoming" sent=2 clear_calls=3
```

The fresh verify run also wrote assertions covering the hijack/incoming
journey and visual proof capture (33 opencode-tui, 11 visual-proof, 138 total
assertions passed, 0 failed).

### 4. Evidence — PASS

```sh
node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict
```

Output: `evidence OK` (exit 0).

`verification/artifacts/20261222-compose-incoming/report.md`,
`verification/artifacts/20261222-compose-incoming/visual-proof/incoming-message.png`
(171661 bytes, PNG magic `89504e470d0a1a0a`), and
`verification/artifacts/20261222-compose-incoming/visual-proof/index.md` exist.
`report.md` has a `## NOT VERIFIED` section covering live OpenCode/Moshi
terminal injection, live TUI dialog rendering/focus, live `~/.config/opencode`
apply, the unguarded stock `ui.dialog.prompt` fallback, the sandbox localhost
bind denial, and the pending independent verifier verdict (now superseded by
this report).

### 5. Safety — PASS

Added-line scan for credentials/secrets returned only documentation references
to `~/.config/opencode` stating it was not written; no secrets. The verification
scripts run installers and the fake host with temp `HOME`, `XDG_CONFIG_HOME`,
and `XDG_STATE_HOME` under the scratch directory; no writes to real
`~/.config/opencode`. No `~/.moshi` or `~/.pi` reads were made by the verifier.
No sudo, no host edits, no push.

## Evidence

Evidence: command: npm test
Evidence: command: env VERIFY_RUN_ID=20261222-compose-incoming-verify bash .agents/skills/verify-opencode-project-status/scripts/verify.sh all
Evidence: command: node enforce/evidence-check.mjs commits --repo . --range origin/main..HEAD --strict
Evidence: artifact: verification/artifacts/20261222-compose-incoming/report.md
Evidence: artifact: verification/artifacts/20261222-compose-incoming/verifier-report.md
Evidence: visual: verification/artifacts/20261222-compose-incoming/visual-proof/incoming-message.png
