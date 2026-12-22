#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILL_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT="$(cd "$SKILL_DIR/../../.." && pwd)"
SCRIPTS="$SCRIPT_DIR"
VERIFY_RUN_ID="${VERIFY_RUN_ID:-verify-opencode-project-status}"
export VERIFY_RUN_ID
ARTIFACT_DIR="$ROOT/verification/artifacts/$VERIFY_RUN_ID"
LOG_DIR="$ARTIFACT_DIR/verify"
VISUAL_DIR="$ARTIFACT_DIR/visual-proof"
SCRATCH_BASE="${TMPDIR:-/tmp}"
SCRATCH="$SCRATCH_BASE/verify-opencode-project-status-$VERIFY_RUN_ID"
ASSERT_LOG="$LOG_DIR/assertions.log"
STEPS_LOG="$LOG_DIR/steps.tsv"
CAPTURE_PROOF="${CAPTURE_PROOF:-$HOME/.agents/pstack/enforce/capture-proof}"

usage() {
  cat <<EOF
usage: verify.sh <command>

commands:
  doctor                 read-only environment and repo readiness checks
  drive [feature ...]    drive features: opencode, opencode-tui, visual-proof (default: all)
  all                    doctor, unit tests, all features, visual proof, cleanup
  cleanup                remove scratch directory for this run id
EOF
}

init_run() {
  rm -rf "$SCRATCH"
  mkdir -p "$LOG_DIR" "$VISUAL_DIR" "$SCRATCH"
  : > "$ASSERT_LOG"
  : > "$STEPS_LOG"
  printf 'timestamp\tstep\texit\tcommand\n' >> "$STEPS_LOG"
}

ensure_run() {
  mkdir -p "$LOG_DIR" "$VISUAL_DIR" "$SCRATCH"
  touch "$ASSERT_LOG" "$STEPS_LOG"
}

ok() {
  printf 'PASS %s %s\n' "$1" "$2" >> "$ASSERT_LOG"
  printf 'PASS %s %s\n' "$1" "$2" >> "$LOG_DIR/doctor.log"
}

bad() {
  printf 'FAIL %s %s\n' "$1" "$2" >> "$ASSERT_LOG"
  printf 'FAIL %s %s\n' "$1" "$2" >> "$LOG_DIR/doctor.log"
}

doctor_checks() {
  local failed=0
  : > "$LOG_DIR/doctor.log"
  {
    printf 'run_id=%s\n' "$VERIFY_RUN_ID"
    printf 'root=%s\n' "$ROOT"
    printf 'scratch=%s\n' "$SCRATCH"
    printf 'node=%s\n' "$(node --version 2>&1 || true)"
    printf 'opencode=%s\n' "$(command -v opencode || true)"
    printf 'capture_proof=%s\n' "$CAPTURE_PROOF"
  } >> "$LOG_DIR/doctor.log"

  if [ "$(node -p 'Number(process.versions.node.split(".")[0])' 2>/dev/null || echo 0)" -ge 22 ]; then
    ok "doctor.node" "Node >= 22 ($(node --version))"
  else
    bad "doctor.node" "Node >= 22 required, got $(node --version 2>&1 || echo missing)"; failed=1
  fi
  if [ -x "$CAPTURE_PROOF" ]; then
    ok "doctor.capture-proof" "$CAPTURE_PROOF executable"
  else
    bad "doctor.capture-proof" "missing executable $CAPTURE_PROOF"; failed=1
  fi

  local rel
  for rel in \
    package.json \
    src/board.js \
    src/board-actions.js \
    opencode/plugin.js \
    opencode/install.mjs \
    opencode/tui/plugin.js \
    opencode/tui/status.js \
    opencode/tui/compose.js \
    opencode/tui/compose-dialog.js \
    opencode/tui/suggest.js \
    opencode/tui/runtime.js \
    opencode/install-tui.mjs \
    examples/board.example.json \
    examples/chief-state-regression.example.json \
    README.md \
    LICENSE \
    .pstack/evidence.yml \
    enforce/evidence-check.mjs \
    .github/workflows/evidence.yml \
    .github/pull_request_template.md \
    .agents/skills/verify-opencode-project-status/SKILL.md \
    .agents/skills/verify-opencode-project-status/features/README.md \
    .agents/skills/verify-opencode-project-status/features/opencode-board.md \
    .agents/skills/verify-opencode-project-status/features/opencode-project-status-tui.md \
    .agents/skills/verify-opencode-project-status/scripts/checks.mjs \
    .agents/skills/verify-opencode-project-status/scripts/opencode-drive.mjs \
    .agents/skills/verify-opencode-project-status/scripts/opencode-tui-drive.mjs; do
    if [ -e "$ROOT/$rel" ]; then
      ok "doctor.file.$rel" "exists"
    else
      bad "doctor.file.$rel" "missing"; failed=1
    fi
  done

  if [ -x "$ROOT/enforce/evidence-check.mjs" ]; then
    ok "doctor.evidence-check.exec" "executable"
  else
    bad "doctor.evidence-check.exec" "not executable"; failed=1
  fi
  if grep -q '^strict:[[:space:]]*true' "$ROOT/.pstack/evidence.yml"; then
    ok "doctor.evidence.strict" "evidence.yml strict true"
  else
    bad "doctor.evidence.strict" "evidence.yml missing strict: true"; failed=1
  fi
  if grep -q 'evidence-check.mjs' "$ROOT/.github/workflows/evidence.yml"; then
    ok "doctor.workflow" "workflow runs evidence-check.mjs"
  else
    bad "doctor.workflow" "workflow missing evidence-check.mjs"; failed=1
  fi
  if ! grep -R -n '/home/' "$ROOT/src" "$ROOT/opencode" >/dev/null 2>&1; then
    ok "doctor.no.personal-path" "src/ and opencode/ contain no /home/ path"
  else
    bad "doctor.no.personal-path" "personal /home/ path found in src/ or opencode/"; failed=1
  fi
  case "$SCRATCH" in
    "$ROOT"*)
      bad "doctor.scratch-outside" "scratch is inside repo: $SCRATCH"; failed=1 ;;
    *)
      ok "doctor.scratch-outside" "scratch outside repo: $SCRATCH" ;;
  esac
  printf 'doctor failed=%s\n' "$failed" >> "$LOG_DIR/doctor.log"
  return "$failed"
}

