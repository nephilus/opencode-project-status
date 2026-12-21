import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  COMMAND_ID,
  COMPOSE_COMMAND_ID,
  COMPOSE_GROUP,
  COMPOSE_KEYBIND,
  COMPOSE_TITLE,
  KEYBIND,
  PANEL_NAME,
  PLUGIN_ID,
  createTuiPlugin,
  toggleProjectStatusPanel,
} from "../opencode/tui/plugin.js";
import { buildComposePrompt } from "../opencode/tui/compose.js";
import { fallbackRuntime } from "../opencode/tui/runtime.js";
import { contentWidth } from "../opencode/tui/status.js";
import { readBoard, writeBoard } from "../src/board.js";

const TEST_THEME = {
  hue: {
    accent: { 200: "#82b4fb" },
    interactive: { 200: "#82b4fb" },
    cyan: { 200: "#68d0dd" },
  },
  text: {
    base: "#e0e0e1",
    muted: "#9398a2",
    faint: "#666666",
    action: { primary: { base: "#e0e0e1", focused: "#82b4fb" } },
    feedback: {
      error: { base: "#e8828b" },
      warning: { base: "#f5a742" },
      success: { base: "#aad482" },
      info: { base: "#68d0dd" },
    },
  },
  background: { base: "#111111", raised: { base: "#1a1a1a", high: "#222222" } },
  border: { base: "#393f4a" },
};

const DIVIDER_40 = "─".repeat(40);
const DIVIDER_10 = "─".repeat(10);

function tempEnv() {
  const tmp = mkdtempSync(join(tmpdir(), "omp-project-status-tui-plugin-"));
  const env = {
    HOME: join(tmp, "home"),
    XDG_CONFIG_HOME: join(tmp, "config"),
    XDG_STATE_HOME: join(tmp, "state"),
    OMP_PROJECT_STATUS_BOARD: join(tmp, "board", "board.json"),
  };
  mkdirSync(env.HOME, { recursive: true });
  return { tmp, env };
}

function fakeTuiHost(initialRoute = { type: "home" }, options = {}) {
  const solid = fallbackRuntime.solid;
  const [route, setRoute] = solid.createSignal(initialRoute);
  const [panel, setPanel] = solid.createSignal(undefined);
  const [width, setWidth] = solid.createSignal(42);
  const slots = [];
  const layers = [];
  const toasts = [];
  const promptCalls = [];
  const selectCalls = [];
  const sessionPromptCalls = [];
  const generateCalls = [];
  const promptAnswers = Array.isArray(options.promptAnswers)
    ? [...options.promptAnswers]
    : [];
  const selectAnswers = Array.isArray(options.selectAnswers)
    ? [...options.selectAnswers]
    : [];
  const dialog = { clear() {} };
  if (options.prompt !== false) {
    dialog.prompt = async (args) => {
      promptCalls.push(args);
      const next = promptAnswers.shift();
      return typeof next === "function" ? next(args) : next;
    };
  }
  if (options.select !== false) {
    dialog.select = async (args) => {
      selectCalls.push(args);
      const optionList = Array.isArray(args?.options) ? args.options : [];
      for (const option of optionList) {
        assert.equal(
          typeof option?.title,
          "string",
          "dialog.select option must have a string title like the real host",
        );
        assert.ok(option.title.trim().length > 0, "dialog.select option title must not be empty");
      }
      const next = selectAnswers.shift();
      if (typeof next === "function") return next(args);
      if (next === undefined) return undefined;
      const wanted = String(next);
      const selected = optionList.find(
        (option) => String(option.value) === wanted || option.title === wanted,
      );
      return selected ? selected.value : wanted;
    };
  }
  const ctx = {
    options: {},
    theme: Object.prototype.hasOwnProperty.call(options, "theme") ? options.theme : TEST_THEME,
    ui: {
      slot(claim) {
        slots.push(claim);
        return () => {};
      },
      router: {
        current: route,
      },
      panel: {
        open(name) {
          const currentRoute = route();
          if (!currentRoute || currentRoute.type !== "session") return false;
          setPanel((previous) =>
            previous &&
            previous.name === name &&
            previous.sessionID === currentRoute.sessionID
              ? previous
              : { name, sessionID: currentRoute.sessionID },
          );
          return true;
        },
        close() {
          setPanel(undefined);
        },
        current() {
          const currentPanel = panel();
          return currentPanel
            ? { name: currentPanel.name, sessionID: currentPanel.sessionID }
            : undefined;
        },
      },
      toast: {
        show(options) {
          toasts.push(options);
        },
      },
      dialog,
    },
    client: {
      session: {
        async generate(args) {
          generateCalls.push(args);
          return { text: "ok" };
        },
        ...(options.sessionPrompt === false
          ? {}
          : {
              async prompt(args) {
                sessionPromptCalls.push(args);
                if (options.sessionPromptError) throw options.sessionPromptError;
                return options.sessionPromptResult ?? {};
              },
            }),
      },
    },
    keymap: {
      layer(factory) {
        layers.push(factory);
      },
    },
  };
  return {
    ctx,
    slots,
    layers,
    toasts,
    promptCalls,
    selectCalls,
    sessionPromptCalls,
    generateCalls,
    route,
    setRoute,
    panel,
    setPanel,
    width,
    setWidth,
  };
}

