/**
 * Prompt autosuggestions for the project-status compose dialog.
 *
 * The host only gives the main TUI composer `traits.role === "prompt"`, so
 * upstream autosuggestion plugins ignore dialog textareas. This thin layer is
 * owned by this repo: it watches the focused dialog editor through
 * `renderer.currentFocusedEditor`, asks the session's current model for a
 * continuation through `client.experimental.generate.text`, and renders ghost
 * text at the cursor cell (inside the custom dialog tree, or via an `app` slot
 * overlay for the `dialog.prompt` fallback) plus a modal keymap layer.
 *
 * The `opentui:runtime-module:*` imports only resolve inside the OpenCode TUI
 * (bun). When they are unavailable (plain Node tests), suggestions stay off;
 * tests inject `context.suggestionRuntime` instead.
 */

import { compactSubject } from "./status.js";

export const SUGGEST_DEFAULT_DELAY = 600;
export const SUGGEST_POLL_MS = 80;
export const SUGGEST_MIN_CHARS = 3;
export const SUGGEST_MAX_REST = 240;
export const SUGGEST_ACCEPT_COMMAND_ID = "opencode-project-status.suggest.accept";
export const SUGGEST_ACCEPT_WORD_COMMAND_ID = "opencode-project-status.suggest.accept.word";
export const SUGGEST_DISMISS_COMMAND_ID = "opencode-project-status.suggest.dismiss";

const STALE_SHARED = new WeakMap();

function rowContext(row) {
  const lines = [];
  const subject = compactSubject(row?.subject);
  if (subject) lines.push(`Subject: ${subject}`);
  const status = typeof row?.status === "string" ? row.status.trim() : "";
  if (status) lines.push(`Status: ${status}`);
  const description = typeof row?.description === "string" ? row.description.trim() : "";
  if (description) lines.push(`Description: ${description}`);
  return lines.join("\n");
}

export function buildSuggestionPrompt(row, draft) {
  return [
    "Continue a draft message a developer is typing to their AI coding agent.",
    "Project row context:",
    rowContext(row),
    "",
    "Draft:",
    String(draft ?? ""),
    "",
    "Continue the draft naturally in the same language and tone as the draft.",
    "Reply with only the continuation text that comes after the draft, one line, at most 40 words.",
    "Do not repeat the draft. Reply NONE if nothing fits.",
  ].join("\n");
}

/**
 * Turns a model reply into the ghost suffix for `draft`, or "" when the reply
 * is unusable. One line only, bounded length, and the prefix must agree with
 * the draft (or be a continuation-only suffix that gets a joining space).
 */
