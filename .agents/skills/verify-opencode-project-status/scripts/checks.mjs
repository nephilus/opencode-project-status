#!/usr/bin/env node
import {
  appendFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

const [mode, scratch, logDir, root] = process.argv.slice(2);
if (!mode || !scratch || !logDir || !root) {
  process.stderr.write("usage: checks.mjs <opencode|opencode-tui|visual-proof> <scratch> <logDir> <root>\n");
  process.exit(2);
}

const assertionsPath = join(logDir, "assertions.log");
let failures = 0;
let passes = 0;

function check(id, condition, detail) {
  const line = `${condition ? "PASS" : "FAIL"} ${id} ${detail}\n`;
  appendFileSync(assertionsPath, line);
  if (condition) passes += 1;
  else failures += 1;
  process.stdout.write(line);
}

function readText(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

function readJson(path) {
  const text = readText(path);
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function stepExits() {
  const text = readText(join(logDir, "steps.tsv"));
  const map = new Map();
  for (const line of text.split("\n")) {
    if (!line.trim() || line.startsWith("timestamp\t")) continue;
    const parts = line.split("\t");
    if (parts.length >= 4) {
      map.set(parts[1], Number(parts[2]));
    }
  }
  return map;
}

function stepExit(name) {
  return stepExits().get(name);
}

function isoString(value) {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function modeOf(path) {
  return statSync(path).mode & 0o777;
}

function checkOpencode() {
  const oc = join(scratch, "opencode");
  const boardPath = join(oc, "state", "board.json");
  const configOpenCode = join(oc, "config", "opencode");
  const pluginPath = join(configOpenCode, "plugins", "omp-project-status.js");
  const helperDir = join(configOpenCode, "lib", "omp-project-status");
  const afterUpsert = readJson(join(logDir, "opencode-board-after-upsert.json"));
  const afterUpdate = readJson(join(logDir, "opencode-board-after-update.json"));
  const afterDelete = readJson(join(logDir, "opencode-board-after-delete.json"));
  const upsertLog = readText(join(logDir, "opencode-upsert.log"));
  const listLog = readText(join(logDir, "opencode-list.log"));
  const updateLog = readText(join(logDir, "opencode-update.log"));
  const deleteLog = readText(join(logDir, "opencode-delete.log"));
  const installLog = readText(join(logDir, "opencode-install.log"));
  const installIdemLog = readText(join(logDir, "opencode-install-idempotent.log"));
  const installedFiles = readText(join(logDir, "opencode-installed-files.txt"));
  const notifyLog = readText(join(logDir, "opencode-command-notify.log"));
  const fallbackLog = readText(join(logDir, "opencode-command-fallback.log"));
  const gateMissingLog = readText(join(logDir, "opencode-gate-missing.log"));
  const gateMismatchLog = readText(join(logDir, "opencode-gate-mismatch.log"));
  const gateMismatchCommandLog = readText(join(logDir, "opencode-gate-mismatch-command.log"));
  const gateRealEndedListLog = readText(join(logDir, "opencode-gate-real-ended-list.log"));
  const gateRealEndedUpsertLog = readText(join(logDir, "opencode-gate-real-ended-upsert.log"));
  const gateRealEndedDeleteLog = readText(join(logDir, "opencode-gate-real-ended-delete.log"));
  const gateRealEndedCommandLog = readText(join(logDir, "opencode-gate-real-ended-command.log"));
  const gateRealNexttaskLog = readText(join(logDir, "opencode-gate-real-nexttask-list.log"));
  const gateRealChiefLog = readText(join(logDir, "opencode-gate-real-chief-list.log"));
  const realEndedBefore = readText(join(oc, "real-ended-board-before.json"));
  const realEndedAfter = readText(join(oc, "real-ended-board.json"));
  const realChiefFixturePath = join(root, "examples", "chief-state-regression.example.json");
  const realChiefFixtureText = readText(realChiefFixturePath);
  const realChiefFixture = readJson(realChiefFixturePath);
  const uninstallLog = readText(join(logDir, "opencode-uninstall.log"));
  const uninstallIdemLog = readText(join(logDir, "opencode-uninstall-idempotent.log"));
  const commandBoardPath = join(oc, "command-board.json");
  const runtimeStepExit = stepExit("opencode-real-runtime");
  const runtimeLog = readText(join(logDir, "opencode-real-runtime.log"));
  const runtimeServerLog = readText(join(logDir, "opencode-real-runtime-server.log"));

  for (const name of [
    "opencode-install",
    "opencode-install-idempotent",
    "opencode-upsert",
    "opencode-list",
    "opencode-update",
    "opencode-command-notify",
    "opencode-command-fallback",
    "opencode-delete",
    "opencode-error-unknown",
    "opencode-error-delete-missing",
    "opencode-error-subject",
    "opencode-error-invalid-json",
    "opencode-error-invalid-row",
    "opencode-gate-missing",
    "opencode-gate-mismatch",
    "opencode-gate-mismatch-command",
    "opencode-gate-real-ended-list",
    "opencode-gate-real-ended-upsert",
    "opencode-gate-real-ended-delete",
    "opencode-gate-real-ended-command",
    "opencode-gate-real-nexttask-list",
    "opencode-gate-real-chief-list",
    "opencode-uninstall",
    "opencode-uninstall-idempotent",
  ]) {
    check(`opencode.step.${name}`, stepExit(name) === 0, `expected exit 0, got ${stepExit(name)}`);
  }

  check(
    "opencode.plugin.registration",
    /PLUGIN_ID omp-project-status/.test(upsertLog) &&
      /REGISTERED tool=project_status command=project-status/.test(upsertLog),
    "installed OpenCode plugin registered project_status tool and project-status command",
  );
  check(
    "opencode.install.layout",
    /created .*plugins\/omp-project-status\.js/.test(installLog) &&
      /created .*lib\/omp-project-status\/board\.js/.test(installLog) &&
      /created .*lib\/omp-project-status\/board-actions\.js/.test(installLog) &&
      installedFiles.includes("./plugins/omp-project-status.js") &&
      installedFiles.includes("./lib/omp-project-status/board.js") &&
      installedFiles.includes("./lib/omp-project-status/board-actions.js"),
    "install copied plugin and shared board helper into temp config dir",
  );
  check(
    "opencode.install.idempotent",
    /unchanged .*plugins\/omp-project-status\.js/.test(installIdemLog) &&
      /unchanged .*lib\/omp-project-status\/board\.js/.test(installIdemLog) &&
      /unchanged .*lib\/omp-project-status\/board-actions\.js/.test(installIdemLog),
    "second install run reported unchanged files",
  );
  check(
    "opencode.upsert.output",
    /PLUGIN_ID omp-project-status/.test(upsertLog) &&
      /Created row\./.test(upsertLog) &&
      /#1 \[pending\] verify-opencode: initial state/.test(upsertLog) &&
      /created by installed OpenCode board plugin/.test(upsertLog) &&
      /Owner: owner-verify/.test(upsertLog) &&
      /"created":true/.test(upsertLog),
    "installed OpenCode plugin returned created row text and details",
  );
  check(
    "opencode.list.output",
    /Project status board \(1 row\)/.test(listLog) &&
      /#1 \[pending\] verify-opencode: initial state/.test(listLog),
    "installed OpenCode plugin list output shows the persisted row",
  );
  check(
    "opencode.update.output",
    /Updated row\./.test(updateLog) &&
      /#1 \[blocked\] verify-opencode: blocked state/.test(updateLog) &&
      /updated by installed OpenCode board plugin/.test(updateLog) &&
      /Owner: owner-verify/.test(updateLog),
    "installed OpenCode plugin update output shows edited row with owner preserved",
  );
  check(
    "opencode.delete.output",
    /Deleted row\./.test(deleteLog) &&
      /#1 \[blocked\] verify-opencode: blocked state/.test(deleteLog) &&
      /0 rows remaining/.test(deleteLog),
    "installed OpenCode plugin delete output shows removed row",
  );
  check(
    "opencode.upsert.board",
    afterUpsert &&
      afterUpsert.version === 1 &&
      afterUpsert.nextId === 2 &&
      afterUpsert.rows.length === 1 &&
      afterUpsert.rows[0].id === 1 &&
      afterUpsert.rows[0].subject === "verify-opencode: initial state" &&
      afterUpsert.rows[0].status === "pending" &&
      afterUpsert.rows[0].description === "created by installed OpenCode board plugin" &&
      afterUpsert.rows[0].owner === "owner-verify" &&
      isoString(afterUpsert.rows[0].updatedAt),
    "opencode-board-after-upsert.json matches expected canonical row",
  );
  check(
    "opencode.update.board",
    afterUpdate &&
      afterUpdate.nextId === 2 &&
      afterUpdate.rows.length === 1 &&
      afterUpdate.rows[0].id === 1 &&
      afterUpdate.rows[0].subject === "verify-opencode: blocked state" &&
      afterUpdate.rows[0].status === "blocked" &&
      afterUpdate.rows[0].description === "updated by installed OpenCode board plugin" &&
      afterUpdate.rows[0].owner === "owner-verify",
    "opencode-board-after-update.json preserves owner and nextId while updating fields",
  );
  check(
    "opencode.delete.board",
    afterDelete &&
      afterDelete.version === 1 &&
      afterDelete.nextId === 2 &&
      afterDelete.rows.length === 0,
    "opencode-board-after-delete.json has no rows and keeps nextId",
  );
  check(
    "opencode.file.mode.0600",
    existsSync(boardPath) && modeOf(boardPath) === 0o600,
    `board file mode ${existsSync(boardPath) ? modeOf(boardPath).toString(8) : "missing"}`,
  );
  check(
    "opencode.parent.mode.0700",
    existsSync(dirname(boardPath)) && modeOf(dirname(boardPath)) === 0o700,
    `board dir mode ${existsSync(dirname(boardPath)) ? modeOf(dirname(boardPath)).toString(8) : "missing"}`,
  );
  check(
    "opencode.board.atomic.clean",
    existsSync(dirname(boardPath)) &&
      JSON.stringify(readdirSync(dirname(boardPath))) === JSON.stringify(["board.json"]),
    "board directory contains only board.json after atomic writes",
  );
  check(
    "opencode.command.notify",
    /NOTIFY level=info/.test(notifyLog) &&
      notifyLog.includes("Project status board (2 rows)") &&
      notifyLog.includes("#1 [pending] example: current state") &&
      notifyLog.includes("#2 [pending] other: queued") &&
      notifyLog.includes(`Board: ${commandBoardPath}`) &&
      /COMMAND_RETURNED:/.test(notifyLog),
    "command notified rendered board when ctx.ui.notify exists",
  );
  check(
    "opencode.command.fallback",
    !/NOTIFY level=/.test(fallbackLog) &&
      fallbackLog.includes("Project status board (2 rows)") &&
      fallbackLog.includes("#1 [pending] example: current state") &&
      fallbackLog.includes("#2 [pending] other: queued") &&
      fallbackLog.includes(`Board: ${commandBoardPath}`) &&
      /COMMAND_RETURNED:/.test(fallbackLog),
    "command printed rendered board when ctx.ui.notify is absent",
  );
  check(
    "opencode.error.unknown",
    /TOOL_ERROR: Unknown project_status action: bogus/.test(
      readText(join(logDir, "opencode-error-unknown.log")),
    ),
    "unknown action rejected with explicit error",
  );
  check(
    "opencode.error.delete-missing",
    /TOOL_ERROR: Row #99 not found/.test(
      readText(join(logDir, "opencode-error-delete-missing.log")),
    ),
    "deleting a missing row rejected with explicit error",
  );
  check(
    "opencode.error.subject",
    /TOOL_ERROR: subject must be a non-empty string/.test(
      readText(join(logDir, "opencode-error-subject.log")),
    ),
    "blank subject rejected with explicit error",
  );
  check(
    "opencode.error.invalid-json",
    /TOOL_ERROR: Invalid board JSON/.test(
      readText(join(logDir, "opencode-error-invalid-json.log")),
    ) &&
      existsSync(join(oc, "invalid-board.json")) &&
      readText(join(oc, "invalid-board.json")) === "{bad",
    "invalid board JSON rejected and file left unmutated",
  );
  check(
    "opencode.error.invalid-row",
    /TOOL_ERROR: Invalid row 0/.test(
      readText(join(logDir, "opencode-error-invalid-row.log")),
    ) &&
      /id must be a positive integer/.test(
        readText(join(logDir, "opencode-error-invalid-row.log")),
      ) &&
      readText(join(oc, "invalid-row-board.json")) ===
        '{"version":1,"rows":[{"id":0,"subject":"bad","status":"pending"}]}',
    "invalid row rejected and file left unmutated",
  );
  check(
    "opencode.error.no-mutation",
    (() => {
      const current = readJson(boardPath);
      return current && current.nextId === 2 && current.rows.length === 0;
    })(),
    "validation errors left the main board unchanged",
  );
  check(
    "opencode.gating.missing",
    /RESULT_CONTENT:\n\nRESULT_DETAILS:\nnull/.test(gateMissingLog) &&
      !existsSync(join(oc, "gate-missing-board.json")),
    "missing chief.json silently no-ops and writes no board",
  );
  check(
    "opencode.gating.mismatch",
    /RESULT_CONTENT:\n\nRESULT_DETAILS:\nnull/.test(gateMismatchLog) &&
      !existsSync(join(oc, "gate-mismatch-board.json")) &&
      readText(join(oc, "moshi-mismatch", "chief.json")) === '{"sessionId":"other-session"}\n',
    "mismatched chief.json silently no-ops, writes no board, and stays read-only",
  );
  check(
    "opencode.gating.command",
    !/NOTIFY level=/.test(gateMismatchCommandLog) &&
      !gateMismatchCommandLog.includes("Project status board") &&
      gateMismatchCommandLog.trimEnd().endsWith("COMMAND_RETURNED:"),
    "mismatched chief.json command silently no-ops without notify",
  );
  check(
    "opencode.gating.real-fixture",
    realChiefFixture &&
      realChiefFixture.chief &&
      realChiefFixture.chief.sessionId === "01a29492-e8f0-71d3-b2b8-af8125800b26" &&
      Array.isArray(realChiefFixture.ended) &&
      realChiefFixture.ended.some(
        (entry) => entry.sessionId === "ses_d694fc52cffesvImA5F7sV5KnX",
      ) &&
      realChiefFixture.nextTask &&
      realChiefFixture.nextTask.session &&
      realChiefFixture.nextTask.session.sessionId ===
        "ses_nexttask_0000000000000000001",
    "real-shaped fixture has live chief.sessionId plus ended/nextTask session ids",
  );
  check(
    "opencode.gating.real-ended-list",
    /RESULT_CONTENT:\n\nRESULT_DETAILS:\nnull/.test(gateRealEndedListLog),
    "shadow session id from ended[] silently no-ops on list",
  );
  check(
    "opencode.gating.real-ended-upsert",
    /RESULT_CONTENT:\n\nRESULT_DETAILS:\nnull/.test(gateRealEndedUpsertLog),
    "shadow session id from ended[] silently no-ops on upsert",
  );
  check(
    "opencode.gating.real-ended-delete",
    /RESULT_CONTENT:\n\nRESULT_DETAILS:\nnull/.test(gateRealEndedDeleteLog),
    "shadow session id from ended[] silently no-ops on delete",
  );
  check(
    "opencode.gating.real-ended-command",
    !/NOTIFY level=/.test(gateRealEndedCommandLog) &&
      !gateRealEndedCommandLog.includes("Project status board") &&
      gateRealEndedCommandLog.trimEnd().endsWith("COMMAND_RETURNED:"),
    "shadow session id from ended[] command silently no-ops without notify",
  );
  check(
    "opencode.gating.real-nexttask",
    /RESULT_CONTENT:\n\nRESULT_DETAILS:\nnull/.test(gateRealNexttaskLog),
    "nextTask session id silently no-ops on list",
  );
  check(
    "opencode.gating.real-ended.no-write",
    realEndedBefore.length > 0 &&
      realEndedAfter === realEndedBefore &&
      readText(join(oc, "moshi-real", "chief.json")) === realChiefFixtureText,
    "real-shaped chief.json stayed read-only and denied calls left seeded board unchanged",
  );
  check(
    "opencode.gating.real-chief",
    /Project status board \(2 rows\)/.test(gateRealChiefLog) &&
      gateRealChiefLog.includes("#1 [pending] example: current state") &&
      gateRealChiefLog.includes("#2 [pending] other: queued"),
    "live chief.sessionId from real-shaped chief.json still authorizes tool",
  );
  if (runtimeStepExit === undefined) {
    check(
      "opencode.real-runtime.attempt",
      runtimeLog === "" && runtimeServerLog === "",
      "opencode binary not on PATH; real runtime attempt skipped",
    );
  } else {
    check(
      "opencode.real-runtime.attempt",
      runtimeLog.length > 0 &&
        /cli starting|serve|Standalone server|permission denied/.test(
          `${runtimeLog}\n${runtimeServerLog}`,
        ),
      `real OpenCode isolated runtime attempted (exit ${runtimeStepExit}); see opencode-real-runtime logs`,
    );
  }
  check(
    "opencode.uninstall.clean",
    /removed .*plugins\/omp-project-status\.js/.test(uninstallLog) &&
      /removed .*lib\/omp-project-status\/board\.js/.test(uninstallLog) &&
      /removed .*lib\/omp-project-status\/board-actions\.js/.test(uninstallLog) &&
      !existsSync(pluginPath) &&
      !existsSync(join(helperDir, "board.js")) &&
      !existsSync(join(helperDir, "board-actions.js")) &&
      !existsSync(helperDir) &&
      existsSync(join(configOpenCode, "plugins", "unrelated.js")) &&
      existsSync(join(configOpenCode, "lib", "unrelated.js")) &&
      readText(join(oc, "home", ".pi", "agent", "extensions", "sentinel.js")) === "pi sentinel\n" &&
      readText(join(oc, "home", ".omp", "profiles", "chief", "agent", "extensions", "sentinel.js")) ===
        "omp sentinel\n" &&
      readText(join(oc, "home", ".config", "pi", "sentinel.json")) === "{}\n",
    "uninstall removed only installed plugin/helper and left unrelated, omp, and Pi files untouched",
  );
  check(
    "opencode.uninstall.idempotent",
    /absent .*plugins\/omp-project-status\.js/.test(uninstallIdemLog) &&
      /absent .*lib\/omp-project-status\/board\.js/.test(uninstallIdemLog) &&
      /absent .*lib\/omp-project-status\/board-actions\.js/.test(uninstallIdemLog),
    "second uninstall run reported absent files",
  );
}

function checkOpencodeTui() {
  const oc = join(scratch, "opencode-tui");
  const opencodeDir = join(oc, "config", "opencode");
  const pluginDir = join(opencodeDir, "plugins", "opencode-project-status");
  const boardPath = join(oc, "tui-state", "board.json");
  const installLog = readText(join(logDir, "opencode-tui-install.log"));
  const installIdemLog = readText(join(logDir, "opencode-tui-install-idempotent.log"));
  const installedModes = readText(join(logDir, "opencode-tui-installed-modes.txt"));
  const installedStatus = readText(join(logDir, "opencode-tui-installed-status.js"));
  const installedCompose = readText(join(logDir, "opencode-tui-installed-compose.js"));
  const installedTui = readText(join(logDir, "opencode-tui-installed-tui.js"));
  const driveLog = readText(join(logDir, "opencode-tui-drive.log"));
  const uninstallLog = readText(join(logDir, "opencode-tui-uninstall.log"));
  const uninstallIdemLog = readText(join(logDir, "opencode-tui-uninstall-idempotent.log"));
  const installedFiles = readText(join(logDir, "opencode-tui-installed-files.txt"));
  const names = ["board.js", "compose-dialog.js", "compose.js", "runtime.js", "status.js", "suggest.js", "tui.js"];

  for (const name of [
    "opencode-tui-install",
    "opencode-tui-install-idempotent",
    "opencode-tui-drive",
    "opencode-tui-uninstall",
    "opencode-tui-uninstall-idempotent",
  ]) {
    check(`opencode-tui.step.${name}`, stepExit(name) === 0, `expected exit 0, got ${stepExit(name)}`);
  }

  check(
    "opencode-tui.install.layout",
    names.every(
      (name) =>
        new RegExp(`created .*plugins/opencode-project-status/${name.replace(".", "\\.")}`).test(
          installLog,
        ) &&
        new RegExp(`^600 ${name.replace(".", "\\.")}$`, "m").test(installedModes) &&
        installedFiles.includes(`./plugins/opencode-project-status/${name}`),
    ) &&
      /^700 \.$/m.test(installedModes) &&
      /from "\.\/board\.js";/.test(installedStatus) &&
      !/\.\.\/\.\.\/src\/board\.js/.test(installedStatus) &&
      /from "\.\/board\.js";/.test(installedCompose) &&
      !/\.\.\/\.\.\/src\/board\.js/.test(installedCompose) &&
      installedFiles.includes("./plugins/omp-project-status.js") &&
      installedFiles.includes("./plugins/someone-else/tui.js") &&
      installedFiles.includes("./lib/omp-project-status/board.js"),
    "install created only the opencode-project-status TUI directory/files with 0600 files in 0700 dir and rewritten helper import; server/unrelated files remain",
  );
  check(
    "opencode-tui.install.idempotent",
    names.every((name) =>
      new RegExp(`unchanged .*plugins/opencode-project-status/${name.replace(".", "\\.")}`).test(
        installIdemLog,
      ),
    ),
    "second TUI install run reported unchanged files",
  );

  const driveJson = (key) => {
    const match = new RegExp(`^${key}=(.*)$`, "m").exec(driveLog);
    if (!match) return null;
    try {
      return JSON.parse(match[1]);
    } catch {
      return null;
    }
  };

  check(
    "opencode-tui.plugin.registration",
    /PLUGIN_ID opencode-project-status/.test(driveLog) &&
      /SLOTS append=app,append=sidebar\.content/.test(driveLog) &&
      !/append=session\.panel/.test(driveLog) &&
      /KEYMAP mode=global command=opencode-project-status\.toggle bind=<leader>d palette=true/.test(
        driveLog,
      ) &&
      /MISSING_THEME_OK=true/.test(driveLog) &&
      /DRIVE_OK/.test(driveLog),
    "installed TUI plugin registered sidebar.content/app slots and toggle keymap command through fake TUI host",
  );
  check(
    "opencode-tui.compose.command",
    /^COMPOSE_COMMAND id=opencode-project-status\.compose title=Compose from project status group=Project bind=<leader>v palette=true$/m.test(
      driveLog,
    ) &&
      /KEYMAP mode=global command=opencode-project-status\.toggle bind=<leader>d palette=true/.test(
        driveLog,
      ),
    "compose command registered as a global palette keymap command with a distinct free keybind",
  );
  check(
    "opencode-tui.sidebar.integration",
    /^AUTO_OPEN_HOME=\[\]$/m.test(driveLog) &&
      /^SIDEBAR_AUTO_SHOW header="Project status · 7" session=verify-session-1$/m.test(driveLog) &&
      /^HOST_SIDEBAR_OFF=hidden$/m.test(driveLog) &&
      /^HOST_SIDEBAR_ON=restored$/m.test(driveLog) &&
      /^TOGGLE_CLOSE=closed$/m.test(driveLog) &&
      /^TOGGLE_OPEN=open$/m.test(driveLog) &&
      /^ROUTE_SIDEBAR_SESSION=verify-session-2$/m.test(driveLog) &&
      /^COMPOSE_WITH_SIDEBAR_HIDDEN=true$/m.test(driveLog) &&
      !/append=session\.panel/.test(driveLog),
    "project board rendered in default sidebar content, auto-showed on session routes, returned after host <leader>b hide/show and <leader>d toggle, and compose worked with the sidebar hidden",
  );
  check(
    "opencode-tui.sidebar.slot-source",
    /append:\s*SIDEBAR_SLOT/.test(installedTui) &&
      /SIDEBAR_SLOT\s*=\s*"sidebar\.content"/.test(installedTui) &&
      !/session\.panel/.test(installedTui) &&
      !/ui\.panel\.open/.test(installedTui),
    "installed TUI plugin claims sidebar.content and never opens a custom session.panel",
  );
  const panelText = driveJson("PANEL_TEXT_JSON");
  const expectedPanelText = [
    "Project status · 7",
    "",
    "Apps",
    "✓ #1 Portstamp",
    "  idle; main 34c42bc; PR #16 merged;",
    "  verifier PASS; CI green",
    "",
    "Homelab",
    "! #2 Dctlab",
    "  blockers parked",
    "",
    "Dev Tooling",
    "! #3 pstack-setup",
    "  awaits approval",
    "✓ #4 Injection Sentinel",
    "  PASS/merged/green",
    "● #5 verify-tui",
    "  active row with a longer subject that",
    "  wraps cleanly across lines",
    "✗ #6 verify-tui",
    "  blocked row",
    "○ #7 plain",
    "  subject",
  ];
  const cleanLines = (lines) =>
    Array.isArray(lines) &&
    lines.every(
      (line) =>
        typeof line === "string" &&
        line === line.trimEnd() &&
        !line.includes("\n") &&
        !line.includes("\t"),
    );
  const cleanSpacing = (lines) =>
    Array.isArray(lines) &&
    lines.length >= 3 &&
    typeof lines[0] === "string" &&
    lines[0].length > 0 &&
    lines[1] === "" &&
    lines.at(-1) !== "" &&
    !lines.some((line, index) => line === "" && lines[index + 1] === "") &&
    !lines.some((line) => /^─+$/.test(line));
  const categoryHeadings = new Set(["Apps", "Homelab", "Dev Tooling", "Dev", "Tooling"]);
  const rowMarkersClean = (lines) =>
    Array.isArray(lines) &&
    lines
      .slice(2)
      .every(
        (line) =>
          line === "" ||
          categoryHeadings.has(line) ||
          line.startsWith("  ") ||
          /^[✓!✗●○] /.test(line),
      );
  check(
    "opencode-tui.panel.render",
    JSON.stringify(panelText) === JSON.stringify(expectedPanelText) &&
      cleanLines(panelText) &&
      cleanSpacing(panelText) &&
      rowMarkersClean(panelText) &&
      /^STYLE_THEME header=#e0e0e1 name=#e0e0e1 detail=#9398a2 success=#aad482 warning=#f5a742 active=#68d0dd error=#e8828b neutral=#9398a2$/m.test(
        driveLog,
      ),
    "panel rendered styled white header/count, no divider line, category headings, sequentially renumbered #index name lines with muted detail, collapsed newlines, excluded deleted/archived operations rows, and used blank lines only after the header and between category groups",
  );
  const panelHeadings =
    Array.isArray(panelText)
      ? panelText.filter((line) => ["Apps", "Homelab", "Dev Tooling"].includes(line))
      : [];
  check(
    "opencode-tui.panel.categories",
    JSON.stringify(panelHeadings) === JSON.stringify(["Apps", "Homelab", "Dev Tooling"]) &&
      panelText?.[0] === "Project status · 7" &&
      !panelText?.some((line) =>
        /Reminders|Chief runtime|verify-tui: deleted|verify-tui: archived/.test(line),
      ) &&
      Array.isArray(panelText) &&
      panelText[2] === "Apps" &&
      panelText[3] === "✓ #1 Portstamp" &&
      panelText.slice(2).filter((line) => line === "").length === 2 &&
      /^CATEGORY_ORDER=Apps,Homelab,Dev Tooling$/m.test(driveLog) &&
      /^OPERATIONS_HIDDEN=Reminders,Chief runtime$/m.test(driveLog),
    "categories rendered in Apps -> Homelab -> Dev Tooling order, operations rows hidden from display and header count, and no per-row blank spacer",
  );
  const style = driveJson("PANEL_STYLE_JSON");
  check(
    "opencode-tui.panel.style",
    style &&
      style.headerFg === "#e0e0e1" &&
      style.headerBold === true &&
      style.noDivider === true &&
      style.categoryFg === "#e0e0e1" &&
      style.categoryBold === true &&
      style.firstRow?.glyphFg === "#aad482" &&
      style.firstRow?.glyphBold === false &&
      style.firstRow?.nameBold === false &&
      style.firstRow?.nameFg === "#e0e0e1" &&
      style.firstRow?.detailFg === "#9398a2" &&
      style.boldNodeCount === 4 &&
      style.rowBoldNodeCount === 0 &&
      style.continuationIndent === 2 &&
      style.glyphs?.success === "✓" &&
      style.glyphs?.warning === "!" &&
      style.glyphs?.active === "●" &&
      style.glyphs?.error === "✗" &&
      style.glyphs?.neutral === "○" &&
      /^STYLE_BOLD_NODES total=4 row=0$/m.test(driveLog) &&
      /^STYLE_ROLES header=base\+bold category=base\+bold glyph=tone\+plain name=base\+plain detail=muted continuation=2-space-indent$/m.test(
        driveLog,
      ),
    "styled JSX tree used host theme tokens for white bold header and category headings, no divider, tone glyphs, white plain name lines, and slightly greyed muted detail with no per-segment row bold, and hanging indent",
  );
  check(
    "opencode-tui.panel.theme.fallback",
    /^MISSING_THEME_OK=true$/m.test(driveLog) &&
      JSON.stringify(driveJson("MISSING_THEME_COLORS_JSON")) === "[]" &&
      JSON.stringify(driveJson("MISSING_THEME_TEXT_JSON")) === JSON.stringify(panelText),
    "missing theme rendered the same header/heading bold hierarchy and plain item lines without hardcoded colors",
  );
  check(
    "opencode-tui.panel.wrap.spacing",
    /^PANEL_RENDER_BEGIN width=42$/m.test(driveLog) &&
      /^PANEL_RENDER_END$/m.test(driveLog) &&
      /^✓ #1 Portstamp$/m.test(driveLog) &&
      /^  idle; main 34c42bc; PR #16 merged;$/m.test(driveLog) &&
      /^  verifier PASS; CI green$/m.test(driveLog) &&
      /^● #5 verify-tui$/m.test(driveLog) &&
      /^  active row with a longer subject that$/m.test(driveLog) &&
      /^  wraps cleanly across lines$/m.test(driveLog) &&
      panelText[3] === "✓ #1 Portstamp" &&
      panelText[4] === "  idle; main 34c42bc; PR #16 merged;" &&
      panelText[5] === "  verifier PASS; CI green" &&
      panelText[6] === "" &&
      panelText[12] === "! #3 pstack-setup" &&
      panelText[13] === "  awaits approval",
    "fake-host drive printed wrapped name/detail rows with hanging indent, tone glyphs, and blank lines only between category groups to the visual proof log",
  );
  const narrowText = driveJson("NARROW_TEXT_JSON");
  const expectedNarrowText = [
    "Project s…",
    "",
    "Apps",
    "✓ #1",
    "  Portsta…",
    "  idle; …",
    "",
    "Homelab",
    "! #2",
    "  Dctlab",
    "  blocker…",
    "",
    "Dev",
    "Tooling",
    "! #3",
    "  pstack-…",
    "  awaits …",
    "✓ #4",
    "  Injecti…",
    "  PASS/me…",
    "● #5",
    "  verify-…",
    "  active …",
    "✗ #6",
    "  verify-…",
    "  blocked…",
    "○ #7 plain",
    "  subject",
  ];
  const narrowRowBlocks = [];
  if (Array.isArray(narrowText)) {
    for (const line of narrowText.slice(2)) {
      if (/^[✓!✗●○] /.test(line)) narrowRowBlocks.push([line]);
      else if (line.startsWith("  ") && narrowRowBlocks.length > 0) narrowRowBlocks.at(-1).push(line);
    }
  }
  const narrowMatch = /^NARROW_MAX=(\d+)$/m.exec(driveLog);
  check(
    "opencode-tui.panel.width",
    Array.isArray(narrowText) &&
      JSON.stringify(narrowText) === JSON.stringify(expectedNarrowText) &&
      narrowText.every((line) => Array.from(line).length <= 10) &&
      narrowText[1] === "" &&
      !narrowText.some((line) => /^─+$/.test(line)) &&
      cleanLines(narrowText) &&
      cleanSpacing(narrowText) &&
      rowMarkersClean(narrowText) &&
      narrowText.slice(2).some((line) => line.endsWith("…")) &&
      narrowText.slice(2).filter((line) => line === "").length === 2 &&
      narrowRowBlocks.length === 7 &&
      narrowRowBlocks.every(
        (block, index) =>
          block.length > 0 &&
          new RegExp(`^[✓!✗●○] #${index + 1}( |$)`).test(block[0]),
      ) &&
      narrowRowBlocks.slice(0, -1).every((block) => block.at(-1).endsWith("…")) &&
      JSON.stringify(narrowRowBlocks.at(-1)) ===
        JSON.stringify(["○ #7 plain", "  subject"]) &&
      /^NARROW_RENDER_BEGIN width=12$/m.test(driveLog) &&
      /^NARROW_RENDER_END$/m.test(driveLog) &&
      narrowMatch &&
      Number(narrowMatch[1]) <= 10 &&
      /^REWIDEN_MATCH=true$/m.test(driveLog) &&
      JSON.stringify(driveJson("NO_SESSION_TEXT_JSON")) === "[]",
    "narrow width capped overflowing rows with ellipsis within content width while keeping short rows intact, hanging indents, sequentially renumbered rows, clean spacing, reactive re-widen, and no render without a session id",
  );
  check(
    "opencode-tui.panel.empty.malformed",
    JSON.stringify(driveJson("MISSING_TEXT_JSON")) ===
      JSON.stringify([
        "Project status · 0",
        "",
        "No active rows.",
      ]) &&
      JSON.stringify(driveJson("MALFORMED_TEXT_JSON")) ===
        JSON.stringify([
          "Project status · 0",
          "",
          "Project status unavailable",
          "Board file is malformed.",
        ]) &&
      cleanSpacing(driveJson("MISSING_TEXT_JSON")) &&
      cleanSpacing(driveJson("MALFORMED_TEXT_JSON")) &&
      cleanLines(driveJson("MALFORMED_TEXT_JSON")),
    "missing board showed safe empty view and malformed board showed safe unavailable view with header/blank spacing and no divider or trailing spaces",
  );
  check(
    "opencode-tui.panel.refresh",
    JSON.stringify(driveJson("REFRESH_BEFORE_JSON")) ===
      JSON.stringify([
        "Project status · 1",
        "",
        "Dev Tooling",
        "! #1 refresh",
        "  before",
      ]) &&
      JSON.stringify(driveJson("REFRESH_AFTER_JSON")) ===
        JSON.stringify([
          "Project status · 2",
          "",
          "Dev Tooling",
          "● #1 refresh",
          "  after",
          "! #2 refresh",
          "  added",
        ]) &&
      JSON.stringify(driveJson("SESSION_REFRESH_BEFORE_JSON")) ===
        JSON.stringify([
          "Project status · 1",
          "",
          "Dev Tooling",
          "! #1 session",
          "  before",
        ]) &&
      JSON.stringify(driveJson("SESSION_REFRESH_AFTER_JSON")) ===
        JSON.stringify([
          "Project status · 1",
          "",
          "Dev Tooling",
          "! #1 session",
          "  after",
        ]) &&
      cleanSpacing(driveJson("REFRESH_AFTER_JSON")),
    "mounted panel refreshed reactively on board file change and on session route change with styled header and category-row layout",
  );
  const composeSelect = driveJson("COMPOSE_SELECT_JSON");
  const composeBoard = driveJson("COMPOSE_BOARD_JSON");
  const composeArg = driveJson("COMPOSE_ARG_JSON");
  const composeCancel = driveJson("COMPOSE_CANCEL_JSON");
  const composeUnmatched = driveJson("COMPOSE_UNMATCHED_JSON");
  const composeNoDialog = driveJson("COMPOSE_NODIALOG_JSON");
  const composeNoSession = driveJson("COMPOSE_NOSESSION_JSON");
  const composeError = driveJson("COMPOSE_ERROR_JSON");
  const composeFallback = driveJson("COMPOSE_FALLBACK_JSON");
  const composeNoPromptApi = driveJson("COMPOSE_NOPROMPTAPI_JSON");
  const composeSuggest = driveJson("COMPOSE_SUGGEST_JSON");
  const composeDialog = driveJson("COMPOSE_DIALOG_JSON");
  const composeDialogHijack = driveJson("COMPOSE_DIALOG_HIJACK_JSON");
  const composeSelectedRow = composeBoard?.rows?.find((row) => row.id === 2);
  const composeAlphaRow = composeBoard?.rows?.find((row) => row.id === 1);
  const composeArgRow = composeArg?.board?.rows?.find((row) => row.id === 1);
  const composeErrorRow = composeError?.board?.rows?.find((row) => row.id === 1);
  const composeNoPromptApiRow = composeNoPromptApi?.board?.rows?.find((row) => row.id === 1);
  check(
    "opencode-tui.compose.select.dispatch",
    composeSelect?.result?.ok === true &&
      composeSelect?.selectCalls?.length === 1 &&
      composeSelect.selectCalls[0].options?.length === 2 &&
      composeSelect.selectCalls[0].options.every(
        (option) =>
          typeof option.value === "string" &&
          typeof option.title === "string" &&
          option.title.trim().length > 0 &&
          option.label === undefined,
      ) &&
      composeSelect.selectCalls[0].options[1]?.title === "#2 compose-beta: active work" &&
      composeSelect.promptCalls?.[0]?.title === "compose-beta: active work" &&
      composeSelect.promptCalls?.[0]?.placeholder ===
        "What do you want to do with this project?" &&
      composeSelect.sessionPromptCalls?.length === 1 &&
      composeSelect.sessionPromptCalls[0].sessionID === "verify-session-compose" &&
      composeSelect.sessionPromptCalls[0].delivery === "queue" &&
      composeSelect.sessionPromptCalls[0].text ===
        "compose-beta: active work\nStatus: active\nbeta detail\n\nfinish the beta port" &&
      composeSelect.generateCalls?.length === 0 &&
      composeSelectedRow?.subject === "compose-beta: active work" &&
      composeSelectedRow?.status === "active" &&
      composeSelectedRow?.description === "beta detail" &&
      composeSelectedRow?.metadata?.lastDispatch?.sessionID ===
        "verify-session-compose" &&
      typeof composeSelectedRow?.metadata?.lastDispatch?.at === "string" &&
      !Number.isNaN(Date.parse(composeSelectedRow.metadata.lastDispatch.at)) &&
      composeAlphaRow?.subject === "compose-alpha: waiting" &&
      composeAlphaRow?.description === "alpha detail" &&
      composeAlphaRow?.owner === "owner-a" &&
      JSON.stringify(composeAlphaRow?.metadata) ===
        JSON.stringify({ source: "fixture", keep: "yes" }) &&
      composeSelect.toasts?.at(-1)?.variant === "success" &&
      /#2/.test(composeSelect.toasts?.at(-1)?.message ?? "") &&
      /^COMPOSE_SEND_API method=session\.prompt delivery=queue generateCalls=0$/m.test(driveLog),
    "compose dialog select chose a visible row, prompted for its own input, sent subject/status/description plus input to session.prompt with queue delivery, never called session.generate, and recorded metadata.lastDispatch without clobbering row fields",
  );
  check(
    "opencode-tui.compose.arg.dispatch",
    composeArg?.result?.ok === true &&
      composeArg.result.rowId === 1 &&
      composeArg.selectCalls?.length === 1 &&
      composeArg.promptCalls?.[0]?.title === "compose-alpha: waiting" &&
      composeArg.sessionPromptCalls?.[0]?.sessionID === "verify-session-compose" &&
      composeArg.sessionPromptCalls?.[0]?.delivery === "queue" &&
      composeArg.sessionPromptCalls?.[0]?.text ===
        "compose-alpha: waiting\nStatus: pending\nalpha detail\n\narg dispatch" &&
      composeArg.generateCalls?.length === 0 &&
      composeArgRow?.subject === "compose-alpha: waiting" &&
      composeArgRow?.status === "pending" &&
      composeArgRow?.description === "alpha detail" &&
      composeArgRow?.owner === "owner-a" &&
      composeArgRow?.metadata?.source === "fixture" &&
      composeArgRow?.metadata?.keep === "yes" &&
      composeArgRow?.metadata?.lastDispatch?.sessionID ===
        "verify-session-compose",
    "compose row-id argument selected the row without a select dialog and preserved existing fields and metadata",
  );
  check(
    "opencode-tui.compose.cancel.empty",
    composeCancel?.cancelResult?.ok === false &&
      composeCancel.cancelResult.reason === "cancelled" &&
      composeCancel?.emptyResult?.ok === false &&
      composeCancel.emptyResult.reason === "empty-input" &&
      composeCancel?.sessionPromptCalls?.length === 0 &&
      composeCancel?.generateCalls?.length === 0 &&
      composeCancel?.promptCalls?.length === 2 &&
      composeCancel?.toasts?.length === 2 &&
      composeCancel.toasts.every((toast) => toast.variant === "info"),
    "compose cancel and blank input showed info toasts and never called session.prompt or session.generate",
  );
  check(
    "opencode-tui.compose.unmatched.warning",
    composeUnmatched?.result?.ok === false &&
      composeUnmatched.result.reason === "row-not-found" &&
      composeUnmatched?.selectCalls?.length === 1 &&
      composeUnmatched?.promptCalls?.length === 0 &&
      composeUnmatched?.sessionPromptCalls?.length === 0 &&
      composeUnmatched?.generateCalls?.length === 0 &&
      composeUnmatched?.boardUnchanged === true &&
      composeUnmatched?.toasts?.at(-1)?.variant === "warning" &&
      /"99"/.test(composeUnmatched?.toasts?.at(-1)?.message ?? "") &&
      /does not match any row/.test(composeUnmatched?.toasts?.at(-1)?.message ?? ""),
    "compose warned with the unmatched select value instead of silently cancelling or sending",
  );
  check(
    "opencode-tui.compose.nodialog.error",
    composeNoDialog?.result?.ok === false &&
      composeNoDialog.result.reason === "no-dialog" &&
      composeNoDialog?.selectCalls?.length === 0 &&
      composeNoDialog?.promptCalls?.length === 0 &&
      composeNoDialog?.sessionPromptCalls?.length === 0 &&
      composeNoDialog?.generateCalls?.length === 0 &&
      composeNoDialog?.toasts?.at(-1)?.variant === "error",
    "compose showed an error toast when the host offered neither select nor prompt dialogs",
  );
  check(
    "opencode-tui.compose.nosession",
    composeNoSession?.result?.ok === false &&
      composeNoSession.result.reason === "no-session" &&
      composeNoSession?.promptCalls?.length === 0 &&
      composeNoSession?.selectCalls?.length === 0 &&
      composeNoSession?.sessionPromptCalls?.length === 0 &&
      composeNoSession?.generateCalls?.length === 0 &&
      composeNoSession?.toasts?.[0]?.variant === "warning",
    "compose on a non-session route showed a warning toast and never opened a dialog or sent",
  );
  check(
    "opencode-tui.compose.error.unchanged",
    composeError?.result?.ok === false &&
      composeError.result.reason === "prompt-api-error" &&
      composeError?.sessionPromptCalls?.length === 1 &&
      composeError?.sessionPromptCalls?.[0]?.delivery === "queue" &&
      composeError?.generateCalls?.length === 0 &&
      composeError?.toasts?.[0]?.variant === "error" &&
      /simulated provider failure/.test(composeError?.toasts?.[0]?.message ?? "") &&
      /^COMPOSE_ERROR_BOARD_UNCHANGED=true$/m.test(driveLog) &&
      composeErrorRow?.subject === "compose-alpha: waiting" &&
      composeErrorRow?.metadata?.lastDispatch === undefined,
    "compose session.prompt error showed an error toast, never fell back to session.generate, and left the board unchanged",
  );
  check(
    "opencode-tui.compose.nopromptapi.error",
    composeNoPromptApi?.result?.ok === false &&
      composeNoPromptApi.result.reason === "no-prompt-api" &&
      composeNoPromptApi?.sessionPromptCalls?.length === 0 &&
      composeNoPromptApi?.generateCalls?.length === 0 &&
      composeNoPromptApi?.toasts?.length === 1 &&
      composeNoPromptApi.toasts[0].variant === "error" &&
      composeNoPromptApi.toasts[0].message ===
        "The session prompt API is unavailable." &&
      /^COMPOSE_NOPROMPTAPI_BOARD_UNCHANGED=true$/m.test(driveLog) &&
      composeNoPromptApiRow?.subject === "compose-alpha: waiting" &&
      composeNoPromptApiRow?.metadata?.lastDispatch === undefined,
    "compose without session.prompt showed an error toast, did not fall back to session.generate, and left the board unchanged",
  );
  check(
    "opencode-tui.compose.prompt.fallback",
    composeFallback?.result?.ok === true &&
      composeFallback?.selectCalls?.length === 0 &&
      composeFallback?.promptCalls?.[0]?.title === "Project row id" &&
      composeFallback?.promptCalls?.[1]?.title === "compose-alpha: waiting" &&
      composeFallback?.sessionPromptCalls?.[0]?.sessionID ===
        "verify-session-compose-fallback" &&
      composeFallback?.sessionPromptCalls?.[0]?.delivery === "queue" &&
      /fallback input$/.test(composeFallback?.sessionPromptCalls?.[0]?.text ?? "") &&
      composeFallback?.generateCalls?.length === 0 &&
      composeFallback?.board?.rows?.find((row) => row.id === 1)?.metadata
        ?.lastDispatch?.sessionID === "verify-session-compose-fallback",
    "compose fell back to a validated row-id prompt when dialog.select was unavailable and sent via session.prompt",
  );
  check(
    "opencode-tui.compose.suggestions",
    composeSuggest?.model?.providerID === "verify-provider" &&
      composeSuggest?.model?.id === "verify-model" &&
      composeSuggest?.model?.variant === "fast" &&
      composeSuggest?.promptHasRowContext === true &&
      composeSuggest?.promptHasDraft === true &&
      composeSuggest?.ghost?.text === " port" &&
      composeSuggest?.ghost?.left === 2 + "finish the beta".length &&
      composeSuggest?.ghost?.top === 8 &&
      composeSuggest?.ghost?.fg === "#9398a2" &&
      composeSuggest?.ghost?.layerEnabled === true &&
      composeSuggest?.ghost?.mode === "modal" &&
      composeSuggest?.ghost?.priority === 10 &&
      composeSuggest?.ghost?.tabBind === "tab" &&
      composeSuggest?.accepted?.editorText === "finish the beta port" &&
      composeSuggest?.accepted?.ghostHidden === true &&
      composeSuggest?.accepted?.layerEnabled === false &&
      composeSuggest?.result?.ok === true &&
      composeSuggest?.sessionPromptCalls?.length === 1 &&
      composeSuggest.sessionPromptCalls[0].delivery === "queue" &&
      /finish the beta port$/.test(
        composeSuggest.sessionPromptCalls[0].text ?? "",
      ) &&
      composeSuggest?.generateCalls === 0 &&
      composeSuggest?.experimentalGenerateCalls?.length === 1 &&
      /^COMPOSE_SUGGEST_REQUEST model=verify-provider\/verify-model variant=fast promptHasRowContext=true promptHasDraft=true$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_SUGGEST_GHOST text=" port" left=17 top=8 fg=#9398a2 layerEnabled=true$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_SUGGEST_ACCEPT text="finish the beta port" ghostHidden=true layerEnabled=false$/m.test(
        driveLog,
      ),
    "compose dialog suggestions requested the session model with row context and draft, rendered ghost text at the cursor via the app overlay and modal layer, accepted Tab into the editor, and sent the accepted text through session.prompt",
  );
  check(
    "opencode-tui.compose.dialog",
    composeDialog?.rootFlexDirection === "column" &&
      composeDialog?.textarea?.height === 1 &&
      composeDialog?.textarea?.wrapMode === "none" &&
      composeDialog?.textarea?.focused === true &&
      composeDialog?.ghost?.text === " port now" &&
      composeDialog?.ghost?.left === 60 + "finish the beta".length - 20 &&
      composeDialog?.ghost?.top === 7 &&
      composeDialog?.ghost?.relativeRootX === 20 &&
      composeDialog?.ghost?.relativeRootY === 5 &&
      composeDialog?.tab?.text === "finish the beta port now" &&
      composeDialog?.tab?.ghostHidden === true &&
      composeDialog?.tab?.layerEnabled === false &&
      composeDialog?.tab?.textareaMounted === true &&
      composeDialog?.word?.text === "finish the beta port " &&
      composeDialog?.word?.remainder === "now" &&
      composeDialog?.escape?.cleared === 0 &&
      composeDialog?.escape?.dialogOpen === true &&
      composeDialog?.escape?.textareaMounted === true &&
      composeDialog?.space?.cleared === 0 &&
      composeDialog?.space?.dialogOpen === true &&
      composeDialog?.space?.layerEnabled === false &&
      composeDialog?.space?.textareaMounted === true &&
      composeDialog?.space?.staticChildrenMounted === true &&
      composeDialog?.enter?.ok === true &&
      composeDialog?.enter?.delivery === "queue" &&
      composeDialog?.enter?.sentTail === "finish the beta port" &&
      composeDialog?.enter?.generateCalls === 0 &&
      composeDialog?.enter?.clearCalls === 1 &&
      composeDialog?.experimentalGenerateCalls?.length === 4 &&
      /^COMPOSE_DIALOG_OPEN showCalls=1 focused=true clearCalls=0$/m.test(driveLog) &&
      /^COMPOSE_DIALOG_TAB text="finish the beta port now" ghostHidden=true layerEnabled=false textareaMounted=true$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_DIALOG_WORD text="finish the beta port " remainder="now" layerEnabled=true$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_DIALOG_ESC cleared=0 dialogOpen=true layerEnabled=false textareaMounted=true$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_DIALOG_SPACE cleared=0 dialogOpen=true layerEnabled=false textareaMounted=true$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_DIALOG_ENTER ok=true delivery=queue sentTail="finish the beta port" generateCalls=0$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_DIALOG_HIJACK host_submit_layer=false host_submit_sent=false sent_on_moshi=0 result=interrupted draft="finish the beta" draft_kept=true clear_calls=1$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_DIALOG_HIJACK_STACK old_handlers_inert=true sent_on_moshi=0 toast_unchanged=true dialog_on_top="Moshi prompt"$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_DIALOG_HIJACK_ENTER blocked=true sent_on_moshi=0 draft_kept="hello" toast="Incoming message while composing - draft kept; press Enter again to send\. It will open when this dialog closes \(Esc twice cancels compose\)\." clear_calls=0$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_DIALOG_HIJACK_OWNER_ENTER ok=true sentTail="hello" hijack_sent=false clear_calls=1$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_DIALOG_INCOMING_INIT title="Incoming message" prefilled="Moshi prompt text that must never send" focused=true generate_calls=0$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_DIALOG_INCOMING_ENTER sent=true text="Moshi prompt text that must never send" rowPrefix=false delivery=queue clear_calls=2$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_DIALOG_INCOMING_ESC sent=0 cancelled=true compose_cancelled=true clear_calls=2$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_DIALOG_INCOMING_QUEUE bursts=2 deduped=true presented=2 sent=2 text1="Moshi first queued message" text2="Moshi second queued message" clear_calls=3$/m.test(
        driveLog,
      ) &&
      /^COMPOSE_DIALOG_INCOMING_BURST_DURING text_kept="Moshi outer message" queued="Moshi follow-up during incoming" sent=2 clear_calls=3$/m.test(
        driveLog,
      ) &&
      composeDialogHijack?.injected?.ownerDraft === "hello" &&
      composeDialogHijack?.injected?.restoredDraft === "hello" &&
      composeDialogHijack?.injected?.sentOnMoshi === 0 &&
      composeDialogHijack?.injected?.blockedVariant === "info" &&
      /Incoming message while composing/.test(
        composeDialogHijack?.injected?.blockedToast ?? "",
      ) &&
      /will open when this dialog closes/.test(
        composeDialogHijack?.injected?.blockedToast ?? "",
      ) &&
      composeDialogHijack?.injected?.clearDelta === 0 &&
      composeDialogHijack?.ownerEnter?.ok === true &&
      composeDialogHijack?.ownerEnter?.sentTail === "hello" &&
      composeDialogHijack?.ownerEnter?.hijackSent === false &&
      composeDialogHijack?.ownerEnter?.clearCalls === 1 &&
      composeDialogHijack?.incoming?.sent === true &&
      composeDialogHijack?.incoming?.text === "Moshi prompt text that must never send" &&
      composeDialogHijack?.incoming?.prefilled === true &&
      composeDialogHijack?.incoming?.title === "Incoming message" &&
      composeDialogHijack?.incoming?.focusedEnd === true &&
      composeDialogHijack?.incoming?.rowPrefix === false &&
      composeDialogHijack?.incoming?.delivery === "queue" &&
      composeDialogHijack?.incoming?.generateCalls === 0 &&
      composeDialogHijack?.incoming?.clearCalls === 2,
    "custom compose dialog rendered the ghost inside the dialog tree, accepted Tab and word suggestions, dismissed suggestion on Esc without closing, survived typing a space without glitching/closing, submitted only from the textarea Enter handler, ignored host dialog.prompt.submit, interrupted without sending or clearing the host Moshi dialog on external close, made old handlers inert after a host dialog stacked on top, stripped a Moshi content burst and blocked its Enter with an info toast and no send, sent only the owner draft on the next Enter, then opened a separate prefilled Incoming message dialog (no suggestions) that sent the captured Moshi message as a plain user turn without row prefix, cancelled it on Esc with no send, queued two bursts in order with duplicate dedupe, and queued a burst during the incoming dialog without altering the current message",
  );
  check(
    "opencode-tui.board.modes",
    existsSync(boardPath) &&
      modeOf(boardPath) === 0o600 &&
      modeOf(dirname(boardPath)) === 0o700 &&
      readText(join(oc, "tui-state", "malformed-board.json")) === "{bad",
    "canonical board writes kept 0600 file in 0700 parent; malformed fixture stayed unchanged",
  );
  check(
    "opencode-tui.uninstall.clean",
    names.every(
      (name) =>
        new RegExp(`removed .*plugins/opencode-project-status/${name.replace(".", "\\.")}`).test(
          uninstallLog,
        ) && !existsSync(join(pluginDir, name)),
    ) &&
      !existsSync(pluginDir) &&
      readText(join(opencodeDir, "plugins", "omp-project-status.js")) === "// server plugin sentinel\n" &&
      readText(join(opencodeDir, "lib", "omp-project-status", "board.js")) ===
        "// server helper sentinel\n" &&
      readText(join(opencodeDir, "plugins", "someone-else", "tui.js")) ===
        "// unrelated tui plugin\n" &&
      readText(join(oc, "home", ".pi", "agent", "extensions", "sentinel.js")) ===
        "pi sentinel\n" &&
      readText(join(oc, "home", ".omp", "profiles", "chief", "agent", "extensions", "sentinel.js")) ===
        "omp sentinel\n",
    "uninstall removed only its own TUI files/dir and left server plugin/helper, unrelated TUI plugin, and Pi/omp sentinels untouched",
  );
  check(
    "opencode-tui.uninstall.idempotent",
    names.every((name) =>
      new RegExp(`absent .*plugins/opencode-project-status/${name.replace(".", "\\.")}`).test(
        uninstallIdemLog,
      ),
    ),
    "second TUI uninstall run reported absent files",
  );
}

function checkVisual() {
  const visualDir = join(root, "verification", "artifacts", process.env.VERIFY_RUN_ID || basename(dirname(logDir)), "visual-proof");
  const pngPath = join(visualDir, "verify-drive.png");
  const sidebarPngPath = join(visualDir, "sidebar-board.png");
  const hijackPngPath = join(visualDir, "hijack-guard.png");
  const incomingPngPath = join(visualDir, "incoming-message.png");
  const indexPath = join(visualDir, "index.md");
  const summaryPath = join(logDir, "summary.txt");
  const sidebarRender = readText(join(logDir, "sidebar-board-render.txt"));
  const pngInfo = (path) => {
    if (!existsSync(path)) return { size: 0, magic: "" };
    const bytes = readFileSync(path);
    return { size: bytes.length, magic: bytes.subarray(0, 8).toString("hex") };
  };
  const png = pngInfo(pngPath);
  const sidebarPng = pngInfo(sidebarPngPath);
  const hijackPng = pngInfo(hijackPngPath);
  const incomingPng = pngInfo(incomingPngPath);
  check("visual.capture.step", stepExit("visual-capture") === 0, `capture-proof exit ${stepExit("visual-capture")}`);
  check(
    "visual.sidebar.capture.step",
    stepExit("visual-sidebar-render") === 0 && stepExit("visual-sidebar-capture") === 0,
    `sidebar render exit ${stepExit("visual-sidebar-render")}, capture exit ${stepExit("visual-sidebar-capture")}`,
  );
  check(
    "visual.hijack.capture.step",
    stepExit("visual-hijack-capture") === 0,
    `hijack capture exit ${stepExit("visual-hijack-capture")}`,
  );
  check(
    "visual.incoming.capture.step",
    stepExit("visual-incoming-capture") === 0,
    `incoming capture exit ${stepExit("visual-incoming-capture")}`,
  );
  check("visual.summary", existsSync(summaryPath) && statSync(summaryPath).size > 500, `summary size ${existsSync(summaryPath) ? statSync(summaryPath).size : 0}`);
  check("visual.png", existsSync(pngPath) && png.size > 5000 && png.magic === "89504e470d0a1a0a", `png size ${png.size}, magic ${png.magic}`);
  check(
    "visual.sidebar.png",
    existsSync(sidebarPngPath) && sidebarPng.size > 5000 && sidebarPng.magic === "89504e470d0a1a0a",
    `sidebar png size ${sidebarPng.size}, magic ${sidebarPng.magic}`,
  );
  check(
    "visual.hijack.png",
    existsSync(hijackPngPath) && hijackPng.size > 5000 && hijackPng.magic === "89504e470d0a1a0a",
    `hijack png size ${hijackPng.size}, magic ${hijackPng.magic}`,
  );
  check(
    "visual.incoming.png",
    existsSync(incomingPngPath) && incomingPng.size > 5000 && incomingPng.magic === "89504e470d0a1a0a",
    `incoming png size ${incomingPng.size}, magic ${incomingPng.magic}`,
  );
  const renderMaxima = [
    ...sidebarRender.matchAll(
      /max_line_length=(\d+) max_allowed=(\d+) truncated_blocks=(\d+) divider=none style=header:base\+bold,headings:base\+bold,names:base,detail:muted/g,
    ),
  ].map((match) => [Number(match[1]), Number(match[2]), Number(match[3])]);
  const reflowExtra = [...sidebarRender.matchAll(/^before_reflow_extra_lines=(\d+)$/gm)].map(
    (match) => Number(match[1]),
  );
  check(
    "visual.sidebar.content",
    /=== width 28 \(usableWidth=26\) BEFORE legacy host re-wrap ===/.test(sidebarRender) &&
      /=== width 28 \(usableWidth=26\) AFTER current model ===/.test(sidebarRender) &&
      /=== width 34 \(usableWidth=32\) BEFORE legacy host re-wrap ===/.test(sidebarRender) &&
      /=== width 34 \(usableWidth=32\) AFTER current model ===/.test(sidebarRender) &&
      renderMaxima.length === 2 &&
      renderMaxima.every(
        ([length, allowed, truncated]) => length <= allowed && truncated > 0,
      ) &&
      renderMaxima[0][1] === 26 &&
      renderMaxima[1][1] === 32 &&
      reflowExtra.length === 2 &&
      reflowExtra.every((count) => count > 0) &&
      /=== compose dialog hijack guard \(fake TUI host\) ===/.test(sidebarRender) &&
      ((/COMPOSE_DIALOG_HIJACK host_submit_layer=false host_submit_sent=false sent_on_moshi=0 result=interrupted draft="finish the beta" draft_kept=true clear_calls=1/.test(
        sidebarRender,
      ) &&
        /COMPOSE_DIALOG_HIJACK_STACK old_handlers_inert=true sent_on_moshi=0 toast_unchanged=true dialog_on_top="Moshi prompt"/.test(
          sidebarRender,
        ) &&
        /COMPOSE_DIALOG_HIJACK_ENTER blocked=true sent_on_moshi=0 draft_kept="hello" toast="Incoming message while composing - draft kept; press Enter again to send\. It will open when this dialog closes \(Esc twice cancels compose\)\." clear_calls=0/.test(
          sidebarRender,
        ) &&
        /COMPOSE_DIALOG_HIJACK_OWNER_ENTER ok=true sentTail="hello" hijack_sent=false clear_calls=1/.test(
          sidebarRender,
        ) &&
        /COMPOSE_DIALOG_INCOMING_INIT title="Incoming message" prefilled="Moshi prompt text that must never send" focused=true generate_calls=0/.test(
          sidebarRender,
        ) &&
        /COMPOSE_DIALOG_INCOMING_ENTER sent=true text="Moshi prompt text that must never send" rowPrefix=false delivery=queue clear_calls=2/.test(
          sidebarRender,
        ) &&
        /COMPOSE_DIALOG_INCOMING_ESC sent=0 cancelled=true compose_cancelled=true clear_calls=2/.test(
          sidebarRender,
        ) &&
        /COMPOSE_DIALOG_INCOMING_QUEUE bursts=2 deduped=true presented=2 sent=2 text1="Moshi first queued message" text2="Moshi second queued message" clear_calls=3/.test(
          sidebarRender,
        ) &&
        /COMPOSE_DIALOG_INCOMING_BURST_DURING text_kept="Moshi outer message" queued="Moshi follow-up during incoming" sent=2 clear_calls=3/.test(
          sidebarRender,
        )) ||
        /compose_dialog_hijack=not-in-this-run/.test(sidebarRender)),
    "sidebar board render covers live widths 28 (usable 26) and 34 (usable 32), shows legacy host re-wrap extra lines before and divider-free white-heading/muted-detail truncated lines after, plus the compose dialog hijack guard and content-burst journeys when driven",
  );
  check(
    "visual.index",
    existsSync(indexPath) &&
      /capture command/i.test(readText(indexPath)) &&
      readText(indexPath).includes("sidebar-board.png") &&
      readText(indexPath).includes("hijack-guard.png") &&
      readText(indexPath).includes("incoming-message.png") &&
      readText(indexPath).includes("verify-drive.png"),
    "visual-proof/index.md documents all captures",
  );
}

if (mode === "opencode") checkOpencode();
else if (mode === "opencode-tui") checkOpencodeTui();
else if (mode === "visual-proof") checkVisual();
else {
  process.stderr.write(`checks.mjs: unknown mode ${mode}\n`);
  process.exit(2);
}

process.stdout.write(`ASSERTIONS: ${passes} passed, ${failures} failed\n`);
process.exit(failures > 0 ? 1 : 0);