function flattenText(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join("");
  if (typeof node === "object") return flattenText(node.props?.children);
  return "";
}

function collectText(node, out = []) {
  if (node === null || node === undefined || typeof node === "boolean") return out;
  if (Array.isArray(node)) {
    for (const item of node) collectText(item, out);
    return out;
  }
  if (typeof node === "object" && typeof node.type === "string") {
    if (node.type === "text") {
      out.push(flattenText(node.props.children));
      return out;
    }
    collectText(node.props.children, out);
  }
  return out;
}

function collectNodes(node, out = []) {
  if (node === null || node === undefined || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) collectNodes(item, out);
    return out;
  }
  if (typeof node.type === "string") out.push(node);
  collectNodes(node.props?.children, out);
  return out;
}

function collectColors(node, out = []) {
  for (const item of collectNodes(node)) {
    if (typeof item.props?.fg === "string") out.push(item.props.fg);
    if (typeof item.props?.style?.fg === "string") out.push(item.props.style.fg);
  }
  return out;
}

function stripRowPrefix(lines) {
  return lines.map((line) => line.slice(2)).join(" ");
}

function panelSlot(host) {
  return host.slots.find((claim) => claim.append === "session.panel");
}

function appSlot(host) {
  return host.slots.find((claim) => claim.append === "app");
}

function composeCommand(host) {
  const layer = host.layers[0]();
  return layer.commands.find((item) => item.id === COMPOSE_COMMAND_ID);
}

function renderPanel(host, panelInput) {
  return panelSlot(host).render(panelInput);
}

function waitFor(predicate, timeoutMs = 2500) {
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
      setTimeout(tick, 15);
    };
    tick();
  });
}

function seedBoard(path, rows, nextId = rows.length + 1) {
  writeBoard(path, {
    version: 1,
    updatedAt: "2026-12-21T00:00:00.000Z",
    nextId,
    rows,
  });
}

