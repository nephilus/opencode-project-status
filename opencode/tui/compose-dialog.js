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
export const HIJACK_BURST_WINDOW_MS = 250;
export const HIJACK_BURST_MIN_CHARS = 12;
export const HIJACK_BLOCKED_MESSAGE =
  "Incoming message while composing - draft kept; press Enter again to send. It will open when this dialog closes (Esc twice cancels compose).";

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
    onPaste,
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
    if (typeof onPaste === "function") {
      prop(runtime, textarea, "onPaste", onPaste);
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

    const now = typeof options.now === "function" ? options.now : () => Date.now();
    const initialText = typeof options.initialText === "string" ? options.initialText : "";
    let ownerDraft = initialText;
    let ownerKeyArmed = false;
    let ownerArmToken = 0;
    let lastOwnerKeyAt = 0;
    let ownerEditGrantedAt = -Infinity;
    let lastChangeInjected = false;
    let pasteBlocked = false;
    let burstEvents = [];
    let burstBaseDraft = "";
    let restoring = false;
    // Incoming messages captured from injected bursts during this dialog
    // session. The dialog keeps the owner draft; after this dialog closes the
    // caller opens a separate legitimate prompt dialog for each captured
    // message so a real Moshi message is delivered, not discarded.
    const incomingMessages = [];
    let toastShownForCapture = false;

    const draftText = () =>
      editor && typeof editor.plainText === "string" ? editor.plainText : "";

    const injectedDelta = (text, base) => {
      const next = String(text ?? "");
      const previous = String(base ?? "");
      if (next === previous) return "";
      if (next.startsWith(previous)) return next.slice(previous.length).trim();
      let prefix = 0;
      while (prefix < next.length && prefix < previous.length && next[prefix] === previous[prefix]) {
        prefix += 1;
      }
      return next.slice(prefix).trim();
    };

    const recordIncoming = (text) => {
      const clean = String(text ?? "").trim();
      if (!clean) return false;
      if (incomingMessages.length > 0 && incomingMessages[incomingMessages.length - 1] === clean) {
        return false;
      }
      incomingMessages.push(clean);
      return true;
    };

    const restoreDraft = (text) => {
      if (restoring) return;
      restoring = true;
      try {
        if (!editor || editor.isDestroyed) return;
        if (typeof editor.setText === "function") {
          editor.setText(text);
          editor.gotoBufferEnd?.();
        } else {
          editor.plainText = text;
        }
      } catch {
      } finally {
        restoring = false;
      }
    };

    const pruneBurst = (time) => {
      burstEvents = burstEvents.filter((event) => time - event.at <= HIJACK_BURST_WINDOW_MS);
    };

    const notifyHijackBlocked = () => {
      try {
        context?.ui?.toast?.show?.({
          title: "Project status",
          message: HIJACK_BLOCKED_MESSAGE,
          variant: "info",
        });
      } catch {}
      toastShownForCapture = true;
    };

    const noteOwnerEdit = () => {
      if (settled) return;
      ownerEditGrantedAt = now();
    };

    const armOwnerKey = (time) => {
      ownerKeyArmed = true;
      lastOwnerKeyAt = time;
      const token = ++ownerArmToken;
      const timer = setTimeout(() => {
        if (token === ownerArmToken) ownerKeyArmed = false;
      }, 0);
      if (typeof timer?.unref === "function") timer.unref();
    };

    const isEditKey = (event) => {
      if (event?.ctrl || event?.meta || event?.alt) return false;
      const name = String(event?.name ?? "").toLowerCase();
      if (!name && typeof event?.sequence !== "string") return false;
      if (name === "enter" || name === "return" || name === "escape" || name === "esc") {
        return false;
      }
      if (name.length === 1) return true;
      if (name === "space" || name === "backspace" || name === "delete" || name === "tab") {
        return true;
      }
      return (
        typeof event?.sequence === "string" &&
        event.sequence.length === 1 &&
        !event.ctrl &&
        !event.meta &&
        !event.alt
      );
    };

    // Content-change provenance: a change that follows an owner edit key (or an
    // owner-initiated suggestion accept) updates the shadow draft. Any other
    // change has no keystroke behind it (terminal paste/programmatic insert from
    // a Moshi gateway), so it is removed immediately and cannot become part of
    // the draft or be submitted by the Enter key that follows it.
    const handleContentChange = () => {
      if (settled || restoring) return;
      const time = now();
      const text = draftText();
      const granted = time - ownerEditGrantedAt <= HIJACK_BURST_WINDOW_MS;
      if (granted) ownerEditGrantedAt = -Infinity;
      const ownerAttributed =
        granted || (ownerKeyArmed && time - lastOwnerKeyAt <= HIJACK_BURST_WINDOW_MS);
      ownerKeyArmed = false;
      ownerArmToken += 1;
      if (!ownerAttributed && text === ownerDraft) {
        // Programmatic prefill/restore echo with no content difference.
        return;
      }
      if (!ownerAttributed) {
        lastChangeInjected = true;
        const injected = injectedDelta(text, ownerDraft);
        const captured = injected ? recordIncoming(injected) : false;
        restoreDraft(ownerDraft);
        if (captured && !toastShownForCapture) notifyHijackBlocked();
        try {
          options.onInput?.();
        } catch {}
        return;
      }
      lastChangeInjected = false;
      toastShownForCapture = false;
      if (granted) {
        ownerDraft = text;
        burstEvents = [];
        burstBaseDraft = text;
      } else {
        const previous = ownerDraft;
        const added = text.length - previous.length;
        pruneBurst(time);
        if (added > 0) {
          if (
            burstEvents.length === 0 ||
            time - burstEvents[burstEvents.length - 1].at > HIJACK_BURST_WINDOW_MS
          ) {
            burstBaseDraft = previous;
          }
          burstEvents.push({ at: time, added });
        } else if (added < 0) {
          burstEvents = [];
          burstBaseDraft = text;
        }
        ownerDraft = text;
      }
      try {
        options.onInput?.();
      } catch {}
    };

    const handlePaste = (event) => {
      event?.preventDefault?.();
      event?.stopPropagation?.();
      if (settled) return true;
      pasteBlocked = true;
      lastChangeInjected = true;
      return true;
    };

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
      resolve(
        incomingMessages.length > 0
          ? { ...result, incomingMessages: incomingMessages.slice() }
          : result,
      );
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

    if (typeof options.onGuardReady === "function") {
      options.onGuardReady({ noteOwnerEdit });
    }

    const render = buildComposeDialogElement(runtime, {
      title: options.title,
      placeholder: options.placeholder,
      theme: context?.theme,
      getGhostNode: options.getGhostNode,
      onKeyDown: (event) => {
        const name = String(event?.name ?? "").toLowerCase();
        const isEnter = name === "enter" || name === "return";
        if (isEnter && !event?.shift && !event?.ctrl && !event?.meta) {
          event.preventDefault?.();
          event.stopPropagation?.();
          if (settled) return true;
          const time = now();
          pruneBurst(time);
          const burstChars = burstEvents.reduce((sum, item) => sum + item.added, 0);
          const recentBurst =
            burstChars >= HIJACK_BURST_MIN_CHARS &&
            burstEvents.length > 0 &&
            time - burstEvents[burstEvents.length - 1].at <= HIJACK_BURST_WINDOW_MS;
          if (lastChangeInjected || pasteBlocked || recentBurst) {
            let injectedText = "";
            if (recentBurst && !lastChangeInjected && !pasteBlocked) {
              injectedText = injectedDelta(draftText(), burstBaseDraft);
              ownerDraft = burstBaseDraft;
            } else {
              injectedText = injectedDelta(draftText(), ownerDraft);
            }
            if (injectedText) recordIncoming(injectedText);
            restoreDraft(ownerDraft);
            lastChangeInjected = false;
            pasteBlocked = false;
            ownerKeyArmed = false;
            burstEvents = [];
            try {
              options.onInput?.();
            } catch {}
            if (!toastShownForCapture) notifyHijackBlocked();
            return true;
          }
          submit();
          return true;
        }
        if (settled) return true;
        if (isEditKey(event)) {
          armOwnerKey(now());
        }
        return typeof options.onKeyDown === "function" ? options.onKeyDown(event) : undefined;
      },
      onInput: handleContentChange,
      onPaste: handlePaste,
      onReady: (controls) => {
        editor = controls.textarea;
        setEditor(controls.textarea);
        if (initialText) restoreDraft(initialText);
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
        if (typeof editor.gotoBufferEnd === "function") editor.gotoBufferEnd();
        else editor.gotoLineEnd?.();
      } catch {}
    }, 1);
  });
}
