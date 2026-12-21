import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  CATEGORIES,
  DEFAULT_CATEGORY,
  DEFAULT_PANEL_WIDTH,
  FULL_WRAP_MIN_WIDTH,
  MIN_CONTENT_WIDTH,
  TONE_GLYPHS,
  buildPanelModel,
  categoryForRow,
  compactSubject,
  contentWidth,
  deriveTone,
  isOperationsRow,
  parseProjectSubject,
  readStatusSnapshot,
  resolveThemePalette,
  sameSnapshot,
  startStatusWatcher,
  statusLines,
  truncateLine,
  visibleRows,
  wrapLine,
} from "../opencode/tui/status.js";
import { writeBoard } from "../src/board.js";

function tempEnv() {
  const tmp = mkdtempSync(join(tmpdir(), "omp-project-status-tui-status-"));
  const home = join(tmp, "home");
  const env = {
    HOME: home,
    XDG_CONFIG_HOME: join(tmp, "config"),
    XDG_STATE_HOME: join(tmp, "state"),
    OMP_PROJECT_STATUS_BOARD: join(tmp, "board", "board.json"),
  };
  mkdirSync(home, { recursive: true });
  return { tmp, env };
}

function waitFor(predicate, timeoutMs = 2000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      let ok = false;
      try {
        ok = Boolean(predicate());
      } catch {}
      if (ok) {
        resolve();
        return;
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error("timed out waiting for condition"));
        return;
      }
      setTimeout(tick, 10);
    };
    tick();
  });
}