run_step() {
  local name="$1" logfile="$2"
  shift 2
  set +e
  "$@" >"$logfile" 2>&1
  local rc=$?
  set -e
  printf '%s\t%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$name" "$rc" "$*" >> "$STEPS_LOG"
  printf 'step %-26s exit=%s log=%s\n' "$name" "$rc" "$logfile"
  return "$rc"
}

step_exit() {
  awk -F '\t' -v n="$1" '$2 == n { code = $3 } END { if (code != "") print code }' "$STEPS_LOG"
}

assert_step() {
  local name="$1" expected="${2:-0}" code
  code="$(step_exit "$name")"
  if [ -n "$code" ] && [ "$code" = "$expected" ]; then
    ok "step:$name" "exit=$code"
  else
    bad "step:$name" "expected=$expected got=${code:-missing}"
  fi
}

counts() {
  local p f
  p="$(grep -c '^PASS ' "$ASSERT_LOG" || true)"
  f="$(grep -c '^FAIL ' "$ASSERT_LOG" || true)"
  printf 'ASSERTIONS: %s passed, %s failed\n' "$p" "$f"
  [ "$f" -eq 0 ]
}

redact_artifacts() {
  if [ -z "${HOME:-}" ]; then return 0; fi
  find "$LOG_DIR" "$VISUAL_DIR" -type f \
    \( -name '*.log' -o -name '*.tsv' -o -name '*.txt' -o -name '*.md' -o -name '*.json' -o -name '*.jsonl' \) \
    -print0 2>/dev/null |
    while IFS= read -r -d '' file; do
      sed -i "s|${HOME}|<owner-home>|g" "$file"
    done
}

