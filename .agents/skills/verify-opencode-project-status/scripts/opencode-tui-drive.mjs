#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

function fail(message) {
  process.stderr.write(`opencode-tui-drive.mjs: ${message}\n`);
  process.exit(2);
}

const pluginPath = process.env.OPENCODE_TUI_PLUGIN_PATH;
if (!pluginPath) fail("OPENCODE_TUI_PLUGIN_PATH is required");
if (!process.env.OMP_PROJECT_STATUS_BOARD) fail("OMP_PROJECT_STATUS_BOARD is required");

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function logLine(line) {
  process.stdout.write(`${line}\n`);
}

function logJson(prefix, value) {
  logLine(`${prefix}=${JSON.stringify(value)}`);
}

const pluginDir = dirname(pluginPath);
const mod = await import(`${pathToFileURL(pluginPath).href}?drive=${Date.now()}`);
const plugin = mod.default;
const {
  COMMAND_ID,
  COMPOSE_COMMAND_ID,
  COMPOSE_GROUP,
  COMPOSE_KEYBIND,
  COMPOSE_TITLE,
  KEYBIND,
  PLUGIN_ID,
  SIDEBAR_SLOT,
  createTuiPlugin,
} = mod;
const runtimeMod = await import(pathToFileURL(join(pluginDir, "runtime.js")).href);
const boardMod = await import(pathToFileURL(join(pluginDir, "board.js")).href);
const suggestMod = await import(pathToFileURL(join(pluginDir, "suggest.js")).href);
const { fallbackRuntime } = runtimeMod;
const { readBoard, writeBoard } = boardMod;

function createDriveEditor() {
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

// Minimal reactive tracking shared by the fake runtime and fake host layers,
// matching Solid's effect dependency tracking so a layer factory that
// short-circuits a signal read stays disabled like it does in the real host.
const DRIVE_TRACKER = { current: null };

function createDriveTrackedSignal(initial) {
  let value = initial;
  const subscribers = new Set();
  const get = () => {
    if (DRIVE_TRACKER.current) DRIVE_TRACKER.current.deps.add(subscribers);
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

function createDriveTrackedEffect(fn) {
  let deps = new Set();
  let disposed = false;
  const run = () => {
    if (disposed) return;
    for (const subscribers of deps) subscribers.delete(run);
    deps = new Set();
    const previous = DRIVE_TRACKER.current;
    const record = { deps };
    DRIVE_TRACKER.current = record;
    try {
      fn();
    } finally {
      DRIVE_TRACKER.current = previous;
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

function createDriveTrackedLayer(factory) {
  const record = { value: undefined };
  let dispose = () => {};
  dispose = createDriveTrackedEffect(() => {
    record.value = factory();
  });
  return { get: () => record.value, dispose };
}

// Host-accurate @opentui/solid runtime semantics for dialog/suggestion tests.
// In the real host bundle `createComponent(Show, props)` returns Show's memo
// accessor function, and `insert(parent, dynamic)` replaces the parent's whole
// child list: when the accessor resolves to undefined/null, host reconciler
// `j()` clears every child of parent, including static insertNode siblings.
// Modeling this catches the live dialog-disappears bug when the ghost hides.
function createDriveHostAccurateRuntime(createNode) {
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
      return createDriveTrackedSignal(initial);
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
        createDriveTrackedEffect(() => {
          let value = child();
          while (typeof value === "function") value = value();
          if (value === previousValue) return;
          const defined = value !== undefined && value !== null && value !== false;
          if (!defined) {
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
      return createDriveTrackedEffect(fn);
    },
    createComponent(component, props) {
      if (component === Show) return showMemo(props);
      return typeof component === "function" ? component(props) : null;
    },
  };
}

function createDriveDialogRuntime() {
  const createNode = (type) => {
    if (type === "textarea") {
      return {
        type,
        props: {},
        plainText: "",
        x: 60,
        y: 12,
        width: 50,
        visualCursor: { visualCol: 0, visualRow: 0 },
        isDestroyed: false,
        focused: false,
        focusCalls: 0,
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
          this.focusCalls += 1;
        },
      };
    }
    return { type, props: {} };
  };
  return createDriveHostAccurateRuntime(createNode);
}

function materializeDialogShows(node) {
  if (!node || typeof node !== "object") return;
  if (node.type === "show") {
    const when = node.props.when;
    if (when) {
      if (!node.child) {
        const accessor = () => {
          const value = node.props.when;
          if (!value) throw new Error("Show accessor read after falsy");
          return value;
        };
        node.child = node.props.children(accessor);
      }
      materializeDialogShows(node.child);
    } else {
      node.child = null;
    }
    return;
  }
  const children = node.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) materializeDialogShows(child);
  } else if (children) {
    materializeDialogShows(children);
  }
}

function flattenDialogNodes(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) flattenDialogNodes(item, out);
    return out;
  }
  if (node.type === "show") {
    if (node.child) flattenDialogNodes(node.child, out);
    return out;
  }
  if (node.props?.visible === false) return out;
  out.push(node);
  const children = node.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) flattenDialogNodes(child, out);
  } else if (children) {
    flattenDialogNodes(children, out);
  }
  return out;
}

function findDialogNode(root, predicate) {
  materializeDialogShows(root);
  return flattenDialogNodes(root).find(predicate);
}

function createDriveSuggestionRuntime() {
  return createDriveHostAccurateRuntime((type) => ({ type, props: {} }));
}