export function parseCompletion(draft, raw) {
  if (typeof raw !== "string") return "";
  const base = String(draft ?? "");
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  let line = (lines.find((item) => item.trim().length > 0) ?? "").trim();
  if (!line) return "";
  const quote = line.match(/^([`"'])(.*)\1$/s);
  if (quote) line = quote[2].trim();
  if (!line || /^none\.?$/i.test(line)) return "";

  const matchedPrefix = base.length > 0 && line.startsWith(base);
  let rest;
  if (matchedPrefix) {
    rest = line.slice(base.length);
  } else if (base.startsWith(line)) {
    return "";
  } else {
    rest = line;
    if (base && rest && !/\s$/.test(base) && !/^\s/.test(rest)) {
      rest = ` ${rest}`;
    }
  }
  if (!rest.trim()) return "";
  if (/[\r\n]/.test(rest)) return "";
  if (base && rest.trimStart().startsWith(base)) return "";
  if (rest.length > SUGGEST_MAX_REST) return "";
  return rest.replace(/\s+$/, "");
}

function sessionModel(context) {
  try {
    const current = context?.ui?.model?.current?.();
    if (!current || typeof current !== "object") return undefined;
    const providerID =
      typeof current.providerID === "string" && current.providerID ? current.providerID : "";
    const id = typeof current.modelID === "string" && current.modelID ? current.modelID : "";
    if (!providerID || !id) return undefined;
    const model = { providerID, id };
    if (typeof current.variant === "string" && current.variant) model.variant = current.variant;
    return model;
  } catch {
    return undefined;
  }
}

function completableDraft(text) {
  return typeof text === "string" && text.trim().length >= SUGGEST_MIN_CHARS;
}

function cursorCell(editor) {
  const cursor = editor?.visualCursor ?? {};
  const col = Number.isFinite(cursor.visualCol) ? cursor.visualCol : 0;
  const row = Number.isFinite(cursor.visualRow) ? cursor.visualRow : 0;
  const startX = Number.isFinite(editor?.x) ? editor.x : 0;
  const startY = Number.isFinite(editor?.y) ? editor.y : 0;
  const width = Number.isFinite(editor?.width) ? editor.width : 0;
  const x = startX + col;
  return { x, y: startY + row, room: startX + width - x };
}

function clipGhost(rest, room) {
  if (!Number.isFinite(room) || room <= 0) return "";
  if (rest.length <= room) return rest;
  if (room === 1) return rest.slice(0, 1);
  return `${rest.slice(0, room - 1)}…`;
}

export async function loadOpentuiRuntime() {
  let solidRuntime = null;
  let solid = null;
  try {
    solidRuntime = await import("opentui:runtime-module:%40opentui%2Fsolid");
  } catch {
    solidRuntime = null;
  }
  try {
    solid = await import("opentui:runtime-module:solid-js");
  } catch {
    solid = null;
  }
  if (
    typeof solidRuntime?.createElement !== "function" ||
    typeof solidRuntime?.createComponent !== "function" ||
    typeof solidRuntime?.setProp !== "function" ||
    typeof solidRuntime?.insertNode !== "function" ||
    typeof solidRuntime?.insert !== "function" ||
    typeof solidRuntime?.effect !== "function" ||
    typeof solid?.createSignal !== "function" ||
    !solid?.Show
  ) {
    return null;
  }
  return {
    createElement: solidRuntime.createElement,
    createComponent: solidRuntime.createComponent,
    createSignal: solid.createSignal,
    Show: solid.Show,
    setProp: solidRuntime.setProp,
    insertNode: solidRuntime.insertNode,
    createTextNode: solidRuntime.createTextNode,
    insert: solidRuntime.insert,
    effect: solidRuntime.effect,
  };
}

function resolveRuntime(context, options) {
  if (options?.suggestionRuntime) return Promise.resolve(options.suggestionRuntime);
  if (context?.suggestionRuntime) return Promise.resolve(context.suggestionRuntime);
  if (typeof options?.loadSuggestionRuntime === "function") {
    return Promise.resolve().then(() => options.loadSuggestionRuntime());
  }
  return loadOpentuiRuntime();
}

function getShared(context) {
  let shared = STALE_SHARED.get(context);
  if (!shared) {
    shared = {
      context,
      runtime: null,
      registration: null,
      getGhost: null,
      setGhost: null,
      active: null,
      dispose: null,
    };
    STALE_SHARED.set(context, shared);
  }
  return shared;
}

/**
 * Builds the ghost overlay renderable. The host's `createElement(tag)` takes
 * only the tag name (extra arguments are ignored), so props are applied with
 * `setProp` and children are attached with `insertNode` — the same calls the
 * JSX compiler emits for `@opentui/solid` nodes.
 *
 * `ghost()` carries screen coordinates; when an origin accessor is provided
 * (the dialog content root), the overlay is positioned relative to that root
 * so it paints inside the dialog's own portal tree.
 */
export function createGhostNodeFromSignal(runtime, getGhost, options = {}) {
  if (!runtime || typeof getGhost !== "function") return null;
  const color = options.color;
  const origin = options.origin;
  const zIndex = options.zIndex ?? 1000;
  return runtime.createComponent(runtime.Show, {
    get when() {
      return getGhost();
    },
    // The Show children function is called with an accessor by Solid, but the
    // accessor throws once `when` turns falsy (host solid-js Show at
    // /usr/lib/opencode/opencode 173296392: `if(!En(n))throw _e("Show")`).
    // Never capture it inside another reactive effect: read the raw ghost
    // signal instead so hiding the ghost on the next keystroke cannot throw
    // into the plugin dialog error boundary and clear the dialog.
    children: () => {
      const box = runtime.createElement("box");
      const text = runtime.createElement("text");
      runtime.insertNode(box, text);
      runtime.setProp(box, "position", "absolute");
      runtime.setProp(box, "height", 1);
      runtime.setProp(box, "zIndex", zIndex);
      runtime.setProp(box, "left", 0);
      runtime.setProp(box, "top", 0);
      runtime.setProp(text, "wrapMode", "none");
      if (color) runtime.setProp(text, "fg", color);
      const applyPosition = () => {
        const ghost = getGhost();
        if (!ghost) return;
        let x = ghost.x;
        let y = ghost.y;
        if (typeof origin === "function") {
          const base = origin();
          if (base && Number.isFinite(base.x) && Number.isFinite(base.y)) {
            x -= base.x;
            y -= base.y;
          }
        }
        runtime.setProp(box, "left", x);
        runtime.setProp(box, "top", y);
      };
      applyPosition();
      if (typeof runtime.insert === "function") {
        runtime.insert(text, () => {
          const ghost = getGhost();
          return ghost ? ghost.text : "";
        });
      } else if (typeof runtime.createTextNode === "function") {
        const ghost = getGhost();
        runtime.insertNode(text, runtime.createTextNode(ghost ? ghost.text : ""));
      }
      if (typeof runtime.effect === "function") {
        runtime.effect(() => {
          applyPosition();
        });
      }
      return box;
    },
  });
}

function createGhostNode(shared) {
  const runtime = shared.runtime;
  if (!runtime || !shared.getGhost) return null;
  return createGhostNodeFromSignal(runtime, shared.getGhost, {
    color: shared.context?.theme?.text?.muted,
  });
}

/**
 * Builds the ghost overlay node for the compose dialog's own tree. The dialog
 * content renders in the dialog portal, above the app slot, so the ghost must
 * be a sibling of the dialog's textarea rather than an app-slot overlay.
 */
export function createDialogGhostNode(context) {
  const shared = STALE_SHARED.get(context);
  if (!shared?.runtime || !shared.getGhost) return null;
  return createGhostNodeFromSignal(shared.runtime, shared.getGhost, {
    color: shared.context?.theme?.text?.muted,
    origin: () =>
      typeof shared.dialogOrigin === "function" ? shared.dialogOrigin() : shared.dialogOrigin,
    zIndex: 1000,
  });
}

export function setDialogGhostOrigin(context, origin) {
  const shared = STALE_SHARED.get(context);
  if (shared) shared.dialogOrigin = origin;
}

export function awaitSuggestionRuntime(context, options) {
  return registerShared(context, options);
}

export function resolveSuggestionRuntime(context, options) {
  return resolveRuntime(context, options);
}

function suggestionLayer(shared) {
  // Read the ghost signal unconditionally. The host keymap layer effect only
  // tracks signals that were actually read (host `hn`/`gH`), so short-circuiting
  // on `shared.active` before the ghost read leaves the layer permanently
  // disabled when registration happens before the controller starts.
  const ghost = shared.getGhost?.();
  return {
    mode: "modal",
    priority: 10,
    enabled: Boolean(ghost),
    commands: [
      {
        id: SUGGEST_ACCEPT_COMMAND_ID,
        title: "Accept compose suggestion",
        group: "Project",
        bind: "tab",
        run: () => shared.active?.acceptAll() ?? false,
      },
      {
        id: SUGGEST_ACCEPT_WORD_COMMAND_ID,
        title: "Accept next word of compose suggestion",
        group: "Project",
        bind: "alt+right,alt+f,ctrl+right",
        run: () => shared.active?.acceptWord() ?? false,
      },
      {
        id: SUGGEST_DISMISS_COMMAND_ID,
        title: "Dismiss compose suggestion",
        group: "Project",
        bind: "escape",
        run: () => shared.active?.dismiss() ?? false,
      },
    ],
  };
}

function registerShared(context, options) {
  const shared = getShared(context);
  if (shared.registration) return shared.registration;
  shared.registration = (async () => {
    const runtime = await resolveRuntime(context, options);
    if (!runtime) return null;
    shared.runtime = runtime;
    const [getGhost, setGhost] = runtime.createSignal(undefined);
    shared.getGhost = getGhost;
    shared.setGhost = setGhost;
    const disposers = [];
    const useDialogOverlay =
      options?.overlayMode === "dialog" || context?.suggestionOverlayMode === "dialog";
    if (!useDialogOverlay && typeof context?.ui?.slot === "function") {
      const unregister = context.ui.slot({
        append: "app",
        render: () => createGhostNode(shared),
      });
      if (typeof unregister === "function") disposers.push(unregister);
    }
    if (typeof context?.keymap?.layer === "function") {
      const disposeLayer = context.keymap.layer(() => suggestionLayer(shared));
      if (typeof disposeLayer === "function") disposers.push(disposeLayer);
    }
    shared.dispose = () => {
      for (const dispose of disposers.splice(0)) {
        try {
          dispose();
        } catch {}
      }
    };
    return runtime;
  })().catch(() => null);
  return shared.registration;
}

export function createSuggestionController(context, row, options = {}) {
  const shared = getShared(context);
  const configuredDelay = context?.options?.autocompleteDelay;
  const delay =
    typeof configuredDelay === "number" && Number.isFinite(configuredDelay) && configuredDelay >= 0
      ? configuredDelay
      : SUGGEST_DEFAULT_DELAY;
  let stopped = false;
  let editor = null;
  let lastText;
  let timer = null;
  let pollTimer = null;
  let call = null;
  let suggestion = null;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const abortCall = () => {
    if (!call) return;
    try {
      call.abort();
    } catch {}
    call = null;
  };
  const hide = () => {
    suggestion = null;
    lastPainted = null;
    shared.setGhost?.(undefined);
  };
  let lastPainted = null;
  const paint = () => {
    if (!suggestion) {
      hide();
      return;
    }
    const ed = suggestion.editor;
    if (!ed || ed.isDestroyed) {
      hide();
      return;
    }
    const cell = cursorCell(ed);
    const text = clipGhost(suggestion.rest, cell.room);
    if (!text) {
      hide();
      return;
    }
    // The poll re-paints every tick; only push a new signal value when the
    // ghost actually moved or changed. A fresh object per tick would re-run every
    // reactive consumer (including the keymap layer) every 80 ms.
    if (
      lastPainted &&
      lastPainted.x === cell.x &&
      lastPainted.y === cell.y &&
      lastPainted.text === text
    ) {
      return;
    }
    lastPainted = { x: cell.x, y: cell.y, text };
    shared.setGhost?.({ x: cell.x, y: cell.y, text });
  };

  const requestCompletion = async (text, ed) => {
    if (stopped || !shared.runtime || lastText !== text || editor !== ed) return;
    const model = sessionModel(context);
    if (!model) return;
    const generate = context?.client?.experimental?.generate?.text;
    if (typeof generate !== "function") return;
    const controller = new AbortController();
    call = controller;
    try {
      const prompt = buildSuggestionPrompt(row, text);
      const reply = await generate({ prompt, model }, { signal: controller.signal });
      if (stopped || controller.signal.aborted || call !== controller) return;
      if (lastText !== text || editor !== ed) return;
      if (typeof ed.plainText === "string" && ed.plainText !== text) return;
      const raw = typeof reply === "string" ? reply : reply?.text;
      const rest = parseCompletion(text, typeof raw === "string" ? raw : "");
      if (!rest) return;
      suggestion = { draft: text, rest, editor: ed };
      paint();
    } catch {
      // Suggestions are best effort: errors stay silent and never fail compose.
    } finally {
      if (call === controller) call = null;
    }
  };

  const onDraftChange = (text, ed) => {
    clearTimer();
    abortCall();
    hide();
    if (!completableDraft(text)) return;
    timer = setTimeout(() => {
      timer = null;
      void requestCompletion(text, ed);
    }, delay);
    queueMicrotask(() => {
      if (!stopped) tick();
    });
  };

  const tick = () => {
    if (stopped || !shared.runtime) return;
    const currentEditor = context?.renderer?.currentFocusedEditor ?? null;
    if (!currentEditor || currentEditor.isDestroyed) return;
    if (currentEditor !== editor) {
      editor = currentEditor;
      lastText = undefined;
      clearTimer();
      abortCall();
      hide();
    }
    const text = typeof currentEditor.plainText === "string" ? currentEditor.plainText : "";
    if (text !== lastText) {
      lastText = text;
      onDraftChange(text, currentEditor);
    } else if (suggestion) {
      paint();
    }
  };

  const acceptAll = () => {
    if (stopped || !suggestion) return false;
    const current = suggestion;
    const ed = current.editor;
    const text = current.draft + current.rest;
    clearTimer();
    abortCall();
    hide();
    lastText = text;
    try {
      ed.setText(text);
      ed.gotoBufferEnd?.();
    } catch {}
    return true;
  };

  const acceptWord = () => {
    if (stopped || !suggestion) return false;
    const current = suggestion;
    const ed = current.editor;
    const word = /^\s*\S+\s*/.exec(current.rest)?.[0] ?? current.rest;
    const remainder = current.rest.slice(word.length);
    const text = current.draft + word;
    clearTimer();
    abortCall();
    lastText = text;
    if (!remainder.trim()) {
      hide();
      try {
        ed.setText(text);
        ed.gotoBufferEnd?.();
      } catch {}
      return true;
    }
    suggestion = { draft: text, rest: remainder, editor: ed };
    try {
      ed.setText(text);
      ed.gotoBufferEnd?.();
    } catch {}
    paint();
    return true;
  };

  const dismiss = () => {
    if (stopped || !suggestion) return false;
    clearTimer();
    abortCall();
    hide();
    return true;
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimer();
    abortCall();
    hide();
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (shared.active === controller) shared.active = null;
  };

  // Called by the custom dialog textarea's onContentChange hook so the ghost
  // hides/updates on the keystroke instead of waiting for the next poll tick.
  const refresh = () => {
    if (!stopped) tick();
  };

  const controller = {
    start() {
      if (stopped) return;
      shared.active = controller;
      registerShared(context, options).then((runtime) => {
        if (!stopped && runtime) {
          lastText = undefined;
          tick();
        }
      });
      tick();
      pollTimer = setInterval(tick, SUGGEST_POLL_MS);
      if (typeof pollTimer?.unref === "function") pollTimer.unref();
    },
    stop,
    refresh,
    acceptAll,
    acceptWord,
    dismiss,
    isOpen: () => !stopped,
    get suggestion() {
      return suggestion;
    },
  };
  return controller;
}

export function disposeSuggestionRuntime(context) {
  const shared = STALE_SHARED.get(context);
  if (!shared) return;
  shared.dispose?.();
  shared.runtime = null;
  shared.getGhost = null;
  shared.setGhost = null;
  shared.registration = null;
  shared.dispose = null;
}