drive_opencode() {
  rm -rf "$SCRATCH/opencode"
  local oc="$SCRATCH/opencode"
  local home="$oc/home"
  local config="$oc/config"
  local state="$oc/state"
  local board="$oc/state/board.json"
  local moshi="$oc/moshi"
  local session="verify-opencode-session"
  local real_chief="01a29492-e8f0-71d3-b2b8-af8125800b26"
  local shadow_session="ses_d694fc52cffesvImA5F7sV5KnX"
  local nexttask_session="ses_nexttask_0000000000000000001"
  local opencode_dir="$config/opencode"
  local plugin="$opencode_dir/plugins/omp-project-status.js"
  local opencode_bin="$(command -v opencode || true)"
  mkdir -p "$home" "$config"

  mkdir -p "$home/.pi/agent/extensions" "$home/.omp/profiles/chief/agent/extensions" "$home/.config/pi"
  printf 'pi sentinel\n' > "$home/.pi/agent/extensions/sentinel.js"
  printf 'omp sentinel\n' > "$home/.omp/profiles/chief/agent/extensions/sentinel.js"
  printf '{}\n' > "$home/.config/pi/sentinel.json"

  run_step "opencode-install" "$LOG_DIR/opencode-install.log" \
    env HOME="$home" XDG_CONFIG_HOME="$config" XDG_STATE_HOME="$state" \
      node "$ROOT/opencode/install.mjs" install --target-home "$home" || true
  if [ -d "$opencode_dir" ]; then
    (cd "$opencode_dir" && find . -type f | sort) > "$LOG_DIR/opencode-installed-files.txt"
  fi
  run_step "opencode-install-idempotent" "$LOG_DIR/opencode-install-idempotent.log" \
    env HOME="$home" XDG_CONFIG_HOME="$config" XDG_STATE_HOME="$state" \
      node "$ROOT/opencode/install.mjs" install --target-home "$home" || true

  mkdir -p "$moshi"
  printf '{"sessionId":"%s"}\n' "$session" > "$moshi/chief.json"

  run_opencode_tool() {
    local step="$1" args="$2" board_path="${3:-$board}" moshi_dir="${4:-$moshi}" session_id="${5:-$session}"
    run_step "$step" "$LOG_DIR/$step.log" \
      env HOME="$home" XDG_CONFIG_HOME="$config" XDG_STATE_HOME="$state" \
        OMP_PROJECT_STATUS_BOARD="$board_path" \
        MOSHI_STATE_DIR="$moshi_dir" \
        OPENCODE_PLUGIN_PATH="$plugin" \
        OPENCODE_SESSION_ID="$session_id" \
        node "$SCRIPTS/opencode-drive.mjs" tool "$args" || true
  }
  run_opencode_command() {
    local step="$1" flag="$2" board_path="${3:-$board}" moshi_dir="${4:-$moshi}" session_id="${5:-$session}"
    if [ -n "$flag" ]; then
      run_step "$step" "$LOG_DIR/$step.log" \
        env HOME="$home" XDG_CONFIG_HOME="$config" XDG_STATE_HOME="$state" \
          OMP_PROJECT_STATUS_BOARD="$board_path" \
          MOSHI_STATE_DIR="$moshi_dir" \
          OPENCODE_PLUGIN_PATH="$plugin" \
          OPENCODE_SESSION_ID="$session_id" \
          node "$SCRIPTS/opencode-drive.mjs" command "$flag" || true
    else
      run_step "$step" "$LOG_DIR/$step.log" \
        env HOME="$home" XDG_CONFIG_HOME="$config" XDG_STATE_HOME="$state" \
          OMP_PROJECT_STATUS_BOARD="$board_path" \
          MOSHI_STATE_DIR="$moshi_dir" \
          OPENCODE_PLUGIN_PATH="$plugin" \
          OPENCODE_SESSION_ID="$session_id" \
          node "$SCRIPTS/opencode-drive.mjs" command || true
    fi
  }

  run_opencode_tool "opencode-upsert" '{"action":"upsert","subject":"verify-opencode: initial state","status":"pending","description":"created by installed OpenCode board plugin","owner":"owner-verify"}'
  if [ -f "$board" ]; then cp "$board" "$LOG_DIR/opencode-board-after-upsert.json"; fi
  run_opencode_tool "opencode-list" '{"action":"list"}'
  run_opencode_tool "opencode-update" '{"action":"upsert","id":1,"subject":"verify-opencode: blocked state","status":"blocked","description":"updated by installed OpenCode board plugin"}'
  if [ -f "$board" ]; then cp "$board" "$LOG_DIR/opencode-board-after-update.json"; fi

  cp "$ROOT/examples/board.example.json" "$oc/command-board.json"
  run_opencode_command "opencode-command-notify" "--ui-notify" "$oc/command-board.json"
  run_opencode_command "opencode-command-fallback" "" "$oc/command-board.json"

  run_opencode_tool "opencode-delete" '{"action":"delete","id":1}'
  if [ -f "$board" ]; then cp "$board" "$LOG_DIR/opencode-board-after-delete.json"; fi

  run_opencode_tool "opencode-error-unknown" '{"action":"bogus"}'
  run_opencode_tool "opencode-error-delete-missing" '{"action":"delete","id":99}'
  run_opencode_tool "opencode-error-subject" '{"action":"upsert","subject":"   "}'
  printf '{bad' > "$oc/invalid-board.json"
  run_opencode_tool "opencode-error-invalid-json" '{"action":"list"}' "$oc/invalid-board.json"
  printf '{"version":1,"rows":[{"id":0,"subject":"bad","status":"pending"}]}' > "$oc/invalid-row-board.json"
  run_opencode_tool "opencode-error-invalid-row" '{"action":"list"}' "$oc/invalid-row-board.json"

  mkdir -p "$oc/moshi-mismatch"
  printf '{"sessionId":"other-session"}\n' > "$oc/moshi-mismatch/chief.json"
  run_opencode_tool "opencode-gate-missing" '{"action":"upsert","subject":"gate: missing"}' "$oc/gate-missing-board.json" "$oc/moshi-missing"
  run_opencode_tool "opencode-gate-mismatch" '{"action":"upsert","subject":"gate: mismatch"}' "$oc/gate-mismatch-board.json" "$oc/moshi-mismatch"
  run_opencode_command "opencode-gate-mismatch-command" "--ui-notify" "$oc/command-board.json" "$oc/moshi-mismatch"

  mkdir -p "$oc/moshi-real"
  cp "$ROOT/examples/chief-state-regression.example.json" "$oc/moshi-real/chief.json"
  cp "$oc/command-board.json" "$oc/real-ended-board.json"
  cp "$oc/real-ended-board.json" "$oc/real-ended-board-before.json"
  run_opencode_tool "opencode-gate-real-ended-list" '{"action":"list"}' "$oc/real-ended-board.json" "$oc/moshi-real" "$shadow_session"
  run_opencode_tool "opencode-gate-real-ended-upsert" '{"action":"upsert","subject":"gate: ended shadow"}' "$oc/real-ended-board.json" "$oc/moshi-real" "$shadow_session"
  run_opencode_tool "opencode-gate-real-ended-delete" '{"action":"delete","id":1}' "$oc/real-ended-board.json" "$oc/moshi-real" "$shadow_session"
  run_opencode_command "opencode-gate-real-ended-command" "--ui-notify" "$oc/real-ended-board.json" "$oc/moshi-real" "$shadow_session"
  run_opencode_tool "opencode-gate-real-nexttask-list" '{"action":"list"}' "$oc/real-ended-board.json" "$oc/moshi-real" "$nexttask_session"
  run_opencode_tool "opencode-gate-real-chief-list" '{"action":"list"}' "$oc/real-ended-board.json" "$oc/moshi-real" "$real_chief"

  if [ -n "$opencode_bin" ]; then
    mkdir -p "$oc/runtime-project"
    run_step "opencode-real-runtime" "$LOG_DIR/opencode-real-runtime.log" \
      env HOME="$home" XDG_CONFIG_HOME="$config" XDG_STATE_HOME="$oc/runtime-state" \
        XDG_DATA_HOME="$oc/runtime-data" XDG_CACHE_HOME="$oc/runtime-cache" \
        timeout 25 sh -c 'cd "$1" && exec "$2" run "reply with ok"' _ "$oc/runtime-project" "$opencode_bin" || true
    if [ -f "$oc/runtime-data/opencode/log/opencode.log" ]; then
      cp "$oc/runtime-data/opencode/log/opencode.log" "$LOG_DIR/opencode-real-runtime-server.log"
    fi
  fi

  mkdir -p "$opencode_dir/plugins" "$opencode_dir/lib"
  printf '// unrelated\n' > "$opencode_dir/plugins/unrelated.js"
  printf '// unrelated\n' > "$opencode_dir/lib/unrelated.js"
  run_step "opencode-uninstall" "$LOG_DIR/opencode-uninstall.log" \
    env HOME="$home" XDG_CONFIG_HOME="$config" XDG_STATE_HOME="$state" \
      node "$ROOT/opencode/install.mjs" uninstall --target-home "$home" || true
  run_step "opencode-uninstall-idempotent" "$LOG_DIR/opencode-uninstall-idempotent.log" \
    env HOME="$home" XDG_CONFIG_HOME="$config" XDG_STATE_HOME="$state" \
      node "$ROOT/opencode/install.mjs" uninstall --target-home "$home" || true

  node "$SCRIPTS/checks.mjs" opencode "$SCRATCH" "$LOG_DIR" "$ROOT"
  redact_artifacts
}