test("TUI plugin registers real session.panel/app slots and keymap toggle, auto-opens on session routes", async () => {
  const { tmp, env } = tempEnv();
  try {
    const plugin = createTuiPlugin({ env, watch: false });
    assert.equal(plugin.id, PLUGIN_ID);
    assert.equal(PLUGIN_ID, "opencode-project-status");
    assert.equal(typeof plugin.setup, "function");

    const host = fakeTuiHost();
    await plugin.setup(host.ctx);

    assert.deepEqual(
      host.slots.map((claim) => claim.append).sort(),
      ["app", "session.panel"],
    );
    assert.equal(host.layers.length, 1);
    const layer = host.layers[0]();
    assert.equal(layer.mode, "global");
    assert.equal(layer.commands.length, 2);
    const command = layer.commands.find((item) => item.id === COMMAND_ID);
    assert.ok(command);
    assert.equal(command.title, "Toggle project status panel");
    assert.equal(command.group, "Project");
    assert.equal(command.bind, KEYBIND);
    assert.equal(command.palette, true);
    assert.equal(typeof command.run, "function");

    const compose = layer.commands.find((item) => item.id === COMPOSE_COMMAND_ID);
    assert.ok(compose);
    assert.equal(compose.title, COMPOSE_TITLE);
    assert.equal(compose.title, "Compose from project status");
    assert.equal(compose.group, COMPOSE_GROUP);
    assert.equal(compose.group, "Project");
    assert.equal(compose.bind, COMPOSE_KEYBIND);
    assert.notEqual(compose.bind, KEYBIND);
    assert.equal(compose.palette, true);
    assert.equal(typeof compose.run, "function");

    appSlot(host).render({});
    assert.equal(host.panel(), undefined);

    // Toggle on a non-session route is safe and explains itself.
    command.run();
    assert.equal(host.panel(), undefined);
    assert.match(host.toasts[0].message, /Open a session/);

    // Entering a session route auto-opens the session panel contribution.
    host.setRoute({ type: "session", sessionID: "ses-one" });
    assert.equal(host.panel().name, PANEL_NAME);
    assert.equal(host.panel().sessionID, "ses-one");

    // Toggle closes the current panel; it stays closed until the route changes or toggled again.
    command.run();
    assert.equal(host.panel(), undefined);
    command.run();
    assert.equal(host.panel().name, PANEL_NAME);
    assert.equal(host.panel().sessionID, "ses-one");

    // Moving to another session auto-opens the panel for that session.
    host.setRoute({ type: "session", sessionID: "ses-two" });
    assert.equal(host.panel().name, PANEL_NAME);
    assert.equal(host.panel().sessionID, "ses-two");

    // The exported helper matches the command behavior.
    toggleProjectStatusPanel(host.ctx);
    assert.equal(host.panel(), undefined);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI panel renders visible rows in board order with wrapping, blank blocks, and safe empty/malformed boards", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "alpha: pending", status: "pending" },
      { id: 2, subject: "beta: deleted", status: "deleted" },
      { id: 3, subject: "gamma: active\ncontinued", status: "active" },
      { id: 4, subject: "delta: archived", status: "archived" },
      { id: 5, subject: "epsilon: blocked", status: "blocked" },
    ]);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = fakeTuiHost({ type: "session", sessionID: "ses-one" });
    await plugin.setup(host.ctx);

    const panelInput = {
      name: PANEL_NAME,
      sessionID: "ses-one",
      get width() {
        return host.width();
      },
    };
    const root = renderPanel(host, panelInput);
    const wide = collectText(root);
    assert.deepEqual(wide, [
      "Project status · 3",
      DIVIDER_40,
      "",
      "! alpha: pending",
      "",
      "● gamma: active continued",
      "",
      "✗ epsilon: blocked",
    ]);
    assert.ok(wide.every((line) => !line.includes("\n") && !line.includes("\t")));
    assert.ok(wide.every((line) => line === line.trimEnd()));
    assert.equal(wide[0], "Project status · 3");
    assert.equal(wide[1], DIVIDER_40);
    assert.equal(wide[2], "");
    assert.notEqual(wide.at(-1), "");
    assert.ok(!wide.some((line, index) => line === "" && wide[index + 1] === ""));

    // Width changes are read reactively and re-wrap rows without truncating them.
    host.setWidth(12);
    const narrow = collectText(root);
    assert.deepEqual(narrow, [
      "Project s…",
      DIVIDER_10,
      "",
      "! alpha:",
      "  pending",
      "",
      "● gamma:",
      "  active",
      "  continue",
      "  d",
      "",
      "✗ epsilon:",
      "  blocked",
    ]);
    assert.ok(narrow.every((line) => Array.from(line).length <= contentWidth(12)));
    assert.ok(narrow.every((line) => line === line.trimEnd()));
    const narrowBlocks = narrow.slice(3).join("\n").split("\n\n");
    assert.equal(narrowBlocks.length, 3);
    assert.deepEqual(
      narrowBlocks.map((block) => stripRowPrefix(block.split("\n")).replace(/\s+/g, "")),
      ["alpha:pending", "gamma:activecontinued", "epsilon:blocked"],
    );
    const narrowBody = narrow.slice(3).filter((line) => line !== "");
    assert.ok(narrowBody.every((line) => !line.endsWith("…")));
    assert.ok(
      narrowBody.every(
        (line) =>
          line.startsWith("! ") ||
          line.startsWith("● ") ||
          line.startsWith("✗ ") ||
          line.startsWith("  "),
      ),
    );

    // Returning to a wide pane restores single-line rows in the same blocks.
    host.setWidth(42);
    assert.deepEqual(collectText(root), wide);

    // A non-matching panel name renders nothing (other plugins' panels coexist).
    const otherPanel = {
      name: "someone-else.panel",
      sessionID: "ses-one",
      width: 42,
    };
    assert.deepEqual(collectText(renderPanel(host, otherPanel)), []);

    // Missing board.
    rmSync(env.OMP_PROJECT_STATUS_BOARD, { force: true });
    const missingRoot = renderPanel(host, {
      name: PANEL_NAME,
      sessionID: "ses-one",
      width: 42,
    });
    assert.deepEqual(collectText(missingRoot), [
      "Project status · 0",
      DIVIDER_40,
      "",
      "No active rows.",
    ]);

    // Malformed board is safe and reports unavailable without throwing.
    writeFileSync(env.OMP_PROJECT_STATUS_BOARD, "{bad");
    const malformedRoot = renderPanel(host, {
      name: PANEL_NAME,
      sessionID: "ses-one",
      width: 42,
    });
    assert.deepEqual(collectText(malformedRoot), [
      "Project status · 0",
      DIVIDER_40,
      "",
      "Project status unavailable",
      "Board file is malformed.",
    ]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI panel wraps long subjects and unbreakable tokens into readable blocks across widths", async () => {
  const { tmp, env } = tempEnv();
  try {
    const subjects = [
      "Portstamp: idle; main 34c42bc; PR #16 merged; verifier PASS;",
      "Beta: pending follow-up",
      "token: 0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ tail",
    ];
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: subjects[0], status: "active" },
      { id: 2, subject: subjects[1], status: "pending" },
      { id: 3, subject: subjects[2], status: "blocked" },
    ]);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = fakeTuiHost({ type: "session", sessionID: "ses-wrap" });
    await plugin.setup(host.ctx);
    const panelInput = {
      name: PANEL_NAME,
      sessionID: "ses-wrap",
      get width() {
        return host.width();
      },
    };
    const root = renderPanel(host, panelInput);
    const wide = collectText(root);
    assert.deepEqual(wide, [
      "Project status · 3",
      DIVIDER_40,
      "",
      "✓ Portstamp: idle; main 34c42bc; PR #16",
      "  merged; verifier PASS;",
      "",
      "! Beta: pending follow-up",
      "",
      "✗ token:",
      "  0123456789abcdefghijklmnopqrstuvwxyzAB",
      "  CDEFGHIJKLMNOPQRSTUVWXYZ tail",
    ]);
    assert.ok(wide.every((line) => Array.from(line).length <= contentWidth(42)));
    assert.ok(wide.every((line) => line === line.trimEnd()));
    assert.equal(wide[0], "Project status · 3");
    assert.equal(wide[1], DIVIDER_40);
    assert.equal(wide[2], "");
    assert.equal(wide.at(-1), "  CDEFGHIJKLMNOPQRSTUVWXYZ tail");

    for (const width of [12, 3, 80]) {
      host.setWidth(width);
      const lines = collectText(root);
      const maxWidth = contentWidth(width);
      assert.ok(lines.every((line) => Array.from(line).length <= maxWidth));
      assert.ok(lines.every((line) => line === line.trimEnd()));
      assert.ok(lines.every((line) => !line.includes("\n") && !line.includes("\t")));
      assert.equal(lines[0].length > 0, true);
      assert.equal(lines[1], "─".repeat(maxWidth));
      assert.equal(lines[2], "");
      assert.notEqual(lines.at(-1), "");
      assert.ok(!lines.some((line, index) => line === "" && lines[index + 1] === ""));
      assert.ok(!lines.slice(3).some((line) => line.endsWith("…")));
      const blocks = lines.slice(3).join("\n").split("\n\n");
      assert.equal(blocks.length, 3, `expected three project blocks at width ${width}`);
      assert.deepEqual(
        blocks.map((block) => stripRowPrefix(block.split("\n")).replace(/\s+/g, "")),
        subjects.map((subject) => subject.replace(/\s+/g, "")),
      );
    }

    host.setWidth(12);
    const narrow = collectText(root);
    const narrowBlocks = narrow.slice(3).join("\n").split("\n\n");
    assert.ok(narrowBlocks[0].includes("\n"), "long subject did not wrap at narrow width");
    assert.equal(
      stripRowPrefix(narrowBlocks[0].split("\n")).replace(/\s+/g, ""),
      subjects[0].replace(/\s+/g, ""),
    );

    host.setWidth(80);
    const extraWide = collectText(root);
    assert.deepEqual(extraWide, [
      "Project status · 3",
      "─".repeat(78),
      "",
      `✓ ${subjects[0]}`,
      "",
      `! ${subjects[1]}`,
      "",
      `✗ ${subjects[2]}`,
    ]);

    host.setWidth(42);
    assert.deepEqual(collectText(root), wide);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI panel refreshes on board file changes and on session route/session changes", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "reactive: first state", status: "pending" },
    ]);

    // File-watch refresh keeps the mounted panel reactive.
    const watchedPlugin = createTuiPlugin({ env, pollIntervalMs: 25 });
    const watchedHost = fakeTuiHost({ type: "session", sessionID: "ses-one" });
    await watchedPlugin.setup(watchedHost.ctx);
    const watchedRoot = renderPanel(watchedHost, {
      name: PANEL_NAME,
      sessionID: "ses-one",
      width: 42,
    });
    assert.deepEqual(collectText(watchedRoot), [
      "Project status · 1",
      DIVIDER_40,
      "",
      "! reactive: first state",
    ]);

    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "reactive: second state", status: "active" },
      { id: 2, subject: "reactive: added row", status: "pending" },
      { id: 3, subject: "reactive: deleted row", status: "deleted" },
    ]);
    await waitFor(() => collectText(watchedRoot).includes("● reactive: second state"));
    assert.deepEqual(collectText(watchedRoot), [
      "Project status · 2",
      DIVIDER_40,
      "",
      "● reactive: second state",
      "",
      "! reactive: added row",
    ]);

    // With the file watcher disabled, changing the panel's sessionID still re-reads the board.
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "session: before", status: "pending" },
    ]);
    const sessionPlugin = createTuiPlugin({ env, watch: false });
    const sessionHost = fakeTuiHost({ type: "session", sessionID: "ses-one" });
    await sessionPlugin.setup(sessionHost.ctx);
    const [sessionID, setSessionID] = fallbackRuntime.solid.createSignal("ses-one");
    const sessionRoot = renderPanel(sessionHost, {
      name: PANEL_NAME,
      get sessionID() {
        return sessionID();
      },
      width: 42,
    });
    assert.deepEqual(collectText(sessionRoot), [
      "Project status · 1",
      DIVIDER_40,
      "",
      "! session: before",
    ]);

    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "session: after", status: "pending" },
    ]);
    setSessionID("ses-two");
    assert.deepEqual(collectText(sessionRoot), [
      "Project status · 1",
      DIVIDER_40,
      "",
      "! session: after",
    ]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI panel renders real JSX tree styling from host theme tokens for header, glyphs, names, details, and divider", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      {
        id: 1,
        subject: "Portstamp: idle; main 34c42bc; PR #16 merged; verifier PASS; CI green",
        status: "active",
      },
      { id: 2, subject: "pstack-setup: awaits approval", status: "pending" },
      { id: 3, subject: "Reminders: active", status: "active" },
      { id: 4, subject: "Dctlab: blockers parked", status: "pending" },
      { id: 5, subject: "Injection Sentinel: PASS/merged/green", status: "active" },
      { id: 6, subject: "Chief runtime: merged+live", status: "active" },
      { id: 7, subject: "plain: subject", status: "watching" },
    ]);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = fakeTuiHost({ type: "session", sessionID: "ses-style" });
    await plugin.setup(host.ctx);
    const root = renderPanel(host, {
      name: PANEL_NAME,
      sessionID: "ses-style",
      width: 42,
    });
    assert.equal(root.type, "box");
    assert.equal(root.props.flexDirection, "column");
    assert.equal(root.props.paddingLeft, 1);
    assert.equal(root.props.paddingRight, 1);

    const texts = collectNodes(root).filter((node) => node.type === "text");
    assert.equal(texts[0].props.fg, TEST_THEME.hue.accent[200]);
    assert.equal(texts[0].props.children.type, "b");
    assert.equal(texts[0].props.children.props.children, "Project status · 7");
    assert.equal(texts[1].props.fg, TEST_THEME.border.base);
    assert.equal(texts[1].props.children, DIVIDER_40);
    assert.deepEqual(collectText(texts[2]), [""]);

    const lines = collectText(root);
    assert.deepEqual(lines.slice(3).filter((line) => line !== ""), [
      "✓ Portstamp: idle; main 34c42bc; PR #16",
      "  merged; verifier PASS; CI green",
      "! pstack-setup: awaits approval",
      "● Reminders: active",
      "! Dctlab: blockers parked",
      "✓ Injection Sentinel: PASS/merged/green",
      "✓ Chief runtime: merged+live",
      "○ plain: subject",
    ]);

    const portstampLine = texts[3];
    const portstampChildren = portstampLine.props.children;
    assert.equal(portstampLine.type, "text");
    assert.equal(portstampChildren[0].type, "span");
    assert.equal(portstampChildren[0].props.style.fg, TEST_THEME.text.feedback.success.base);
    assert.equal(portstampChildren[0].props.children.type, "b");
    assert.equal(portstampChildren[0].props.children.props.children, "✓");
    assert.equal(portstampChildren[1], " ");
    assert.equal(portstampChildren[2].type, "span");
    assert.equal(portstampChildren[2].props.style.fg, TEST_THEME.text.base);
    assert.equal(portstampChildren[2].props.children.type, "b");
    assert.equal(portstampChildren[2].props.children.props.children, "Portstamp:");
    assert.equal(portstampChildren[3].type, "span");
    assert.equal(portstampChildren[3].props.style.fg, TEST_THEME.text.muted);
    assert.equal(portstampChildren[3].props.children, " idle; main 34c42bc; PR #16");

    const continuation = texts[4];
    assert.equal(continuation.props.children[0], "  ");
    assert.equal(continuation.props.children[1].props.style.fg, TEST_THEME.text.muted);
    assert.equal(continuation.props.children[1].props.children, "merged; verifier PASS; CI green");

    const bySubject = (prefix) => {
      const index = texts.findIndex((node) => collectText(node).join("").startsWith(prefix));
      assert.ok(index >= 0, `missing styled line ${prefix}`);
      return texts[index].props.children[0];
    };
    assert.equal(bySubject("! pstack-setup").props.style.fg, TEST_THEME.text.feedback.warning.base);
    assert.equal(bySubject("● Reminders").props.style.fg, TEST_THEME.hue.cyan[200]);
    assert.equal(bySubject("! Dctlab").props.style.fg, TEST_THEME.text.feedback.warning.base);
    assert.equal(bySubject("✓ Injection").props.style.fg, TEST_THEME.text.feedback.success.base);
    assert.equal(bySubject("✓ Chief").props.style.fg, TEST_THEME.text.feedback.success.base);
    assert.equal(bySubject("○ plain").props.style.fg, TEST_THEME.text.muted);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI panel falls back to readable unstyled host defaults when theme tokens are missing or partial", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "Portstamp: merged; verifier PASS", status: "active" },
      { id: 2, subject: "Dctlab: blockers parked", status: "pending" },
    ]);
    for (const theme of [undefined, {}, { text: { base: 42, muted: null }, hue: { accent: [] } }]) {
      const plugin = createTuiPlugin({ env, watch: false });
      const host = fakeTuiHost({ type: "session", sessionID: "ses-fallback" }, { theme });
      await plugin.setup(host.ctx);
      const root = renderPanel(host, {
        name: PANEL_NAME,
        sessionID: "ses-fallback",
        width: 42,
      });
      const lines = collectText(root);
      assert.equal(lines[0], "Project status · 2");
      assert.equal(lines[1], DIVIDER_40);
      assert.equal(lines[2], "");
      assert.equal(lines[3], "✓ Portstamp: merged; verifier PASS");
      assert.equal(lines[4], "");
      assert.equal(lines[5], "! Dctlab: blockers parked");
      assert.deepEqual(collectColors(root), []);
      const boldNodes = collectNodes(root).filter((node) => node.type === "b");
      assert.ok(boldNodes.length >= 3);
      assert.ok(boldNodes.some((node) => node.props.children === "Project status · 2"));
      assert.ok(boldNodes.some((node) => node.props.children === "Portstamp:"));
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI compose selects a row, prompts in its own dialog, sends row context plus input, and records metadata.lastDispatch", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      {
        id: 1,
        subject: "alpha: waiting",
        status: "pending",
        description: "alpha detail",
        owner: "owner-a",
        metadata: { source: "fixture", keep: "yes" },
      },
      {
        id: 2,
        subject: "beta: active work",
        status: "active",
        description: "beta detail",
      },
      { id: 3, subject: "gamma: archived", status: "archived" },
    ]);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = fakeTuiHost(
      { type: "session", sessionID: "ses-compose" },
      { selectAnswers: ["2"], promptAnswers: ["finish the beta port"] },
    );
    await plugin.setup(host.ctx);

    const result = await composeCommand(host).run();
    assert.equal(result.ok, true);
    assert.equal(host.selectCalls.length, 1);
    const select = host.selectCalls[0];
    assert.equal(select.title, "Project status: compose");
    assert.deepEqual(select.options.map((option) => option.value), ["1", "2"]);
    assert.deepEqual(
      select.options.map((option) => option.title),
      ["#1 alpha: waiting", "#2 beta: active work"],
    );
    assert.equal(host.promptCalls.length, 1);
    assert.equal(host.promptCalls[0].title, "beta: active work");
    assert.equal(
      host.promptCalls[0].placeholder,
      "What do you want to do with this project?",
    );
    const expectedText = buildComposePrompt(
      { subject: "beta: active work", status: "active", description: "beta detail" },
      "finish the beta port",
    );
    assert.equal(
      expectedText,
      "beta: active work\nStatus: active\nbeta detail\n\nfinish the beta port",
    );
    assert.deepEqual(host.sessionPromptCalls, [
      { sessionID: "ses-compose", text: expectedText, delivery: "queue" },
    ]);
    assert.equal(host.generateCalls.length, 0);

    const board = readBoard(env.OMP_PROJECT_STATUS_BOARD);
    const row = board.rows.find((item) => item.id === 2);
    assert.equal(row.subject, "beta: active work");
    assert.equal(row.status, "active");
    assert.equal(row.description, "beta detail");
    assert.equal(row.metadata.lastDispatch.sessionID, "ses-compose");
    assert.ok(!Number.isNaN(Date.parse(row.metadata.lastDispatch.at)));
    const untouched = board.rows.find((item) => item.id === 1);
    assert.equal(untouched.subject, "alpha: waiting");
    assert.equal(untouched.description, "alpha detail");
    assert.equal(untouched.owner, "owner-a");
    assert.deepEqual(untouched.metadata, { source: "fixture", keep: "yes" });
    assert.equal(board.rows.length, 3);
    assert.equal(host.toasts.at(-1).variant, "success");
    assert.match(host.toasts.at(-1).message, /#2/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI compose accepts a row id or subject prefix argument without opening the select dialog", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "alpha: waiting", status: "pending", description: "alpha detail" },
      { id: 2, subject: "beta: pending follow-up", status: "pending", description: "beta detail" },
    ]);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = fakeTuiHost(
      { type: "session", sessionID: "ses-arg" },
      { promptAnswers: ["do alpha", "do beta"] },
    );
    await plugin.setup(host.ctx);
    const compose = composeCommand(host);

    const first = await compose.run("#1");
    assert.equal(first.ok, true);
    assert.equal(first.rowId, 1);
    assert.equal(host.selectCalls.length, 0);
    assert.deepEqual(host.sessionPromptCalls[0], {
      sessionID: "ses-arg",
      text: "alpha: waiting\nStatus: pending\nalpha detail\n\ndo alpha",
      delivery: "queue",
    });

    const second = await compose.run("beta:");
    assert.equal(second.ok, true);
    assert.equal(second.rowId, 2);
    assert.equal(host.selectCalls.length, 0);
    assert.deepEqual(host.sessionPromptCalls[1], {
      sessionID: "ses-arg",
      text: "beta: pending follow-up\nStatus: pending\nbeta detail\n\ndo beta",
      delivery: "queue",
    });
    assert.equal(host.generateCalls.length, 0);

    const missing = await compose.run("no-such-row");
    assert.equal(missing.ok, false);
    assert.equal(missing.reason, "row-not-found");
    assert.equal(host.sessionPromptCalls.length, 2);
    assert.equal(host.generateCalls.length, 0);
    assert.equal(host.toasts.at(-1).variant, "warning");
    assert.match(host.toasts.at(-1).message, /no-such-row/);

    const board = readBoard(env.OMP_PROJECT_STATUS_BOARD);
    assert.equal(board.rows.find((item) => item.id === 1).metadata.lastDispatch.sessionID, "ses-arg");
    assert.equal(board.rows.find((item) => item.id === 2).metadata.lastDispatch.sessionID, "ses-arg");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI compose falls back to a validated row-id prompt when dialog.select is unavailable", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "alpha: waiting", status: "pending", description: "alpha detail" },
      { id: 2, subject: "beta: pending follow-up", status: "pending", description: "beta detail" },
    ]);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = fakeTuiHost(
      { type: "session", sessionID: "ses-fallback-prompt" },
      { select: false, promptAnswers: ["2", "typed input"] },
    );
    await plugin.setup(host.ctx);

    const result = await composeCommand(host).run();
    assert.equal(result.ok, true);
    assert.equal(result.rowId, 2);
    assert.equal(host.selectCalls.length, 0);
    assert.equal(host.promptCalls.length, 2);
    assert.equal(host.promptCalls[0].title, "Project row id");
    assert.match(host.promptCalls[0].placeholder, /#2 beta: pending follow-up/);
    assert.equal(host.promptCalls[1].title, "beta: pending follow-up");
    assert.equal(host.sessionPromptCalls.length, 1);
    assert.equal(host.sessionPromptCalls[0].delivery, "queue");
    assert.match(host.sessionPromptCalls[0].text, /beta detail\n\ntyped input$/);
    assert.equal(host.generateCalls.length, 0);

    const badHost = fakeTuiHost(
      { type: "session", sessionID: "ses-fallback-bad" },
      { select: false, promptAnswers: ["not-a-row"] },
    );
    await plugin.setup(badHost.ctx);
    const bad = await composeCommand(badHost).run();
    assert.equal(bad.ok, false);
    assert.equal(bad.reason, "row-not-found");
    assert.equal(badHost.promptCalls.length, 1);
    assert.equal(badHost.sessionPromptCalls.length, 0);
    assert.equal(badHost.generateCalls.length, 0);
    assert.equal(badHost.toasts.at(-1).variant, "warning");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI compose cancel or empty input toasts info and never sends", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "alpha: waiting", status: "pending", description: "alpha detail" },
    ]);
    const before = readFileSync(env.OMP_PROJECT_STATUS_BOARD, "utf8");
    for (const answer of [undefined, "   "]) {
      const plugin = createTuiPlugin({ env, watch: false });
      const host = fakeTuiHost(
        { type: "session", sessionID: "ses-cancel" },
        { selectAnswers: ["1"], promptAnswers: [answer] },
      );
      await plugin.setup(host.ctx);
      const result = await composeCommand(host).run();
      assert.equal(result.ok, false);
      assert.equal(host.sessionPromptCalls.length, 0);
      assert.equal(host.generateCalls.length, 0);
      assert.equal(host.toasts.at(-1).variant, "info");
      assert.equal(
        host.toasts.at(-1).message,
        answer === undefined ? "Compose cancelled." : "Nothing to send.",
      );
      assert.equal(readFileSync(env.OMP_PROJECT_STATUS_BOARD, "utf8"), before);
    }

    const selectCancelPlugin = createTuiPlugin({ env, watch: false });
    const selectCancelHost = fakeTuiHost(
      { type: "session", sessionID: "ses-cancel-select" },
      { selectAnswers: [undefined] },
    );
    await selectCancelPlugin.setup(selectCancelHost.ctx);
    const cancelled = await composeCommand(selectCancelHost).run();
    assert.equal(cancelled.ok, false);
    assert.equal(cancelled.reason, "cancelled");
    assert.equal(selectCancelHost.promptCalls.length, 0);
    assert.equal(selectCancelHost.sessionPromptCalls.length, 0);
    assert.equal(selectCancelHost.generateCalls.length, 0);
    assert.equal(selectCancelHost.toasts.at(-1).variant, "info");
    assert.equal(selectCancelHost.toasts.at(-1).message, "Compose cancelled.");
    assert.equal(readFileSync(env.OMP_PROJECT_STATUS_BOARD, "utf8"), before);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI compose warns with the unmatched select value instead of silently cancelling", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "alpha: waiting", status: "pending", description: "alpha detail" },
      { id: 2, subject: "beta: pending follow-up", status: "pending", description: "beta detail" },
    ]);
    const before = readFileSync(env.OMP_PROJECT_STATUS_BOARD, "utf8");
    const cases = [
      { answer: "99", pattern: /"99"/ },
      { answer: () => ({ value: undefined }), pattern: /undefined/ },
    ];
    for (const { answer, pattern } of cases) {
      const plugin = createTuiPlugin({ env, watch: false });
      const host = fakeTuiHost(
        { type: "session", sessionID: "ses-unmatched" },
        { selectAnswers: [answer] },
      );
      await plugin.setup(host.ctx);
      const result = await composeCommand(host).run();
      assert.equal(result.ok, false);
      assert.equal(result.reason, "row-not-found");
      assert.equal(host.selectCalls.length, 1);
      assert.equal(host.promptCalls.length, 0);
      assert.equal(host.sessionPromptCalls.length, 0);
      assert.equal(host.generateCalls.length, 0);
      assert.equal(host.toasts.at(-1).variant, "warning");
      assert.match(host.toasts.at(-1).message, /does not match any row/);
      assert.match(host.toasts.at(-1).message, pattern);
      assert.equal(readFileSync(env.OMP_PROJECT_STATUS_BOARD, "utf8"), before);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI compose errors when the host offers neither dialog.select nor dialog.prompt", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "alpha: waiting", status: "pending" },
    ]);
    const before = readFileSync(env.OMP_PROJECT_STATUS_BOARD, "utf8");
    const plugin = createTuiPlugin({ env, watch: false });
    const host = fakeTuiHost(
      { type: "session", sessionID: "ses-no-dialog" },
      { select: false, prompt: false },
    );
    await plugin.setup(host.ctx);
    const result = await composeCommand(host).run();
    assert.equal(result.ok, false);
    assert.equal(result.reason, "no-dialog");
    assert.equal(host.selectCalls.length, 0);
    assert.equal(host.promptCalls.length, 0);
    assert.equal(host.sessionPromptCalls.length, 0);
    assert.equal(host.generateCalls.length, 0);
    assert.equal(host.toasts.at(-1).variant, "error");
    assert.equal(readFileSync(env.OMP_PROJECT_STATUS_BOARD, "utf8"), before);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI compose on a non-session route toasts a warning and never sends", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "alpha: waiting", status: "pending" },
    ]);
    const before = readFileSync(env.OMP_PROJECT_STATUS_BOARD, "utf8");
    const plugin = createTuiPlugin({ env, watch: false });
    const host = fakeTuiHost({ type: "home" });
    await plugin.setup(host.ctx);
    const result = await composeCommand(host).run("1");
    assert.equal(result.ok, false);
    assert.equal(result.reason, "no-session");
    assert.equal(host.selectCalls.length, 0);
    assert.equal(host.promptCalls.length, 0);
    assert.equal(host.sessionPromptCalls.length, 0);
    assert.equal(host.generateCalls.length, 0);
    assert.equal(host.toasts.at(-1).variant, "warning");
    assert.match(host.toasts.at(-1).message, /Open a session/);
    assert.equal(readFileSync(env.OMP_PROJECT_STATUS_BOARD, "utf8"), before);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI compose session.prompt error toasts the error and leaves the board unchanged", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "alpha: waiting", status: "pending", description: "alpha detail" },
    ]);
    const before = readFileSync(env.OMP_PROJECT_STATUS_BOARD, "utf8");
    const plugin = createTuiPlugin({ env, watch: false });
    const host = fakeTuiHost(
      { type: "session", sessionID: "ses-send-error" },
      {
        selectAnswers: ["1"],
        promptAnswers: ["will fail"],
        sessionPromptError: new Error("provider unavailable"),
      },
    );
    await plugin.setup(host.ctx);
    const result = await composeCommand(host).run();
    assert.equal(result.ok, false);
    assert.equal(result.reason, "prompt-api-error");
    assert.equal(host.sessionPromptCalls.length, 1);
    assert.equal(host.sessionPromptCalls[0].sessionID, "ses-send-error");
    assert.equal(host.generateCalls.length, 0);
    assert.equal(host.toasts.at(-1).variant, "error");
    assert.match(host.toasts.at(-1).message, /provider unavailable/);
    assert.equal(readFileSync(env.OMP_PROJECT_STATUS_BOARD, "utf8"), before);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI compose errors when session.prompt is unavailable and never falls back to session.generate", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "alpha: waiting", status: "pending", description: "alpha detail" },
    ]);
    const before = readFileSync(env.OMP_PROJECT_STATUS_BOARD, "utf8");
    const plugin = createTuiPlugin({ env, watch: false });
    const host = fakeTuiHost(
      { type: "session", sessionID: "ses-no-prompt-api" },
      {
        selectAnswers: ["1"],
        promptAnswers: ["will not send"],
        sessionPrompt: false,
      },
    );
    await plugin.setup(host.ctx);
    const result = await composeCommand(host).run();
    assert.equal(result.ok, false);
    assert.equal(result.reason, "no-prompt-api");
    assert.equal(host.sessionPromptCalls.length, 0);
    assert.equal(host.generateCalls.length, 0);
    assert.equal(host.toasts.at(-1).variant, "error");
    assert.equal(host.toasts.at(-1).message, "The session prompt API is unavailable.");
    assert.equal(readFileSync(env.OMP_PROJECT_STATUS_BOARD, "utf8"), before);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI compose sends through session.prompt and never calls the one-shot session.generate API", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "alpha: waiting", status: "pending", description: "alpha detail" },
    ]);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = fakeTuiHost(
      { type: "session", sessionID: "ses-regression" },
      { selectAnswers: ["1"], promptAnswers: ["keep the session live"] },
    );
    await plugin.setup(host.ctx);
    const result = await composeCommand(host).run();
    assert.equal(result.ok, true);
    assert.deepEqual(host.sessionPromptCalls, [
      {
        sessionID: "ses-regression",
        text: "alpha: waiting\nStatus: pending\nalpha detail\n\nkeep the session live",
        delivery: "queue",
      },
    ]);
    assert.equal(host.generateCalls.length, 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
