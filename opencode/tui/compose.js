import { readBoard, resolveBoardPath, writeBoard } from "../../src/board.js";
import { compactSubject, isDisplayableRow } from "./status.js";
import {
  awaitSuggestionRuntime,
  createDialogGhostNode,
  createSuggestionController,
  resolveSuggestionRuntime,
  setDialogGhostOrigin,
} from "./suggest.js";
import { canUseCustomComposeDialog, openComposePromptDialog } from "./compose-dialog.js";

export const COMPOSE_COMMAND_ID = "opencode-project-status.compose";
export const COMPOSE_KEYBIND = "<leader>v";
export const COMPOSE_TITLE = "Compose from project status";
export const COMPOSE_GROUP = "Project";
export const COMPOSE_PLACEHOLDER = "What do you want to do with this project?";

function showToast(context, variant, message, title = "Project status") {
  try {
    context.ui?.toast?.show?.({ title, message, variant });
  } catch {
    // Toasts are best effort; compose must not throw on a toast failure.
  }
}

function rowLabel(row) {
  return `#${row.id} ${compactSubject(row.subject)}`;
}

function describeSelectorValue(value) {
  if (typeof value === "string") return `"${value}"`;
  const text = JSON.stringify(value);
  return text === undefined ? String(value) : text;
}

/**
 * Resolves a command argument (or prompt fallback text) to a visible row.
 * A numeric value or `#N` matches the row id; other text matches a unique
 * case-insensitive subject prefix (an exact subject wins over a longer prefix).
 */
export function matchRowSelector(selector, rows) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const raw = String(selector ?? "").trim();
  if (!raw) return null;
  const idText = raw.startsWith("#") ? raw.slice(1).trim() : raw;
  if (/^\d+$/.test(idText)) {
    const id = Number(idText);
    return rows.find((row) => row.id === id) ?? null;
  }
  const prefix = raw.toLowerCase();
  const matches = rows.filter((row) =>
    compactSubject(row.subject).toLowerCase().startsWith(prefix),
  );
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    const exact = matches.find(
      (row) => compactSubject(row.subject).toLowerCase() === prefix,
    );
    return exact ?? null;
  }
  return null;
}