drive_opencode_tui() {
  rm -rf "$SCRATCH/opencode-tui"
  local oc="$SCRATCH/opencode-tui"
  local home="$oc/home"
  local config="$oc/config"
  local state="$oc/state"
  local board="$oc/tui-state/board.json"
  local opencode_dir="$config/opencode"
  local plugin="$opencode_dir/plugins/opencode-project-status/tui.js"
  mkdir -p "$home" "$config" "$state"

  mkdir -p "$home/.pi/agent/extensions" "$home/.omp/profiles/chief/agent/extensions"
  printf 'pi sentinel\n' > "$home/.pi/agent/extensions/sentinel.js"
  printf 'omp sentinel\n' > "$home/.omp/profiles/chief/agent/extensions/sentinel.js"

  # Seed the existing server plugin/helper plus unrelated plugin content; TUI
  # install/uninstall must leave all of these untouched.
  mkdir -p "$opencode_dir/plugins/omp-project-status" "$opencode_dir/plugins/someone-else" "$opencode_dir/lib/omp-project-status"
  printf '// server plugin sentinel\n' > "$opencode_dir/plugins/omp-project-status.js"
  printf '// server helper sentinel\n' > "$opencode_dir/lib/omp-project-status/board.js"
  printf '// unrelated tui plugin\n' > "$opencode_dir/plugins/someone-else/tui.js"

  run_step "opencode-tui-install" "$LOG_DIR/opencode-tui-install.log" \
    env HOME="$home" XDG_CONFIG_HOME="$config" XDG_STATE_HOME="$state" \
      node "$ROOT/opencode/install-tui.mjs" install --target-home "$home" || true
  if [ -d "$opencode_dir" ]; then
    (cd "$opencode_dir" && find . -type f | sort) > "$LOG_DIR/opencode-tui-installed-files.txt"
  fi
  run_step "opencode-tui-install-idempotent" "$LOG_DIR/opencode-tui-install-idempotent.log" \
    env HOME="$home" XDG_CONFIG_HOME="$config" XDG_STATE_HOME="$state" \
      node "$ROOT/opencode/install-tui.mjs" install --target-home "$home" || true
  if [ -d "$opencode_dir/plugins/opencode-project-status" ]; then
    cp "$opencode_dir/plugins/opencode-project-status/status.js" "$LOG_DIR/opencode-tui-installed-status.js"
    cp "$opencode_dir/plugins/opencode-project-status/compose.js" "$LOG_DIR/opencode-tui-installed-compose.js"
    cp "$opencode_dir/plugins/opencode-project-status/tui.js" "$LOG_DIR/opencode-tui-installed-tui.js"
    node -e '
      const fs = require("node:fs");
      const path = require("node:path");
      const dir = process.argv[1];
      console.log(`${(fs.statSync(dir).mode & 0o777).toString(8)} .`);
      for (const name of fs.readdirSync(dir).sort()) {
        console.log(`${(fs.statSync(path.join(dir, name)).mode & 0o777).toString(8)} ${name}`);
      }
    ' "$opencode_dir/plugins/opencode-project-status" > "$LOG_DIR/opencode-tui-installed-modes.txt"
  fi

  run_step "opencode-tui-drive" "$LOG_DIR/opencode-tui-drive.log" \
    env HOME="$home" XDG_CONFIG_HOME="$config" XDG_STATE_HOME="$state" \
      OMP_PROJECT_STATUS_BOARD="$board" \
      OPENCODE_TUI_PLUGIN_PATH="$plugin" \
      node "$SCRIPTS/opencode-tui-drive.mjs" || true

  run_step "opencode-tui-uninstall" "$LOG_DIR/opencode-tui-uninstall.log" \
    env HOME="$home" XDG_CONFIG_HOME="$config" XDG_STATE_HOME="$state" \
      node "$ROOT/opencode/install-tui.mjs" uninstall --target-home "$home" || true
  run_step "opencode-tui-uninstall-idempotent" "$LOG_DIR/opencode-tui-uninstall-idempotent.log" \
    env HOME="$home" XDG_CONFIG_HOME="$config" XDG_STATE_HOME="$state" \
      node "$ROOT/opencode/install-tui.mjs" uninstall --target-home "$home" || true

  node "$SCRIPTS/checks.mjs" opencode-tui "$SCRATCH" "$LOG_DIR" "$ROOT"
  redact_artifacts
}

