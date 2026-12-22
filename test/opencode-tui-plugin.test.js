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
  PLUGIN_ID,
  SIDEBAR_SLOT,
  createTuiPlugin,
  toggleProjectStatusBoard,
  toggleProjectStatusPanel,
} from "../opencode/tui/plugin.js";
import { buildComposePrompt } from "../opencode/tui/compose.js";
import {
  SUGGEST_ACCEPT_COMMAND_ID,
  SUGGEST_ACCEPT_WORD_COMMAND_ID,
  SUGGEST_DISMISS_COMMAND_ID,
  buildSuggestionPrompt,
  parseCompletion,
} from "../opencode/tui/suggest.js";
import { fallbackRuntime } from "../opencode/tui/runtime.js";
import { DEFAULT_PANEL_WIDTH, contentWidth } from "../opencode/tui/status.js";
import { readBoard, writeBoard } from "../src/board.js";

// Minimal reactive tracking shared by the fake runtime and fake host layers.
// Real Solid effects only track signals they actually read; the host keymap
// layer factory runs inside createEffect (`hn`/`gH` in the host bundle), so a
// short-circuited signal read leaves the layer permanently disabled. Modeling
// that here makes the fake host catch that class of bug.
const REACTIVE_TRACKER = { current: null };

function createTrackedSignal(initial) {
  let value = initial;
  const subscribers = new Set();
  const get = () => {
    if (REACTIVE_TRACKER.current) REACTIVE_TRACKER.current.deps.add(subscribers);
    return value;
  };
  const set = (next) => {
    const nextValue = typeof next === "function" ? next(value) : next;
    if (Object.is(nextValue, value)) return;
    value = nextValue;
    for (const run of [...subscribers]) run();
  };
  return [get, set];
}

function createTrackedEffect(fn) {
  let deps = new Set();
  let disposed = false;
  const run = () => {
    if (disposed) return;
    for (const subscribers of deps) subscribers.delete(run);
    deps = new Set();
    const previous = REACTIVE_TRACKER.current;
    const record = { deps };
    REACTIVE_TRACKER.current = record;
    try {
      fn();
    } finally {
      REACTIVE_TRACKER.current = previous;
      for (const subscribers of record.deps) subscribers.add(run);
    }
  };
  run();
  return () => {
    disposed = true;
    for (const subscribers of deps) subscribers.delete(run);
    deps.clear();
  };
}

function createTrackedLayer(factory) {
  const record = { value: undefined };
  let dispose = () => {};
  dispose = createTrackedEffect(() => {
    record.value = factory();
  });
  return { get: () => record.value, dispose };
}

function strictShowAccessor(props) {
  return () => {
    const value = props.when;
    if (!value) throw new Error("Show accessor read after falsy");
    return value;
  };
}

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

function createFakeEditor() {
  return {
    plainText: "",
    x: 2,
    y: 8,
    width: 36,
    visualCursor: { visualCol: 0, visualRow: 0 },
    isDestroyed: false,
    cursorOffset: 0,
    setText(text) {
      this.plainText = String(text);
      this.cursorOffset = this.plainText.length;
      this.gotoBufferEnd();
    },
    gotoBufferEnd() {
      const lines = this.plainText.split("\n");
      const last = lines.at(-1) ?? "";
      this.visualCursor = { visualCol: last.length, visualRow: lines.length - 1 };
      this.cursorOffset = this.plainText.length;
    },
    getTextRange(start, end) {
      return this.plainText.slice(Math.max(0, start), Math.max(0, end));
    },
  };
}

// Host-accurate @opentui/solid runtime semantics used by the dialog/suggestion
// tests. In the real host bundle:
//   - createComponent(Show, props) returns Show's memo accessor (a function);
//     zero-arg children are returned as a function value, not invoked.
//   - insert(parent, dynamic) is a dynamic-child replacement for the parent's
//     whole child list. When the accessor resolves to undefined/null, host `j()`
//     clears every child of parent, including static insertNode siblings.
//   - insert(parent, accessorReturningString) updates a text node in place.
// Modeling these catches the live bug where hiding the ghost cleared the
// dialog's static header/textarea siblings.
function createHostAccurateRuntime(createNode) {
  const Show = Symbol("Show");
  const childrenOf = (parent) => {
    const value = parent.props.children;
    if (value === undefined) return [];
    return Array.isArray(value) ? value : [value];
  };
  const setChildren = (parent, list) => {
    parent.props.children =
      list.length === 0 ? undefined : list.length === 1 ? list[0] : list;
  };
  const materialize = (value) => {
    if (value && typeof value === "object") return value;
    return { type: "#text", props: { nodeValue: String(value) } };
  };
  const append = (parent, value) => {
    if (Array.isArray(value)) {
      for (const item of value) append(parent, item);
      return;
    }
    if (value === null || value === undefined || value === false) return;
    setChildren(parent, [...childrenOf(parent), materialize(value)]);
  };
  const remove = (parent, node) => {
    setChildren(
      parent,
      childrenOf(parent).filter((item) => item !== node),
    );
  };
  const clear = (parent) => setChildren(parent, []);
  const showMemo = (props) => () => {
    const when = props.when;
    if (when) {
      const children = props.children;
      if (typeof children === "function" && children.length > 0) {
        return children(() => {
          if (!props.when) throw new Error("Show accessor read after falsy");
          return props.when;
        });
      }
      return children;
    }
    return props.fallback;
  };
  return {
    Show,
    createSignal(initial) {
      return createTrackedSignal(initial);
    },
    createElement(type) {
      return createNode(type);
    },
    setProp(node, name, value) {
      node.props[name] = value;
      return value;
    },
    createTextNode(value) {
      return { type: "#text", props: { nodeValue: value } };
    },
    insertNode(parent, child) {
      append(parent, child);
    },
    insert(parent, child) {
      if (typeof child === "function") {
        parent.props.reactiveChildren = child;
        let previousValue;
        let currentNodes = [];
        createTrackedEffect(() => {
          let value = child();
          while (typeof value === "function") value = value();
          if (value === previousValue) return;
          const defined = value !== undefined && value !== null && value !== false;
          if (!defined) {
            // Host reconciler `j(parent, prev, undefined)` with no anchor clears
            // every child of parent, not just the dynamic one.
            if (
              previousValue !== undefined &&
              previousValue !== null &&
              previousValue !== false
            ) {
              clear(parent);
              currentNodes = [];
            }
            previousValue = value;
            return;
          }
          for (const node of currentNodes) remove(parent, node);
          currentNodes = [];
          const node = materialize(value);
          append(parent, node);
          currentNodes.push(node);
          previousValue = value;
        });
        return;
      }
      append(parent, child);
    },
    effect(fn) {
      return createTrackedEffect(fn);
    },
    createComponent(component, props) {
      if (component === Show) return showMemo(props);
      return typeof component === "function" ? component(props) : null;
    },
  };
}

function createFakeDialogRuntime() {
  const createNode = (type) => {
    if (type === "textarea") {
      const node = {
        type,
        props: {},
        plainText: "",
        x: 60,
        y: 12,
        width: 50,
        visualCursor: { visualCol: 0, visualRow: 0 },
        isDestroyed: false,
        focused: false,
        setText(text) {
          this.plainText = String(text);
          this.visualCursor = { visualCol: this.plainText.length, visualRow: 0 };
        },
        gotoLineEnd() {
          this.visualCursor = { visualCol: this.plainText.length, visualRow: 0 };
        },
        gotoBufferEnd() {
          this.gotoLineEnd();
        },
        focus() {
          this.focused = true;
        },
      };
      return node;
    }
    return { type, props: {} };
  };
  return createHostAccurateRuntime(createNode);
}

// Evaluates `show` nodes in the fake render tree the way Solid's Show would
// re-render after a signal changes. Tests call this after a ghost signal is set.
function materializeShows(node) {
  if (!node || typeof node !== "object") return;
  if (node.type === "show") {
    const when = node.props.when;
    if (when) {
      if (!node.child) node.child = node.props.children(strictShowAccessor(node.props));
      materializeShows(node.child);
    } else {
      node.child = null;
    }
    return;
  }
  const children = node.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) materializeShows(child);
  } else if (children) {
    materializeShows(children);
  }
}

function flattenNode(node, out = []) {
  if (!node) return out;
  if (Array.isArray(node)) {
    for (const item of node) flattenNode(item, out);
    return out;
  }
  if (node.type === "show") {
    if (node.child) flattenNode(node.child, out);
    return out;
  }
  if (node.props?.visible === false) return out;
  out.push(node);
  const children = node.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) flattenNode(child, out);
  } else if (children) {
    flattenNode(children, out);
  }
  return out;
}

function findNode(root, predicate) {
  materializeShows(root);
  return flattenNode(root).find(predicate);
}

function createFakeSuggestionRuntime() {
  return createHostAccurateRuntime((type) => ({ type, props: {} }));
}