async function chooseRow(context, rows, arg) {
  const argText = typeof arg === "string" ? arg.trim() : "";
  if (argText) {
    const row = matchRowSelector(argText, rows);
    if (!row) {
      return {
        status: "error",
        reason: "row-not-found",
        variant: "warning",
        message: `No project row matches "${argText}".`,
      };
    }
    return { status: "selected", row };
  }

  const dialog = context.ui?.dialog;
  if (dialog && typeof dialog.select === "function") {
    let choice;
    try {
      choice = await dialog.select({
        title: "Project status: compose",
        placeholder: "Select a project row",
        options: rows.map((row) => ({ value: String(row.id), title: rowLabel(row) })),
      });
    } catch (error) {
      return {
        status: "error",
        reason: "select-error",
        variant: "error",
        message: error?.message ?? String(error),
      };
    }
    if (choice === undefined || choice === null) {
      return { status: "cancelled" };
    }
    const rawValue =
      choice && typeof choice === "object"
        ? choice.value ?? choice.id ?? choice.title ?? choice.label
        : choice;
    const value = typeof rawValue === "string" || typeof rawValue === "number"
      ? String(rawValue).replace(/^#/, "").trim()
      : "";
    const row =
      (value && rows.find((item) => String(item.id) === value)) ||
      (value ? matchRowSelector(value, rows) : null);
    if (!row) {
      return {
        status: "error",
        reason: "row-not-found",
        variant: "warning",
        message: `Selected project row value ${describeSelectorValue(rawValue)} does not match any row.`,
      };
    }
    return { status: "selected", row };
  }

  if (dialog && typeof dialog.prompt === "function") {
    let answer;
    try {
      answer = await dialog.prompt({
        title: "Project row id",
        placeholder: rows.map(rowLabel).join(" | "),
      });
    } catch (error) {
      return {
        status: "error",
        reason: "prompt-error",
        variant: "error",
        message: error?.message ?? String(error),
      };
    }
    if (answer === undefined || answer === null) return { status: "cancelled" };
    const text = String(answer).trim();
    if (!text) return { status: "cancelled" };
    const row = matchRowSelector(text, rows);
    if (!row) {
      return {
        status: "error",
        reason: "row-not-found",
        variant: "warning",
        message: `No project row matches "${text}".`,
      };
    }
    return { status: "selected", row };
  }

  return {
    status: "error",
    reason: "no-dialog",
    variant: "error",
    message: "The TUI host does not offer a dialog selection prompt.",
  };
}

/**
 * Builds the session prompt: row subject, current status/description text,
 * a blank line, then the owner's typed input.
 */
export function buildComposePrompt(row, input) {
  const lines = [compactSubject(row?.subject)];
  const status = typeof row?.status === "string" ? row.status.trim() : "";
  if (status) lines.push(`Status: ${status}`);
  const description = typeof row?.description === "string" ? row.description.trim() : "";
  if (description) lines.push(description);
  lines.push("", String(input ?? "").trim());
  return lines.join("\n");
}

/**
 * Keyboard compose flow: select a visible board row (by arg or dialog), open
 * the plugin's own text prompt, send subject/status/description/input to the
 * active session's `session.prompt`, then record `metadata.lastDispatch` on
 * the row. Board writes preserve every existing row field and metadata key.
 */
export async function composeFromProjectStatus(context, options = {}) {
  const env = options.env ?? process.env;
  const route = context?.ui?.router?.current?.();
  if (!route || route.type !== "session" || !route.sessionID) {
    showToast(context, "warning", "Open a session to compose from project status.");
    return { ok: false, reason: "no-session" };
  }
  const sessionID = route.sessionID;

  let boardPath;
  let board;
  try {
    boardPath = resolveBoardPath({
      boardPath: options.boardPath,
      env,
      cwd: options.cwd,
    });
    board = readBoard(boardPath);
  } catch (error) {
    showToast(
      context,
      "error",
      error?.message ?? String(error),
      "Project status unavailable",
    );
    return { ok: false, reason: "board-error" };
  }

  const rows = (Array.isArray(board.rows) ? board.rows : []).filter(isDisplayableRow);
  if (rows.length === 0) {
    showToast(context, "info", "No active project rows to compose.");
    return { ok: false, reason: "empty" };
  }

  const choice = await chooseRow(context, rows, options.arg);
  if (choice.status === "cancelled") {
    showToast(context, "info", "Compose cancelled.");
    return { ok: false, reason: "cancelled" };
  }
  if (choice.status !== "selected") {
    showToast(context, choice.variant ?? "warning", choice.message);
    return { ok: false, reason: choice.reason ?? "row-not-found" };
  }
  const row = choice.row;

  const dialog = context.ui?.dialog;
  let input;
  let dialogStatus;
  let interruptedDraft;
  let promptError = null;
  // The custom dialog paints the suggestion ghost inside the dialog's own tree;
  // the stock dialog prompt can only show an app-slot overlay, which the dialog
  // portal covers. Fall back to dialog.prompt when the host lacks those APIs.
  let custom = null;
  const dialogCanShow = typeof dialog?.show === "function" && typeof dialog?.clear === "function";
  if (dialogCanShow) {
    const runtime = await resolveSuggestionRuntime(context, options).catch(() => null);
    if (canUseCustomComposeDialog(context, runtime)) custom = runtime;
  }
  const suggestionOptions = custom ? { ...options, overlayMode: "dialog" } : { ...options };
  if (custom) {
    // Register the suggestion runtime/ghost signal before the dialog element
    // is built so the ghost overlay node is present inside the dialog tree.
    try {
      await awaitSuggestionRuntime(context, suggestionOptions);
    } catch {}
  }
  const suggestions = createSuggestionController(context, row, suggestionOptions);
  if (custom) {
    let guard = null;
    // Suggestion accepts edit the textarea on the owner's Tab/Alt+Arrow key.
    // Tell the dialog provenance guard the change is owner-initiated before it
    // calls setText, so the host's onContentChange for that edit is not
    // mistaken for an injected burst.
    const acceptAll = suggestions.acceptAll;
    const acceptWord = suggestions.acceptWord;
    suggestions.acceptAll = () => {
      if (suggestions.suggestion) guard?.noteOwnerEdit?.();
      return acceptAll();
    };
    suggestions.acceptWord = () => {
      if (suggestions.suggestion) guard?.noteOwnerEdit?.();
      return acceptWord();
    };
    suggestions.start();
    try {
      const dialogResult = await openComposePromptDialog(context, custom, {
        title: compactSubject(row.subject),
        placeholder: COMPOSE_PLACEHOLDER,
        getGhostNode: () => createDialogGhostNode(context),
        onGuardReady: (nextGuard) => {
          guard = nextGuard;
        },
        // Direct textarea key-down fallback for suggestion accept/dismiss: the
        // modal suggestion layer handles Tab/word/Esc, but the renderable-level
        // handler keeps Tab/Esc working even if keymap dispatch is delayed.
        onKeyDown: (event) => {
          if (event?.name === "tab" && !event.shift && !event.ctrl && !event.meta) {
            if (suggestions.acceptAll()) {
              event.preventDefault?.();
              event.stopPropagation?.();
              return true;
            }
          }
          if (event?.name === "escape") {
            if (suggestions.dismiss()) {
              event.preventDefault?.();
              event.stopPropagation?.();
              return true;
            }
          }
          return undefined;
        },
        onInput: () => suggestions.refresh(),
        onReady: ({ root }) => {
          setDialogGhostOrigin(context, () => ({ x: root.x, y: root.y }));
        },
      });
      dialogStatus = dialogResult?.status;
      if (dialogStatus === "submitted") input = dialogResult.text;
      else if (dialogStatus === "interrupted") interruptedDraft = dialogResult.text ?? "";
    } catch (error) {
      promptError = error;
    } finally {
      setDialogGhostOrigin(context, null);
      suggestions.stop();
    }
  } else if (dialog && typeof dialog.prompt === "function") {
    suggestions.start();
    try {
      input = await dialog.prompt({
        title: compactSubject(row.subject),
        placeholder: COMPOSE_PLACEHOLDER,
      });
    } catch (error) {
      promptError = error;
    } finally {
      suggestions.stop();
    }
  } else {
    showToast(context, "error", "The TUI host does not offer a dialog prompt.");
    return { ok: false, reason: "no-prompt" };
  }
  if (promptError) {
    showToast(context, "error", promptError?.message ?? String(promptError), "Compose failed");
    return { ok: false, reason: "prompt-error" };
  }
  if (dialogStatus === "interrupted") {
    showToast(
      context,
      "warning",
      "Compose interrupted; draft was not sent.",
    );
    return { ok: false, reason: "interrupted", draft: interruptedDraft ?? "" };
  }
  if (input === undefined || input === null) {
    showToast(context, "info", "Compose cancelled.");
    return { ok: false, reason: "cancelled" };
  }
  const text = String(input).trim();
  if (!text) {
    showToast(context, "info", "Nothing to send.");
    return { ok: false, reason: "empty-input" };
  }

  const prompt = buildComposePrompt(row, text);
  const sessionPrompt = context?.client?.session?.prompt;
  if (typeof sessionPrompt !== "function") {
    showToast(context, "error", "The session prompt API is unavailable.", "Compose failed");
    return { ok: false, reason: "no-prompt-api" };
  }
  try {
    // Session.Inbox.Delivery accepts "steer" | "queue"; omitting it defaults to
    // "steer". "queue" is admitted while the session is mid-turn and delivers
    // the user message once the current work finishes.
    await context.client.session.prompt({ sessionID, text: prompt, delivery: "queue" });
  } catch (error) {
    showToast(context, "error", error?.message ?? String(error), "Compose failed");
    return { ok: false, reason: "prompt-api-error" };
  }

  const now = options.now ?? new Date().toISOString();
  try {
    const fresh = readBoard(boardPath);
    const index = fresh.rows.findIndex((item) => item.id === row.id);
    if (index < 0) throw new Error(`Row #${row.id} not found`);
    const current = fresh.rows[index];
    const updated = {
      ...current,
      metadata: {
        ...current.metadata,
        lastDispatch: { at: now, sessionID },
      },
      updatedAt: now,
    };
    const nextRows = fresh.rows.map((item, i) => (i === index ? updated : item));
    writeBoard(boardPath, { ...fresh, rows: nextRows, updatedAt: now }, { now });
  } catch (error) {
    showToast(
      context,
      "error",
      error?.message ?? String(error),
      "Compose sent but board update failed",
    );
    return { ok: false, reason: "board-write-error" };
  }

  showToast(
    context,
    "success",
    `Sent to session ${sessionID} and updated row ${rowLabel(row)}.`,
  );
  return {
    ok: true,
    rowId: row.id,
    subject: compactSubject(row.subject),
    sessionID,
    prompt,
  };
}