function realTheme() {
  return {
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
}

function seedBoard(path, rows, nextId = rows.length + 1) {
  writeBoard(path, {
    version: 1,
    updatedAt: "2026-12-21T00:00:00.000Z",
    nextId,
    rows,
  });
}

function createHost(initialRoute = { type: "home" }, initialWidth = 42, options = {}) {
  const solid = fallbackRuntime.solid;
  const [route, setRoute] = solid.createSignal(initialRoute);
  const [panelState, setPanelState] = solid.createSignal(undefined);
  const [sidebarVisible, setSidebarVisible] = solid.createSignal(
    options.sidebarVisible ?? true,
  );
  const [width, setWidth] = solid.createSignal(initialWidth);
  const slots = [];
  const layers = [];
  const toasts = [];
  const openCalls = [];
  const promptCalls = [];
  const selectCalls = [];
  const sessionPromptCalls = [];
  const generateCalls = [];
  const experimentalGenerateCalls = [];
  const layerFactories = [];
  const dialogState = { shown: null, onClose: null, showCalls: 0, clearCalls: 0 };
  const editor = createDriveEditor();
  const renderer = { currentFocusedEditor: undefined };
  let pendingPrompt = null;
  let promptAnswers = Array.isArray(options.promptAnswers) ? [...options.promptAnswers] : [];
  let selectAnswers = Array.isArray(options.selectAnswers) ? [...options.selectAnswers] : [];
  let sessionPromptError = options.sessionPromptError;
  const theme = Object.prototype.hasOwnProperty.call(options, "theme")
    ? options.theme
    : realTheme();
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
    };
    dialog.set = () => {};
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
        assert(
          typeof option?.title === "string" && option.title.trim().length > 0,
          "dialog.select option must have a non-empty title (real host renders title)",
        );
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
    theme,
    renderer,
    ...(options.suggestionRuntime ? { suggestionRuntime: options.suggestionRuntime } : {}),
    ui: {
      slot(claim) {
        const placementKeys = ["prepend", "append", "before", "after", "replace"].filter(
          (key) => claim[key] !== undefined,
        );
        assert(placementKeys.length === 1, "slot claim requires exactly one placement key");
        assert(typeof claim.render === "function", "slot claim requires render");
        slots.push(claim);
        return () => {
          const index = slots.indexOf(claim);
          if (index >= 0) slots.splice(index, 1);
        };
      },
      router: {
        current: route,
        navigate(next) {
          setRoute(next);
        },
      },
      panel: {
        open(name) {
          openCalls.push(name);
          const currentRoute = route();
          if (!currentRoute || currentRoute.type !== "session") return false;
          setPanelState((previous) =>
            previous &&
            previous.name === name &&
            previous.sessionID === currentRoute.sessionID
              ? previous
              : { name, sessionID: currentRoute.sessionID },
          );
          return true;
        },
        close() {
          setPanelState(undefined);
        },
        current() {
          const currentPanel = panelState();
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
              providerID: "verify-provider",
              modelID: "verify-model",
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
                if (sessionPromptError) throw sessionPromptError;
                return {};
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
        const layer = createDriveTrackedLayer(factory);
        layerFactories.push(layer.get);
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
    openCalls,
    promptCalls,
    selectCalls,
    sessionPromptCalls,
    generateCalls,
    experimentalGenerateCalls,
    layerFactories,
    dialogState,
    editor,
    renderer,
    typeEditor(text) {
      editor.plainText = text;
      editor.gotoBufferEnd();
    },
    injectFocusedText(text) {
      const focused = renderer.currentFocusedEditor;
      assert(focused, "no focused editor to inject into");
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
    setPromptAnswers(next) {
      promptAnswers = Array.isArray(next) ? [...next] : [];
    },
    setSelectAnswers(next) {
      selectAnswers = Array.isArray(next) ? [...next] : [];
    },
    setSessionPromptError(next) {
      sessionPromptError = next;
    },
    route,
    setRoute,
    panel: panelState,
    sidebarVisible,
    setSidebarVisible,
    toggleSidebar() {
      // Host session.sidebar.toggle (<leader>b): an open session panel is
      // closed and the sidebar restored; otherwise the sidebar toggles
      // between shown and hidden.
      if (panelState()) {
        setPanelState(undefined);
        setSidebarVisible(true);
        return;
      }
      setSidebarVisible((visible) => !visible);
    },
    width,
    setWidth,
    theme,
    pushHostDialog(children = "Moshi prompt") {
      const previousOnClose = dialogState.onClose;
      dialogState.onClose = null;
      dialogState.shown = { type: "box", props: { children } };
      if (previousOnClose) previousOnClose();
    },
  };
}

function slotFor(host, placement) {
  const claim = host.slots.find((item) => item.append === placement);
  assert(claim, `missing ${placement} slot claim`);
  return claim;
}

function mountApp(host) {
  return slotFor(host, "app").render({});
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
  for (let index = host.layerFactories.length - 1; index >= 0; index -= 1) {
    const layer = host.layerFactories[index]();
    if (
      Array.isArray(layer?.commands) &&
      layer.commands.some(
        (command) => command.id === suggestMod.SUGGEST_ACCEPT_COMMAND_ID,
      )
    ) {
      return layer;
    }
  }
  return undefined;
}

function dialogControls(host) {
  const root = host.dialogState.shown;
  assert(root, "dialog.show must have rendered an element");
  materializeDialogShows(root);
  const textarea = findDialogNode(root, (node) => node.type === "textarea");
  assert(textarea, "custom compose dialog must contain a textarea");
  return { root, textarea };
}

function dialogLayerCommand(host, commandId) {
  for (let index = host.layerFactories.length - 1; index >= 0; index -= 1) {
    const layer = host.layerFactories[index]();
    if (!layer || !Array.isArray(layer.commands)) continue;
    const command = layer.commands.find((item) => item.id === commandId);
    if (command) return { layer, command };
  }
  return undefined;
}

function dialogEscapeLayer(host) {
  for (let index = host.layerFactories.length - 1; index >= 0; index -= 1) {
    const layer = host.layerFactories[index]();
    if (!layer || !Array.isArray(layer.commands)) continue;
    const command = layer.commands.find((item) => item.bind === "escape");
    if (command) return { layer, command };
  }
  return undefined;
}

function typeDialogOwner(textarea, text, { replace = false } = {}) {
  if (replace) {
    textarea.plainText = "";
    textarea.gotoLineEnd?.();
  }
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

function hostDispatchCommand(host, commandId, focusedEditor) {
  for (let index = host.layers.length - 1; index >= 0; index -= 1) {
    const layer = host.layers[index]();
    if (!layer?.enabled || !Array.isArray(layer.commands)) continue;
    const command = layer.commands.find((item) => item.id === commandId);
    if (!command) continue;
    if (typeof layer.target === "function" && layer.target() !== focusedEditor) continue;
    return Boolean(command.run?.());
  }
  return false;
}

function sidebarInput(host, overrides = {}) {
  return {
    get sessionID() {
      return overrides.sessionID ?? host.route()?.sessionID ?? "";
    },
    get width() {
      return overrides.width ?? host.width();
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

function renderSidebar(host, input) {
  assert(host.sidebarVisible(), "host sidebar is hidden");
  return slotFor(host, SIDEBAR_SLOT).render(input);
}

function waitFor(predicate, timeoutMs = 3000) {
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

function expectCleanSpacing(lines, label) {
  assert(
    lines.every((line) => !line.includes("\n") && !line.includes("\t")),
    `${label} rendered line contains raw whitespace control characters`,
  );
  assert(
    lines.every((line) => line === line.trimEnd()),
    `${label} rendered panel line has trailing spaces`,
  );
  assert(
    lines.length >= 3 &&
      lines[0].length > 0 &&
      lines[1] === "" &&
      lines.at(-1) !== "" &&
      !lines.some((line, index) => line === "" && lines[index + 1] === "") &&
      !lines.some((line) => /^─+$/.test(line)),
    `${label} panel header/list spacing is not one header, one blank separator, and no divider line`,
  );
}

const CATEGORY_HEADINGS = new Set(["Apps", "Homelab", "Dev Tooling", "Dev", "Tooling"]);

function expectRowMarkers(lines, label) {
  const body = lines.slice(2);
  assert(
    body.every(
      (line) =>
        line === "" ||
        CATEGORY_HEADINGS.has(line) ||
        line.startsWith("  ") ||
        /^[✓!✗●○] /.test(line),
    ),
    `${label} body line missing category heading, tone glyph, or hanging indent`,
  );
}

try {
  const boardPath = process.env.OMP_PROJECT_STATUS_BOARD;
  const workDir = dirname(boardPath);

  const rows = [
    {
      id: 1,
      subject: "Portstamp: idle; main 34c42bc; PR #16 merged; verifier PASS; CI green",
      status: "active",
    },
    { id: 2, subject: "verify-tui: deleted row", status: "deleted" },
    { id: 3, subject: "pstack-setup: awaits approval", status: "pending" },
    { id: 4, subject: "Reminders: active", status: "active" },
    { id: 5, subject: "verify-tui: archived row", status: "archived" },
    { id: 6, subject: "Dctlab: blockers parked", status: "pending" },
    { id: 7, subject: "Injection Sentinel: PASS/merged/green", status: "active" },
    { id: 8, subject: "Chief runtime: merged+live", status: "active" },
    {
      id: 9,
      subject: "verify-tui: active row with a longer subject that wraps cleanly\nacross lines",
      status: "active",
    },
    { id: 10, subject: "verify-tui: blocked row", status: "blocked" },
    { id: 11, subject: "plain: subject", status: "watching" },
  ];
  // Display order is category order (Apps, Homelab, Dev Tooling), with
  // operations rows (Reminders, Chief runtime) and deleted/archived rows hidden.
  const displayedIds = [1, 6, 3, 7, 9, 10, 11];
  const visibleRows = displayedIds.map((id) => rows.find((row) => row.id === id));
  seedBoard(boardPath, rows);

  assert(plugin.id === PLUGIN_ID, `unexpected plugin id ${plugin.id}`);
  logLine(`PLUGIN_ID ${plugin.id}`);

  // Main installed default plugin through the real V2 TUI context surface.
  const host = createHost({ type: "home" }, 42);
  await plugin.setup(host.ctx);
  logLine(
    `SLOTS ${host.slots
      .map((claim) => `append=${claim.append}`)
      .sort()
      .join(",")}`,
  );
  assert(host.layers.length === 1, "expected one keymap layer");
  const command = host.layers[0]().commands.find((item) => item.id === COMMAND_ID);
  assert(command, "toggle command missing");
  logLine(
    `KEYMAP mode=${host.layers[0]().mode} command=${command.id} bind=${command.bind} palette=${command.palette}`,
  );
  assert(command.bind === KEYBIND && command.palette === true, "keymap binding mismatch");

  mountApp(host);
  assert(host.panel() === undefined, "plugin must not open a session panel");
  assert(host.openCalls.length === 0, "plugin must not call ui.panel.open");
  const homeLines = collectText(renderSidebar(host, sidebarInput(host)));
  assert(homeLines.length === 0, "board must not render without a session route");
  logLine(`AUTO_OPEN_HOME=${JSON.stringify(homeLines)}`);

  host.setRoute({ type: "session", sessionID: "verify-session-1" });
  assert(host.panel() === undefined, "plugin must not open a session panel on session route");
  const autoShown = collectText(renderSidebar(host, sidebarInput(host)));
  assert(autoShown[0] === "Project status · 7", "board did not auto-show in sidebar content");
  logLine("SIDEBAR_AUTO_SHOW header=\"Project status · 7\" session=verify-session-1");

  // Host <leader>b hides the whole default sidebar, and showing it again
  // brings the project board back.
  host.toggleSidebar();
  assert(host.sidebarVisible() === false, "host sidebar toggle did not hide sidebar");
  logLine("HOST_SIDEBAR_OFF=hidden");
  host.toggleSidebar();
  assert(host.sidebarVisible() === true, "host sidebar toggle did not show sidebar");
  const hostRestored = collectText(renderSidebar(host, sidebarInput(host)));
  assert(
    JSON.stringify(hostRestored) === JSON.stringify(autoShown),
    "host sidebar show did not restore the project board",
  );
  logLine("HOST_SIDEBAR_ON=restored");

  // <leader>d hides the project board within the sidebar and brings it back.
  command.run();
  assert(
    collectText(renderSidebar(host, sidebarInput(host))).length === 0,
    "toggle did not hide project board",
  );
  logLine("TOGGLE_CLOSE=closed");
  command.run();
  const toggleRestored = collectText(renderSidebar(host, sidebarInput(host)));
  assert(
    JSON.stringify(toggleRestored) === JSON.stringify(autoShown),
    "toggle did not restore project board",
  );
  logLine("TOGGLE_OPEN=open");

  // A route change auto-shows the board again even after it was toggled off.
  command.run();
  assert(
    collectText(renderSidebar(host, sidebarInput(host))).length === 0,
    "toggle did not hide board before route change",
  );
  host.setRoute({ type: "session", sessionID: "verify-session-2" });
  const routeShown = collectText(renderSidebar(host, sidebarInput(host)));
  assert(
    JSON.stringify(routeShown) === JSON.stringify(autoShown),
    "route change did not auto-show project board",
  );
  logLine("ROUTE_SIDEBAR_SESSION=verify-session-2");

  const root = renderSidebar(host, sidebarInput(host));
  const wideLines = collectText(root);
  logJson("PANEL_TEXT_JSON", wideLines);
  logLine("PANEL_RENDER_BEGIN width=42");
  for (const line of wideLines) logLine(line);
  logLine("PANEL_RENDER_END");
  const expectedWide = [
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
  assert(
    JSON.stringify(wideLines) === JSON.stringify(expectedWide),
    "panel lines did not render category headings, #id names, glyphs, and spacing as expected",
  );
  assert(
    !wideLines.some((line) => /Reminders|Chief runtime|verify-tui: deleted|verify-tui: archived/.test(line)),
    "hidden operations/deleted/archived rows leaked into the panel",
  );
  assert(
    wideLines.slice(2).filter((line) => line === "").length === 2,
    "expected only category-group blank separators (no per-row blank spacer)",
  );
  assert(
    !wideLines.some((line) => /^─+$/.test(line)),
    "panel must not render a standalone divider line",
  );
  expectCleanSpacing(wideLines, "wide");
  expectRowMarkers(wideLines, "wide");
  logLine("CATEGORY_ORDER=Apps,Homelab,Dev Tooling");
  logLine("OPERATIONS_HIDDEN=Reminders,Chief runtime");

  const textNodes = collectNodes(root).filter((node) => node.type === "text");
  const theme = host.theme;
  assert(
    textNodes[0].props.fg === theme.text.base,
    "header base white theme token not applied",
  );
  assert(
    textNodes[0].props.children?.type === "b" &&
      textNodes[0].props.children.props.children === "Project status · 7",
    "header title/count not rendered bold",
  );
  assert(
    flattenText(textNodes[1].props.children) === "",
    "blank line after header missing",
  );
  assert(
    !textNodes.some((node) => /^─+$/.test(flattenText(node.props.children))),
    "panel must not render a divider text node",
  );
  const textNode = (text) => {
    const node = textNodes.find((item) => flattenText(item.props.children) === text);
    assert(node, `missing text node ${JSON.stringify(text)}`);
    return node;
  };
  const appsHeading = textNode("Apps");
  assert(
    appsHeading.props.fg === theme.text.base && appsHeading.props.children?.type === "b" &&
      appsHeading.props.children.props.children === "Apps",
    "category heading not bold base text",
  );
  assert(
    textNode("Homelab").props.fg === theme.text.base &&
      textNode("Dev Tooling").props.fg === theme.text.base,
    "category headings not base text",
  );
  const portstampSegments = textNode("✓ #1 Portstamp").props.children;
  assert(portstampSegments[0].type === "span", "glyph span missing");
  assert(
    portstampSegments[0].props.children === "✓",
    "success glyph should be plain text without per-segment bold",
  );
  assert(
    portstampSegments[0].props.style?.fg === theme.text.feedback.success.base,
    "success glyph color not resolved from theme",
  );
  assert(
    portstampSegments[2].props.children === "#1 Portstamp",
    "project name line should be plain #1 Portstamp",
  );
  assert(
    portstampSegments[2].props.style?.fg === theme.text.base,
    "project name color not resolved from theme",
  );
  const detailLine = textNode("  idle; main 34c42bc; PR #16 merged;");
  assert(detailLine.props.children[0] === "  ", "detail line missing hanging indent");
  assert(
    detailLine.props.children[1].props.style?.fg === theme.text.muted,
    "detail color not resolved from muted secondary theme token",
  );
  assert(
    detailLine.props.children[1].props.children === "idle; main 34c42bc; PR #16 merged;",
    "detail segment mismatch",
  );
  const continuation = textNode("  verifier PASS; CI green");
  assert(continuation.props.children[0] === "  ", "continuation line missing hanging indent");
  assert(
    continuation.props.children[1].props.style?.fg === theme.text.muted,
    "continuation detail not muted text",
  );
  const headingTitles = new Set(["Apps", "Homelab", "Dev Tooling"]);
  const allBold = collectNodes(root).filter(
    (node) => node.type === "b" || node.type === "strong",
  );
  const rowBold = allBold.filter(
    (node) =>
      node.props.children !== "Project status · 7" &&
      !headingTitles.has(node.props.children),
  );
  assert(allBold.length === 4, `expected four bold nodes (header plus three headings), got ${allBold.length}`);
  assert(rowBold.length === 0, "row lines must not contain bold nodes");
  const glyphFg = (word) => {
    const node = textNodes.find((item) => flattenText(item.props.children).startsWith(`${word} `));
    assert(node, `missing glyph line ${word}`);
    return node.props.children[0].props.style?.fg;
  };
  assert(glyphFg("!") === theme.text.feedback.warning.base, "warning glyph color mismatch");
  assert(glyphFg("●") === theme.hue.cyan[200], "active glyph color mismatch");
  assert(glyphFg("✗") === theme.text.feedback.error.base, "error glyph color mismatch");
  assert(glyphFg("○") === theme.text.muted, "neutral glyph color mismatch");
  logJson("PANEL_STYLE_JSON", {
    headerFg: textNodes[0].props.fg,
    headerBold: textNodes[0].props.children.type === "b",
    noDivider: !wideLines.some((line) => /^─+$/.test(line)),
    glyphs: {
      success: "✓",
      warning: "!",
      active: "●",
      error: "✗",
      neutral: "○",
    },
    categoryFg: appsHeading.props.fg,
    categoryBold: appsHeading.props.children.type === "b",
    boldNodeCount: allBold.length,
    rowBoldNodeCount: rowBold.length,
    firstRow: {
      glyphFg: portstampSegments[0].props.style.fg,
      glyphBold: portstampSegments[0].props.children?.type === "b",
      nameBold: portstampSegments[2].props.children?.type === "b",
      nameFg: portstampSegments[2].props.style.fg,
      detailFg: detailLine.props.children[1].props.style.fg,
    },
    continuationIndent: 2,
  });
  logLine(
    `STYLE_THEME header=${theme.text.base} name=${theme.text.base} detail=${theme.text.muted} success=${theme.text.feedback.success.base} warning=${theme.text.feedback.warning.base} active=${theme.hue.cyan[200]} error=${theme.text.feedback.error.base} neutral=${theme.text.muted}`,
  );
  logLine(
    "STYLE_ROLES header=base+bold category=base+bold glyph=tone+plain name=base+plain detail=muted continuation=2-space-indent",
  );
  logLine(`STYLE_BOLD_NODES total=${allBold.length} row=${rowBold.length}`);

  // Narrow width re-wraps every block with hanging indents instead of truncating it.
  host.setWidth(12);
  const narrowLines = collectText(root);
  const narrowMax = Math.max(...narrowLines.map((line) => Array.from(line).length));
  logJson("NARROW_TEXT_JSON", narrowLines);
  logLine(`NARROW_MAX=${narrowMax}`);
  logLine("NARROW_RENDER_BEGIN width=12");
  for (const line of narrowLines) logLine(line);
  logLine("NARROW_RENDER_END");
  assert(narrowMax <= 10, `narrow render exceeded 10-column content width (${narrowMax})`);
  expectCleanSpacing(narrowLines, "narrow");
  expectRowMarkers(narrowLines, "narrow");
  assert(narrowLines[0] === "Project s…", "narrow header did not truncate safely");
  assert(narrowLines[1] === "", "narrow header blank separator missing");
  assert(
    !narrowLines.some((line) => /^─+$/.test(line)),
    "narrow panel must not render a divider line",
  );
  const narrowBody = narrowLines.slice(2);
  const narrowRowBlocks = [];
  for (const line of narrowBody) {
    if (/^[✓!✗●○] /.test(line)) narrowRowBlocks.push([line]);
    else if (line.startsWith("  ") && narrowRowBlocks.length > 0) narrowRowBlocks.at(-1).push(line);
  }
  assert(
    narrowRowBlocks.length === visibleRows.length,
    `expected ${visibleRows.length} narrow project rows, got ${narrowRowBlocks.length}`,
  );
  assert(
    narrowRowBlocks.every(
      (block, index) =>
        block.length >= 2 &&
        new RegExp(`^[✓!✗●○] #${index + 1}( |$)`).test(block[0]),
    ),
    "narrow rows lost their sequential #index marker or detail lines",
  );
  assert(
    narrowRowBlocks.slice(0, -1).every((block) => block.at(-1).endsWith("…")),
    "narrow rows did not mark truncated detail/name lines with an ellipsis",
  );
  assert(
    JSON.stringify(narrowRowBlocks.at(-1)) === JSON.stringify(["○ #7 plain", "  subject"]),
    "short row should fit without truncation at narrow width",
  );
  assert(
    JSON.stringify(narrowRowBlocks[0]) ===
      JSON.stringify(["✓ #1", "  Portsta…", "  idle; …"]),
    "long first row should truncate at the narrow width with ellipsis",
  );
  assert(
    narrowBody.filter((line) => line === "").length === 2,
    "expected only category-group blank separators at narrow width",
  );
  assert(
    !narrowBody.some((line) => /Reminders|Chief runtime/.test(line)),
    "hidden operations rows leaked into the narrow panel",
  );

  // Width changes reactively re-expand the panel to its original wrapping.
  host.setWidth(42);
  const rewidened = collectText(root);
  logLine(`REWIDEN_MATCH=${JSON.stringify(rewidened) === JSON.stringify(wideLines)}`);
  assert(
    JSON.stringify(rewidened) === JSON.stringify(wideLines),
    "panel did not re-wrap after widening",
  );

  // Missing theme fallback keeps readable glyphs/bold hierarchy without hardcoded colors.
  const noThemePlugin = createTuiPlugin({
    env: { ...process.env, OMP_PROJECT_STATUS_BOARD: boardPath },
    watch: false,
  });
  const noThemeHost = createHost(
    { type: "session", sessionID: "verify-session-no-theme" },
    42,
    { theme: undefined },
  );
  await noThemePlugin.setup(noThemeHost.ctx);
  const noThemeRoot = renderSidebar(noThemeHost, sidebarInput(noThemeHost));
  const noThemeLines = collectText(noThemeRoot);
  logJson("MISSING_THEME_TEXT_JSON", noThemeLines);
  assert(
    JSON.stringify(noThemeLines) === JSON.stringify(wideLines),
    "missing theme changed rendered content",
  );
  const noThemeColors = collectColors(noThemeRoot);
  logJson("MISSING_THEME_COLORS_JSON", noThemeColors);
  assert(noThemeColors.length === 0, "missing theme fell back to hardcoded colors");
  const noThemeBold = collectNodes(noThemeRoot).filter(
    (node) => node.type === "b" || node.type === "strong",
  );
  assert(
    noThemeBold.length === 4 &&
      noThemeBold.some((node) => node.props.children === "Project status · 7") &&
      noThemeBold.some((node) => node.props.children === "Apps") &&
      noThemeBold.some((node) => node.props.children === "Homelab") &&
      noThemeBold.some((node) => node.props.children === "Dev Tooling") &&
      !noThemeBold.some((node) => /^#\d/.test(String(node.props.children))),
    "missing theme bold hierarchy changed (header and headings bold, row lines plain)",
  );
  logLine("MISSING_THEME_OK=true");

  const noSessionText = collectText(
    renderSidebar(host, { sessionID: "", width: 42 }),
  );
  logJson("NO_SESSION_TEXT_JSON", noSessionText);
  assert(noSessionText.length === 0, "board rendered without a session id");

  // Missing board.
  const missingPath = join(workDir, "missing-board.json");
  const missingPlugin = createTuiPlugin({
    env: { ...process.env, OMP_PROJECT_STATUS_BOARD: missingPath },
    watch: false,
  });
  const missingHost = createHost({ type: "session", sessionID: "verify-session-missing" });
  await missingPlugin.setup(missingHost.ctx);
  const missingText = collectText(renderSidebar(missingHost, sidebarInput(missingHost)));
  logJson("MISSING_TEXT_JSON", missingText);
  const expectedMissing = [
    "Project status · 0",
    "",
    "No active rows.",
  ];
  assert(
    JSON.stringify(missingText) === JSON.stringify(expectedMissing),
    "missing board did not render safe empty view",
  );

  // Malformed board.
  const malformedPath = join(workDir, "malformed-board.json");
  writeFileSync(malformedPath, "{bad");
  const malformedPlugin = createTuiPlugin({
    env: { ...process.env, OMP_PROJECT_STATUS_BOARD: malformedPath },
    watch: false,
  });
  const malformedHost = createHost({ type: "session", sessionID: "verify-session-malformed" });
  await malformedPlugin.setup(malformedHost.ctx);
  const malformedText = collectText(renderSidebar(malformedHost, sidebarInput(malformedHost)));
  logJson("MALFORMED_TEXT_JSON", malformedText);
  assert(
    JSON.stringify(malformedText) ===
      JSON.stringify([
        "Project status · 0",
        "",
        "Project status unavailable",
        "Board file is malformed.",
      ]),
    "malformed board did not render safe unavailable view",
  );

  // Reactive file refresh.
  const refreshPath = join(workDir, "refresh-board.json");
  seedBoard(refreshPath, [{ id: 1, subject: "refresh: before", status: "pending" }]);
  const refreshPlugin = createTuiPlugin({
    env: { ...process.env, OMP_PROJECT_STATUS_BOARD: refreshPath },
    pollIntervalMs: 25,
  });
  const refreshHost = createHost({ type: "session", sessionID: "verify-session-refresh" });
  await refreshPlugin.setup(refreshHost.ctx);
  const refreshRoot = renderSidebar(refreshHost, sidebarInput(refreshHost));
  const refreshBefore = collectText(refreshRoot);
  logJson("REFRESH_BEFORE_JSON", refreshBefore);
  seedBoard(refreshPath, [
    { id: 1, subject: "refresh: after", status: "active" },
    { id: 2, subject: "refresh: added", status: "pending" },
  ]);
  await waitFor(() => collectText(refreshRoot).includes("● #1 refresh"));
  const refreshAfter = collectText(refreshRoot);
  logJson("REFRESH_AFTER_JSON", refreshAfter);
  assert(
    JSON.stringify(refreshAfter) ===
      JSON.stringify([
        "Project status · 2",
        "",
        "Dev Tooling",
        "● #1 refresh",
        "  after",
        "! #2 refresh",
        "  added",
      ]),
    "panel did not refresh on board file change",
  );

  // Route/session-change refresh with the file watcher disabled.
  const sessionPath = join(workDir, "session-board.json");
  seedBoard(sessionPath, [{ id: 1, subject: "session: before", status: "pending" }]);
  const sessionPlugin = createTuiPlugin({
    env: { ...process.env, OMP_PROJECT_STATUS_BOARD: sessionPath },
    watch: false,
  });
  const sessionHost = createHost({ type: "session", sessionID: "verify-session-one" });
  await sessionPlugin.setup(sessionHost.ctx);
  const [sessionID, setSessionID] = fallbackRuntime.solid.createSignal("verify-session-one");
  const sessionInput = {
    get sessionID() {
      return sessionID();
    },
    width: 42,
  };
  const sessionRoot = renderSidebar(sessionHost, sessionInput);
  const sessionBefore = collectText(sessionRoot);
  logJson("SESSION_REFRESH_BEFORE_JSON", sessionBefore);
  seedBoard(sessionPath, [{ id: 1, subject: "session: after", status: "pending" }]);
  setSessionID("verify-session-two");
  const sessionAfter = collectText(sessionRoot);
  logJson("SESSION_REFRESH_AFTER_JSON", sessionAfter);
  assert(
    JSON.stringify(sessionAfter) ===
      JSON.stringify([
        "Project status · 1",
        "",
        "Dev Tooling",
        "! #1 session",
        "  after",
      ]),
    "panel did not refresh on session route change",
  );

  const toggleCommand = host.layers[0]().commands.find((item) => item.id === COMMAND_ID);
  assert(toggleCommand, "toggle command missing after setup");
  const composeCommand = host.layers[0]().commands.find(
    (item) => item.id === COMPOSE_COMMAND_ID,
  );
  assert(composeCommand, "compose command missing");
  assert(composeCommand.title === COMPOSE_TITLE, "compose title mismatch");
  assert(composeCommand.group === COMPOSE_GROUP, "compose group mismatch");
  assert(composeCommand.bind === COMPOSE_KEYBIND, "compose bind mismatch");
  assert(composeCommand.palette === true, "compose palette flag false");
  assert(composeCommand.bind !== KEYBIND, "compose bind must differ from toggle bind");
  logLine(
    `COMPOSE_COMMAND id=${composeCommand.id} title=${composeCommand.title} group=${composeCommand.group} bind=${composeCommand.bind} palette=${composeCommand.palette}`,
  );

  const composeBoardPath = join(workDir, "compose-board.json");
  const composeRows = [
    {
      id: 1,
      subject: "compose-alpha: waiting",
      status: "pending",
      description: "alpha detail",
      owner: "owner-a",
      metadata: { source: "fixture", keep: "yes" },
    },
    {
      id: 2,
      subject: "compose-beta: active work",
      status: "active",
      description: "beta detail",
    },
    { id: 3, subject: "compose-gamma: archived", status: "archived" },
  ];
  seedBoard(composeBoardPath, composeRows);
  const composeEnv = { ...process.env, OMP_PROJECT_STATUS_BOARD: composeBoardPath };
  const composePlugin = createTuiPlugin({ env: composeEnv, watch: false });

  const composeHost = createHost(
    { type: "session", sessionID: "verify-session-compose" },
    42,
    { selectAnswers: ["2"], promptAnswers: ["finish the beta port"] },
  );
  await composePlugin.setup(composeHost.ctx);
  composeHost.toggleSidebar();
  assert(composeHost.sidebarVisible() === false, "compose host sidebar should be hidden");
  logLine("COMPOSE_WITH_SIDEBAR_HIDDEN=true");
  const compose = composeHost.layers[0]().commands.find(
    (item) => item.id === COMPOSE_COMMAND_ID,
  );
  const selectResult = await compose.run();
  assert(selectResult.ok === true, "compose select flow failed");
  assert(composeHost.selectCalls.length === 1, "compose did not open dialog.select");
  assert(
    composeHost.selectCalls[0].options.length === 2,
    "compose select options did not exclude archived rows",
  );
  assert(
    composeHost.selectCalls[0].options.every(
      (option) =>
        typeof option.value === "string" &&
        typeof option.title === "string" &&
        option.title.trim().length > 0 &&
        option.label === undefined,
    ),
    "compose select options did not use real-host {value,title} shape",
  );
  assert(
    composeHost.selectCalls[0].options.map((option) => option.title).join(" | ") ===
      "#1 compose-alpha: waiting | #2 compose-beta: active work",
    "compose select option titles mismatch",
  );
  assert(
    composeHost.promptCalls.length === 1 &&
      composeHost.promptCalls[0].title === "compose-beta: active work" &&
      composeHost.promptCalls[0].placeholder ===
        "What do you want to do with this project?",
    "compose prompt title/placeholder mismatch",
  );
  assert(
    composeHost.sessionPromptCalls.length === 1 &&
      composeHost.sessionPromptCalls[0].sessionID === "verify-session-compose" &&
      composeHost.sessionPromptCalls[0].delivery === "queue" &&
      composeHost.sessionPromptCalls[0].text ===
        "compose-beta: active work\nStatus: active\nbeta detail\n\nfinish the beta port",
    "compose session.prompt call mismatch",
  );
  assert(
    composeHost.generateCalls.length === 0,
    "compose must not call the one-shot session.generate API",
  );
  logLine("COMPOSE_SEND_API method=session.prompt delivery=queue generateCalls=0");
  const afterSelectBoard = readBoard(composeBoardPath);
  const selectedRow = afterSelectBoard.rows.find((row) => row.id === 2);
  assert(
    selectedRow.subject === "compose-beta: active work" &&
      selectedRow.status === "active" &&
      selectedRow.description === "beta detail" &&
      selectedRow.metadata.lastDispatch?.sessionID === "verify-session-compose" &&
      typeof selectedRow.metadata.lastDispatch?.at === "string" &&
      !Number.isNaN(Date.parse(selectedRow.metadata.lastDispatch.at)),
    "compose did not update row metadata.lastDispatch while preserving fields",
  );
  const untouchedAlpha = afterSelectBoard.rows.find((row) => row.id === 1);
  assert(
    untouchedAlpha.subject === "compose-alpha: waiting" &&
      untouchedAlpha.description === "alpha detail" &&
      untouchedAlpha.owner === "owner-a" &&
      JSON.stringify(untouchedAlpha.metadata) ===
        JSON.stringify({ source: "fixture", keep: "yes" }),
    "compose clobbered another row",
  );
  assert(
    composeHost.toasts.at(-1)?.variant === "success" &&
      /#2/.test(composeHost.toasts.at(-1)?.message ?? ""),
    "compose success toast missing row id",
  );
  logJson("COMPOSE_SELECT_JSON", {
    result: selectResult,
    selectCalls: composeHost.selectCalls,
    promptCalls: composeHost.promptCalls,
    sessionPromptCalls: composeHost.sessionPromptCalls,
    generateCalls: composeHost.generateCalls,
    toasts: composeHost.toasts,
  });
  logJson("COMPOSE_BOARD_JSON", afterSelectBoard);

  composeHost.setPromptAnswers(["arg dispatch"]);
  const argResult = await compose.run("#1");
  assert(argResult.ok === true && argResult.rowId === 1, "compose arg flow failed");
  assert(composeHost.selectCalls.length === 1, "compose arg flow opened a select dialog");
  assert(
    composeHost.promptCalls.at(-1).title === "compose-alpha: waiting" &&
      composeHost.sessionPromptCalls.at(-1).sessionID === "verify-session-compose" &&
      composeHost.sessionPromptCalls.at(-1).delivery === "queue" &&
      composeHost.sessionPromptCalls.at(-1).text ===
        "compose-alpha: waiting\nStatus: pending\nalpha detail\n\narg dispatch",
    "compose arg flow prompt/session.prompt mismatch",
  );
  assert(composeHost.generateCalls.length === 0, "compose arg flow called session.generate");
  const afterArgBoard = readBoard(composeBoardPath);
  const argRow = afterArgBoard.rows.find((row) => row.id === 1);
  assert(
    argRow.subject === "compose-alpha: waiting" &&
      argRow.status === "pending" &&
      argRow.description === "alpha detail" &&
      argRow.owner === "owner-a" &&
      argRow.metadata.source === "fixture" &&
      argRow.metadata.keep === "yes" &&
      argRow.metadata.lastDispatch?.sessionID === "verify-session-compose",
    "compose arg flow did not preserve row fields/metadata",
  );
  logJson("COMPOSE_ARG_JSON", {
    result: argResult,
    selectCalls: composeHost.selectCalls,
    promptCalls: composeHost.promptCalls.slice(-1),
    sessionPromptCalls: composeHost.sessionPromptCalls.slice(-1),
    generateCalls: composeHost.generateCalls,
    toasts: composeHost.toasts.slice(-1),
    board: afterArgBoard,
  });

  const cancelHost = createHost(
    { type: "session", sessionID: "verify-session-compose-cancel" },
    42,
    { selectAnswers: ["1"], promptAnswers: [undefined] },
  );
  await composePlugin.setup(cancelHost.ctx);
  const cancelCommand = cancelHost.layers[0]().commands.find(
    (item) => item.id === COMPOSE_COMMAND_ID,
  );
  const cancelResult = await cancelCommand.run();
  assert(
    cancelResult.ok === false && cancelResult.reason === "cancelled",
    "compose cancel did not stop",
  );
  assert(
    cancelHost.sessionPromptCalls.length === 0 && cancelHost.generateCalls.length === 0,
    "compose cancel still called a send API",
  );
  assert(cancelHost.toasts.at(-1)?.variant === "info", "compose cancel toast not info");
  cancelHost.setSelectAnswers(["1"]);
  cancelHost.setPromptAnswers(["   "]);
  const emptyResult = await cancelCommand.run();
  assert(
    emptyResult.ok === false && emptyResult.reason === "empty-input",
    "compose empty input did not stop",
  );
  assert(
    cancelHost.sessionPromptCalls.length === 0 && cancelHost.generateCalls.length === 0,
    "compose empty input still called a send API",
  );
  assert(cancelHost.toasts.at(-1)?.variant === "info", "compose empty toast not info");
  logJson("COMPOSE_CANCEL_JSON", {
    cancelResult,
    emptyResult,
    promptCalls: cancelHost.promptCalls,
    sessionPromptCalls: cancelHost.sessionPromptCalls,
    generateCalls: cancelHost.generateCalls,
    toasts: cancelHost.toasts,
  });

  const unmatchedHost = createHost(
    { type: "session", sessionID: "verify-session-compose-unmatched" },
    42,
    { selectAnswers: ["99"] },
  );
  await composePlugin.setup(unmatchedHost.ctx);
  const unmatchedCommand = unmatchedHost.layers[0]().commands.find(
    (item) => item.id === COMPOSE_COMMAND_ID,
  );
  const unmatchedBefore = JSON.stringify(readBoard(composeBoardPath));
  const unmatchedResult = await unmatchedCommand.run();
  const unmatchedAfter = JSON.stringify(readBoard(composeBoardPath));
  assert(
    unmatchedResult.ok === false && unmatchedResult.reason === "row-not-found",
    "compose unmatched select value did not stop",
  );
  assert(
    unmatchedHost.selectCalls.length === 1 &&
      unmatchedHost.promptCalls.length === 0 &&
      unmatchedHost.sessionPromptCalls.length === 0 &&
      unmatchedHost.generateCalls.length === 0,
    "compose unmatched select value opened prompt or sent",
  );
  assert(
    unmatchedHost.toasts.at(-1)?.variant === "warning" &&
      /"99"/.test(unmatchedHost.toasts.at(-1)?.message ?? "") &&
      /does not match any row/.test(unmatchedHost.toasts.at(-1)?.message ?? ""),
    "compose unmatched select toast did not warn with the value",
  );
  assert(unmatchedBefore === unmatchedAfter, "compose unmatched select mutated the board");
  logJson("COMPOSE_UNMATCHED_JSON", {
    result: unmatchedResult,
    selectCalls: unmatchedHost.selectCalls,
    promptCalls: unmatchedHost.promptCalls,
    sessionPromptCalls: unmatchedHost.sessionPromptCalls,
    generateCalls: unmatchedHost.generateCalls,
    toasts: unmatchedHost.toasts,
    boardUnchanged: unmatchedBefore === unmatchedAfter,
  });

  const noDialogHost = createHost(
    { type: "session", sessionID: "verify-session-compose-no-dialog" },
    42,
    { select: false, prompt: false },
  );
  await composePlugin.setup(noDialogHost.ctx);
  const noDialogCommand = noDialogHost.layers[0]().commands.find(
    (item) => item.id === COMPOSE_COMMAND_ID,
  );
  const noDialogResult = await noDialogCommand.run();
  assert(
    noDialogResult.ok === false && noDialogResult.reason === "no-dialog",
    "compose host without dialogs did not report no-dialog",
  );
  assert(
    noDialogHost.selectCalls.length === 0 &&
      noDialogHost.promptCalls.length === 0 &&
      noDialogHost.sessionPromptCalls.length === 0 &&
      noDialogHost.generateCalls.length === 0,
    "compose host without dialogs still called dialogs or sent",
  );
  assert(
    noDialogHost.toasts.at(-1)?.variant === "error",
    "compose host without dialogs toast not error",
  );
  logJson("COMPOSE_NODIALOG_JSON", {
    result: noDialogResult,
    selectCalls: noDialogHost.selectCalls,
    promptCalls: noDialogHost.promptCalls,
    sessionPromptCalls: noDialogHost.sessionPromptCalls,
    generateCalls: noDialogHost.generateCalls,
    toasts: noDialogHost.toasts,
  });

  const noSessionHost = createHost({ type: "home" });
  await composePlugin.setup(noSessionHost.ctx);
  const noSessionCommand = noSessionHost.layers[0]().commands.find(
    (item) => item.id === COMPOSE_COMMAND_ID,
  );
  const noSessionResult = await noSessionCommand.run("1");
  assert(
    noSessionResult.ok === false && noSessionResult.reason === "no-session",
    "compose non-session route was not rejected",
  );
  assert(
    noSessionHost.selectCalls.length === 0 &&
      noSessionHost.promptCalls.length === 0 &&
      noSessionHost.sessionPromptCalls.length === 0 &&
      noSessionHost.generateCalls.length === 0,
    "compose non-session route called dialog or sent",
  );
  assert(
    noSessionHost.toasts.at(-1)?.variant === "warning",
    "compose non-session toast not warning",
  );
  logJson("COMPOSE_NOSESSION_JSON", {
    result: noSessionResult,
    promptCalls: noSessionHost.promptCalls,
    selectCalls: noSessionHost.selectCalls,
    sessionPromptCalls: noSessionHost.sessionPromptCalls,
    generateCalls: noSessionHost.generateCalls,
    toasts: noSessionHost.toasts,
  });

  seedBoard(composeBoardPath, composeRows);
  const errorHost = createHost(
    { type: "session", sessionID: "verify-session-compose-error" },
    42,
    {
      selectAnswers: ["1"],
      promptAnswers: ["will fail"],
      sessionPromptError: new Error("simulated provider failure"),
    },
  );
  await composePlugin.setup(errorHost.ctx);
  const errorCommand = errorHost.layers[0]().commands.find(
    (item) => item.id === COMPOSE_COMMAND_ID,
  );
  const errorBefore = JSON.stringify(readBoard(composeBoardPath));
  const errorResult = await errorCommand.run();
  const errorAfter = JSON.stringify(readBoard(composeBoardPath));
  assert(
    errorResult.ok === false && errorResult.reason === "prompt-api-error",
    "compose session.prompt error was not reported",
  );
  assert(errorHost.sessionPromptCalls.length === 1, "compose error did not attempt session.prompt once");
  assert(errorHost.generateCalls.length === 0, "compose error fell back to session.generate");
  assert(
    errorHost.toasts.at(-1)?.variant === "error" &&
      /simulated provider failure/.test(errorHost.toasts.at(-1)?.message ?? ""),
    "compose session.prompt error toast mismatch",
  );
  assert(errorBefore === errorAfter, "compose session.prompt error mutated the board");
  logLine(`COMPOSE_ERROR_BOARD_UNCHANGED=${errorBefore === errorAfter}`);
  logJson("COMPOSE_ERROR_JSON", {
    result: errorResult,
    sessionPromptCalls: errorHost.sessionPromptCalls,
    generateCalls: errorHost.generateCalls,
    toasts: errorHost.toasts,
    board: readBoard(composeBoardPath),
  });

  const fallbackHost = createHost(
    { type: "session", sessionID: "verify-session-compose-fallback" },
    42,
    { select: false, promptAnswers: ["1", "fallback input"] },
  );
  await composePlugin.setup(fallbackHost.ctx);
  const fallbackCommand = fallbackHost.layers[0]().commands.find(
    (item) => item.id === COMPOSE_COMMAND_ID,
  );
  const fallbackResult = await fallbackCommand.run();
  assert(fallbackResult.ok === true, "compose prompt fallback failed");
  assert(fallbackHost.selectCalls.length === 0, "compose fallback used select");
  assert(
    fallbackHost.promptCalls[0]?.title === "Project row id" &&
      fallbackHost.promptCalls[1]?.title === "compose-alpha: waiting",
    "compose fallback prompt titles mismatch",
  );
  assert(
    fallbackHost.sessionPromptCalls.length === 1 &&
      fallbackHost.sessionPromptCalls[0].delivery === "queue" &&
      /fallback input$/.test(fallbackHost.sessionPromptCalls[0].text ?? ""),
    "compose fallback session.prompt text mismatch",
  );
  assert(fallbackHost.generateCalls.length === 0, "compose fallback called session.generate");
  logJson("COMPOSE_FALLBACK_JSON", {
    result: fallbackResult,
    promptCalls: fallbackHost.promptCalls,
    selectCalls: fallbackHost.selectCalls,
    sessionPromptCalls: fallbackHost.sessionPromptCalls,
    generateCalls: fallbackHost.generateCalls,
    toasts: fallbackHost.toasts,
    board: readBoard(composeBoardPath),
  });

  seedBoard(composeBoardPath, composeRows);
  const noPromptApiHost = createHost(
    { type: "session", sessionID: "verify-session-compose-no-prompt-api" },
    42,
    {
      selectAnswers: ["1"],
      promptAnswers: ["will not send"],
      sessionPrompt: false,
    },
  );
  await composePlugin.setup(noPromptApiHost.ctx);
  const noPromptApiCommand = noPromptApiHost.layers[0]().commands.find(
    (item) => item.id === COMPOSE_COMMAND_ID,
  );
  const noPromptApiBefore = JSON.stringify(readBoard(composeBoardPath));
  const noPromptApiResult = await noPromptApiCommand.run();
  const noPromptApiAfter = JSON.stringify(readBoard(composeBoardPath));
  assert(
    noPromptApiResult.ok === false && noPromptApiResult.reason === "no-prompt-api",
    "compose host without session.prompt did not report no-prompt-api",
  );
  assert(
    noPromptApiHost.sessionPromptCalls.length === 0 &&
      noPromptApiHost.generateCalls.length === 0,
    "compose host without session.prompt still called a send API",
  );
  assert(
    noPromptApiHost.toasts.at(-1)?.variant === "error" &&
      noPromptApiHost.toasts.at(-1)?.message ===
        "The session prompt API is unavailable.",
    "compose host without session.prompt toast mismatch",
  );
  assert(
    noPromptApiBefore === noPromptApiAfter,
    "compose host without session.prompt mutated the board",
  );
  logLine(`COMPOSE_NOPROMPTAPI_BOARD_UNCHANGED=${noPromptApiBefore === noPromptApiAfter}`);
  logJson("COMPOSE_NOPROMPTAPI_JSON", {
    result: noPromptApiResult,
    sessionPromptCalls: noPromptApiHost.sessionPromptCalls,
    generateCalls: noPromptApiHost.generateCalls,
    toasts: noPromptApiHost.toasts,
    board: readBoard(composeBoardPath),
  });

  seedBoard(composeBoardPath, composeRows);
  const suggestRuntime = createDriveSuggestionRuntime();
  const suggestHost = createHost(
    { type: "session", sessionID: "verify-session-compose-suggest" },
    42,
    {
      selectAnswers: ["2"],
      composeEditor: true,
      suggestionRuntime: suggestRuntime,
      contextOptions: { autocompleteDelay: 10 },
      sessionModel: {
        providerID: "verify-provider",
        modelID: "verify-model",
        variant: "fast",
      },
      generateTextResult: { text: "finish the beta port" },
    },
  );
  await composePlugin.setup(suggestHost.ctx);
  const suggestCommand = suggestHost.layers[0]().commands.find(
    (item) => item.id === COMPOSE_COMMAND_ID,
  );
  const suggestRun = suggestCommand.run();
  await waitFor(
    () => suggestHost.promptCalls.length === 1 && suggestionSlot(suggestHost),
  );
  suggestHost.typeEditor("finish the beta");
  await waitFor(() => suggestHost.experimentalGenerateCalls.length === 1);
  const suggestCall = suggestHost.experimentalGenerateCalls[0];
  const suggestModel = suggestCall.args.model;
  assert(
    suggestModel.providerID === "verify-provider" &&
      suggestModel.id === "verify-model" &&
      suggestModel.variant === "fast",
    "compose suggestion did not use the session model ref",
  );
  assert(
    /compose-beta: active work/.test(suggestCall.args.prompt) &&
      /finish the beta/.test(suggestCall.args.prompt),
    "compose suggestion prompt missing row context or draft",
  );
  await waitFor(() => ghostNode(suggestHost));
  const ghostBox = ghostNode(suggestHost);
  const ghostText = ghostBox.props.children;
  const ghostTextValue = ghostText.props.children.props.nodeValue;
  const activeLayer = suggestionLayer(suggestHost);
  assert(
    ghostBox.props.position === "absolute" &&
      ghostBox.props.height === 1 &&
      ghostBox.props.zIndex === 1000 &&
      ghostBox.props.left === suggestHost.editor.x + "finish the beta".length &&
      ghostBox.props.top === suggestHost.editor.y &&
      ghostText.props.wrapMode === "none" &&
      ghostTextValue === " port",
    "compose suggestion ghost text/position mismatch",
  );
  assert(
    activeLayer &&
      activeLayer.mode === "modal" &&
      activeLayer.priority === 10 &&
      activeLayer.enabled === true,
    "compose suggestion modal layer was not enabled while a suggestion was visible",
  );
  const acceptCommand = activeLayer.commands.find(
    (command) => command.id === suggestMod.SUGGEST_ACCEPT_COMMAND_ID,
  );
  assert(acceptCommand?.bind === "tab", "compose suggestion tab bind mismatch");
  logLine(
    `COMPOSE_SUGGEST_REQUEST model=${suggestModel.providerID}/${suggestModel.id} variant=${suggestModel.variant} promptHasRowContext=true promptHasDraft=true`,
  );
  logLine(
    `COMPOSE_SUGGEST_GHOST text=${JSON.stringify(ghostTextValue)} left=${ghostBox.props.left} top=${ghostBox.props.top} fg=${ghostText.props.fg} layerEnabled=${activeLayer.enabled}`,
  );
  assert(acceptCommand.run() === true, "compose suggestion tab accept did not handle");
  assert(
    suggestHost.editor.plainText === "finish the beta port",
    "compose suggestion tab accept did not set editor text",
  );
  assert(ghostNode(suggestHost) === null, "compose suggestion ghost stayed visible after accept");
  const layerAfterAccept = suggestionLayer(suggestHost);
  assert(
    layerAfterAccept.enabled === false,
    "compose suggestion modal layer stayed enabled after accept",
  );
  logLine(
    `COMPOSE_SUGGEST_ACCEPT text=${JSON.stringify(suggestHost.editor.plainText)} ghostHidden=true layerEnabled=${layerAfterAccept.enabled}`,
  );
  suggestHost.confirmPrompt();
  const suggestResult = await suggestRun;
  assert(suggestResult.ok === true, "compose suggestion flow did not send");
  assert(
    /finish the beta port$/.test(suggestHost.sessionPromptCalls.at(-1)?.text ?? "") &&
      suggestHost.sessionPromptCalls.at(-1)?.delivery === "queue" &&
      suggestHost.generateCalls.length === 0,
    "compose suggestion accept did not send the accepted editor text through session.prompt",
  );
  logJson("COMPOSE_SUGGEST_JSON", {
    model: suggestModel,
    promptHasRowContext: /compose-beta: active work/.test(suggestCall.args.prompt),
    promptHasDraft: /finish the beta/.test(suggestCall.args.prompt),
    ghost: {
      text: ghostTextValue,
      left: ghostBox.props.left,
      top: ghostBox.props.top,
      fg: ghostText.props.fg,
      layerEnabled: activeLayer.enabled,
      mode: activeLayer.mode,
      priority: activeLayer.priority,
      tabBind: acceptCommand.bind,
    },
    accepted: {
      editorText: suggestHost.editor.plainText,
      ghostHidden: ghostNode(suggestHost) === null,
      layerEnabled: layerAfterAccept.enabled,
    },
    result: suggestResult,
    sessionPromptCalls: suggestHost.sessionPromptCalls.slice(-1),
    generateCalls: suggestHost.generateCalls.length,
    experimentalGenerateCalls: suggestHost.experimentalGenerateCalls.map(
      (call) => call.args,
    ),
  });

  // Custom compose dialog: the suggestion ghost lives in the dialog tree, so
  // Tab accept, word accept, Esc dismiss, space typing, and Enter submit all
  // exercise the custom dialog's keymap layers and reactive tree.
  seedBoard(composeBoardPath, composeRows);
  const dialogRuntime = createDriveDialogRuntime();
  const dialogHost = createHost(
    { type: "session", sessionID: "verify-session-compose-dialog" },
    42,
    {
      selectAnswers: ["2"],
      prompt: false,
      dialogShow: true,
      suggestionRuntime: dialogRuntime,
      contextOptions: { autocompleteDelay: 10 },
      sessionModel: {
        providerID: "verify-provider",
        modelID: "verify-model",
        variant: "fast",
      },
      generateTextResult: { text: "finish the beta port now" },
    },
  );
  await composePlugin.setup(dialogHost.ctx);
  const dialogComposeCommand = dialogHost.layers[0]().commands.find(
    (item) => item.id === COMPOSE_COMMAND_ID,
  );
  assert(dialogComposeCommand, "compose command missing on custom dialog host");
  const dialogRun = dialogComposeCommand.run();
  await waitFor(
    () => dialogHost.dialogState.showCalls === 1 && dialogHost.dialogState.shown,
  );
  assert(dialogHost.promptCalls.length === 0, "custom dialog must not call dialog.prompt");
  const firstControls = dialogControls(dialogHost);
  const dialogRoot = firstControls.root;
  const dialogTextarea = firstControls.textarea;
  assert(dialogRoot.type === "box", "custom dialog root must be a box");
  assert(dialogRoot.props.flexDirection === "column", "custom dialog root must be a column");
  assert(dialogTextarea.props.height === 1, "dialog textarea must be single-line");
  assert(dialogTextarea.props.wrapMode === "none", "dialog textarea wrapMode must be none");
  assert(
    dialogTextarea.props.placeholder === "What do you want to do with this project?",
    "dialog textarea placeholder mismatch",
  );
  dialogRoot.x = 20;
  dialogRoot.y = 5;
  dialogTextarea.x = 60;
  dialogTextarea.y = 12;
  dialogTextarea.width = 50;
  dialogHost.renderer.currentFocusedEditor = dialogTextarea;
  await waitFor(() => dialogTextarea.focusCalls > 0);
  assert(dialogTextarea.focused === true, "dialog textarea was not focused after layout");
  const dialogEscape = dialogEscapeLayer(dialogHost);
  assert(
    dialogEscape?.layer?.mode === "modal" &&
      dialogEscape.layer.target?.() === dialogTextarea &&
      dialogEscape.layer.enabled === true,
    "compose escape layer must be modal and scoped to the dialog textarea",
  );
  logLine(
    `COMPOSE_DIALOG_OPEN showCalls=${dialogHost.dialogState.showCalls} focused=true clearCalls=${dialogHost.dialogState.clearCalls}`,
  );

  typeDialogOwner(dialogTextarea, "finish the beta");
  await waitFor(() => dialogHost.experimentalGenerateCalls.length === 1);
  const dialogCall = dialogHost.experimentalGenerateCalls[0];
  assert(
    dialogCall.args.model.providerID === "verify-provider" &&
      dialogCall.args.model.id === "verify-model" &&
      dialogCall.args.model.variant === "fast",
    "custom dialog suggestion did not use the session model ref",
  );
  assert(
    /compose-beta: active work/.test(dialogCall.args.prompt) &&
      /finish the beta/.test(dialogCall.args.prompt),
    "custom dialog suggestion prompt missing row context or draft",
  );
  await waitFor(
    () =>
      suggestionLayer(dialogHost)?.enabled === true &&
      Boolean(
        findDialogNode(
          dialogRoot,
          (node) => node.type === "box" && node.props.position === "absolute",
        ),
      ),
  );
  const dialogGhostBox = findDialogNode(
    dialogRoot,
    (node) => node.type === "box" && node.props.position === "absolute",
  );
  const dialogGhostText = findDialogNode(dialogGhostBox, (node) => node.type === "text");
  const expectedGhostLeft = 60 + "finish the beta".length - 20;
  assert(
    dialogGhostBox.props.height === 1 &&
      dialogGhostBox.props.zIndex === 1000 &&
      dialogGhostBox.props.left === expectedGhostLeft &&
      dialogGhostBox.props.top === 7,
    "custom dialog ghost position relative to dialog root mismatch",
  );
  const dialogGhostLeftAtPaint = dialogGhostBox.props.left;
  const dialogGhostTopAtPaint = dialogGhostBox.props.top;
  assert(
    dialogGhostText.props.wrapMode === "none" &&
      dialogGhostText.props.fg === "#9398a2" &&
      dialogGhostText.props.reactiveChildren?.() === " port now",
    "custom dialog ghost text/theme mismatch",
  );
  const dialogSuggestLayer = suggestionLayer(dialogHost);
  assert(
    dialogSuggestLayer.mode === "modal" &&
      dialogSuggestLayer.priority === 10 &&
      dialogSuggestLayer.enabled === true,
    "custom dialog suggestion layer was not enabled while ghost visible",
  );
  const dialogAcceptCommand = dialogSuggestLayer.commands.find(
    (command) => command.id === suggestMod.SUGGEST_ACCEPT_COMMAND_ID,
  );
  assert(dialogAcceptCommand?.bind === "tab", "custom dialog tab accept bind mismatch");
  assert(dialogAcceptCommand.run() === true, "custom dialog tab accept did not handle");
  assert(
    dialogTextarea.plainText === "finish the beta port now",
    "custom dialog tab accept did not set textarea text",
  );
  // Mirror the host textarea's content-changed event for the programmatic owner
  // accept edit so the hijack guard sees the owner's accepted draft.
  dialogTextarea.props.onContentChange?.();
  assert(
    findDialogNode(dialogRoot, (node) => node.type === "box" && node.props.position === "absolute") ===
      undefined,
    "custom dialog ghost stayed mounted after Tab accept",
  );
  assert(
    dialogControls(dialogHost).textarea === dialogTextarea,
    "custom dialog textarea disappeared after Tab accept under host dynamic-insert semantics",
  );
  assert(
    suggestionLayer(dialogHost).enabled === false,
    "custom dialog suggestion layer stayed enabled after Tab accept",
  );
  const dialogTextareaAfterTab = dialogControls(dialogHost).textarea === dialogTextarea;
  logLine(
    `COMPOSE_DIALOG_TAB text=${JSON.stringify(dialogTextarea.plainText)} ghostHidden=true layerEnabled=${suggestionLayer(dialogHost).enabled} textareaMounted=${dialogTextareaAfterTab}`,
  );

  // Word accept with remainder.
  typeDialogOwner(dialogTextarea, "finish the beta", { replace: true });
  await waitFor(
    () =>
      dialogHost.experimentalGenerateCalls.length >= 2 &&
      suggestionLayer(dialogHost)?.enabled === true &&
      Boolean(
        findDialogNode(
          dialogRoot,
          (node) =>
            node.type === "text" && node.props.reactiveChildren?.() === " port now",
        ),
      ),
  );
  const wordLayer = suggestionLayer(dialogHost);
  const dialogWordCommand = wordLayer.commands.find(
    (command) => command.id === suggestMod.SUGGEST_ACCEPT_WORD_COMMAND_ID,
  );
  assert(dialogWordCommand?.bind === "alt+right,alt+f,ctrl+right", "word accept bind mismatch");
  assert(dialogWordCommand.run() === true, "custom dialog word accept did not handle");
  assert(
    dialogTextarea.plainText === "finish the beta port ",
    "custom dialog word accept did not set one word plus trailing space",
  );
  dialogTextarea.props.onContentChange?.();
  const dialogRemainder = findDialogNode(
    dialogRoot,
    (node) => node.type === "text" && node.props.reactiveChildren?.() === "now",
  );
  assert(dialogRemainder, "custom dialog word accept did not keep the remainder ghost");
  assert(suggestionLayer(dialogHost).enabled === true, "remainder ghost layer should stay enabled");
  logLine(
    `COMPOSE_DIALOG_WORD text=${JSON.stringify(dialogTextarea.plainText)} remainder=${JSON.stringify(dialogRemainder.props.reactiveChildren?.())} layerEnabled=${suggestionLayer(dialogHost).enabled}`,
  );

  // Esc dismisses the suggestion without closing the dialog.
  const dismissCommand = suggestionLayer(dialogHost).commands.find(
    (command) => command.id === suggestMod.SUGGEST_DISMISS_COMMAND_ID,
  );
  assert(dismissCommand?.bind === "escape", "dismiss bind mismatch");
  assert(dismissCommand.run() === true, "custom dialog escape dismiss did not handle");
  assert(
    dialogHost.dialogState.clearCalls === 0,
    "escape dismiss closed the custom dialog",
  );
  assert(dialogHost.dialogState.shown, "custom dialog content disappeared after escape dismiss");
  assert(
    dialogControls(dialogHost).textarea === dialogTextarea,
    "custom dialog textarea disappeared after escape dismiss",
  );
  assert(
    findDialogNode(dialogRoot, (node) => node.type === "box" && node.props.position === "absolute") ===
      undefined,
    "custom dialog ghost stayed mounted after escape dismiss",
  );
  const dialogTextareaAfterEscape = dialogControls(dialogHost).textarea === dialogTextarea;
  assert(
    dialogTextareaAfterEscape,
    "custom dialog textarea disappeared after escape dismiss under host dynamic-insert semantics",
  );
  logLine(
    `COMPOSE_DIALOG_ESC cleared=${dialogHost.dialogState.clearCalls} dialogOpen=${Boolean(dialogHost.dialogState.shown)} layerEnabled=${suggestionLayer(dialogHost).enabled} textareaMounted=${dialogTextareaAfterEscape}`,
  );

  // A fresh ghost, then typing a space must hide it without crashing/closing.
  typeDialogOwner(dialogTextarea, "finish the beta", { replace: true });
  await waitFor(
    () =>
      dialogHost.experimentalGenerateCalls.length >= 3 &&
      suggestionLayer(dialogHost)?.enabled === true,
  );
  typeDialogOwner(dialogTextarea, " ");
  assert(
    dialogHost.dialogState.clearCalls === 0,
    "typing space cleared the custom dialog",
  );
  assert(
    suggestionLayer(dialogHost).enabled === false,
    "typing space left the suggestion layer enabled",
  );
  assert(
    findDialogNode(dialogRoot, (node) => node.type === "box" && node.props.position === "absolute") ===
      undefined,
    "typing space left the ghost box mounted",
  );
  assert(dialogHost.dialogState.shown, "typing space unmounted the custom dialog");
  assert(
    dialogControls(dialogHost).textarea === dialogTextarea,
    "typing space replaced the dialog textarea",
  );
  const dialogTextareaAfterSpace = dialogControls(dialogHost).textarea === dialogTextarea;
  assert(
    dialogControls(dialogHost).root === dialogRoot &&
      flattenDialogNodes(dialogRoot).filter((node) => node.type === "textarea").length === 1,
    "typing space cleared the dialog static children under host dynamic-insert semantics",
  );
  logLine(
    `COMPOSE_DIALOG_SPACE cleared=${dialogHost.dialogState.clearCalls} dialogOpen=${Boolean(dialogHost.dialogState.shown)} layerEnabled=${suggestionLayer(dialogHost).enabled} textareaMounted=${dialogTextareaAfterSpace}`,
  );

  // Enter is handled only by the compose textarea's own onKeyDown handler.
  // The plugin must not register the host dialog.prompt.submit command id.
  assert(
    dialogLayerCommand(dialogHost, "dialog.prompt.submit") === undefined,
    "custom dialog must not register the host dialog.prompt.submit command id",
  );
  // A human pause after typing keeps the owner's submit outside the burst
  // window before pressing Enter.
  await new Promise((resolve) => setTimeout(resolve, 300));
  dialogTextarea.plainText = "finish the beta port ";
  dialogTextarea.gotoLineEnd();
  const { event: enterEvent, handled: enterHandled } = pressDialogEnter(dialogTextarea);
  assert(enterHandled === true, "custom dialog textarea Enter handler did not submit");
  assert(
    enterEvent.preventDefaultCalls === 1 && enterEvent.stopPropagationCalls === 1,
    "custom dialog Enter handler did not prevent/stop propagation",
  );
  const dialogResult = await dialogRun;
  assert(dialogResult.ok === true, "custom dialog compose did not send");
  const dialogPromptCall = dialogHost.sessionPromptCalls.at(-1);
  assert(
    dialogPromptCall &&
      /finish the beta port$/.test(dialogPromptCall.text ?? "") &&
      dialogPromptCall.delivery === "queue" &&
      dialogHost.generateCalls.length === 0,
    "custom dialog Enter did not send through session.prompt with delivery queue",
  );
  assert(dialogHost.dialogState.clearCalls === 1, "custom dialog clear count mismatch");
  assert(
    dialogLayerCommand(dialogHost, "dialog.prompt.submit") === undefined,
    "custom dialog must not register dialog.prompt.submit after finish",
  );
  assert(
    dialogEscapeLayer(dialogHost).layer.enabled === false,
    "custom dialog escape layer stayed enabled after finish",
  );
  logLine(
    `COMPOSE_DIALOG_ENTER ok=true delivery=${dialogPromptCall.delivery} sentTail=${JSON.stringify(dialogPromptCall.text.split("\n\n").at(-1))} generateCalls=${dialogHost.generateCalls.length}`,
  );
  logJson("COMPOSE_DIALOG_JSON", {
    rootFlexDirection: dialogRoot.props.flexDirection,
    textarea: {
      height: dialogTextarea.props.height,
      wrapMode: dialogTextarea.props.wrapMode,
      focused: dialogTextarea.focused,
    },
    ghost: {
      text: " port now",
      left: dialogGhostLeftAtPaint,
      top: dialogGhostTopAtPaint,
      relativeRootX: dialogRoot.x,
      relativeRootY: dialogRoot.y,
    },
    tab: {
      text: "finish the beta port now",
      ghostHidden: true,
      layerEnabled: false,
      textareaMounted: dialogTextareaAfterTab,
    },
    word: {
      text: "finish the beta port ",
      remainder: "now",
      layerEnabledAfterDismiss: false,
    },
    escape: {
      cleared: 0,
      dialogOpen: true,
      textareaMounted: dialogTextareaAfterEscape,
    },
    space: {
      cleared: 0,
      dialogOpen: true,
      layerEnabled: false,
      textareaMounted: dialogTextareaAfterSpace,
      staticChildrenMounted:
        dialogRoot.props.children !== undefined &&
        flattenDialogNodes(dialogRoot).filter((node) => node.type === "textarea").length === 1,
    },
    enter: {
      ok: dialogResult.ok,
      delivery: dialogPromptCall.delivery,
      sentTail: dialogPromptCall.text.split("\n\n").at(-1),
      generateCalls: dialogHost.generateCalls.length,
      clearCalls: dialogHost.dialogState.clearCalls,
    },
    experimentalGenerateCalls: dialogHost.experimentalGenerateCalls.map(
      (call) => call.args,
    ),
  });

  // Moshi prompt arrival / host dialog hijack regression: the host firing the
  // shared dialog.prompt.submit id or pushing another dialog must never submit
  // the partial compose draft or clear the interrupting dialog.
  dialogHost.setSelectAnswers(["2"]);
  const hijackRun = dialogComposeCommand.run();
  await waitFor(
    () => dialogHost.dialogState.showCalls === 2 && dialogHost.dialogState.shown,
  );
  const hijackControls = dialogControls(dialogHost);
  const hijackTextarea = hijackControls.textarea;
  dialogHost.renderer.currentFocusedEditor = hijackTextarea;
  hijackTextarea.plainText = "finish the beta";
  hijackTextarea.gotoLineEnd();
  let hostSubmitRegistered = false;
  for (const getLayer of dialogHost.layerFactories) {
    const layer = getLayer();
    for (const command of layer?.commands ?? []) {
      if (command.id === "dialog.prompt.submit") hostSubmitRegistered = true;
    }
  }
  assert(
    hostSubmitRegistered === false,
    "compose layers must never register the host dialog.prompt.submit command id",
  );
  const sentBeforeHijack = dialogHost.sessionPromptCalls.length;
  assert(
    hostDispatchCommand(dialogHost, "dialog.prompt.submit", hijackTextarea) === false,
    "host dialog.prompt.submit must not reach a compose command",
  );
  assert(
    dialogHost.sessionPromptCalls.length === sentBeforeHijack &&
      dialogHost.dialogState.clearCalls === 1,
    "host dialog.prompt.submit must not send or clear the compose dialog",
  );
  dialogHost.pushHostDialog("Moshi prompt");
  const hijackResult = await hijackRun;
  assert(
    hijackResult.ok === false &&
      hijackResult.reason === "interrupted" &&
      hijackResult.draft === "finish the beta",
    "pushed Moshi dialog must interrupt compose without sending the partial draft",
  );
  assert(
    dialogHost.sessionPromptCalls.length === sentBeforeHijack,
    "interrupted compose sent a partial prompt",
  );
  assert(
    dialogHost.dialogState.clearCalls === 1,
    "interrupted compose cleared the host Moshi dialog",
  );
  assert(
    dialogHost.dialogState.shown?.props?.children === "Moshi prompt",
    "host Moshi dialog was not left on top",
  );
  assert(
    hijackTextarea.plainText === "finish the beta",
    "typed draft text was lost on interrupt",
  );
  assert(
    dialogEscapeLayer(dialogHost).layer.enabled === false,
    "compose escape layer stayed enabled after interrupt",
  );
  const toastCountAfterInterrupt = dialogHost.toasts.length;
  const clearCountAfterInterrupt = dialogHost.dialogState.clearCalls;
  const promptCountAfterInterrupt = dialogHost.sessionPromptCalls.length;
  hijackTextarea.plainText = `${hijackTextarea.plainText} late Moshi text`;
  hijackTextarea.props.onContentChange?.();
  const lateEnter = pressDialogEnter(hijackTextarea);
  assert(
    lateEnter.handled === true &&
      dialogHost.sessionPromptCalls.length === promptCountAfterInterrupt &&
      dialogHost.toasts.length === toastCountAfterInterrupt &&
      dialogHost.dialogState.clearCalls === clearCountAfterInterrupt &&
      dialogHost.dialogState.shown?.props?.children === "Moshi prompt",
    "old compose textarea handlers were not inert after a host dialog stacked on top",
  );
  logLine(
    `COMPOSE_DIALOG_HIJACK host_submit_layer=false host_submit_sent=false sent_on_moshi=0 result=${hijackResult.reason} draft=${JSON.stringify(hijackResult.draft)} draft_kept=true clear_calls=${dialogHost.dialogState.clearCalls}`,
  );
  logLine(
    `COMPOSE_DIALOG_HIJACK_STACK old_handlers_inert=true sent_on_moshi=0 toast_unchanged=true dialog_on_top=${JSON.stringify(dialogHost.dialogState.shown?.props?.children ?? "")}`,
  );

  // Moshi injection journey: owner types "hello", a Moshi content change with
  // no keystroke is stripped into the incoming queue, its Enter is blocked
  // with an info toast and no session.prompt call, and the owner's next Enter
  // sends only "hello" then opens a separate dialog for the Moshi message.
  dialogHost.setSelectAnswers(["2"]);
  const injectionRun = dialogComposeCommand.run();
  await waitFor(
    () => dialogHost.dialogState.showCalls === 3 && dialogHost.dialogState.shown,
  );
  const injectionControls = dialogControls(dialogHost);
  const injectionTextarea = injectionControls.textarea;
  dialogHost.renderer.currentFocusedEditor = injectionTextarea;
  const promptCountBeforeInjection = dialogHost.sessionPromptCalls.length;
  const clearCountBeforeInjection = dialogHost.dialogState.clearCalls;
  const toastCountBeforeInjection = dialogHost.toasts.length;
  typeDialogOwner(injectionTextarea, "hello");
  assert(injectionTextarea.plainText === "hello", "owner typing did not update dialog draft");
  dialogHost.injectFocusedText(" Moshi prompt text that must never send");
  const restoredDraft = injectionTextarea.plainText;
  assert(
    restoredDraft === "hello",
    "injected Moshi content change was not stripped back to the owner draft",
  );
  const injectedEnter = pressDialogEnter(injectionTextarea);
  const sentOnMoshi = dialogHost.sessionPromptCalls.length - promptCountBeforeInjection;
  const blockedToast = dialogHost.toasts.at(-1);
  assert(
    injectedEnter.handled === true &&
      injectedEnter.event.preventDefaultCalls === 1 &&
      injectedEnter.event.stopPropagationCalls === 1 &&
      sentOnMoshi === 0 &&
      dialogHost.dialogState.showCalls === 3 &&
      Boolean(dialogHost.dialogState.shown) &&
      dialogHost.dialogState.clearCalls === clearCountBeforeInjection &&
      dialogHost.toasts.length > toastCountBeforeInjection &&
      blockedToast?.variant === "info" &&
      /Incoming message while composing/.test(blockedToast?.message ?? "") &&
      /press Enter again/.test(blockedToast?.message ?? "") &&
      /will open when this dialog closes/.test(blockedToast?.message ?? ""),
    "Moshi content burst plus Enter was not blocked with draft kept and info toast",
  );
  logLine(
    `COMPOSE_DIALOG_HIJACK_ENTER blocked=true sent_on_moshi=${sentOnMoshi} draft_kept=${JSON.stringify(restoredDraft)} toast=${JSON.stringify(blockedToast?.message ?? "")} clear_calls=${dialogHost.dialogState.clearCalls - clearCountBeforeInjection}`,
  );
  const ownerEnter = pressDialogEnter(injectionTextarea);
  assert(ownerEnter.handled === true, "owner second Enter was not handled");
  await waitFor(
    () =>
      dialogHost.sessionPromptCalls.length === promptCountBeforeInjection + 1 &&
      dialogHost.dialogState.showCalls === 4 &&
      dialogHost.dialogState.shown,
  );
  const injectionPrompt = dialogHost.sessionPromptCalls.at(-1);
  const injectionTail = injectionPrompt?.text?.split("\n\n").at(-1) ?? "";
  const hijackSent = injectionPrompt?.text?.includes("Moshi") ?? false;
  assert(
    injectionPrompt &&
      injectionTail === "hello" &&
      !hijackSent &&
      injectionPrompt.delivery === "queue" &&
      dialogHost.dialogState.clearCalls === clearCountBeforeInjection + 1,
    "owner second Enter did not send only the owner draft and close compose",
  );
  logLine(
    `COMPOSE_DIALOG_HIJACK_OWNER_ENTER ok=true sentTail=${JSON.stringify(injectionTail)} hijack_sent=${hijackSent} clear_calls=${dialogHost.dialogState.clearCalls - clearCountBeforeInjection}`,
  );

  // The captured legitimate Moshi message opens in its own dialog after
  // compose is fully closed: prefilled, focused at the end, no suggestions.
  const incomingMessage = "Moshi prompt text that must never send";
  const incomingControls = dialogControls(dialogHost);
  const incomingTextarea = incomingControls.textarea;
  assert(
    incomingTextarea.plainText === incomingMessage,
    "incoming message dialog was not prefilled with the captured Moshi message",
  );
  assert(
    findDialogNode(
      incomingControls.root,
      (node) =>
        node.type === "text" &&
        node.props?.children?.props?.nodeValue === "Incoming message",
    ),
    "incoming message dialog title mismatch",
  );
  dialogHost.renderer.currentFocusedEditor = incomingTextarea;
  await waitFor(() => incomingTextarea.focusCalls > 0);
  assert(
    incomingTextarea.focused === true &&
      incomingTextarea.visualCursor?.visualCol === incomingMessage.length,
    "incoming message dialog did not focus the end of the prefilled text",
  );
  const experimentalBeforeIncoming = dialogHost.experimentalGenerateCalls.length;
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert(
    dialogHost.experimentalGenerateCalls.length === experimentalBeforeIncoming,
    "incoming message dialog requested compose suggestions",
  );
  assert(
    findDialogNode(
      incomingControls.root,
      (node) => node.type === "box" && node.props.position === "absolute",
    ) === undefined,
    "incoming message dialog attached a suggestion ghost",
  );
  logLine(
    `COMPOSE_DIALOG_INCOMING_INIT title="Incoming message" prefilled=${JSON.stringify(incomingTextarea.plainText)} focused=true generate_calls=${dialogHost.experimentalGenerateCalls.length - experimentalBeforeIncoming}`,
  );
  const incomingEnter = pressDialogEnter(incomingTextarea);
  assert(incomingEnter.handled === true, "incoming dialog Enter was not handled");
  const injectionResult = await injectionRun;
  const incomingPrompt = dialogHost.sessionPromptCalls.at(-1);
  assert(
    injectionResult.ok === true &&
      injectionResult.incoming?.sent === true &&
      injectionResult.incoming?.text === incomingMessage &&
      dialogHost.sessionPromptCalls.length === promptCountBeforeInjection + 2 &&
      incomingPrompt?.text === incomingMessage &&
      incomingPrompt?.delivery === "queue" &&
      !incomingPrompt?.text?.includes("compose-beta") &&
      dialogHost.dialogState.clearCalls === clearCountBeforeInjection + 2,
    "incoming message dialog did not send the Moshi message as a plain user turn after compose",
  );
  logLine(
    `COMPOSE_DIALOG_INCOMING_ENTER sent=true text=${JSON.stringify(incomingPrompt?.text)} rowPrefix=false delivery=${incomingPrompt?.delivery} clear_calls=${dialogHost.dialogState.clearCalls - clearCountBeforeInjection}`,
  );
  logJson("COMPOSE_DIALOG_HIJACK_JSON", {
    injected: {
      ownerDraft: "hello",
      restoredDraft,
      sentOnMoshi,
      blockedToast: blockedToast?.message,
      blockedVariant: blockedToast?.variant,
      clearDelta: 0,
    },
    ownerEnter: {
      ok: injectionResult.ok,
      sentTail: injectionTail,
      hijackSent,
      clearCalls: 1,
    },
    incoming: {
      sent: injectionResult.incoming?.sent,
      text: injectionResult.incoming?.text,
      prefilled: incomingTextarea.plainText === incomingMessage,
      title: "Incoming message",
      focusedEnd: true,
      rowPrefix: false,
      delivery: incomingPrompt?.delivery,
      generateCalls: dialogHost.experimentalGenerateCalls.length - experimentalBeforeIncoming,
      clearCalls: 2,
    },
  });

  // Esc on the incoming message dialog cancels the message with no send, and
  // a queued incoming message is still presented after compose is cancelled.
  dialogHost.setSelectAnswers(["2"]);
  const cancelRun = dialogComposeCommand.run();
  await waitFor(
    () => dialogHost.dialogState.showCalls === 5 && dialogHost.dialogState.shown,
  );
  const cancelTextarea = dialogControls(dialogHost).textarea;
  dialogHost.renderer.currentFocusedEditor = cancelTextarea;
  const promptCountBeforeCancel = dialogHost.sessionPromptCalls.length;
  const clearCountBeforeCancel = dialogHost.dialogState.clearCalls;
  typeDialogOwner(cancelTextarea, "unsent draft");
  dialogHost.injectFocusedText(" Moshi cancel-check message");
  assert(
    cancelTextarea.plainText === "unsent draft",
    "cancelled compose draft was altered by the Moshi burst",
  );
  const cancelEscape = dialogEscapeLayer(dialogHost);
  assert(
    cancelEscape?.layer?.target?.() === cancelTextarea,
    "compose escape layer was not scoped to the compose textarea",
  );
  cancelEscape.command.run();
  await waitFor(
    () => dialogHost.dialogState.showCalls === 6 && dialogHost.dialogState.shown,
  );
  const cancelIncomingControls = dialogControls(dialogHost);
  const cancelIncomingTextarea = cancelIncomingControls.textarea;
  assert(
    cancelIncomingTextarea.plainText === "Moshi cancel-check message",
    "cancelled compose did not present the queued incoming message",
  );
  dialogHost.renderer.currentFocusedEditor = cancelIncomingTextarea;
  await waitFor(() => cancelIncomingTextarea.focusCalls > 0);
  const cancelIncomingEscape = dialogEscapeLayer(dialogHost);
  assert(
    cancelIncomingEscape?.layer?.target?.() === cancelIncomingTextarea,
    "incoming dialog escape layer was not scoped to its textarea",
  );
  cancelIncomingEscape.command.run();
  const cancelIncomingResult = await cancelRun;
  assert(
    cancelIncomingResult.ok === false &&
      cancelIncomingResult.reason === "cancelled" &&
      cancelIncomingResult.incoming?.sent === false &&
      cancelIncomingResult.incoming?.text === "Moshi cancel-check message" &&
      dialogHost.sessionPromptCalls.length === promptCountBeforeCancel &&
      dialogHost.dialogState.clearCalls === clearCountBeforeCancel + 2,
    "Esc on the incoming message dialog sent or failed to cancel",
  );
  logLine(
    `COMPOSE_DIALOG_INCOMING_ESC sent=0 cancelled=true compose_cancelled=true clear_calls=${dialogHost.dialogState.clearCalls - clearCountBeforeCancel}`,
  );

  // Two distinct Moshi bursts during one compose session queue and present one
  // after another; an immediate identical repeat is deduped (multi-chunk paste).
  dialogHost.setSelectAnswers(["2"]);
  const queueRun = dialogComposeCommand.run();
  await waitFor(
    () => dialogHost.dialogState.showCalls === 7 && dialogHost.dialogState.shown,
  );
  const queueTextarea = dialogControls(dialogHost).textarea;
  dialogHost.renderer.currentFocusedEditor = queueTextarea;
  const promptCountBeforeQueue = dialogHost.sessionPromptCalls.length;
  const clearCountBeforeQueue = dialogHost.dialogState.clearCalls;
  typeDialogOwner(queueTextarea, "hello");
  dialogHost.injectFocusedText(" Moshi first queued message");
  dialogHost.injectFocusedText(" Moshi first queued message");
  dialogHost.injectFocusedText(" Moshi second queued message");
  assert(
    queueTextarea.plainText === "hello",
    "queued bursts altered the owner draft",
  );
  const queueBlocked = pressDialogEnter(queueTextarea);
  assert(
    queueBlocked.handled === true &&
      dialogHost.sessionPromptCalls.length === promptCountBeforeQueue,
    "queued bursts were not blocked from sending",
  );
  pressDialogEnter(queueTextarea);
  await waitFor(
    () =>
      dialogHost.sessionPromptCalls.length === promptCountBeforeQueue + 1 &&
      dialogHost.dialogState.showCalls === 8 &&
      dialogHost.dialogState.shown,
  );
  const firstIncoming = dialogControls(dialogHost);
  assert(
    firstIncoming.textarea.plainText === "Moshi first queued message",
    "first queued incoming message was not presented first",
  );
  dialogHost.renderer.currentFocusedEditor = firstIncoming.textarea;
  await waitFor(() => firstIncoming.textarea.focusCalls > 0);
  pressDialogEnter(firstIncoming.textarea);
  await waitFor(
    () =>
      dialogHost.sessionPromptCalls.length === promptCountBeforeQueue + 2 &&
      dialogHost.dialogState.showCalls === 9 &&
      dialogHost.dialogState.shown,
  );
  const secondIncoming = dialogControls(dialogHost);
  assert(
    secondIncoming.textarea.plainText === "Moshi second queued message",
    "second queued incoming message was not presented after the first",
  );
  dialogHost.renderer.currentFocusedEditor = secondIncoming.textarea;
  await waitFor(() => secondIncoming.textarea.focusCalls > 0);
  pressDialogEnter(secondIncoming.textarea);
  const queueResult = await queueRun;
  const queuePrompts = dialogHost.sessionPromptCalls.slice(promptCountBeforeQueue);
  assert(
    queueResult.ok === true &&
      Array.isArray(queueResult.incomingMessages) &&
      queueResult.incomingMessages.length === 2 &&
      queueResult.incomingMessages[0].sent === true &&
      queueResult.incomingMessages[0].text === "Moshi first queued message" &&
      queueResult.incomingMessages[1].sent === true &&
      queueResult.incomingMessages[1].text === "Moshi second queued message" &&
      queuePrompts.length === 3 &&
      queuePrompts[0].text.split("\n\n").at(-1) === "hello" &&
      queuePrompts[1].text === "Moshi first queued message" &&
      queuePrompts[2].text === "Moshi second queued message" &&
      queuePrompts.every((call) => call.delivery === "queue") &&
      dialogHost.dialogState.clearCalls === clearCountBeforeQueue + 3,
    "two-burst incoming queue did not dedupe, present in order, and send both messages",
  );
  logLine(
    `COMPOSE_DIALOG_INCOMING_QUEUE bursts=2 deduped=true presented=2 sent=2 text1="Moshi first queued message" text2="Moshi second queued message" clear_calls=${dialogHost.dialogState.clearCalls - clearCountBeforeQueue}`,
  );

  // A burst arriving while the incoming message dialog is open is captured for
  // the next dialog and never alters the current message textarea.
  dialogHost.setSelectAnswers(["2"]);
  const duringRun = dialogComposeCommand.run();
  await waitFor(
    () => dialogHost.dialogState.showCalls === 10 && dialogHost.dialogState.shown,
  );
  const duringTextarea = dialogControls(dialogHost).textarea;
  dialogHost.renderer.currentFocusedEditor = duringTextarea;
  const promptCountBeforeDuring = dialogHost.sessionPromptCalls.length;
  const clearCountBeforeDuring = dialogHost.dialogState.clearCalls;
  typeDialogOwner(duringTextarea, "hello");
  dialogHost.injectFocusedText(" Moshi outer message");
  pressDialogEnter(duringTextarea);
  pressDialogEnter(duringTextarea);
  await waitFor(
    () =>
      dialogHost.sessionPromptCalls.length === promptCountBeforeDuring + 1 &&
      dialogHost.dialogState.showCalls === 11 &&
      dialogHost.dialogState.shown,
  );
  const outerControls = dialogControls(dialogHost);
  const outerTextarea = outerControls.textarea;
  assert(
    outerTextarea.plainText === "Moshi outer message",
    "outer incoming message dialog was not prefilled",
  );
  dialogHost.renderer.currentFocusedEditor = outerTextarea;
  await waitFor(() => outerTextarea.focusCalls > 0);
  dialogHost.injectFocusedText(" Moshi follow-up during incoming");
  assert(
    outerTextarea.plainText === "Moshi outer message",
    "burst during incoming dialog altered the current message textarea",
  );
  const blockedDuring = pressDialogEnter(outerTextarea);
  assert(
    blockedDuring.handled === true &&
      dialogHost.sessionPromptCalls.length === promptCountBeforeDuring + 1 &&
      dialogHost.dialogState.showCalls === 11 &&
      /Incoming message while composing/.test(dialogHost.toasts.at(-1)?.message ?? ""),
    "burst during incoming dialog was not blocked",
  );
  pressDialogEnter(outerTextarea);
  await waitFor(
    () =>
      dialogHost.sessionPromptCalls.length === promptCountBeforeDuring + 2 &&
      dialogHost.dialogState.showCalls === 12 &&
      dialogHost.dialogState.shown,
  );
  const followUpControls = dialogControls(dialogHost);
  const followUpTextarea = followUpControls.textarea;
  assert(
    followUpTextarea.plainText === "Moshi follow-up during incoming",
    "follow-up burst was not queued as the next incoming dialog",
  );
  dialogHost.renderer.currentFocusedEditor = followUpTextarea;
  await waitFor(() => followUpTextarea.focusCalls > 0);
  pressDialogEnter(followUpTextarea);
  const duringResult = await duringRun;
  const duringPrompts = dialogHost.sessionPromptCalls.slice(promptCountBeforeDuring);
  assert(
    duringResult.ok === true &&
      Array.isArray(duringResult.incomingMessages) &&
      duringResult.incomingMessages.length === 2 &&
      duringResult.incomingMessages[0].sent === true &&
      duringResult.incomingMessages[0].text === "Moshi outer message" &&
      duringResult.incomingMessages[1].sent === true &&
      duringResult.incomingMessages[1].text === "Moshi follow-up during incoming" &&
      duringPrompts.length === 3 &&
      duringPrompts[0].text.split("\n\n").at(-1) === "hello" &&
      duringPrompts[1].text === "Moshi outer message" &&
      duringPrompts[2].text === "Moshi follow-up during incoming" &&
      duringPrompts.every((call) => call.delivery === "queue") &&
      dialogHost.dialogState.clearCalls === clearCountBeforeDuring + 3,
    "burst during incoming dialog did not queue and send the follow-up message",
  );
  logLine(
    `COMPOSE_DIALOG_INCOMING_BURST_DURING text_kept="Moshi outer message" queued="Moshi follow-up during incoming" sent=2 clear_calls=${dialogHost.dialogState.clearCalls - clearCountBeforeDuring}`,
  );

  logLine("DRIVE_OK");
} catch (error) {
  process.stderr.write(`opencode-tui-drive.mjs failed: ${error?.stack ?? error}\n`);
  process.exit(1);
}