test("readStatusSnapshot keeps visible rows in board order and formats one safe line per row", () => {
  const { tmp, env } = tempEnv();
  try {
    writeBoard(env.OMP_PROJECT_STATUS_BOARD, {
      version: 1,
      updatedAt: "2026-12-21T00:00:00.000Z",
      nextId: 11,
      rows: [
        { id: 1, subject: "alpha: pending", status: "pending" },
        { id: 2, subject: "beta: archived", status: "archived" },
        { id: 3, subject: "gamma: active\nwith\tnewline", status: "active" },
        { id: 4, subject: "delta: deleted", status: "deleted" },
        { id: 5, subject: "epsilon: meta archived", status: "blocked", metadata: { archived: true } },
        { id: 6, subject: "zeta: in progress", status: "in_progress" },
        { id: 7, subject: "eta: meta deleted", status: "pending", metadata: { deleted: true } },
        { id: 8, subject: "Reminders: active", status: "active" },
        { id: 9, subject: "custom: hidden ops", status: "active", metadata: { kind: "operations" } },
        { id: 10, subject: "Chief runtime: merged+live", status: "active" },
      ],
    });

    const snapshot = readStatusSnapshot({ env });
    assert.equal(snapshot.kind, "rows");
    assert.equal(snapshot.boardPath, env.OMP_PROJECT_STATUS_BOARD);
    assert.deepEqual(
      snapshot.rows.map((row) => row.id),
      [1, 3, 6],
    );
    assert.equal(snapshot.rows[0].subject, "alpha: pending");
    assert.deepEqual(
      statusLines(snapshot, 80),
      [
        "Dev Tooling",
        "! #1 alpha",
        "  pending",
        "● #2 gamma",
        "  active with newline",
        "● #3 zeta",
        "  in progress",
      ],
    );
    const panel = buildPanelModel(snapshot, 42);
    assert.equal(panel.header, "Project status · 3");
    assert.equal(panel.divider, "─".repeat(40));
    assert.equal(panel.count, 3);
    assert.deepEqual(
      panel.groups.map((group) => group.title),
      ["Dev Tooling"],
    );
    const blocks = panel.groups[0].blocks;
    assert.deepEqual(
      blocks.map((block) => [block.tone, block.glyph, block.name, block.detail]),
      [
        ["warning", "!", "alpha", "pending"],
        ["active", "●", "gamma", "active with newline"],
        ["active", "●", "zeta", "in progress"],
      ],
    );
    assert.deepEqual(
      blocks.map((block) => [block.index, block.displayLabel, block.id]),
      [
        [1, "#1", 1],
        [2, "#2", 3],
        [3, "#3", 6],
      ],
    );
    assert.equal(blocks[0].lines[0].text, "! #1 alpha");
    assert.equal(blocks[0].lines[1].text, "  pending");
    assert.deepEqual(
      visibleRows([
        { id: 9, subject: "x", status: "pending" },
        { id: 10, subject: "y", status: "Deleted" },
        { id: 11, subject: "z", status: "ARCHIVED" },
        { id: 12, subject: "Reminders: active", status: "active" },
        { id: 13, subject: "custom: hidden", status: "active", metadata: { kind: "operations" } },
      ]).map((row) => row.id),
      [9],
    );

    const narrow = statusLines(snapshot, 12);
    assert.deepEqual(narrow, [
      "Dev",
      "Tooling",
      "! #1 alpha",
      "  pending",
      "● #2 gamma",
      "  active …",
      "● #3 zeta",
      "  in …",
    ]);
    const narrowHeadings = new Set(["Dev", "Tooling"]);
    assert.ok(
      narrow
        .filter((line) => line && !narrowHeadings.has(line))
        .every((line) => line.startsWith("! ") || line.startsWith("● ") || line.startsWith("  ")),
    );
    assert.ok(narrow.every((line) => Array.from(line).length <= contentWidth(12)));
    assert.ok(narrow.includes("  active …"));
    assert.ok(narrow.every((line) => line === line.trimEnd()));
    assert.equal(truncateLine("abcdefghij", 5), "abcd…");
    assert.equal(truncateLine("abc", 5), "abc");
    assert.equal(truncateLine("a\nb", 10), "a\nb");
    assert.equal(compactSubject("  one \n two\tthree  "), "one two three");
    assert.equal(compactSubject(" \n "), "(untitled)");
    assert.equal(sameSnapshot(snapshot, readStatusSnapshot({ env })), true);

    // Environment override wins over config; config boardPath resolves relative to the config file.
    const configured = join(tmp, "config", "omp-project-status", "config.json");
    mkdirSync(join(tmp, "config", "omp-project-status"), { recursive: true });
    writeFileSync(configured, JSON.stringify({ boardPath: "../../shared/board.json" }));
    const shared = join(tmp, "shared", "board.json");
    writeBoard(shared, {
      version: 1,
      updatedAt: "2026-12-21T00:00:00.000Z",
      nextId: 2,
      rows: [{ id: 1, subject: "configured: row", status: "pending" }],
    });
    assert.equal(readStatusSnapshot({ env }).rows[0].subject, "alpha: pending");
    const envWithoutOverride = { ...env };
    delete envWithoutOverride.OMP_PROJECT_STATUS_BOARD;
    const fromConfig = readStatusSnapshot({ env: envWithoutOverride });
    assert.equal(fromConfig.boardPath, shared);
    assert.deepEqual(fromConfig.rows.map((row) => row.subject), ["configured: row"]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("missing, empty, deleted-only, malformed, and invalid-config boards are safe", () => {
  const { tmp, env } = tempEnv();
  try {
    const missing = readStatusSnapshot({ env });
    assert.equal(missing.kind, "empty");
    assert.deepEqual(statusLines(missing), ["No active rows."]);
    assert.deepEqual(statusLines(missing, 8), ["No", "active", "rows."]);

    writeBoard(env.OMP_PROJECT_STATUS_BOARD, {
      version: 1,
      nextId: 3,
      rows: [
        { id: 1, subject: "gone: deleted", status: "deleted" },
        { id: 2, subject: "old: archived", status: "archived" },
      ],
    });
    const deletedOnly = readStatusSnapshot({ env });
    assert.equal(deletedOnly.kind, "empty");
    assert.deepEqual(deletedOnly.rows, []);
    assert.deepEqual(statusLines(deletedOnly, 80), ["No active rows."]);

    writeFileSync(env.OMP_PROJECT_STATUS_BOARD, "{bad");
    const malformed = readStatusSnapshot({ env });
    assert.equal(malformed.kind, "error");
    assert.equal(malformed.message, "Project status unavailable");
    assert.equal(malformed.detail, "Board file is malformed.");
    assert.deepEqual(statusLines(malformed, 80), [
      "Project status unavailable",
      "Board file is malformed.",
    ]);
    const narrowMalformed = statusLines(malformed, 10);
    assert.ok(narrowMalformed.every((line) => Array.from(line).length <= contentWidth(10)));
    assert.equal(
      narrowMalformed.join("").replace(/\s+/g, ""),
      "ProjectstatusunavailableBoardfileismalformed.",
    );
    assert.ok(narrowMalformed.every((line) => line === line.trimEnd()));

    writeFileSync(
      env.OMP_PROJECT_STATUS_BOARD,
      JSON.stringify({ version: 1, rows: [{ id: 0, subject: "bad", status: "pending" }] }),
    );
    const invalidRow = readStatusSnapshot({ env });
    assert.equal(invalidRow.kind, "error");
    assert.equal(invalidRow.detail, "Board file is malformed.");

    const configDir = join(tmp, "config", "omp-project-status");
    mkdirSync(configDir, { recursive: true });
    writeFileSync(join(configDir, "config.json"), "{nope");
    const noEnv = { ...env };
    delete noEnv.OMP_PROJECT_STATUS_BOARD;
    const invalidConfig = readStatusSnapshot({ env: noEnv });
    assert.equal(invalidConfig.kind, "error");
    assert.equal(invalidConfig.message, "Project status unavailable");
    assert.equal(invalidConfig.detail, "Board config is invalid.");
    assert.deepEqual(statusLines(invalidConfig, 80), [
      "Project status unavailable",
      "Board config is invalid.",
    ]);
    const narrowInvalid = statusLines(invalidConfig, 8);
    assert.ok(narrowInvalid.every((line) => Array.from(line).length <= contentWidth(8)));
    assert.equal(
      narrowInvalid.join("").replace(/\s+/g, ""),
      "ProjectstatusunavailableBoardconfigisinvalid.",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("wrapLine wraps at word boundaries, preserves all content, and never leaves trailing spaces", () => {
  assert.deepEqual(
    wrapLine("Portstamp: idle; main 34c42bc; PR #16 merged; verifier PASS;", 40),
    ["Portstamp: idle; main 34c42bc; PR #16", "merged; verifier PASS;"],
  );
  assert.deepEqual(wrapLine("one two three four", 11), ["one two", "three four"]);
  assert.deepEqual(wrapLine("one two three four", 100), ["one two three four"]);
  assert.deepEqual(wrapLine("single", 6), ["single"]);
  assert.deepEqual(wrapLine("   ", 10), []);
  // Embedded newlines, tabs, and control characters collapse before wrapping.
  assert.deepEqual(wrapLine("alpha\nbeta\tgamma\u0007 delta", 12), [
    "alpha beta",
    "gamma delta",
  ]);
  // Long unbreakable tokens split only when wider than the pane.
  assert.deepEqual(wrapLine("abcdefghij", 4), ["abcd", "efgh", "ij"]);
  assert.deepEqual(wrapLine("abcdefgh", 4), ["abcd", "efgh"]);
  assert.deepEqual(wrapLine("hi abcdefghijklmno ok", 8), [
    "hi",
    "abcdefgh",
    "ijklmno",
    "ok",
  ]);
  const long = "0123456789abcdefghijklmnopqrstuvwxyz";
  const wrapped = wrapLine(long, 7);
  assert.equal(wrapped.join(""), long);
  assert.ok(wrapped.every((line) => Array.from(line).length <= 7));
  assert.ok(wrapped.every((line) => line === line.trimEnd()));
  // Word content is never lost or duplicated at any width.
  const sentence = "alpha beta gamma delta epsilon zeta eta theta";
  for (const width of [1, 2, 3, 4, 5, 7, 10, 16, 80]) {
    const lines = wrapLine(sentence, width);
    assert.ok(lines.every((line) => line.length > 0));
    assert.ok(lines.every((line) => Array.from(line).length <= Math.max(1, width)));
    if (width >= 7) assert.equal(lines.join(" "), sentence);
    else {
      assert.equal(
        lines.join(" ").replace(/\s+/g, ""),
        sentence.replace(/\s+/g, ""),
      );
    }
    assert.ok(lines.every((line) => line === line.trimEnd()));
  }
});

test("narrow widths use a sane minimum and do not loop or lose full block data", () => {
  assert.equal(DEFAULT_PANEL_WIDTH, 28);
  assert.equal(contentWidth(0), contentWidth(DEFAULT_PANEL_WIDTH));
  assert.equal(contentWidth(-5), contentWidth(DEFAULT_PANEL_WIDTH));
  assert.equal(contentWidth(Number.NaN), contentWidth(DEFAULT_PANEL_WIDTH));
  assert.equal(contentWidth(28), 26);
  assert.equal(contentWidth(34), 32);
  assert.equal(contentWidth(42), 40);
  assert.equal(contentWidth(3), MIN_CONTENT_WIDTH);
  const lines = wrapLine("abcdefghij klm", 1);
  assert.equal(lines.join(""), "abcdefghijklm");
  assert.ok(lines.every((line) => Array.from(line).length <= 1));

  const snapshot = {
    kind: "rows",
    rows: [
      { id: 1, subject: "alpha: pending", status: "pending" },
      { id: 2, subject: "supercalifragilistic word", status: "active" },
    ],
  };
  const narrow = statusLines(snapshot, 3);
  assert.ok(narrow.every((line) => Array.from(line).length <= MIN_CONTENT_WIDTH));
  assert.ok(narrow.every((line) => line === line.trimEnd()));
  const firstRow = narrow.findIndex((line) => line.startsWith("! "));
  const secondRow = narrow.findIndex((line) => line.startsWith("● "));
  assert.ok(firstRow > 0 && secondRow > firstRow);
  const narrowModel = buildPanelModel(snapshot, 3);
  const narrowBlocks = narrowModel.groups.flatMap((group) => group.blocks);
  assert.deepEqual(
    narrowBlocks.map((block) => block.subject),
    ["alpha: pending", "supercalifragilistic word"],
  );
  assert.ok(narrowBlocks.every((block) => block.truncated === true));
  assert.ok(narrow.some((line) => line.endsWith("…")));
  assert.ok(!narrow.includes(""));
});

test("status watcher refreshes on created, replaced, and removed board files and stops on dispose", async () => {
  const { tmp, env } = tempEnv();
  try {
    mkdirSync(join(tmp, "board"), { recursive: true });
    let observed = readStatusSnapshot({ env });
    const stop = startStatusWatcher({
      env,
      pollIntervalMs: 5_000,
      debounceMs: 5,
      onChange: () => {
        observed = readStatusSnapshot({ env });
      },
    });
    try {
      writeBoard(env.OMP_PROJECT_STATUS_BOARD, {
        version: 1,
        nextId: 2,
        rows: [{ id: 1, subject: "watch: first", status: "pending" }],
      });
      await waitFor(() => observed.kind === "rows" && observed.rows[0].subject === "watch: first");

      writeBoard(env.OMP_PROJECT_STATUS_BOARD, {
        version: 1,
        nextId: 2,
        rows: [{ id: 1, subject: "watch: replaced", status: "active" }],
      });
      await waitFor(() => observed.rows[0]?.subject === "watch: replaced");

      unlinkSync(env.OMP_PROJECT_STATUS_BOARD);
      await waitFor(() => observed.kind === "empty");
    } finally {
      stop();
    }

    writeBoard(env.OMP_PROJECT_STATUS_BOARD, {
      version: 1,
      nextId: 2,
      rows: [{ id: 1, subject: "watch: after stop", status: "pending" }],
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(observed.kind, "empty");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("status watcher retries a missing parent directory and then tracks changes", async () => {
  const { tmp, env } = tempEnv();
  let stop;
  try {
    let observed = readStatusSnapshot({ env });
    stop = startStatusWatcher({
      env,
      pollIntervalMs: 20,
      debounceMs: 5,
      onChange: () => {
        observed = readStatusSnapshot({ env });
      },
    });
    writeBoard(env.OMP_PROJECT_STATUS_BOARD, {
      version: 1,
      nextId: 2,
      rows: [{ id: 1, subject: "watch: created parent", status: "pending" }],
    });
    await waitFor(() => observed.kind === "rows" && observed.rows[0].subject === "watch: created parent");

    writeBoard(env.OMP_PROJECT_STATUS_BOARD, {
      version: 1,
      nextId: 2,
      rows: [{ id: 1, subject: "watch: updated parent", status: "pending" }],
    });
    await waitFor(() => observed.rows[0]?.subject === "watch: updated parent");
  } finally {
    if (stop) stop();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("tone derivation follows error > warning > success > active > neutral with real board subjects", () => {
  assert.equal(
    deriveTone("Portstamp: idle; main 34c42bc; PR #16 merged; verifier PASS; CI green", "active"),
    "success",
  );
  assert.equal(deriveTone("pstack-setup: awaits approval", "pending"), "warning");
  assert.equal(deriveTone("Reminders: active", "active"), "active");
  assert.equal(deriveTone("Dctlab: blockers parked", "pending"), "warning");
  assert.equal(deriveTone("Injection Sentinel: PASS/merged/green", "active"), "success");
  assert.equal(deriveTone("Chief runtime: merged+live", "active"), "success");

  assert.equal(deriveTone("build: failing tests", "active"), "error");
  assert.equal(deriveTone("CI: red", "active"), "error");
  assert.equal(deriveTone("task: blocked on review", "active"), "error");
  assert.equal(deriveTone("plain subject", "blocked"), "error");
  assert.equal(deriveTone("task: not verified", "active"), "warning");
  assert.equal(deriveTone("task: not met", "active"), "warning");
  assert.equal(deriveTone("task: follow-up", "active"), "warning");
  assert.equal(deriveTone("task: deferred", "active"), "warning");
  assert.equal(deriveTone("task: open question", "active"), "warning");
  assert.equal(deriveTone("task: warning", "active"), "warning");
  assert.equal(deriveTone("task: running", "active"), "active");
  assert.equal(deriveTone("task: working", "active"), "active");
  assert.equal(deriveTone("task: building", "active"), "active");
  assert.equal(deriveTone("task: verifier queued", "active"), "active");
  assert.equal(deriveTone("task: in progress", "active"), "active");
  assert.equal(deriveTone("task: scheduled", "pending"), "active");
  assert.equal(deriveTone("task: started", "active"), "active");
  assert.equal(deriveTone("plain subject", "pending"), "warning");
  assert.equal(deriveTone("plain subject", "active"), "active");
  assert.equal(deriveTone("plain subject", "watching"), "neutral");
  assert.equal(deriveTone("plain subject", "pending"), "warning");
  assert.deepEqual(TONE_GLYPHS, {
    error: "✗",
    warning: "!",
    success: "✓",
    active: "●",
    neutral: "○",
  });
  assert.equal(deriveTone("blockers parked", "pending"), "warning");
});

test("project subject parsing keeps every word and styles the name before the first colon", () => {
  assert.deepEqual(parseProjectSubject("Portstamp: idle; main 34c42bc;"), {
    subject: "Portstamp: idle; main 34c42bc;",
    name: "Portstamp",
    detail: "idle; main 34c42bc;",
    displayText: "Portstamp: idle; main 34c42bc;",
  });
  assert.deepEqual(parseProjectSubject("Chief runtime: merged+live"), {
    subject: "Chief runtime: merged+live",
    name: "Chief runtime",
    detail: "merged+live",
    displayText: "Chief runtime: merged+live",
  });
  assert.deepEqual(parseProjectSubject("Single token subject"), {
    subject: "Single token subject",
    name: "Single token subject",
    detail: "",
    displayText: "Single token subject",
  });
  assert.equal(parseProjectSubject("").displayText, "(untitled)");
});

test("panel model groups rows into ordered categories with sequential #index names and readable base detail lines", () => {
  const snapshot = {
    kind: "rows",
    rows: [
      {
        id: 1,
        subject: "Portstamp: idle; main 34c42bc; PR #16 merged; verifier PASS;",
        status: "active",
      },
      { id: 2, subject: "Dctlab: blockers parked", status: "pending" },
      { id: 3, subject: "Reminders: active", status: "active" },
      { id: 4, subject: "custom: hidden ops", status: "active", metadata: { kind: "operations" } },
      { id: 5, subject: "hc-tidy: clean", status: "watching" },
    ],
  };
  const model = buildPanelModel(snapshot, 42);
  assert.equal(model.header, "Project status · 3");
  assert.equal(model.divider, "─".repeat(40));
  assert.equal(model.count, 3);
  assert.deepEqual(
    model.groups.map((group) => group.title),
    ["Apps", "Homelab", "Dev Tooling"],
  );
  const portstamp = model.groups[0].blocks[0];
  assert.equal(portstamp.category, "Apps");
  assert.equal(portstamp.tone, "success");
  assert.equal(portstamp.glyph, "✓");
  assert.equal(portstamp.nameText, "#1 Portstamp");
  assert.equal(portstamp.id, 1);
  assert.equal(portstamp.index, 1);
  assert.equal(portstamp.displayLabel, "#1");
  assert.deepEqual(
    portstamp.lines.map((line) => line.text),
    ["✓ #1 Portstamp", "  idle; main 34c42bc; PR #16 merged;", "  verifier PASS;"],
  );
  assert.deepEqual(portstamp.lines[0].segments, [
    { role: "glyph", text: "✓" },
    { role: "space", text: " " },
    { role: "name", text: "#1 Portstamp" },
  ]);
  assert.deepEqual(portstamp.lines[1].segments, [
    { role: "indent", text: "  " },
    { role: "detail", text: "idle; main 34c42bc; PR #16 merged;" },
  ]);
  assert.ok(portstamp.lines.every((line) => Array.from(line.text).length <= model.width));
  const dctlab = model.groups[1].blocks[0];
  assert.equal(dctlab.category, "Homelab");
  assert.equal(dctlab.tone, "warning");
  assert.equal(dctlab.glyph, "!");
  assert.equal(dctlab.id, 2);
  assert.equal(dctlab.index, 2);
  assert.equal(dctlab.displayLabel, "#2");
  assert.deepEqual(
    dctlab.lines.map((line) => line.text),
    ["! #2 Dctlab", "  blockers parked"],
  );
  const tidy = model.groups[2].blocks[0];
  assert.equal(tidy.category, "Dev Tooling");
  assert.equal(tidy.id, 5);
  assert.equal(tidy.index, 3);
  assert.equal(tidy.displayLabel, "#3");
  assert.deepEqual(
    tidy.lines.map((line) => line.text),
    ["○ #3 hc-tidy", "  clean"],
  );
  assert.ok(
    !model.groups.some((group) =>
      group.blocks.some((block) => ["Reminders", "custom"].includes(block.name)),
    ),
  );
});

test("category classifier, operations predicate, and category list share one deterministic mapping", () => {
  assert.deepEqual(
    CATEGORIES.map((category) => category.title),
    ["Apps", "Homelab", "Dev Tooling"],
  );
  assert.equal(DEFAULT_CATEGORY, "Dev Tooling");
  assert.equal(categoryForRow({ subject: "Portstamp: active" }), "Apps");
  assert.equal(categoryForRow({ subject: "portstamp-bootc: queued" }), "Apps");
  assert.equal(categoryForRow({ subject: "Portstamp_Bootc: queued" }), "Apps");
  assert.equal(categoryForRow({ subject: "Portstamp Bootc: queued" }), "Apps");
  assert.equal(categoryForRow({ subject: "Goalie: running" }), "Apps");
  assert.equal(categoryForRow({ subject: "Dctlab: blockers parked" }), "Homelab");
  assert.equal(categoryForRow({ subject: "DCTLAB: active" }), "Homelab");
  for (const name of [
    "hc-tidy",
    "chief-ops",
    "agent-sandbox",
    "bootstrap-agentic-dev",
    "pstack-setup",
    "injection-sentinel",
    "omp-project-status",
    "opencode-project-status",
    "unknown-project",
  ]) {
    assert.equal(categoryForRow({ subject: `${name}: active` }), "Dev Tooling");
  }
  assert.equal(categoryForRow({ subject: "no colon subject" }), "Dev Tooling");
  assert.equal(isOperationsRow({ subject: "Reminders: active" }), true);
  assert.equal(isOperationsRow({ subject: "Chief runtime: merged+live" }), true);
  assert.equal(isOperationsRow({ subject: "anything: active", metadata: { kind: "operations" } }), true);
  assert.equal(isOperationsRow({ subject: "Portstamp: active", metadata: { kind: "project" } }), false);
});

test("theme palette resolves OpenCode semantic tokens and safely falls back when missing or partial", () => {
  const theme = {
    hue: {
      accent: { 200: "#82b4fb" },
      interactive: { 200: "#82b4fb" },
      cyan: { 200: "#68d0dd" },
    },
    text: {
      base: "#e0e0e1",
      muted: "#9398a2",
      faint: "#666666",
      action: { primary: { focused: "#82b4fb" } },
      feedback: {
        error: { base: "#e8828b" },
        warning: { base: "#f5a742" },
        success: { base: "#aad482" },
        info: { base: "#68d0dd" },
      },
    },
    border: { base: "#393f4a" },
  };
  assert.deepEqual(resolveThemePalette(theme), {
    header: "#82b4fb",
    divider: "#393f4a",
    name: "#e0e0e1",
    detail: "#e0e0e1",
    tones: {
      error: "#e8828b",
      warning: "#f5a742",
      success: "#aad482",
      active: "#68d0dd",
      neutral: "#9398a2",
    },
  });
  const missing = resolveThemePalette(undefined);
  assert.deepEqual(missing, {
    header: undefined,
    divider: undefined,
    name: undefined,
    detail: undefined,
    tones: {
      error: undefined,
      warning: undefined,
      success: undefined,
      active: undefined,
      neutral: undefined,
    },
  });
  assert.deepEqual(resolveThemePalette({}), missing);
  const partial = resolveThemePalette({
    colors: { success: "#123456" },
    text: { base: 42, muted: "  " },
    hue: { accent: [] },
  });
  assert.equal(partial.tones.success, "#123456");
  assert.equal(partial.name, undefined);
  assert.equal(partial.detail, undefined);
  assert.equal(partial.header, undefined);
  // Detail falls back to muted only when the readable base tokens are absent.
  assert.equal(
    resolveThemePalette({ text: { muted: "#9398a2" }, border: { base: "#393f4a" } })
      .detail,
    "#9398a2",
  );
});

test("panel model renumbers sequentially across sorted categories and keeps board ids for actions", () => {
  const snapshot = {
    kind: "rows",
    rows: [
      { id: 11, subject: "pstack-setup: pending work", status: "pending" },
      { id: 12, subject: "Dctlab: blockers parked", status: "pending" },
      { id: 13, subject: "Portstamp: merged; CI green", status: "active" },
      { id: 14, subject: "Reminders: active", status: "active" },
      { id: 15, subject: "goalie: running", status: "active" },
      { id: 16, subject: "hc-tidy: clean", status: "watching" },
    ],
  };
  const model = buildPanelModel(snapshot, 42);
  const blocks = model.groups.flatMap((group) => group.blocks);
  assert.deepEqual(
    blocks.map((block) => [block.index, block.displayLabel, block.id, block.category]),
    [
      [1, "#1", 13, "Apps"],
      [2, "#2", 15, "Apps"],
      [3, "#3", 12, "Homelab"],
      [4, "#4", 11, "Dev Tooling"],
      [5, "#5", 16, "Dev Tooling"],
    ],
  );
  assert.equal(blocks[0].lines[0].text, "✓ #1 Portstamp");
  assert.equal(blocks[1].lines[0].text, "● #2 goalie");
  assert.equal(blocks[2].lines[0].text, "! #3 Dctlab");
  assert.equal(blocks[3].lines[0].text, "! #4 pstack-setup");
  assert.equal(blocks[4].lines[0].text, "○ #5 hc-tidy");
});

test("width policy caps detail/name lines with ellipsis below 36 and preserves all content at 36+", () => {
  const snapshot = {
    kind: "rows",
    rows: [
      {
        id: 1,
        subject: "Portstamp: idle; main 34c42bc; PR #16 merged; verifier PASS; CI green",
        status: "active",
      },
      { id: 2, subject: "goalie: running", status: "active" },
    ],
  };

  const live = buildPanelModel(snapshot, 28);
  assert.equal(live.width, 26);
  assert.equal(live.divider, "─".repeat(26));
  const portstamp = live.groups[0].blocks[0];
  assert.equal(
    portstamp.subject,
    "Portstamp: idle; main 34c42bc; PR #16 merged; verifier PASS; CI green",
  );
  assert.equal(portstamp.detail, "idle; main 34c42bc; PR #16 merged; verifier PASS; CI green");
  assert.equal(portstamp.truncated, true);
  assert.deepEqual(
    portstamp.lines.map((line) => line.text),
    ["✓ #1 Portstamp", "  idle; main 34c42bc; PR", "  #16 merged; verifier …"],
  );
  assert.equal(portstamp.lines.at(-1).truncated, true);
  assert.equal(portstamp.lines[0].truncated, false);
  assert.ok(portstamp.lines.every((line) => Array.from(line.text).length <= live.width));
  assert.equal(live.groups[0].blocks[1].truncated, false);

  // Below 24 columns detail caps at one line; 24-35 columns allow two.
  const twentyFour = buildPanelModel(snapshot, 24);
  assert.equal(
    twentyFour.groups[0].blocks[0].lines.filter((line) =>
      line.segments.some((segment) => segment.role === "detail"),
    ).length,
    2,
  );
  const eighteen = buildPanelModel(snapshot, 18);
  const shortDetail = eighteen.groups[0].blocks[0].lines.filter((line) =>
    line.segments.some((segment) => segment.role === "detail"),
  );
  assert.equal(shortDetail.length, 1);
  assert.equal(shortDetail[0].truncated, true);
  assert.ok(shortDetail[0].text.endsWith("…"));

  // At 36+ columns every detail/name line is kept with no ellipsis.
  for (const width of [FULL_WRAP_MIN_WIDTH, 42, 60, 80]) {
    const wide = buildPanelModel(snapshot, width);
    const widePortstamp = wide.groups[0].blocks[0];
    assert.equal(widePortstamp.truncated, false);
    assert.ok(widePortstamp.lines.every((line) => line.truncated === false));
    assert.ok(widePortstamp.lines.every((line) => !line.text.endsWith("…")));
    assert.equal(
      widePortstamp.lines
        .filter((line) => line.segments.some((segment) => segment.role === "detail"))
        .map((line) => line.segments.find((segment) => segment.role === "detail").text)
        .join(" ")
        .replace(/\s+/g, " "),
      "idle; main 34c42bc; PR #16 merged; verifier PASS; CI green",
    );
  }
});

test("truncated detail breaks at the last clause or word boundary before the ellipsis", () => {
  const boundarySnapshot = {
    kind: "rows",
    rows: [{ id: 1, subject: "alpha: alpha beta; xy zz tail", status: "active" }],
  };
  const model = buildPanelModel(boundarySnapshot, 18);
  const detail = model.groups[0].blocks[0].lines.at(-1);
  assert.equal(detail.text, "  alpha beta; …");
  assert.equal(detail.truncated, true);
  assert.equal(model.groups[0].blocks[0].detail, "alpha beta; xy zz tail");
  assert.equal(model.groups[0].blocks[0].subject, "alpha: alpha beta; xy zz tail");
  assert.ok(Array.from(detail.text).length <= model.width);
});

test("short names never truncate and long names wrap at most two lines then ellipsis below 36", () => {
  const longName = "a-very-long-project-name-that-keeps-going-and-going";
  const snapshot = {
    kind: "rows",
    rows: [
      { id: 1, subject: "Portstamp: merged", status: "active" },
      { id: 2, subject: `${longName}: detail survives`, status: "active" },
    ],
  };
  const model = buildPanelModel(snapshot, 28);
  const portstamp = model.groups[0].blocks[0];
  assert.equal(portstamp.truncated, false);
  assert.equal(portstamp.lines[0].text, "✓ #1 Portstamp");
  assert.equal(portstamp.name, "Portstamp");
  const longBlock = model.groups[1].blocks[0];
  assert.equal(longBlock.subject, `${longName}: detail survives`);
  assert.equal(longBlock.name, longName);
  assert.equal(longBlock.detail, "detail survives");
  assert.equal(longBlock.truncated, true);
  const nameLines = longBlock.lines.filter((line) =>
    line.segments.some((segment) => segment.role === "name"),
  );
  assert.equal(nameLines.length, 2);
  assert.equal(nameLines[0].text, "● #2");
  assert.ok(nameLines[1].text.endsWith("…"));
  assert.equal(nameLines[1].truncated, true);
  assert.ok(longBlock.lines.every((line) => Array.from(line.text).length <= model.width));

  const wide = buildPanelModel(snapshot, 42);
  const wideLong = wide.groups[1].blocks[0];
  assert.equal(wideLong.truncated, false);
  assert.ok(wideLong.lines.every((line) => !line.truncated));
  assert.equal(
    wideLong.lines
      .filter((line) => line.segments.some((segment) => segment.role === "name"))
      .map((line) => line.segments.find((segment) => segment.role === "name").text)
      .join("")
      .replace(/\s+/g, ""),
    `#2${longName}`,
  );
});

test("pathological width matrix keeps every line within usable width and divider exact", () => {
  const longToken = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const longPath =
    "verification/artifacts/20261222-sidebar-format/visual-proof/sidebar-board-render.png";
  const snapshot = {
    kind: "rows",
    rows: [
      {
        id: 1,
        subject: `Portstamp: merged; main 34c42bc; ${longPath}; verifier PASS`,
        status: "active",
      },
      { id: 2, subject: `Dctlab: blockers parked; token ${longToken} tail`, status: "pending" },
      { id: 3, subject: `goalie: running; path ${longPath}`, status: "active" },
      { id: 4, subject: `hc-tidy: clean; token ${longToken}`, status: "watching" },
    ],
  };
  const compact = (value) => value.replace(/:/g, "").replace(/\s+/g, "");
  const expected = [
    compact(`#1 Portstamp: merged; main 34c42bc; ${longPath}; verifier PASS`),
    compact(`#2 goalie: running; path ${longPath}`),
    compact(`#3 Dctlab: blockers parked; token ${longToken} tail`),
    compact(`#4 hc-tidy: clean; token ${longToken}`),
  ];
  const widths = [8, 10, 12, 14, 18, 24, 30, 36, 42, 60, 80];
  for (const width of widths) {
    const maxWidth = contentWidth(width);
    const model = buildPanelModel(snapshot, width);
    const body = statusLines(snapshot, width);
    const lines = [model.header, model.divider, "", ...body];
    assert.equal(model.width, maxWidth);
    assert.equal(model.divider, "─".repeat(Math.max(1, maxWidth)));
    assert.equal(model.divider.length, maxWidth);
    assert.ok(
      lines.every((line) => Array.from(line).length <= maxWidth),
      `line exceeded contentWidth(${width})=${maxWidth}`,
    );
    assert.ok(body.every((line) => line === line.trimEnd()));
    assert.ok(body.every((line) => !line.includes("\n") && !line.includes("\t")));
    const blocks = model.groups.flatMap((group) => group.blocks);
    assert.equal(blocks.length, 4, `expected four blocks at width ${width}`);
    assert.deepEqual(
      blocks.map((block) => block.displayLabel),
      ["#1", "#2", "#3", "#4"],
      `unexpected row numbering at width ${width}`,
    );
    assert.ok(
      blocks.every((block) => block.lines.every((line) => Array.from(line.text).length <= maxWidth)),
    );
    const rows = [];
    for (const line of body) {
      if (/^[✓!✗●○] /.test(line)) rows.push([line]);
      else if (line.startsWith("  ") && rows.length > 0) rows.at(-1).push(line);
    }
    assert.equal(rows.length, 4, `expected four wrapped rows at width ${width}`);
    if (width >= FULL_WRAP_MIN_WIDTH) {
      assert.deepEqual(
        rows.map((block) =>
          block
            .map((line) => line.slice(2))
            .join("")
            .replace(/\s+/g, ""),
        ),
        expected,
        `row content changed at width ${width}`,
      );
      assert.ok(blocks.every((block) => block.truncated === false));
      assert.ok(body.every((line) => !line.endsWith("…")));
      assert.equal(
        blocks[0].subject,
        `Portstamp: merged; main 34c42bc; ${longPath}; verifier PASS`,
      );
    } else {
      assert.ok(
        blocks.some((block) => block.truncated === true),
        `expected truncation below 36 at width ${width}`,
      );
      assert.ok(
        blocks.every((block) =>
          block.lines.some((line) => line.truncated === true && line.text.endsWith("…")),
        ),
        `expected ellipsis flag on abbreviated rows at width ${width}`,
      );
      assert.equal(
        blocks[0].subject,
        `Portstamp: merged; main 34c42bc; ${longPath}; verifier PASS`,
      );
    }
  }
});
