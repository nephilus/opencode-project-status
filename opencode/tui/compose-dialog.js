/**
 * Custom compose prompt dialog for the project-status plugin.
 *
 * The host's stock `ui.dialog.prompt()` renders in a dialog portal that paints
 * above the app-slot subtree, so an app-slot ghost overlay is hidden behind the
 * dialog. This module builds the prompt dialog inside the dialog's own tree
 * (via `ui.dialog.show`) so the suggestion ghost text can sit as a sibling of
 * the textarea and paint above it.
 *
 * The renderable tree is built with the host's `@opentui/solid` runtime
 * primitives (`createElement`, `setProp`, `insertNode`, `insert`, `effect`) and
 * plain `solid-js` signals. Static children are attached with `insertNode`; the
 * ghost is a static child whose visible/position/text props update reactively,
 * never a dynamic `insert(root, memo)` child (host `insert` clears all sibling
 * children of the parent when its accessor becomes undefined). When those
 * primitives or the dialog show/clear API are unavailable (unit-test fake
 * hosts), callers fall back to `ui.dialog.prompt`.
 */

// Plugin-specific ids only: never reuse the host's `dialog.prompt.submit`
// command id, which is shared with the host's own prompt dialogs (a Moshi
// prompt arriving can trigger that command and would otherwise submit our
// partial compose draft). Submit is handled by the textarea's own onKeyDown.
export const COMPOSE_DIALOG_CANCEL_COMMAND_ID = "opencode-project-status.compose.cancel";

export function canUseCustomComposeDialog(context, runtime) {
  const dialog = context?.ui?.dialog;
  if (!dialog || typeof dialog.show !== "function" || typeof dialog.clear !== "function") {
    return false;
  }
  if (!runtime || typeof runtime.createElement !== "function") return false;
  if (typeof runtime.setProp !== "function" || typeof runtime.insertNode !== "function") {
    return false;
  }
  if (typeof runtime.createSignal !== "function") return false;
  if (typeof runtime.effect !== "function" || typeof runtime.insert !== "function") return false;
  return true;
}

function txt(runtime, value, props = {}) {
  const node = runtime.createElement("text");
  for (const [key, val] of Object.entries(props)) {
    if (val !== undefined) runtime.setProp(node, key, val);
  }
  runtime.insert(node, String(value));
  return node;
}

function prop(runtime, node, name, value) {
  if (value !== undefined) runtime.setProp(node, name, value);
  return node;
}

/**
 * Builds the dialog renderer. `getGhostNode` returns the reactive ghost
 * overlay node (from suggest.js); it is inserted as a direct child of the root
 * box so absolute `left`/`top` coordinates are relative to the dialog content.
 * The caller renders this under the host dialog provider's owner so reactive
 * nodes/effects are owned and cleaned up with the dialog stack entry.
 */
export function buildComposeDialogElement(runtime, options) {
  const {
    title,
    placeholder,
    theme,
    getGhostNode,
    onReady,
    onKeyDown,
    onInput,
  } = options;
  const textColor = theme?.text?.base;
  const mutedColor = theme?.text?.muted;
  const fieldColor = theme?.text?.formfield?.base ?? textColor;

  return function ComposeDialog() {
    const root = runtime.createElement("box");
    const padded = runtime.createElement("box");
    const header = runtime.createElement("box");
    const titleText = txt(runtime, title ?? "", {
      ...(textColor ? { fg: textColor } : {}),
    });
    const closeHint = txt(runtime, "esc", {
      ...(mutedColor ? { fg: mutedColor } : {}),
    });
    const textarea = runtime.createElement("textarea");
    const hints = txt(runtime, "enter submit · esc cancel", {
      ...(mutedColor ? { fg: mutedColor } : {}),
    });

    prop(runtime, root, "flexDirection", "column");
    prop(runtime, root, "width", "100%");
    prop(runtime, padded, "flexDirection", "column");
    prop(runtime, padded, "gap", 1);
    prop(runtime, padded, "paddingLeft", 1);
    prop(runtime, padded, "paddingRight", 1);
    prop(runtime, padded, "paddingBottom", 1);
    prop(runtime, header, "flexDirection", "row");
    prop(runtime, header, "justifyContent", "space-between");
    prop(runtime, header, "flexShrink", 0);

    // Mirror the host prompt dialog's textarea contract (host CD at
    // /usr/lib/opencode/opencode 183788458): single-line, no wrap, and an
    // explicit focus call after layout.
    prop(runtime, textarea, "height", 1);
    prop(runtime, textarea, "wrapMode", "none");
    prop(runtime, textarea, "placeholder", placeholder ?? "Enter text");
    if (mutedColor) prop(runtime, textarea, "placeholderColor", mutedColor);
    if (fieldColor) {
      prop(runtime, textarea, "textColor", fieldColor);
      prop(runtime, textarea, "focusedTextColor", fieldColor);
    }
    if (textColor) prop(runtime, textarea, "cursorColor", textColor);
    if (typeof onKeyDown === "function") {
      prop(runtime, textarea, "onKeyDown", onKeyDown);
    }
    if (typeof onInput === "function") {
      prop(runtime, textarea, "onContentChange", onInput);
    }

    runtime.insertNode(header, titleText);
    runtime.insertNode(header, closeHint);
    runtime.insertNode(padded, header);
    runtime.insertNode(padded, textarea);
    runtime.insertNode(padded, hints);
    runtime.insertNode(root, padded);

    const ghostNode = typeof getGhostNode === "function" ? getGhostNode() : null;
    if (ghostNode) {
      // The ghost box is a static child whose visible/position/text props are
      // updated by render effects. Do not attach it with insert(root, ...):
      // the host's dynamic-child insert clears every sibling child of root
      // when its value turns undefined, which would remove the dialog content.
      runtime.insertNode(root, ghostNode);
    }

    if (typeof onReady === "function") {
      onReady({ root, textarea });
    }
    return root;
  };
}