function fakeTuiHost(initialRoute = { type: "home" }, options = {}) {
  const solid = fallbackRuntime.solid;
  const [route, setRoute] = solid.createSignal(initialRoute);
  const [panel, setPanel] = solid.createSignal(undefined);
  const [sidebarVisible, setSidebarVisible] = solid.createSignal(
    options.sidebarVisible ?? true,
  );
  const [width, setWidth] = solid.createSignal(42);
  const slots = [];
  const layers = [];
  const toasts = [];
  const promptCalls = [];
  const selectCalls = [];
  const sessionPromptCalls = [];
  const generateCalls = [];
  const experimentalGenerateCalls = [];
  const editor = createFakeEditor();
  const renderer = { currentFocusedEditor: undefined };
  let pendingPrompt = null;
  const promptAnswers = Array.isArray(options.promptAnswers)
    ? [...options.promptAnswers]
    : [];
  const selectAnswers = Array.isArray(options.selectAnswers)
    ? [...options.selectAnswers]
    : [];
  const dialogState = { shown: null, onClose: null, showCalls: 0, clearCalls: 0 };
  const dialog = {
    clear() {
      dialogState.clearCalls += 1;
      const onClose = dialogState.onClose;
      dialogState.onClose = null;
      if (onClose) onClose();
    },
  };
  if (options.dialogShow) {
    dialog.show = (callback, onClose) => {
      dialogState.showCalls += 1;
      dialogState.onClose = onClose ?? null;
      dialogState.shown = callback();
      if (options.onDialogShow) options.onDialogShow(dialogState);
    };
  }
  if (options.prompt !== false) {
    dialog.prompt = async (args) => {
      promptCalls.push(args);
      if (options.composeEditor) {
        editor.plainText = "";
        editor.gotoBufferEnd();
        renderer.currentFocusedEditor = editor;
        return new Promise((resolve, reject) => {
          pendingPrompt = { resolve, reject };
        });
      }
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
    options: options.contextOptions ?? {},
    theme: Object.prototype.hasOwnProperty.call(options, "theme") ? options.theme : TEST_THEME,
    renderer,
    ...(options.suggestionRuntime ? { suggestionRuntime: options.suggestionRuntime } : {}),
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
      model: {
        current() {
          if (options.sessionModel === null) return undefined;
          return (
            options.sessionModel ?? {
              providerID: "session-provider",
              modelID: "session-model",
            }
          );
        },
      },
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
      experimental: {
        generate: {
          async text(args, callOptions) {
            experimentalGenerateCalls.push({ args, options: callOptions });
            if (options.generateTextError) throw options.generateTextError;
            if (typeof options.generateText === "function") {
              return options.generateText(args, callOptions);
            }
            return options.generateTextResult ?? { text: "" };
          },
        },
      },
    },
    keymap: {
      layer(factory) {
        const layer = createTrackedLayer(factory);
        layers.push(layer.get);
        return layer.dispose;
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
    experimentalGenerateCalls,
    editor,
    renderer,
    route,
    setRoute,
    panel,
    setPanel,
    sidebarVisible,
    setSidebarVisible,
    toggleSidebar() {
      // Host session.sidebar.toggle (<leader>b): an open session panel is
      // closed and the sidebar restored; otherwise the sidebar toggles
      // between shown and hidden.
      if (panel()) {
        setPanel(undefined);
        setSidebarVisible(true);
        return;
      }
      setSidebarVisible((visible) => !visible);
    },
    width,
    setWidth,
    dialogState,
    typeEditor(text) {
      editor.plainText = text;
      editor.gotoBufferEnd();
    },
    injectFocusedText(text) {
      const focused = renderer.currentFocusedEditor;
      if (!focused) throw new Error("no focused editor to inject into");
      focused.plainText = `${focused.plainText ?? ""}${text}`;
      focused.gotoLineEnd?.();
      focused.props?.onContentChange?.();
    },
    confirmPrompt(value) {
      if (!pendingPrompt) throw new Error("no pending editor prompt");
      const resolve = pendingPrompt.resolve;
      pendingPrompt = null;
      renderer.currentFocusedEditor = undefined;
      resolve(value === undefined ? editor.plainText : value);
    },
    cancelPrompt() {
      if (!pendingPrompt) throw new Error("no pending editor prompt");
      const resolve = pendingPrompt.resolve;
      pendingPrompt = null;
      renderer.currentFocusedEditor = undefined;
      resolve(undefined);
    },
    rejectPrompt(error) {
      if (!pendingPrompt) throw new Error("no pending editor prompt");
      const reject = pendingPrompt.reject;
      pendingPrompt = null;
      renderer.currentFocusedEditor = undefined;
      reject(error);
    },
    pushHostDialog(children = "Moshi prompt") {
      // Another dialog (for example a Moshi prompt) arriving: the host shows
      // its dialog on top and closes/replaces the previous dialog, invoking
      // our dialog's onClose callback.
      const previousOnClose = dialogState.onClose;
      dialogState.onClose = null;
      dialogState.shown = { type: "box", props: { children } };
      if (previousOnClose) previousOnClose();
    },
    dispatchCommand(id, focusedEditor = renderer.currentFocusedEditor) {
      for (let index = layers.length - 1; index >= 0; index -= 1) {
        const layer = layers[index]();
        if (!layer?.enabled || !Array.isArray(layer.commands)) continue;
        const command = layer.commands.find((item) => item.id === id);
        if (!command) continue;
        if (typeof layer.target === "function" && layer.target() !== focusedEditor) continue;
        return { handled: Boolean(command.run?.()), layer, command };
      }
      return { handled: false };
    },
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

function sidebarSlot(host) {
  return host.slots.find((claim) => claim.append === SIDEBAR_SLOT);
}

function appSlot(host) {
  return host.slots.find((claim) => claim.append === "app");
}

function suggestionSlot(host) {
  const appSlots = host.slots.filter((claim) => claim.append === "app");
  return appSlots.length > 1 ? appSlots.at(-1) : undefined;
}

function ghostNode(host) {
  const slot = suggestionSlot(host);
  if (!slot) return null;
  let node = slot.render({});
  while (typeof node === "function") node = node();
  return node && node.props?.visible !== false ? node : null;
}

function suggestionLayer(host) {
  for (let index = host.layers.length - 1; index >= 0; index -= 1) {
    const layer = host.layers[index]();
    if (
      Array.isArray(layer?.commands) &&
      layer.commands.some((command) => command.id === SUGGEST_ACCEPT_COMMAND_ID)
    ) {
      return layer;
    }
  }
  return undefined;
}

function runSuggestionCommand(host, commandId) {
  const layer = suggestionLayer(host);
  if (!layer?.enabled) return { handled: false, layer };
  const command = layer.commands.find((item) => item.id === commandId);
  return { handled: Boolean(command?.run?.()), layer };
}

function composeCommand(host) {
  const layer = host.layers[0]();
  return layer.commands.find((item) => item.id === COMPOSE_COMMAND_ID);
}

function renderSidebar(host, sidebarInput) {
  assert.ok(host.sidebarVisible(), "host sidebar must be visible to render");
  return sidebarSlot(host).render(sidebarInput);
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

test("TUI plugin registers sidebar.content/app slots and keymap toggle, auto-shows on session routes, and host sidebar toggle restores the board", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "alpha: pending", status: "pending" },
    ]);
    const plugin = createTuiPlugin({ env, watch: false });
    assert.equal(plugin.id, PLUGIN_ID);
    assert.equal(PLUGIN_ID, "opencode-project-status");
    assert.equal(typeof plugin.setup, "function");

    const host = fakeTuiHost();
    await plugin.setup(host.ctx);

    assert.deepEqual(
      host.slots.map((claim) => claim.append).sort(),
      ["app", "sidebar.content"],
    );
    assert.equal(host.slots.some((claim) => claim.append === "session.panel"), false);
    assert.equal(host.layers.length, 1);
    const layer = host.layers[0]();
    assert.equal(layer.mode, "global");
    assert.equal(layer.commands.length, 2);
    const command = layer.commands.find((item) => item.id === COMMAND_ID);
    assert.ok(command);
    assert.equal(command.title, "Toggle project status board");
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
    assert.match(host.toasts[0].message, /Open a session/);

    // Entering a session route auto-shows the board in the default sidebar
    // content slot without opening a custom session.panel.
    host.setRoute({ type: "session", sessionID: "ses-one" });
    assert.equal(host.panel(), undefined);
    const sidebarInput = {
      get sessionID() {
        return host.route().sessionID;
      },
    };
    const autoShown = collectText(renderSidebar(host, sidebarInput));
    assert.equal(autoShown[0], "Project status · 1");
    assert.equal(autoShown[1], "");
    assert.equal(contentWidth(DEFAULT_PANEL_WIDTH), 26);
    assert.ok(autoShown.includes("Dev Tooling"));
    assert.ok(autoShown.includes("! #1 alpha"));
    assert.ok(autoShown.includes("  pending"));

    // <leader>d hides the project board, and pressing it again brings it back.
    command.run();
    assert.deepEqual(collectText(renderSidebar(host, sidebarInput)), []);
    assert.equal(host.sidebarVisible(), true);
    command.run();
    assert.deepEqual(collectText(renderSidebar(host, sidebarInput)), autoShown);

    // Host <leader>b hides the whole default sidebar and showing it again
    // restores the project board content.
    host.toggleSidebar();
    assert.equal(host.sidebarVisible(), false);
    host.toggleSidebar();
    assert.equal(host.sidebarVisible(), true);
    assert.deepEqual(collectText(renderSidebar(host, sidebarInput)), autoShown);

    // Moving to another session auto-shows the board again even after it was
    // toggled off on the previous route.
    command.run();
    assert.deepEqual(collectText(renderSidebar(host, sidebarInput)), []);
    host.setRoute({ type: "session", sessionID: "ses-two" });
    const nextRoute = collectText(renderSidebar(host, sidebarInput));
    assert.equal(nextRoute[0], "Project status · 1");
    assert.ok(nextRoute.includes("! #1 alpha"));
    assert.ok(nextRoute.includes("  pending"));

    // The exported helpers match the command behavior.
    assert.equal(toggleProjectStatusBoard(host.ctx), true);
    assert.deepEqual(collectText(renderSidebar(host, sidebarInput)), []);
    assert.equal(toggleProjectStatusPanel(host.ctx), true);
    assert.deepEqual(collectText(renderSidebar(host, sidebarInput)), nextRoute);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI panel renders visible rows in ordered categories with no per-row blank spacer and safe empty/malformed boards", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "alpha: pending", status: "pending" },
      { id: 2, subject: "beta: deleted", status: "deleted" },
      { id: 3, subject: "gamma: active\ncontinued", status: "active" },
      { id: 4, subject: "delta: archived", status: "archived" },
      { id: 5, subject: "epsilon: blocked", status: "blocked" },
      { id: 6, subject: "Reminders: active", status: "active" },
    ]);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = fakeTuiHost({ type: "session", sessionID: "ses-one" });
    await plugin.setup(host.ctx);

    const sidebarInput = {
      get sessionID() {
        return "ses-one";
      },
      get width() {
        return host.width();
      },
    };
    const root = renderSidebar(host, sidebarInput);
    const wide = collectText(root);
    assert.deepEqual(wide, [
      "Project status · 3",
      "",
      "Dev Tooling",
      "! #1 alpha",
      "  pending",
      "● #2 gamma",
      "  active continued",
      "✗ #3 epsilon",
      "  blocked",
    ]);
    assert.ok(wide.every((line) => !line.includes("\n") && !line.includes("\t")));
    assert.ok(wide.every((line) => line === line.trimEnd()));
    assert.equal(wide[0], "Project status · 3");
    assert.equal(wide[1], "");
    assert.ok(!wide.some((line) => /^─+$/.test(line)));
    assert.notEqual(wide.at(-1), "");
    assert.ok(!wide.some((line, index) => line === "" && wide[index + 1] === ""));
    assert.ok(!wide.some((line) => /Reminders|deleted|archived/.test(line)));

    // Width changes are read reactively; narrow panes re-wrap and cap with ellipsis.
    host.setWidth(12);
    const narrow = collectText(root);
    assert.deepEqual(narrow, [
      "Project s…",
      "",
      "Dev",
      "Tooling",
      "! #1 alpha",
      "  pending",
      "● #2 gamma",
      "  active …",
      "✗ #3",
      "  epsilon",
      "  blocked",
    ]);
    assert.ok(narrow.every((line) => Array.from(line).length <= contentWidth(12)));
    assert.ok(narrow.every((line) => line === line.trimEnd()));
    const narrowBody = narrow.slice(2);
    const rowStarts = narrowBody
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => /^[✓!✗●○] /.test(line));
    assert.equal(rowStarts.length, 3);
    assert.deepEqual(
      rowStarts.map(({ index }, position) => {
        const end = rowStarts[position + 1]?.index ?? narrowBody.length;
        return stripRowPrefix(narrowBody.slice(index, end)).replace(/\s+/g, "");
      }),
      ["#1alphapending", "#2gammaactive…", "#3epsilonblocked"],
    );
    assert.ok(!narrowBody.includes(""));
    assert.ok(narrowBody.includes("  active …"));
    const narrowHeadings = new Set(["Dev", "Tooling"]);
    assert.ok(
      narrowBody.every(
        (line) =>
          narrowHeadings.has(line) ||
          line.startsWith("! ") ||
          line.startsWith("● ") ||
          line.startsWith("✗ ") ||
          line.startsWith("  "),
      ),
    );

    // Returning to a wide pane restores single-line rows in the same blocks.
    host.setWidth(42);
    assert.deepEqual(collectText(root), wide);

    // No active session id renders nothing.
    assert.deepEqual(
      collectText(renderSidebar(host, { sessionID: "", width: 42 })),
      [],
    );

    // Missing board.
    rmSync(env.OMP_PROJECT_STATUS_BOARD, { force: true });
    const missingRoot = renderSidebar(host, {
      sessionID: "ses-one",
      width: 42,
    });
    assert.deepEqual(collectText(missingRoot), [
      "Project status · 0",
      "",
      "No active rows.",
    ]);

    // Malformed board is safe and reports unavailable without throwing.
    writeFileSync(env.OMP_PROJECT_STATUS_BOARD, "{bad");
    const malformedRoot = renderSidebar(host, {
      sessionID: "ses-one",
      width: 42,
    });
    assert.deepEqual(collectText(malformedRoot), [
      "Project status · 0",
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
    const sidebarInput = {
      get sessionID() {
        return "ses-wrap";
      },
      get width() {
        return host.width();
      },
    };
    const root = renderSidebar(host, sidebarInput);
    const wide = collectText(root);
    assert.deepEqual(wide, [
      "Project status · 3",
      "",
      "Apps",
      "✓ #1 Portstamp",
      "  idle; main 34c42bc; PR #16 merged;",
      "  verifier PASS;",
      "",
      "Dev Tooling",
      "! #2 Beta",
      "  pending follow-up",
      "✗ #3 token",
      "  0123456789abcdefghijklmnopqrstuvwxyzAB",
      "  CDEFGHIJKLMNOPQRSTUVWXYZ tail",
    ]);
    assert.ok(wide.every((line) => Array.from(line).length <= contentWidth(42)));
    assert.ok(wide.every((line) => line === line.trimEnd()));
    assert.equal(wide[0], "Project status · 3");
    assert.equal(wide[1], "");
    assert.equal(wide.at(-1), "  CDEFGHIJKLMNOPQRSTUVWXYZ tail");

    const subjectContent = (subject, id) =>
      `#${id}${subject.replace(/:/g, "").replace(/\s+/g, "")}`;
    for (const width of [12, 3, 20, 80]) {
      host.setWidth(width);
      const lines = collectText(root);
      const maxWidth = contentWidth(width);
      assert.ok(lines.every((line) => Array.from(line).length <= maxWidth));
      assert.ok(lines.every((line) => line === line.trimEnd()));
      assert.ok(lines.every((line) => !line.includes("\n") && !line.includes("\t")));
      assert.equal(lines[0].length > 0, true);
      assert.equal(lines[1], "");
      assert.ok(!lines.some((line) => /^─+$/.test(line)));
      assert.notEqual(lines.at(-1), "");
      assert.ok(!lines.some((line, index) => line === "" && lines[index + 1] === ""));
      const body = lines.slice(2);
      const rowBlocks = [];
      for (const line of body) {
        if (/^[✓!✗●○] /.test(line)) rowBlocks.push([line]);
        else if (line.startsWith("  ") && rowBlocks.length > 0) rowBlocks.at(-1).push(line);
      }
      assert.equal(rowBlocks.length, 3, `expected three project rows at width ${width}`);
      if (width >= 36) {
        assert.ok(!lines.slice(2).some((line) => line.endsWith("…")));
        assert.deepEqual(
          rowBlocks.map((block) => stripRowPrefix(block).replace(/\s+/g, "")),
          subjects.map((subject, index) => subjectContent(subject, index + 1)),
        );
      } else {
        assert.ok(lines.slice(2).some((line) => line.endsWith("…")));
        assert.ok(
          rowBlocks.every((block) => block.length >= 2 && block.at(-1).endsWith("…")),
          `expected truncated rows with ellipsis at width ${width}`,
        );
        assert.ok(
          rowBlocks.every((block) => /^[✓!✗●○] #\d/.test(block[0])),
        );
      }
      assert.equal(
        body.filter((line) => line === "").length,
        1,
        `expected only the category group separator blank at width ${width}`,
      );
    }

    host.setWidth(12);
    const narrow = collectText(root);
    const narrowBody = narrow.slice(2);
    const narrowRowStarts = narrowBody
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => /^[✓!✗●○] /.test(line));
    const firstStart = narrowRowStarts[0].index;
    let firstEnd = firstStart + 1;
    while (firstEnd < narrowBody.length && narrowBody[firstEnd].startsWith("  ")) {
      firstEnd += 1;
    }
    const narrowFirstRow = narrowBody.slice(firstStart, firstEnd);
    assert.ok(narrowFirstRow.length > 2, "long subject did not wrap at narrow width");
    assert.deepEqual(narrowFirstRow, ["✓ #1", "  Portsta…", "  idle; …"]);
    assert.ok(narrowFirstRow.at(-1).endsWith("…"));

    // Live sidebar pane width (28 -> 26 usable) renders clean truncated rows.
    host.setWidth(28);
    const live = collectText(root);
    assert.equal(live[1], "");
    assert.ok(!live.some((line) => /^─+$/.test(line)));
    assert.ok(live.every((line) => Array.from(line).length <= contentWidth(28)));
    assert.ok(live.includes("✓ #1 Portstamp"));
    assert.ok(live.slice(2).some((line) => line.endsWith("…")));
    assert.ok(live.every((line) => !line.includes("\n") && !line.includes("\t")));

    host.setWidth(80);
    const extraWide = collectText(root);
    assert.deepEqual(extraWide, [
      "Project status · 3",
      "",
      "Apps",
      "✓ #1 Portstamp",
      "  idle; main 34c42bc; PR #16 merged; verifier PASS;",
      "",
      "Dev Tooling",
      "! #2 Beta",
      "  pending follow-up",
      "✗ #3 token",
      `  ${subjects[2].split(": ")[1]}`,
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
    const watchedRoot = renderSidebar(watchedHost, {
      sessionID: "ses-one",
      width: 42,
    });
    assert.deepEqual(collectText(watchedRoot), [
      "Project status · 1",
      "",
      "Dev Tooling",
      "! #1 reactive",
      "  first state",
    ]);

    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "reactive: second state", status: "active" },
      { id: 2, subject: "reactive: added row", status: "pending" },
      { id: 3, subject: "reactive: deleted row", status: "deleted" },
    ]);
    await waitFor(() => collectText(watchedRoot).includes("● #1 reactive"));
    assert.deepEqual(collectText(watchedRoot), [
      "Project status · 2",
      "",
      "Dev Tooling",
      "● #1 reactive",
      "  second state",
      "! #2 reactive",
      "  added row",
    ]);

    // With the file watcher disabled, changing the panel's sessionID still re-reads the board.
    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "session: before", status: "pending" },
    ]);
    const sessionPlugin = createTuiPlugin({ env, watch: false });
    const sessionHost = fakeTuiHost({ type: "session", sessionID: "ses-one" });
    await sessionPlugin.setup(sessionHost.ctx);
    const [sessionID, setSessionID] = fallbackRuntime.solid.createSignal("ses-one");
    const sessionRoot = renderSidebar(sessionHost, {
      get sessionID() {
        return sessionID();
      },
      width: 42,
    });
    assert.deepEqual(collectText(sessionRoot), [
      "Project status · 1",
      "",
      "Dev Tooling",
      "! #1 session",
      "  before",
    ]);

    seedBoard(env.OMP_PROJECT_STATUS_BOARD, [
      { id: 1, subject: "session: after", status: "pending" },
    ]);
    setSessionID("ses-two");
    assert.deepEqual(collectText(sessionRoot), [
      "Project status · 1",
      "",
      "Dev Tooling",
      "! #1 session",
      "  after",
    ]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("TUI panel renders real JSX tree styling from host theme tokens for header, categories, glyphs, names, and muted details", async () => {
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
      { id: 8, subject: "goalie: running", status: "active" },
      { id: 9, subject: "build: failing tests", status: "active" },
    ]);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = fakeTuiHost({ type: "session", sessionID: "ses-style" });
    await plugin.setup(host.ctx);
    const root = renderSidebar(host, {
      sessionID: "ses-style",
      width: 42,
    });
    assert.equal(root.type, "box");
    assert.equal(root.props.flexDirection, "column");
    assert.equal(root.props.paddingLeft, 1);
    assert.equal(root.props.paddingRight, 1);

    const texts = collectNodes(root).filter((node) => node.type === "text");
    for (const textNode of texts) {
      assert.equal(
        textNode.props.wrapMode,
        "none",
        "emitted sidebar text lines must disable host re-wrapping",
      );
    }
    assert.equal(texts[0].props.fg, TEST_THEME.text.base);
    assert.equal(texts[0].props.children.type, "b");
    assert.equal(texts[0].props.children.props.children, "Project status · 7");
    assert.deepEqual(collectText(texts[1]), [""]);

    const lines = collectText(root);
    assert.deepEqual(lines, [
      "Project status · 7",
      "",
      "Apps",
      "✓ #1 Portstamp",
      "  idle; main 34c42bc; PR #16 merged;",
      "  verifier PASS; CI green",
      "● #2 goalie",
      "  running",
      "",
      "Homelab",
      "! #3 Dctlab",
      "  blockers parked",
      "",
      "Dev Tooling",
      "! #4 pstack-setup",
      "  awaits approval",
      "✓ #5 Injection Sentinel",
      "  PASS/merged/green",
      "○ #6 plain",
      "  subject",
      "✗ #7 build",
      "  failing tests",
    ]);
    assert.ok(!lines.some((line) => /Reminders|Chief runtime/.test(line)));

    assert.ok(!lines.some((line) => /^─+$/.test(line)), "panel must not render a divider line");
    const appsHeading = texts.find((node) => collectText(node).join("") === "Apps");
    assert.equal(appsHeading.props.fg, TEST_THEME.text.base);
    assert.equal(appsHeading.props.children.type, "b");
    assert.equal(appsHeading.props.children.props.children, "Apps");
    for (const heading of ["Homelab", "Dev Tooling"]) {
      const headingNode = texts.find((node) => collectText(node).join("") === heading);
      assert.ok(headingNode, `missing category heading ${heading}`);
      assert.equal(headingNode.props.fg, TEST_THEME.text.base);
      assert.equal(headingNode.props.children.type, "b");
      assert.equal(headingNode.props.children.props.children, heading);
    }

    const lineNode = (text) => {
      const node = texts.find((item) => collectText(item).join("") === text);
      assert.ok(node, `missing styled line ${text}`);
      return node;
    };
    const portstampLine = lineNode("✓ #1 Portstamp");
    const portstampChildren = portstampLine.props.children;
    assert.equal(portstampChildren[0].type, "span");
    assert.equal(portstampChildren[0].props.style.fg, TEST_THEME.text.feedback.success.base);
    assert.equal(portstampChildren[0].props.children, "✓");
    assert.equal(portstampChildren[1], " ");
    assert.equal(portstampChildren[2].type, "span");
    assert.equal(portstampChildren[2].props.style.fg, TEST_THEME.text.base);
    assert.equal(portstampChildren[2].props.children, "#1 Portstamp");

    // Only the panel header and category headings are bold; item lines are plain.
    const boldNodes = collectNodes(root).filter(
      (node) => node.type === "b" || node.type === "strong",
    );
    assert.equal(boldNodes.length, 4);
    assert.ok(boldNodes.some((node) => node.props.children === "Project status · 7"));
    for (const heading of ["Apps", "Homelab", "Dev Tooling"]) {
      assert.ok(boldNodes.some((node) => node.props.children === heading));
    }
    const headingTexts = new Set(["Apps", "Homelab", "Dev Tooling"]);
    for (const node of texts) {
      const text = collectText(node).join("");
      if (text === "Project status · 7" || headingTexts.has(text)) continue;
      assert.equal(
        collectNodes(node).some((child) => child.type === "b" || child.type === "strong"),
        false,
        `row line should not contain bold: ${JSON.stringify(text)}`,
      );
    }

    const detail = lineNode("  idle; main 34c42bc; PR #16 merged;");
    assert.equal(detail.props.children[0], "  ");
    assert.equal(detail.props.children[1].props.style.fg, TEST_THEME.text.muted);
    assert.equal(detail.props.children[1].props.children, "idle; main 34c42bc; PR #16 merged;");
    const continuation = lineNode("  verifier PASS; CI green");
    assert.equal(continuation.props.children[0], "  ");
    assert.equal(continuation.props.children[1].props.style.fg, TEST_THEME.text.muted);
    assert.equal(continuation.props.children[1].props.children, "verifier PASS; CI green");

    const glyphFg = (text) => {
      const node = lineNode(text);
      return node.props.children[0].props.style.fg;
    };
    assert.equal(glyphFg("! #4 pstack-setup"), TEST_THEME.text.feedback.warning.base);
    assert.equal(glyphFg("● #2 goalie"), TEST_THEME.hue.cyan[200]);
    assert.equal(glyphFg("✓ #5 Injection Sentinel"), TEST_THEME.text.feedback.success.base);
    assert.equal(glyphFg("✗ #7 build"), TEST_THEME.text.feedback.error.base);
    assert.equal(glyphFg("○ #6 plain"), TEST_THEME.text.muted);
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
      const root = renderSidebar(host, {
        sessionID: "ses-fallback",
        width: 42,
      });
      const lines = collectText(root);
      assert.deepEqual(lines, [
        "Project status · 2",
        "",
        "Apps",
        "✓ #1 Portstamp",
        "  merged; verifier PASS",
        "",
        "Homelab",
        "! #2 Dctlab",
        "  blockers parked",
      ]);
      assert.deepEqual(collectColors(root), []);
      const boldNodes = collectNodes(root).filter((node) => node.type === "b");
      assert.equal(boldNodes.length, 3);
      assert.ok(boldNodes.some((node) => node.props.children === "Project status · 2"));
      assert.ok(boldNodes.some((node) => node.props.children === "Apps"));
      assert.ok(boldNodes.some((node) => node.props.children === "Homelab"));
      assert.ok(!boldNodes.some((node) => /#[0-9]/.test(String(node.props.children))));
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

function suggestionHost(overrides = {}) {
  return fakeTuiHost(
    { type: "session", sessionID: "ses-suggest" },
    {
      composeEditor: true,
      selectAnswers: ["1"],
      suggestionRuntime: createFakeSuggestionRuntime(),
      contextOptions: { autocompleteDelay: 10 },
      sessionModel: { providerID: "prov-x", modelID: "model-y", variant: "high" },
      ...overrides,
    },
  );
}

function seedSuggestBoard(path) {
  seedBoard(path, [
    {
      id: 1,
      subject: "alpha: waiting",
      status: "pending",
      description: "alpha detail",
    },
  ]);
}

test("compose suggestions parse completions with prefix, quotes, joining space, and bounds", () => {
  assert.equal(parseCompletion("get it", "get it done"), " done");
  assert.equal(parseCompletion("get it", "done"), " done");
  assert.equal(parseCompletion("get it", '"get it now"'), " now");
  assert.equal(parseCompletion("get it", "`get it later`"), " later");
  assert.equal(parseCompletion("switch to pin", "switch to pino"), "o");
  assert.equal(parseCompletion("get it", "get it"), "");
  assert.equal(parseCompletion("get it now", "get it"), "");
  assert.equal(parseCompletion("get it", "get it done\nmore text"), " done");
  assert.equal(parseCompletion("get it", `get it ${"x".repeat(241)}`), "");
  assert.equal(parseCompletion("get it", "get it get it"), "");
  assert.equal(parseCompletion("get it", "NONE"), "");
  assert.match(buildSuggestionPrompt({ subject: "alpha: waiting", status: "pending" }, "get it"), /get it/);
});

test("compose suggestions request the session model with row context, show ghost text at the cursor, and Tab accepts into the dialog", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = suggestionHost({ generateTextResult: { text: "get it done" } });
    await plugin.setup(host.ctx);

    const run = composeCommand(host).run();
    await waitFor(() => host.promptCalls.length === 1 && suggestionSlot(host));
    host.typeEditor("get it");
    await waitFor(() => host.experimentalGenerateCalls.length === 1);
    const call = host.experimentalGenerateCalls[0];
    assert.equal(host.generateCalls.length, 0);
    assert.deepEqual(call.args.model, {
      providerID: "prov-x",
      id: "model-y",
      variant: "high",
    });
    assert.match(call.args.prompt, /alpha: waiting/);
    assert.match(call.args.prompt, /Status: pending/);
    assert.match(call.args.prompt, /alpha detail/);
    assert.match(call.args.prompt, /get it/);
    assert.ok(call.options.signal instanceof AbortSignal);

    await waitFor(() => ghostNode(host));
    const node = ghostNode(host);
    assert.equal(node.type, "box");
    assert.equal(node.props.position, "absolute");
    assert.equal(node.props.height, 1);
    assert.equal(node.props.zIndex, 1000);
    assert.equal(node.props.left, host.editor.x + 6);
    assert.equal(node.props.top, host.editor.y);
    const textNode = node.props.children;
    assert.equal(textNode.type, "text");
    assert.equal(textNode.props.wrapMode, "none");
    assert.equal(textNode.props.fg, TEST_THEME.text.muted);
    assert.equal(textNode.props.children.props.nodeValue, " done");

    const layer = suggestionLayer(host);
    assert.equal(layer.mode, "modal");
    assert.equal(layer.priority, 10);
    assert.equal(layer.enabled, true);
    assert.deepEqual(
      layer.commands.map((command) => command.bind),
      ["tab", "alt+right,alt+f,ctrl+right", "escape"],
    );
    const accepted = runSuggestionCommand(host, SUGGEST_ACCEPT_COMMAND_ID);
    assert.equal(accepted.handled, true);
    assert.equal(host.editor.plainText, "get it done");
    assert.equal(host.editor.visualCursor.visualCol, "get it done".length);
    assert.equal(ghostNode(host), null);
    assert.equal(suggestionLayer(host).enabled, false);

    host.confirmPrompt();
    const result = await run;
    assert.equal(result.ok, true);
    assert.equal(host.sessionPromptCalls.length, 1);
    assert.match(host.sessionPromptCalls[0].text, /\n\nget it done$/);
    assert.equal(host.sessionPromptCalls[0].delivery, "queue");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("compose suggestions accept one word then re-render the remainder, and Esc dismisses without cancelling the dialog", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = suggestionHost({ generateTextResult: { text: "get it done now" } });
    await plugin.setup(host.ctx);

    const run = composeCommand(host).run();
    await waitFor(() => host.promptCalls.length === 1 && suggestionSlot(host));
    host.typeEditor("get it");
    await waitFor(() => ghostNode(host));
    assert.equal(ghostNode(host).props.children.props.children.props.nodeValue, " done now");
    assert.equal(suggestionLayer(host).enabled, true);

    const acceptedWord = runSuggestionCommand(host, SUGGEST_ACCEPT_WORD_COMMAND_ID);
    assert.equal(acceptedWord.handled, true);
    assert.equal(host.editor.plainText, "get it done ");
    assert.equal(ghostNode(host).props.children.props.children.props.nodeValue, "now");
    assert.equal(ghostNode(host).props.left, host.editor.x + "get it done ".length);
    assert.equal(suggestionLayer(host).enabled, true);

    const dismissed = runSuggestionCommand(host, SUGGEST_DISMISS_COMMAND_ID);
    assert.equal(dismissed.handled, true);
    assert.equal(ghostNode(host), null);
    assert.equal(suggestionLayer(host).enabled, false);
    assert.equal(host.promptCalls.length, 1);

    host.confirmPrompt();
    const result = await run;
    assert.equal(result.ok, true);
    assert.match(host.sessionPromptCalls[0].text, /\n\nget it done$/);
    assert.equal(host.toasts.at(-1).variant, "success");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("compose suggestions with no visible suggestion disable the modal layer so Esc still cancels the dialog", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = suggestionHost();
    await plugin.setup(host.ctx);
    const run = composeCommand(host).run();
    await waitFor(() => host.promptCalls.length === 1 && suggestionLayer(host));
    assert.equal(suggestionLayer(host).enabled, false);
    const escaped = runSuggestionCommand(host, SUGGEST_DISMISS_COMMAND_ID);
    assert.equal(escaped.handled, false);
    host.cancelPrompt();
    const result = await run;
    assert.equal(result.ok, false);
    assert.equal(result.reason, "cancelled");
    assert.equal(host.sessionPromptCalls.length, 0);
    assert.equal(host.toasts.at(-1).variant, "info");
    assert.equal(host.toasts.at(-1).message, "Compose cancelled.");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("compose suggestions drop a stale reply after the draft changes", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const pending = [];
    const host = suggestionHost({
      generateText(args, callOptions) {
        return new Promise((resolve, reject) => {
          pending.push({ args, callOptions, resolve, reject });
        });
      },
    });
    await plugin.setup(host.ctx);
    const run = composeCommand(host).run();
    await waitFor(() => host.promptCalls.length === 1 && suggestionSlot(host));
    host.typeEditor("first draft");
    await waitFor(() => pending.length === 1);
    host.typeEditor("second draft");
    await waitFor(() => pending.length === 2);
    assert.equal(pending[0].callOptions.signal.aborted, true);
    pending[0].resolve({ text: "first draft extended" });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(ghostNode(host), null);
    assert.equal(suggestionLayer(host).enabled, false);

    pending[1].resolve({ text: "second draft continued" });
    await waitFor(() => ghostNode(host));
    assert.equal(ghostNode(host).props.children.props.children.props.nodeValue, " continued");
    host.cancelPrompt();
    const result = await run;
    assert.equal(result.reason, "cancelled");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("compose suggestions ignore whitespace-only and short drafts, and skip silently without a session model", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = suggestionHost({ generateTextResult: { text: "" } });
    await plugin.setup(host.ctx);
    const run = composeCommand(host).run();
    await waitFor(() => host.promptCalls.length === 1 && suggestionSlot(host));
    host.typeEditor("   ");
    await new Promise((resolve) => setTimeout(resolve, 140));
    host.typeEditor("ab");
    await new Promise((resolve) => setTimeout(resolve, 140));
    assert.equal(host.experimentalGenerateCalls.length, 0);
    assert.equal(ghostNode(host), null);
    host.cancelPrompt();
    await run;

    const noModelPlugin = createTuiPlugin({ env, watch: false });
    const noModelHost = suggestionHost({ sessionModel: null });
    await noModelPlugin.setup(noModelHost.ctx);
    const noModelRun = composeCommand(noModelHost).run();
    await waitFor(
      () => noModelHost.promptCalls.length === 1 && suggestionSlot(noModelHost),
    );
    noModelHost.typeEditor("do the thing");
    await new Promise((resolve) => setTimeout(resolve, 140));
    assert.equal(noModelHost.experimentalGenerateCalls.length, 0);
    assert.equal(ghostNode(noModelHost), null);
    noModelHost.cancelPrompt();
    await noModelRun;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("compose suggestions stay silent on generate errors and compose still sends", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = suggestionHost({ generateTextError: new Error("provider down") });
    await plugin.setup(host.ctx);
    const run = composeCommand(host).run();
    await waitFor(() => host.promptCalls.length === 1 && suggestionSlot(host));
    host.typeEditor("please fix it");
    await waitFor(() => host.experimentalGenerateCalls.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(ghostNode(host), null);
    assert.equal(suggestionLayer(host).enabled, false);
    assert.equal(host.toasts.length, 0);
    host.confirmPrompt();
    const result = await run;
    assert.equal(result.ok, true);
    assert.match(host.sessionPromptCalls[0].text, /\n\nplease fix it$/);
    assert.equal(host.toasts.at(-1).variant, "success");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("compose suggestions stop on dialog error, and lazy slot/layer registration is reused across composes", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = suggestionHost({
      selectAnswers: ["1", "1"],
      generateTextResult: { text: "draft text continued" },
    });
    await plugin.setup(host.ctx);
    const firstRun = composeCommand(host).run();
    await waitFor(() => host.promptCalls.length === 1 && suggestionSlot(host));
    host.typeEditor("draft text");
    await waitFor(() => ghostNode(host));
    assert.equal(host.experimentalGenerateCalls.length, 1);
    host.rejectPrompt(new Error("dialog broke"));
    const failed = await firstRun;
    assert.equal(failed.ok, false);
    assert.equal(failed.reason, "prompt-error");
    assert.equal(host.toasts.at(-1).variant, "error");
    assert.match(host.toasts.at(-1).message, /dialog broke/);
    assert.equal(ghostNode(host), null);
    host.typeEditor("another draft");
    await new Promise((resolve) => setTimeout(resolve, 140));
    assert.equal(host.experimentalGenerateCalls.length, 1);
    assert.equal(suggestionLayer(host).enabled, false);

    const appSlotsAfterFirst = host.slots.filter((claim) => claim.append === "app").length;
    const layersAfterFirst = host.layers.length;
    const secondRun = composeCommand(host).run();
    await waitFor(() => host.promptCalls.length === 2);
    host.typeEditor("a new draft");
    await waitFor(() => host.experimentalGenerateCalls.length === 2);
    assert.equal(host.slots.filter((claim) => claim.append === "app").length, appSlotsAfterFirst);
    assert.equal(host.layers.length, layersAfterFirst);
    host.cancelPrompt();
    const second = await secondRun;
    assert.equal(second.reason, "cancelled");
    host.typeEditor("after dialog close");
    await new Promise((resolve) => setTimeout(resolve, 140));
    assert.equal(host.experimentalGenerateCalls.length, 2);
    assert.equal(ghostNode(host), null);
    assert.equal(suggestionLayer(host).enabled, false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Custom compose dialog (ghost overlay inside the dialog portal tree)
// ---------------------------------------------------------------------------

function dialogSuggestionHost(overrides = {}) {
  const runtime = createFakeDialogRuntime();
  const host = fakeTuiHost(
    { type: "session", sessionID: "ses-dialog-suggest" },
    {
      dialogShow: true,
      prompt: false,
      selectAnswers: ["1"],
      suggestionRuntime: runtime,
      contextOptions: { autocompleteDelay: 10 },
      sessionModel: { providerID: "prov-x", modelID: "model-y", variant: "high" },
      ...overrides,
    },
  );
  host.dialogRuntime = runtime;
  return host;
}

function dialogControls(host) {
  const shown = host.dialogState.shown;
  assert.ok(shown, "dialog.show must have rendered an element");
  materializeShows(shown);
  const root = shown.type === "show" ? shown.child : shown;
  assert.ok(root, "the dialog show node must render its dialog element");
  const textarea = findNode(root, (node) => node.type === "textarea");
  assert.ok(textarea, "dialog must contain a textarea");
  return { root, textarea };
}

function dialogLayerCommand(host, commandId) {
  for (let index = host.layers.length - 1; index >= 0; index -= 1) {
    const layer = host.layers[index]();
    if (!layer || !Array.isArray(layer.commands)) continue;
    const command = layer.commands.find((item) => item.id === commandId);
    if (command) return { layer, command };
  }
  return undefined;
}

function dialogEscapeLayer(host) {
  for (let index = host.layers.length - 1; index >= 0; index -= 1) {
    const layer = host.layers[index]();
    if (!layer || !Array.isArray(layer.commands)) continue;
    const command = layer.commands.find((item) => item.bind === "escape");
    if (command) return { layer, command };
  }
  return undefined;
}

function typeDialogOwner(textarea, text) {
  for (const char of String(text)) {
    textarea.props.onKeyDown?.({
      name: char === " " ? "space" : char,
      sequence: char,
    });
    textarea.plainText = `${textarea.plainText}${char}`;
    textarea.gotoLineEnd?.();
    textarea.props.onContentChange?.();
  }
}

function pressDialogEnter(textarea) {
  const event = {
    name: "enter",
    preventDefaultCalls: 0,
    stopPropagationCalls: 0,
    preventDefault() {
      this.preventDefaultCalls += 1;
    },
    stopPropagation() {
      this.stopPropagationCalls += 1;
    },
  };
  const handled = textarea.props.onKeyDown?.(event) === true;
  return { handled, event };
}

test("compose custom dialog renders the suggestion ghost relative to the dialog root and submit sends", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = dialogSuggestionHost({ generateTextResult: { text: "get it done" } });
    await plugin.setup(host.ctx);

    const run = composeCommand(host).run();
    await waitFor(() => host.dialogState.showCalls === 1 && host.dialogState.shown);

    assert.equal(host.promptCalls.length, 0, "custom dialog replaces dialog.prompt");
    const { root, textarea } = dialogControls(host);
    assert.equal(root.type, "box");
    assert.equal(root.props.flexDirection, "column");
    assert.equal(textarea.props.height, 1);
    assert.equal(textarea.props.wrapMode, "none");
    assert.equal(textarea.props.placeholder, "What do you want to do with this project?");

    // Lay out the dialog root and textarea, then point the focused editor at the
    // dialog textarea (like the host's renderer would once the dialog opens).
    root.x = 20;
    root.y = 5;
    textarea.x = 60;
    textarea.y = 12;
    textarea.width = 50;
    host.renderer.currentFocusedEditor = textarea;

    textarea.plainText = "get it";
    textarea.gotoLineEnd();
    await waitFor(() => host.experimentalGenerateCalls.length === 1);
    const call = host.experimentalGenerateCalls[0];
    assert.deepEqual(call.args.model, { providerID: "prov-x", id: "model-y", variant: "high" });
    assert.match(call.args.prompt, /alpha: waiting/);
    assert.match(call.args.prompt, /get it/);

    // The ghost box lives in the dialog tree, positioned relative to the dialog
    // root: screen cursor cell (60 + 6, 12) minus root origin (20, 5).
    await waitFor(() =>
      Boolean(
        findNode(
          dialogControls(host).root,
          (node) => node.type === "box" && node.props.position === "absolute",
        ),
      ),
    );
    const ghostBox = findNode(
      dialogControls(host).root,
      (node) => node.type === "box" && node.props.position === "absolute",
    );
    assert.equal(ghostBox.props.height, 1);
    assert.equal(ghostBox.props.left, 46);
    assert.equal(ghostBox.props.top, 7);
    const ghostText = findNode(ghostBox, (node) => node.type === "text");
    assert.equal(ghostText.props.reactiveChildren?.(), " done");
    assert.equal(ghostText.props.wrapMode, "none");
    assert.equal(ghostText.props.fg, TEST_THEME.text.muted);

    // Tab accepts the ghost text into the dialog textarea (suggestion layer).
    const accept = runSuggestionCommand(host, SUGGEST_ACCEPT_COMMAND_ID);
    assert.equal(accept.handled, true);
    assert.equal(textarea.plainText, "get it done");

    // No host-reserved submit command layer; Enter is handled by the textarea's
    // own onKeyDown handler and sends the prompt.
    assert.equal(
      dialogLayerCommand(host, "dialog.prompt.submit"),
      undefined,
      "custom dialog must not register the host dialog.prompt.submit command id",
    );
    // Shift+Enter is not a submit.
    assert.notEqual(
      textarea.props.onKeyDown({ name: "enter", shift: true }),
      true,
    );
    assert.equal(host.sessionPromptCalls.length, 0);
    assert.equal(host.dialogState.showCalls, 1);
    const enterEvent = {
      name: "enter",
      preventDefaultCalls: 0,
      stopPropagationCalls: 0,
      preventDefault() {
        this.preventDefaultCalls += 1;
      },
      stopPropagation() {
        this.stopPropagationCalls += 1;
      },
    };
    assert.equal(textarea.props.onKeyDown(enterEvent), true);
    assert.equal(enterEvent.preventDefaultCalls, 1);
    assert.equal(enterEvent.stopPropagationCalls, 1);
    const result = await run;
    assert.equal(result.ok, true);
    assert.equal(host.sessionPromptCalls.length, 1);
    assert.match(host.sessionPromptCalls[0].text, /\n\nget it done$/);
    assert.equal(host.sessionPromptCalls[0].delivery, "queue");
    assert.equal(host.dialogState.clearCalls, 1);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("compose custom dialog cannot be hijacked by host dialog.prompt.submit or a pushed Moshi dialog", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = dialogSuggestionHost({ generateTextResult: { text: "" } });
    await plugin.setup(host.ctx);

    const run = composeCommand(host).run();
    await waitFor(() => host.dialogState.showCalls === 1 && host.dialogState.shown);
    const { textarea } = dialogControls(host);
    host.renderer.currentFocusedEditor = textarea;
    textarea.plainText = "half typed";
    textarea.gotoLineEnd();

    // The plugin registers no host dialog.prompt.submit command (in any layer),
    // so a host prompt/Moshi dialog firing that id cannot finish compose.
    for (const getLayer of host.layers) {
      const layer = getLayer();
      for (const command of layer?.commands ?? []) {
        assert.notEqual(
          command.id,
          "dialog.prompt.submit",
          "compose must not register the host dialog.prompt.submit command id",
        );
      }
    }
    const hostSubmit = host.dispatchCommand("dialog.prompt.submit", textarea);
    assert.equal(hostSubmit.handled, false);
    assert.equal(host.sessionPromptCalls.length, 0);
    assert.equal(host.dialogState.showCalls, 1);
    assert.equal(host.dialogState.clearCalls, 0);

    // A Moshi prompt arriving pushes another host dialog and invokes our
    // dialog's onClose. That must interrupt without sending the partial draft,
    // without calling dialog.clear() (which would wipe the Moshi dialog), and
    // without losing the typed text.
    host.pushHostDialog("Moshi permission prompt");
    const result = await run;
    assert.equal(result.ok, false);
    assert.equal(result.reason, "interrupted");
    assert.equal(result.draft, "half typed");
    assert.equal(host.sessionPromptCalls.length, 0);
    assert.equal(host.dialogState.clearCalls, 0);
    assert.deepEqual(
      host.dialogState.shown,
      { type: "box", props: { children: "Moshi permission prompt" } },
    );
    assert.equal(textarea.plainText, "half typed");
    assert.match(host.toasts.at(-1).message, /interrupted/i);
    assert.equal(dialogEscapeLayer(host).layer.enabled, false);
    assert.equal(dialogLayerCommand(host, "dialog.prompt.submit"), undefined);

    // After the host replaced our dialog with its own, the old compose
    // textarea handlers are inert: late injected text and Enter neither send,
    // toast, clear, nor close the dialog the host now shows on top.
    const toastCountAfterInterrupt = host.toasts.length;
    const clearCountAfterInterrupt = host.dialogState.clearCalls;
    const latePromptCalls = host.sessionPromptCalls.length;
    host.injectFocusedText(" late Moshi text");
    const lateEnter = pressDialogEnter(textarea);
    assert.equal(lateEnter.handled, true);
    assert.equal(host.sessionPromptCalls.length, latePromptCalls);
    assert.equal(host.toasts.length, toastCountAfterInterrupt);
    assert.equal(host.dialogState.clearCalls, clearCountAfterInterrupt);
    assert.deepEqual(
      host.dialogState.shown,
      { type: "box", props: { children: "Moshi permission prompt" } },
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("compose custom dialog strips a Moshi content burst, keeps the draft, and delivers the incoming message in a separate dialog after close", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = dialogSuggestionHost({ generateTextResult: { text: "" } });
    await plugin.setup(host.ctx);

    const run = composeCommand(host).run();
    await waitFor(() => host.dialogState.showCalls === 1 && host.dialogState.shown);
    const { textarea } = dialogControls(host);
    host.renderer.currentFocusedEditor = textarea;

    typeDialogOwner(textarea, "hello");
    assert.equal(textarea.plainText, "hello");

    // Moshi burst arrives as a content change with no keystroke behind it.
    host.injectFocusedText(" Moshi prompt text");
    assert.equal(
      textarea.plainText,
      "hello",
      "injected content change must be stripped back to the owner draft",
    );
    assert.equal(host.sessionPromptCalls.length, 0);
    assert.equal(host.dialogState.clearCalls, 0);
    assert.equal(host.toasts.at(-1)?.variant, "info");
    assert.match(host.toasts.at(-1)?.message ?? "", /Incoming message while composing/);
    assert.match(host.toasts.at(-1)?.message ?? "", /press Enter again/);
    assert.match(host.toasts.at(-1)?.message ?? "", /will open when this dialog closes/);

    const firstEnter = pressDialogEnter(textarea);
    assert.equal(firstEnter.handled, true);
    assert.equal(firstEnter.event.preventDefaultCalls, 1);
    assert.equal(firstEnter.event.stopPropagationCalls, 1);
    assert.equal(host.sessionPromptCalls.length, 0);
    assert.equal(host.dialogState.clearCalls, 0);
    assert.ok(host.dialogState.shown, "compose dialog must stay open after blocking");
    assert.equal(textarea.plainText, "hello");
    assert.match(host.toasts.at(-1)?.message ?? "", /Incoming message while composing/);

    const secondEnter = pressDialogEnter(textarea);
    assert.equal(secondEnter.handled, true);
    // Compose sends the owner's draft, then a separate dialog opens for the
    // captured Moshi message after the compose dialog has fully closed.
    await waitFor(
      () =>
        host.dialogState.showCalls === 2 &&
        host.dialogState.shown &&
        host.sessionPromptCalls.length === 1,
    );
    assert.match(host.sessionPromptCalls[0].text, /\n\nhello$/);
    assert.doesNotMatch(host.sessionPromptCalls[0].text, /Moshi/);
    assert.equal(host.sessionPromptCalls[0].delivery, "queue");

    const incoming = dialogControls(host);
    assert.equal(host.dialogState.showCalls, 2);
    assert.ok(
      findNode(
        incoming.root,
        (node) =>
          node.type === "text" &&
          node.props?.children?.props?.nodeValue === "Incoming message",
      ),
      "incoming dialog must be titled Incoming message",
    );
    assert.equal(incoming.textarea.plainText, "Moshi prompt text");
    host.renderer.currentFocusedEditor = incoming.textarea;
    await waitFor(() => incoming.textarea.focused === true);
    assert.equal(incoming.textarea.visualCursor?.visualCol, "Moshi prompt text".length);
    assert.equal(
      host.experimentalGenerateCalls.length,
      0,
      "incoming message dialog must not start compose suggestions",
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(
      host.experimentalGenerateCalls.length,
      0,
      "incoming message dialog must not request suggestions",
    );
    assert.equal(
      findNode(
        incoming.root,
        (node) => node.type === "box" && node.props.position === "absolute",
      ),
      undefined,
      "incoming message dialog must not attach a suggestion ghost",
    );

    const sendIncoming = pressDialogEnter(incoming.textarea);
    assert.equal(sendIncoming.handled, true);
    const result = await run;
    assert.equal(result.ok, true);
    assert.deepEqual(result.incoming, { sent: true, text: "Moshi prompt text" });
    assert.deepEqual(result.incomingMessages, [{ sent: true, text: "Moshi prompt text" }]);
    assert.equal(host.sessionPromptCalls.length, 2);
    assert.equal(host.sessionPromptCalls[1].text, "Moshi prompt text");
    assert.equal(host.sessionPromptCalls[1].sessionID, "ses-dialog-suggest");
    assert.equal(host.sessionPromptCalls[1].delivery, "queue");
    assert.equal(host.experimentalGenerateCalls.length, 0);
    assert.equal(host.generateCalls.length, 0);
    assert.equal(host.dialogState.clearCalls, 2);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("compose custom dialog blocks bracketed paste, keeps the draft, and sends it on the next Enter", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = dialogSuggestionHost({ generateTextResult: { text: "" } });
    await plugin.setup(host.ctx);

    const run = composeCommand(host).run();
    await waitFor(() => host.dialogState.showCalls === 1 && host.dialogState.shown);
    const { textarea } = dialogControls(host);
    host.renderer.currentFocusedEditor = textarea;
    typeDialogOwner(textarea, "hello");

    const pasteEvent = {
      preventDefaultCalls: 0,
      stopPropagationCalls: 0,
      preventDefault() {
        this.preventDefaultCalls += 1;
      },
      stopPropagation() {
        this.stopPropagationCalls += 1;
      },
    };
    assert.equal(textarea.props.onPaste?.(pasteEvent), true);
    assert.equal(pasteEvent.preventDefaultCalls, 1);
    assert.equal(pasteEvent.stopPropagationCalls, 1);
    assert.equal(textarea.plainText, "hello");

    const blocked = pressDialogEnter(textarea);
    assert.equal(blocked.handled, true);
    assert.equal(host.sessionPromptCalls.length, 0);
    assert.match(host.toasts.at(-1)?.message ?? "", /press Enter again/);

    const send = pressDialogEnter(textarea);
    assert.equal(send.handled, true);
    const result = await run;
    assert.equal(result.ok, true);
    assert.equal(host.sessionPromptCalls.length, 1);
    assert.match(host.sessionPromptCalls[0].text, /\n\nhello$/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("compose custom dialog blocks a rapid keydown content burst that mimics gateway typing and restores the pre-burst draft", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = dialogSuggestionHost({ generateTextResult: { text: "" } });
    await plugin.setup(host.ctx);

    const run = composeCommand(host).run();
    await waitFor(() => host.dialogState.showCalls === 1 && host.dialogState.shown);
    const { textarea } = dialogControls(host);
    host.renderer.currentFocusedEditor = textarea;

    typeDialogOwner(textarea, "hi");
    // A human pause separates the owner's draft from the gateway burst.
    await new Promise((resolve) => setTimeout(resolve, 300));
    typeDialogOwner(textarea, "a rapid gateway prompt typed key by key");
    assert.equal(textarea.plainText, "hia rapid gateway prompt typed key by key");

    const blocked = pressDialogEnter(textarea);
    assert.equal(blocked.handled, true);
    assert.equal(host.sessionPromptCalls.length, 0);
    assert.equal(host.dialogState.clearCalls, 0);
    assert.equal(textarea.plainText, "hi");
    assert.match(host.toasts.at(-1)?.message ?? "", /Incoming message while composing/);

    pressDialogEnter(textarea);
    await waitFor(() => host.dialogState.showCalls === 2 && host.dialogState.shown);
    assert.equal(host.sessionPromptCalls.length, 1);
    assert.match(host.sessionPromptCalls[0].text, /\n\nhi$/);
    assert.doesNotMatch(host.sessionPromptCalls[0].text, /gateway/);
    const incoming = dialogControls(host);
    assert.equal(incoming.textarea.plainText, "a rapid gateway prompt typed key by key");
    pressDialogEnter(incoming.textarea);
    const result = await run;
    assert.equal(result.ok, true);
    assert.deepEqual(result.incoming, {
      sent: true,
      text: "a rapid gateway prompt typed key by key",
    });
    assert.equal(host.sessionPromptCalls.length, 2);
    assert.equal(host.sessionPromptCalls[1].text, "a rapid gateway prompt typed key by key");
    assert.equal(host.dialogState.clearCalls, 2);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("incoming message dialog Escape cancels the message without sending, even after compose was cancelled", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = dialogSuggestionHost({ generateTextResult: { text: "" } });
    await plugin.setup(host.ctx);

    const run = composeCommand(host).run();
    await waitFor(() => host.dialogState.showCalls === 1 && host.dialogState.shown);
    const { textarea } = dialogControls(host);
    host.renderer.currentFocusedEditor = textarea;
    typeDialogOwner(textarea, "unsent draft");
    host.injectFocusedText(" Moshi cancel-check message");
    assert.equal(textarea.plainText, "unsent draft");

    // Esc cancels compose. The captured incoming message is still presented
    // after the compose dialog closes, and Esc on it cancels with no send.
    const composeEscape = dialogEscapeLayer(host);
    assert.equal(composeEscape.layer.target?.(), textarea);
    composeEscape.command.run();
    await waitFor(() => host.dialogState.showCalls === 2 && host.dialogState.shown);
    const incoming = dialogControls(host);
    assert.equal(incoming.textarea.plainText, "Moshi cancel-check message");
    host.renderer.currentFocusedEditor = incoming.textarea;
    await waitFor(() => incoming.textarea.focused === true);
    const incomingEscape = dialogEscapeLayer(host);
    assert.equal(incomingEscape.layer.target?.(), incoming.textarea);
    incomingEscape.command.run();

    const result = await run;
    assert.equal(result.ok, false);
    assert.equal(result.reason, "cancelled");
    assert.deepEqual(result.incoming, { sent: false, text: "Moshi cancel-check message" });
    assert.equal(host.sessionPromptCalls.length, 0);
    assert.equal(host.dialogState.clearCalls, 2);
    assert.equal(dialogEscapeLayer(host).layer.enabled, false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("two Moshi bursts during compose queue as separate incoming dialogs and immediate repeats dedupe", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = dialogSuggestionHost({ generateTextResult: { text: "" } });
    await plugin.setup(host.ctx);

    const run = composeCommand(host).run();
    await waitFor(() => host.dialogState.showCalls === 1 && host.dialogState.shown);
    const { textarea } = dialogControls(host);
    host.renderer.currentFocusedEditor = textarea;
    typeDialogOwner(textarea, "hello");
    host.injectFocusedText(" Moshi first queued message");
    host.injectFocusedText(" Moshi first queued message");
    host.injectFocusedText(" Moshi second queued message");
    assert.equal(textarea.plainText, "hello");

    const blocked = pressDialogEnter(textarea);
    assert.equal(blocked.handled, true);
    assert.equal(host.sessionPromptCalls.length, 0);
    pressDialogEnter(textarea);
    await waitFor(() => host.dialogState.showCalls === 2 && host.dialogState.shown);

    const first = dialogControls(host);
    assert.equal(first.textarea.plainText, "Moshi first queued message");
    host.renderer.currentFocusedEditor = first.textarea;
    await waitFor(() => first.textarea.focused === true);
    pressDialogEnter(first.textarea);
    await waitFor(() => host.dialogState.showCalls === 3 && host.dialogState.shown);
    assert.equal(host.sessionPromptCalls.length, 2);
    assert.equal(host.sessionPromptCalls[1].text, "Moshi first queued message");

    const second = dialogControls(host);
    assert.equal(second.textarea.plainText, "Moshi second queued message");
    host.renderer.currentFocusedEditor = second.textarea;
    await waitFor(() => second.textarea.focused === true);
    pressDialogEnter(second.textarea);
    const result = await run;

    assert.equal(result.ok, true);
    assert.deepEqual(result.incomingMessages, [
      { sent: true, text: "Moshi first queued message" },
      { sent: true, text: "Moshi second queued message" },
    ]);
    assert.equal(host.sessionPromptCalls.length, 3);
    assert.match(host.sessionPromptCalls[0].text, /\n\nhello$/);
    assert.equal(host.sessionPromptCalls[1].text, "Moshi first queued message");
    assert.equal(host.sessionPromptCalls[2].text, "Moshi second queued message");
    assert.equal(host.experimentalGenerateCalls.length, 0);
    assert.equal(host.dialogState.clearCalls, 3);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("a burst during the incoming message dialog is queued for the next dialog and cannot alter the current textarea", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = dialogSuggestionHost({ generateTextResult: { text: "" } });
    await plugin.setup(host.ctx);

    const run = composeCommand(host).run();
    await waitFor(() => host.dialogState.showCalls === 1 && host.dialogState.shown);
    const { textarea } = dialogControls(host);
    host.renderer.currentFocusedEditor = textarea;
    typeDialogOwner(textarea, "hello");
    host.injectFocusedText(" Moshi outer message");
    pressDialogEnter(textarea);
    pressDialogEnter(textarea);
    await waitFor(() => host.dialogState.showCalls === 2 && host.dialogState.shown);

    const outer = dialogControls(host);
    assert.equal(outer.textarea.plainText, "Moshi outer message");
    host.renderer.currentFocusedEditor = outer.textarea;
    await waitFor(() => outer.textarea.focused === true);
    const experimentalBefore = host.experimentalGenerateCalls.length;
    host.injectFocusedText(" Moshi follow-up during incoming");
    assert.equal(
      outer.textarea.plainText,
      "Moshi outer message",
      "burst during the message dialog must restore the current message text",
    );
    assert.equal(host.sessionPromptCalls.length, 1);
    const blocked = pressDialogEnter(outer.textarea);
    assert.equal(blocked.handled, true);
    assert.equal(host.sessionPromptCalls.length, 1);
    assert.equal(host.dialogState.showCalls, 2);
    assert.match(host.toasts.at(-1)?.message ?? "", /Incoming message while composing/);

    pressDialogEnter(outer.textarea);
    await waitFor(() => host.dialogState.showCalls === 3 && host.dialogState.shown);
    assert.equal(host.sessionPromptCalls.length, 2);
    assert.equal(host.sessionPromptCalls[1].text, "Moshi outer message");
    const followUp = dialogControls(host);
    assert.equal(followUp.textarea.plainText, "Moshi follow-up during incoming");
    host.renderer.currentFocusedEditor = followUp.textarea;
    await waitFor(() => followUp.textarea.focused === true);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(
      host.experimentalGenerateCalls.length,
      experimentalBefore,
      "message dialogs must not request compose suggestions",
    );
    pressDialogEnter(followUp.textarea);

    const result = await run;
    assert.equal(result.ok, true);
    assert.deepEqual(result.incomingMessages, [
      { sent: true, text: "Moshi outer message" },
      { sent: true, text: "Moshi follow-up during incoming" },
    ]);
    assert.equal(host.sessionPromptCalls.length, 3);
    assert.match(host.sessionPromptCalls[0].text, /\n\nhello$/);
    assert.equal(host.sessionPromptCalls[1].text, "Moshi outer message");
    assert.equal(host.sessionPromptCalls[2].text, "Moshi follow-up during incoming");
    assert.equal(host.experimentalGenerateCalls.length, experimentalBefore);
    assert.equal(host.dialogState.clearCalls, 3);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("compose custom dialog escape cancels without sending and dismisses only the suggestion when visible", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = dialogSuggestionHost({ generateTextResult: { text: "get it done" } });
    await plugin.setup(host.ctx);

    const run = composeCommand(host).run();
    await waitFor(() => host.dialogState.showCalls === 1 && host.dialogState.shown);
    const { textarea } = dialogControls(host);
    host.renderer.currentFocusedEditor = textarea;
    textarea.plainText = "get it";
    textarea.gotoLineEnd();
    await waitFor(() => host.experimentalGenerateCalls.length === 1);
    await waitFor(() => suggestionLayer(host).enabled);

    // First escape dismisses the suggestion only; the dialog stays open.
    const dismiss = runSuggestionCommand(host, SUGGEST_DISMISS_COMMAND_ID);
    assert.equal(dismiss.handled, true);
    assert.equal(host.dialogState.clearCalls, 0);

    // Once no suggestion is visible, escape cancels the dialog.
    const escape = dialogEscapeLayer(host);
    assert.ok(escape && escape.command, "an escape layer must be registered for the dialog");
    assert.equal(escape.layer.mode, "modal");
    assert.equal(escape.layer.target?.(), textarea);
    assert.equal(Boolean(escape.layer.enabled), true);
    // Escape is scoped to the compose textarea, so another focused host dialog
    // cannot be cancelled by this layer.
    assert.notEqual(escape.layer.target?.(), createFakeEditor());
    escape.command.run();
    const result = await run;
    assert.equal(result.ok, false);
    assert.equal(result.reason, "cancelled");
    assert.equal(host.sessionPromptCalls.length, 0);
    assert.equal(host.dialogState.clearCalls, 1);
    // The plugin keymap bridge has no layer disposer, so the reactive open
    // signal must disable the remaining dialog escape layer once finished.
    assert.equal(dialogLayerCommand(host, "dialog.prompt.submit"), undefined);
    assert.equal(dialogEscapeLayer(host).layer.enabled, false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("compose custom dialog accepts one word, and typing a space hides the ghost without closing the dialog", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    const host = dialogSuggestionHost({ generateTextResult: { text: "get it done now" } });
    await plugin.setup(host.ctx);

    const run = composeCommand(host).run();
    await waitFor(() => host.dialogState.showCalls === 1 && host.dialogState.shown);
    const { root, textarea } = dialogControls(host);
    root.x = 20;
    root.y = 5;
    host.renderer.currentFocusedEditor = textarea;
    textarea.plainText = "get it";
    textarea.gotoLineEnd();
    await waitFor(() => host.experimentalGenerateCalls.length === 1);
    await waitFor(() => suggestionLayer(host).enabled && findNode(root, (node) => node.type === "text" && node.props.reactiveChildren?.() === " done now"));

    const acceptedWord = runSuggestionCommand(host, SUGGEST_ACCEPT_WORD_COMMAND_ID);
    assert.equal(acceptedWord.handled, true);
    assert.equal(textarea.plainText, "get it done ");
    assert.equal(suggestionLayer(host).enabled, true);
    const remainderText = findNode(root, (node) => node.type === "text" && node.props.reactiveChildren?.() === "now");
    assert.ok(remainderText, "word accept must keep the remainder as ghost text");

    // Pressing space changes the draft and hides the ghost. The host dynamic
    // insert(parent, dynamic) clears every sibling child of parent when the
    // dynamic value turns undefined, so the ghost must be a static box whose
    // visible prop toggles; the dialog static children must stay mounted.
    textarea.plainText = "get it done  ";
    textarea.props.onContentChange?.();
    assert.equal(host.dialogState.clearCalls, 0);
    assert.equal(suggestionLayer(host).enabled, false);
    assert.equal(
      findNode(root, (node) => node.type === "box" && node.props.position === "absolute"),
      undefined,
      "ghost box must be unmounted after typing",
    );
    assert.ok(host.dialogState.shown, "dialog content must stay mounted");
    assert.equal(dialogControls(host).root, root);
    assert.equal(dialogControls(host).textarea, textarea);
    assert.equal(
      flattenNode(root).filter((node) => node.type === "textarea").length,
      1,
      "dialog static siblings must survive the ghost hiding under host dynamic-insert semantics",
    );

    // Escape without a visible suggestion still cancels the dialog.
    const escape = dialogEscapeLayer(host);
    assert.equal(escape.layer.enabled, true);
    escape.command.run();
    const result = await run;
    assert.equal(result.ok, false);
    assert.equal(result.reason, "cancelled");
    assert.equal(host.dialogState.clearCalls, 1);
    assert.equal(host.sessionPromptCalls.length, 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("compose custom dialog falls back to dialog.prompt when the host cannot show custom content", async () => {
  const { tmp, env } = tempEnv();
  try {
    seedSuggestBoard(env.OMP_PROJECT_STATUS_BOARD);
    const plugin = createTuiPlugin({ env, watch: false });
    // suggestionRuntime present, but dialog.show missing: must use dialog.prompt.
    const host = suggestionHost({ composeEditor: false, promptAnswers: ["plain answer"] });
    await plugin.setup(host.ctx);
    const result = await composeCommand(host).run();
    assert.equal(result.ok, true);
    assert.equal(host.promptCalls.length, 1);
    assert.equal(host.sessionPromptCalls.length, 1);
    assert.match(host.sessionPromptCalls[0].text, /\n\nplain answer$/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