write_summary() {
  local summary="$LOG_DIR/summary.txt"
  {
    printf 'opencode-project-status verification run %s\n' "$VERIFY_RUN_ID"
    printf 'captured %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf '\n== environment / doctor ==\n'
    grep -E '^(run_id|root|node|opencode|capture_proof|PASS doctor\.(node|capture-proof|evidence\.strict|workflow|no\.personal-path|scratch-outside)|doctor failed)' \
      "$LOG_DIR/doctor.log" 2>/dev/null || true
    printf '\n== steps (exit and command) ==\n'
    awk -F '\t' 'NR==1 { print "timestamp\tstep\texit\tcommand"; next } { cmd=$4; if (length(cmd) > 86) cmd=substr(cmd,1,86) "..."; print $1 "\t" $2 "\t" $3 "\t" cmd }' \
      "$STEPS_LOG" 2>/dev/null || true
    printf '\n== unit tests (tail) ==\n'
    tail -n 12 "$LOG_DIR/unit-tests.log" 2>/dev/null || true
    printf '\n== key assertions (%s passed, %s failed) ==\n' \
      "$(grep -c '^PASS ' "$ASSERT_LOG" || true)" "$(grep -c '^FAIL ' "$ASSERT_LOG" || true)"
    grep -E '^(PASS|FAIL) (opencode\.|opencode-tui\.|visual\.|step:unit-tests|doctor\.(node|capture-proof|evidence\.strict|workflow|no\.personal-path|scratch-outside))' \
      "$ASSERT_LOG" 2>/dev/null || true
    printf '\n== OpenCode board plugin (installed layout / fake V2 host) ==\n'
    cat "$LOG_DIR/opencode-install.log" 2>/dev/null || true
    cat "$LOG_DIR/opencode-install-idempotent.log" 2>/dev/null || true
    cat "$LOG_DIR/opencode-upsert.log" 2>/dev/null || true
    printf '\n== OpenCode board JSON after upsert ==\n'
    cat "$LOG_DIR/opencode-board-after-upsert.json" 2>/dev/null || true
    cat "$LOG_DIR/opencode-update.log" 2>/dev/null || true
    printf '\n== OpenCode command notify ==\n'
    cat "$LOG_DIR/opencode-command-notify.log" 2>/dev/null || true
    printf '\n== OpenCode gating (missing/mismatched chief.json) ==\n'
    cat "$LOG_DIR/opencode-gate-missing.log" 2>/dev/null || true
    cat "$LOG_DIR/opencode-gate-mismatch.log" 2>/dev/null || true
    printf '\n== OpenCode gating regression (real-shaped chief.json: ended/nextTask ids denied, live Chief allowed) ==\n'
    cat "$LOG_DIR/opencode-gate-real-ended-list.log" 2>/dev/null || true
    cat "$LOG_DIR/opencode-gate-real-ended-upsert.log" 2>/dev/null || true
    cat "$LOG_DIR/opencode-gate-real-ended-delete.log" 2>/dev/null || true
    cat "$LOG_DIR/opencode-gate-real-ended-command.log" 2>/dev/null || true
    cat "$LOG_DIR/opencode-gate-real-nexttask-list.log" 2>/dev/null || true
    cat "$LOG_DIR/opencode-gate-real-chief-list.log" 2>/dev/null || true
    printf '\n== OpenCode uninstall ==\n'
    cat "$LOG_DIR/opencode-uninstall.log" 2>/dev/null || true
    printf '\n== OpenCode TUI project-status plugin (installed layout / fake TUI host) ==\n'
    cat "$LOG_DIR/opencode-tui-install.log" 2>/dev/null || true
    cat "$LOG_DIR/opencode-tui-install-idempotent.log" 2>/dev/null || true
    cat "$LOG_DIR/opencode-tui-drive.log" 2>/dev/null || true
    printf '\n== sidebar board render (synthetic fixture, live widths 28 and 34, before/after) ==\n'
    cat "$LOG_DIR/sidebar-board-render.txt" 2>/dev/null || true
    printf '\n== OpenCode TUI project-status uninstall ==\n'
    cat "$LOG_DIR/opencode-tui-uninstall.log" 2>/dev/null || true
    printf '\n== real OpenCode isolated runtime attempt ==\n'
    cat "$LOG_DIR/opencode-real-runtime.log" 2>/dev/null || true
    cat "$LOG_DIR/opencode-real-runtime-server.log" 2>/dev/null || true
  } | sed "s|${HOME}|<owner-home>|g" > "$summary"
}