function isDialogContext(context) {
  return typeof context?.ui?.dialog?.show === "function";
}

/**
 * Opens the custom compose prompt dialog. Resolves with
 * `{ status: "submitted", text }` on Enter in the dialog textarea,
 * `{ status: "cancelled" }` on user Escape, or `{ status: "interrupted", text }`
 * when the host closes/replaces the dialog externally (for example a Moshi
 * prompt arriving); an interrupted dialog never sends its partial draft.
 */
export function openComposePromptDialog(context, runtime, options = {}) {
  const dialog = context?.ui?.dialog;
  return new Promise((resolve) => {
    let settled = false;
    let editor = undefined;
    const disposers = [];
    const { createSignal } = runtime;
    const [getEditor, setEditor] = createSignal(undefined);
    const [getOpen, setOpen] = createSignal(true);

    const disposeLayers = () => {
      for (const dispose of disposers.splice(0)) {
        try {
          dispose();
        } catch {}
      }
    };

    const draftText = () =>
      editor && typeof editor.plainText === "string" ? editor.plainText : "";

    const finish = (result, { clear = true } = {}) => {
      if (settled) return false;
      settled = true;
      // The plugin keymap bridge does not return a disposer, so the layer and
      // host keymap layer effect stay mounted for the context lifetime. Flip
      // the reactive open signal so the dialog layers disable immediately.
      setOpen(false);
      disposeLayers();
      if (clear) {
        // Settled is already true, so the host onClose echo is ignored.
        try {
          dialog.clear();
        } catch {}
      }
      resolve(result);
      return true;
    };

    const submit = () => {
      if (settled) return false;
      return finish({ status: "submitted", text: draftText() });
    };
    const cancel = () => {
      if (settled) return false;
      return finish({ status: "cancelled" });
    };
    // Host-driven close (another dialog pushed on top, host clear): never send
    // the partial draft and never call dialog.clear() because the host may
    // already be showing the interrupting dialog. Keep the typed text on the
    // result so the caller can report it and tests can prove it survived.
    const interrupt = () => {
      if (settled) return false;
      return finish({ status: "interrupted", text: draftText() }, { clear: false });
    };

    // Dialog-only layers: never register when the caller is not showing a real
    // dialog, otherwise a stray call would add persistent modal bindings.
    // There is deliberately no submit command layer: the host's
    // `dialog.prompt.submit` id is shared with the host's own prompt dialogs,
    // and a Moshi prompt arriving could invoke it and submit a partial draft.
    // Submit lives only on the textarea's own onKeyDown Enter handler. Escape
    // is scoped to the compose textarea and enabled only while compose is
    // focused, so another host dialog is never cancelled by our layer.
    if (typeof context?.keymap?.layer === "function" && isDialogContext(context)) {
      const disposeEscape = context.keymap.layer(() => {
        const open = getOpen();
        const currentEditor = getEditor();
        return {
          mode: "modal",
          target: getEditor,
          enabled: Boolean(open && currentEditor),
          priority: 1,
          commands: [
            {
              id: COMPOSE_DIALOG_CANCEL_COMMAND_ID,
              bind: "escape",
              title: "Back",
              group: "Dialog",
              run: cancel,
            },
          ],
        };
      });
      if (typeof disposeEscape === "function") disposers.push(disposeEscape);
    }

    const render = buildComposeDialogElement(runtime, {
      title: options.title,
      placeholder: options.placeholder,
      theme: context?.theme,
      getGhostNode: options.getGhostNode,
      onKeyDown: (event) => {
        const name = event?.name;
        const isEnter = name === "enter" || name === "return";
        if (isEnter && !event?.shift && !event?.ctrl && !event?.meta) {
          event.preventDefault?.();
          event.stopPropagation?.();
          submit();
          return true;
        }
        return typeof options.onKeyDown === "function" ? options.onKeyDown(event) : undefined;
      },
      onInput: options.onInput,
      onReady: (controls) => {
        editor = controls.textarea;
        setEditor(controls.textarea);
        if (typeof options.onReady === "function") options.onReady(controls);
      },
    });

    try {
      dialog.show(render, () => {
        // Our own dialog.clear() runs after settled=true, so any onClose seen
        // while unsettled came from the host (another dialog pushed/cleared).
        interrupt();
      });
    } catch (error) {
      setOpen(false);
      disposeLayers();
      try {
        dialog.clear();
      } catch {}
      resolve({ status: "cancelled" });
      return;
    }

    setTimeout(() => {
      if (settled || !editor || editor.isDestroyed) return;
      try {
        editor.focus?.();
        editor.gotoLineEnd?.();
      } catch {}
    }, 1);
  });
}