drive_visual() {
  run_step "visual-sidebar-render" "$LOG_DIR/sidebar-board-render.txt" \
    node "$SCRIPTS/render-sidebar-proof.mjs" || true
  write_summary
  run_step "visual-sidebar-capture" "$LOG_DIR/capture-proof-sidebar.log" \
    "$CAPTURE_PROOF" terminal \
      --input "$LOG_DIR/sidebar-board-render.txt" \
      --out "$VISUAL_DIR/sidebar-board.png" \
      --title "opencode-project-status sidebar board ($VERIFY_RUN_ID)" \
      --max-lines 300 \
      --width 1180 \
      --font-size 11 || true
  run_step "visual-capture" "$LOG_DIR/capture-proof.log" \
    "$CAPTURE_PROOF" terminal \
      --input "$LOG_DIR/summary.txt" \
      --out "$VISUAL_DIR/verify-drive.png" \
      --title "opencode-project-status verification ($VERIFY_RUN_ID)" \
      --max-lines 500 \
      --width 1180 \
      --font-size 11 || true
  run_step "visual-hijack-capture" "$LOG_DIR/capture-proof-hijack.log" \
    "$CAPTURE_PROOF" terminal \
      --input "$LOG_DIR/opencode-tui-drive.log" \
      --out "$VISUAL_DIR/hijack-guard.png" \
      --title "compose dialog: Moshi burst + Enter does not submit" || true
  run_step "visual-incoming-capture" "$LOG_DIR/capture-proof-incoming.log" \
    "$CAPTURE_PROOF" terminal \
      --input "$LOG_DIR/opencode-tui-drive.log" \
      --out "$VISUAL_DIR/incoming-message.png" \
      --title "compose keeps draft and delivers the Moshi message after close" || true

  cat > "$VISUAL_DIR/index.md" <<EOF
# Visual proof - $VERIFY_RUN_ID

- \`sidebar-board.png\` - rendered terminal proof of the sidebar board output at live narrow pane widths 28 (usable 26) and 34 (usable 32) from a synthetic fixture, before (legacy fixed 42-column model with divider re-wrapped by the host) against after (current divider-free model hard-wrapped to usable width with clause-boundary ellipsis, white bold header/headings and names, muted detail), plus the fake-host compose dialog hijack guard result when the opencode-tui drive log for this run exists.

  - Capture command: \`$CAPTURE_PROOF terminal --input $LOG_DIR/sidebar-board-render.txt --out $VISUAL_DIR/sidebar-board.png --title "opencode-project-status sidebar board ($VERIFY_RUN_ID)" --max-lines 300 --width 1180 --font-size 11\`
  - Captured at: $(date -u +%Y-%m-%dT%H:%M:%SZ)
  - Source text: \`verify/sidebar-board-render.txt\`, printed by \`scripts/render-sidebar-proof.mjs\` from \`opencode/tui/status.js\` \`buildPanelModel\`/\`statusLines\` over a synthetic fixture (no live board data) at pane width 28 (usable 26) and width 34 (usable 32). BEFORE shows the fixed 42-column legacy output with divider re-wrapped by host text nodes (split divider and stray continuation lines); AFTER shows clean hard-wrapped rows with no standalone divider line, header/headings/names in white base (bold header/headings, plain names), muted detail, and ellipsis on capped detail/name lines, while full subject/detail stay in the block model. The compose dialog hijack guard lines come from \`verify/opencode-tui-drive.log\` (COMPOSE_DIALOG_HIJACK) when that feature ran in this run id.
  - Limits: terminal-style render of the model output, not a live OpenCode TUI screenshot; owner host reload of the plugin remains a host step.

- \`hijack-guard.png\` - rendered terminal proof of the fake-host compose dialog hijack journey from the real drive log: a Moshi content burst with no keystroke is captured into the incoming queue and stripped back to the owner draft, its Enter is blocked with an info toast and no session.prompt call, and the owner's next Enter sends only the owner draft; also covers host dialog stacking leaving old handlers inert and host dialog.prompt.submit being ignored.

  - Capture command: \`$CAPTURE_PROOF terminal --input $LOG_DIR/opencode-tui-drive.log --out $VISUAL_DIR/hijack-guard.png --title "compose dialog: Moshi burst + Enter does not submit"\`
  - Captured at: $(date -u +%Y-%m-%dT%H:%M:%SZ)
  - Source text: \`verify/opencode-tui-drive.log\`, the installed TUI sidebar/compose plugin driven by the fake TUI host, including \`COMPOSE_DIALOG_HIJACK\`, \`COMPOSE_DIALOG_HIJACK_STACK\`, \`COMPOSE_DIALOG_HIJACK_ENTER\`, \`COMPOSE_DIALOG_HIJACK_OWNER_ENTER\`, \`COMPOSE_DIALOG_INCOMING_*\`, and \`COMPOSE_DIALOG_HIJACK_JSON\`.
  - Limits: terminal-style render of fake-host drive log output, not a live OpenCode TUI screenshot; live Moshi terminal injection is NOT VERIFIED in this sandbox.

- \`incoming-message.png\` - rendered terminal proof that compose keeps the owner draft and delivers the captured Moshi message after the compose dialog closes: after compose sends the owner draft, a separate prefilled Incoming message dialog opens (focused at the end, no suggestions), Enter sends the Moshi message as a plain user turn with delivery queue, Esc cancels with no send, multiple bursts queue in order with duplicate dedupe, and a burst during the incoming dialog is queued for the next dialog without altering the current textarea.

  - Capture command: \`$CAPTURE_PROOF terminal --input $LOG_DIR/opencode-tui-drive.log --out $VISUAL_DIR/incoming-message.png --title "compose keeps draft and delivers the Moshi message after close"\`
  - Captured at: $(date -u +%Y-%m-%dT%H:%M:%SZ)
  - Source text: \`verify/opencode-tui-drive.log\`, including \`COMPOSE_DIALOG_HIJACK_ENTER\`, \`COMPOSE_DIALOG_HIJACK_OWNER_ENTER\`, \`COMPOSE_DIALOG_INCOMING_INIT\`, \`COMPOSE_DIALOG_INCOMING_ENTER\`, \`COMPOSE_DIALOG_INCOMING_ESC\`, \`COMPOSE_DIALOG_INCOMING_QUEUE\`, and \`COMPOSE_DIALOG_INCOMING_BURST_DURING\`.
  - Limits: terminal-style render of fake-host drive log output, not a live OpenCode TUI screenshot; live Moshi terminal injection is NOT VERIFIED in this sandbox.

- \`verify-drive.png\` - rendered terminal proof of the real verification outputs.

  - Capture command: \`$CAPTURE_PROOF terminal --input $LOG_DIR/summary.txt --out $VISUAL_DIR/verify-drive.png --title "opencode-project-status verification ($VERIFY_RUN_ID)" --max-lines 500 --width 1180 --font-size 11\`
  - Captured at: $(date -u +%Y-%m-%dT%H:%M:%SZ)
  - Source text: \`verify/summary.txt\`, assembled from the actual logs in \`verify/\` (the installed OpenCode board plugin exercised through a fake OpenCode V2 host in temp HOME including \`chief.json\` gating and install/uninstall, and the installed OpenCode TUI project-status sidebar-content plugin driven through a fake TUI host covering sidebar.content/app slot registration with no custom session.panel, host <leader>b sidebar hide/show restoring the board, <leader>d board toggle off/on, session-route auto-show, compose with the sidebar hidden, theme-aware white base header/count and category headings with no divider line, tone glyphs/colors on real JSX props, sequential #index white plain-weight item lines with muted detail and hanging indent, bold header and category headings only, Apps/Homelab/Dev Tooling category groups with no per-row blank spacer, deleted/archived and operations-row filtering with displayed count, reactive width re-wrap with narrow-width clause-boundary ellipsis/truncated flags and retained full block subjects, missing-theme fallback, missing/malformed boards, reactive file/session refresh, compose dialog select/prompt fallback dispatch with session.prompt({sessionID,text,delivery:"queue"}) and no session.generate fallback plus board metadata.lastDispatch update/cancel/non-session/error/missing-prompt behavior, compose dialog prompt autosuggestions using the session model with ghost overlay/Tab accept, custom compose dialog with dialog-tree ghost, Tab/word accept, Esc dismiss without closing, space typing without glitching/closing, textarea-only Enter send via session.prompt, COMPOSE_DIALOG_HIJACK proving a host dialog.prompt.submit dispatch or pushed Moshi dialog interrupts without sending the partial draft or clearing the host dialog, COMPOSE_DIALOG_HIJACK_STACK proving old handlers are inert after a host dialog stacks, and COMPOSE_DIALOG_HIJACK_ENTER/OWNER_ENTER proving a Moshi content burst without a keystroke is captured, stripped from the draft, its Enter is blocked with an info toast and no send, and the next owner Enter sends only the owner draft, COMPOSE_DIALOG_INCOMING_INIT/ENTER/ESC proving the captured Moshi message opens in its own prefilled Incoming message dialog after compose closes, focused at the end with no suggestions, sends as a plain user turn with delivery queue on Enter, and cancels on Esc with no send, COMPOSE_DIALOG_INCOMING_QUEUE proving two bursts present in order with duplicate dedupe, COMPOSE_DIALOG_INCOMING_BURST_DURING proving a burst during the incoming dialog is queued for the next dialog without altering the current textarea, and install/uninstall idempotence).
  - Limits: headless fake-host outputs rendered to a terminal-style PNG with at most 500 wrapped lines; not an interactive TUI screenshot or a live OpenCode TUI session. Real \`~/.config/opencode\` apply was not run. The isolated real OpenCode runtime attempt hit the sandbox localhost bind denial recorded in \`verify/opencode-real-runtime-server.log\`; live OpenCode server/TUI runtime loading, the real OpenCode TUI drive, and the live compose prompt send remain NOT VERIFIED (the owner verifies live send after reinstall; this repo covers it through the fake TUI host only).
EOF
  sed -i "s|${HOME}|<owner-home>|g" "$VISUAL_DIR/index.md"

  node "$SCRIPTS/checks.mjs" visual-proof "$SCRATCH" "$LOG_DIR" "$ROOT"
  redact_artifacts
}

cleanup_run() {
  case "$SCRATCH" in
    "$ROOT"*)
      printf 'refusing to remove scratch inside repo: %s\n' "$SCRATCH" >&2
      return 1 ;;
  esac
  rm -rf "$SCRATCH"
  printf 'cleaned scratch %s\n' "$SCRATCH"
}

cmd="${1:-help}"
shift || true

case "$cmd" in
  doctor)
    init_run
    if doctor_checks; then counts; else counts || true; exit 1; fi
    ;;
  drive)
    ensure_run
    features=("$@")
    if [ "${#features[@]}" -eq 0 ]; then features=(opencode opencode-tui visual-proof); fi
    failed=0
    for feature in "${features[@]}"; do
      case "$feature" in
        all)
          drive_opencode || failed=1
          drive_opencode_tui || failed=1
          drive_visual || failed=1
          ;;
        opencode) drive_opencode || failed=1 ;;
        opencode-tui) drive_opencode_tui || failed=1 ;;
        visual-proof) drive_visual || failed=1 ;;
        *) printf 'unknown feature: %s\n' "$feature" >&2; usage; exit 2 ;;
      esac
    done
    counts || exit 1
    exit "$failed"
    ;;
  all)
    init_run
    failed=0
    doctor_checks || failed=1
    run_step "unit-tests" "$LOG_DIR/unit-tests.log" npm --prefix "$ROOT" test || true
    assert_step "unit-tests" 0
    drive_opencode || failed=1
    drive_opencode_tui || failed=1
    drive_visual || failed=1
    cleanup_run || failed=1
    counts || exit 1
    exit "$failed"
    ;;
  cleanup)
    cleanup_run
    ;;
  help|--help|-h)
    usage
    ;;
  *)
    printf 'unknown command: %s\n' "$cmd" >&2
    usage
    exit 2
    ;;
esac
