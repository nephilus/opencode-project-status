import { existsSync, watch as nodeWatch } from "node:fs";
import { dirname } from "node:path";
import { resolveBoardPath, readBoard } from "../../src/board.js";

export const HIDDEN_ROW_STATUSES = Object.freeze(["deleted", "archived"]);
// The live OpenCode sidebar pane is narrower than the old 42-column default
// (owner screenshot: ~26-30 usable columns plus the box's 2 padding columns).
// The real host currently passes only {sessionID} to sidebar.content, so this
// conservative default keeps every emitted line inside the live pane. When a
// host does pass `width`, buildPanelModel trusts it as the full sidebar width.
export const DEFAULT_PANEL_WIDTH = 28;
export const MIN_CONTENT_WIDTH = 4;
export const FULL_WRAP_MIN_WIDTH = 36;
export const MEDIUM_DETAIL_MIN_WIDTH = 24;
export const NARROW_DETAIL_MAX_LINES = 1;
export const MEDIUM_DETAIL_MAX_LINES = 2;
export const NARROW_NAME_MAX_LINES = 2;
export const DEFAULT_POLL_INTERVAL_MS = 250;
export const EMPTY_MESSAGE = "No active rows.";
export const UNAVAILABLE_MESSAGE = "Project status unavailable";
export const PANEL_TITLE = "Project status";
export const HANGING_INDENT = "  ";
export const DEFAULT_CATEGORY = "Dev Tooling";
export const CATEGORIES = Object.freeze([
  Object.freeze({
    title: "Apps",
    projects: Object.freeze(["portstamp", "portstamp bootc", "goalie"]),
  }),
  Object.freeze({
    title: "Homelab",
    projects: Object.freeze(["dctlab"]),
  }),
  Object.freeze({
    title: DEFAULT_CATEGORY,
    projects: Object.freeze([]),
  }),
]);
const OPERATIONS_PROJECT_KEYS = new Set(["reminders", "chief runtime"]);
export const TONE_ORDER = Object.freeze(["error", "warning", "success", "active", "neutral"]);
export const TONE_GLYPHS = Object.freeze({
  error: "✗",
  warning: "!",
  success: "✓",
  active: "●",
  neutral: "○",
});

const ERROR_TONE_RE = /\b(?:fail(?:s|ed|ing|ure)?|error(?:s|ed)?|blocked|red)\b/i;
const WARNING_TONE_RE =
  /\b(?:warn(?:ing|s)?|pending|await(?:s|ing|ed)?|open|deferred|parked|follow[- ]?up|blockers?)\b|\bnot verified\b|\bnot met\b/i;
const SUCCESS_TONE_RE = /\b(?:pass(?:es|ed|ing)?|merge[ds]?|merges?|green|verified|live|done|closed)\b/i;
const ACTIVE_TONE_RE =
  /\b(?:running|working|building|verifier|scheduled|queued|started|active)\b|\bin[- ]progress\b/i;

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizeProjectKey(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim();
}

/**
 * Operations rows are runtime/reminder rows, not project rows. They are hidden
 * by metadata.kind === "operations" or by a known operations project name.
 */
export function isOperationsRow(row) {
  if (row === null || typeof row !== "object" || Array.isArray(row)) return false;
  if (row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)) {
    const kind = typeof row.metadata.kind === "string" ? row.metadata.kind.trim().toLowerCase() : "";
    if (kind === "operations") return true;
  }
  const name = parseProjectSubject(row.subject).name;
  return OPERATIONS_PROJECT_KEYS.has(normalizeProjectKey(name));
}

/**
 * Classifies a row into one of the ordered CATEGORIES by its project name
 * (the subject before the first colon), ignoring case and treating `-`, `_`,
 * and spaces as equivalent. Rows that match no named category fall into the
 * default Dev Tooling bucket.
 */
export function categoryForRow(row) {
  const key = normalizeProjectKey(parseProjectSubject(row?.subject).name);
  for (const category of CATEGORIES) {
    if (category.projects.includes(key)) return category.title;
  }
  return DEFAULT_CATEGORY;
}

/**
 * A row is shown when it is still an ongoing project row. Deleted, archived,
 * and operations rows (by status, metadata flag/kind, or known operations
 * subject) are omitted; all other statuses, including pending, active,
 * blocked, and custom names, remain visible in board order.
 */
export function isDisplayableRow(row) {
  if (row === null || typeof row !== "object" || Array.isArray(row)) return false;
  const status = typeof row.status === "string" ? row.status.trim().toLowerCase() : "";
  if (!status || HIDDEN_ROW_STATUSES.includes(status)) return false;
  if (row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)) {
    if (row.metadata.deleted === true || row.metadata.archived === true) return false;
  }
  if (isOperationsRow(row)) return false;
  return true;
}

export function visibleRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.filter(isDisplayableRow);
}

export function compactSubject(value) {
  const text = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text || "(untitled)";
}

function normalizeStatus(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

function toneFromText(text) {
  if (ERROR_TONE_RE.test(text)) return "error";
  if (WARNING_TONE_RE.test(text)) return "warning";
  if (SUCCESS_TONE_RE.test(text)) return "success";
  if (ACTIVE_TONE_RE.test(text)) return "active";
  return "neutral";
}

/**
 * Deterministic project tone with priority error > warning > success > active
 * > neutral. The subject is the primary source; a blocked/error row status
 * escalates to error, and status supplies a tone when the subject is neutral.
 * Word boundaries keep phrases like "blockers parked" out of the error tone.
 */
export function deriveTone(subject, status) {
  const subjectTone = toneFromText(String(subject ?? ""));
  const statusTone = toneFromText(normalizeStatus(status));
  if (statusTone === "error") return "error";
  if (subjectTone !== "neutral") return subjectTone;
  return statusTone;
}

/**
 * Splits a compacted subject at its first colon into a display name and
 * detail while preserving the full subject (including the colon) in
 * displayText. Subjects without a colon are all name.
 */
export function parseProjectSubject(value) {
  const subject = compactSubject(value);
  const match = /^([^:]+):\s*(.*)$/.exec(subject);
  if (match) {
    const name = match[1].trim();
    const detail = match[2].trim();
    if (name && detail) return { subject, name, detail, displayText: `${name}: ${detail}` };
  }
  return { subject, name: subject, detail: "", displayText: subject };
}

function readThemePath(root, path) {
  let current = root;
  for (const key of path.split(".")) {
    if (current === null || current === undefined) return undefined;
    try {
      current = current[key];
    } catch {
      return undefined;
    }
  }
  return current;
}

function pickThemeColor(roots, paths) {
  for (const path of paths) {
    for (const root of roots) {
      const value = readThemePath(root, path);
      if (typeof value === "string" && value.trim().length > 0) return value;
    }
  }
  return undefined;
}

/**
 * Resolves the OpenCode TUI semantic theme shape exposed as `context.theme`
 * (`text.base`, `text.muted`, `text.feedback.*.base`, `border.base`,
 * `hue.*` scales) into the panel's role colors. Missing or partial themes
 * yield undefined roles so the host default foreground stays readable; no
 * hardcoded colors are used.
 */
export function resolveThemePalette(theme) {
  const roots = [];
  const addRoot = (root) => {
    if (root && (typeof root === "object" || typeof root === "function") && !roots.includes(root)) {
      roots.push(root);
    }
  };
  addRoot(theme);
  addRoot(readThemePath(theme, "tokens"));
  addRoot(readThemePath(theme, "colors"));
  addRoot(readThemePath(theme, "theme"));
  const header = pickThemeColor(roots, [
    "hue.accent.200",
    "hue.accent.400",
    "hue.interactive.200",
    "text.action.primary.focused",
    "text.accent",
    "accent",
    "primary",
  ]);
  const name = pickThemeColor(roots, ["text.base", "base", "foreground"]);
  // Detail text uses the readable base foreground before falling back to muted.
  // The muted grey alone is too faint against the live OpenCode theme.
  const detail = pickThemeColor(roots, [
    "text.base",
    "base",
    "foreground",
    "text.muted",
    "muted",
  ]);
  const divider = pickThemeColor(roots, [
    "border.base",
    "border",
    "text.faint",
    "faint",
    "text.muted",
    "muted",
  ]);
  const tones = {
    error: pickThemeColor(roots, ["text.feedback.error.base", "feedback.error.base", "error"]),
    warning: pickThemeColor(roots, ["text.feedback.warning.base", "feedback.warning.base", "warning"]),
    success: pickThemeColor(roots, ["text.feedback.success.base", "feedback.success.base", "success"]),
    active: pickThemeColor(roots, [
      "hue.cyan.200",
      "hue.cyan.400",
      "hue.interactive.200",
      "text.feedback.info.base",
      "feedback.info.base",
      "accent",
      "hue.accent.200",
    ]),
    neutral: pickThemeColor(roots, ["text.muted", "muted", "text.faint", "faint"]),
  };
  return { header, divider, name, detail, tones };
}

function normalizeColumns(width) {
  const numeric = Number(width);
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : DEFAULT_PANEL_WIDTH;
}

function appendEllipsis(text, maxWidth) {
  const width = Math.max(1, Math.floor(Number(maxWidth) || 1));
  const characters = Array.from(String(text ?? ""));
  if (characters.length === 0) return "…".slice(0, width);
  if (characters.length + 2 <= width) return `${characters.join("")} …`;
  if (characters.length + 1 <= width) return `${characters.join("")}…`;
  const room = width - 1;
  if (room <= 0) return "…";
  const slice = characters.slice(0, room);
  // Prefer the latest clause or word boundary that fits before the ellipsis so
  // a truncated detail never cuts through an identifier or status token.
  let boundary = -1;
  for (let index = slice.length - 1; index >= 0; index -= 1) {
    const character = slice[index];
    if (character === " " || character === ";" || character === ",") {
      boundary = index;
      break;
    }
  }
  if (boundary >= 0) {
    const boundaryCharacter = slice[boundary];
    if (boundaryCharacter === " ") {
      const trimmed = slice.slice(0, boundary).join("").trimEnd();
      if (!trimmed) return "…";
      return trimmed.length + 2 <= width ? `${trimmed} …` : `${trimmed}…`;
    }
    const kept = slice.slice(0, boundary + 1).join("").trimEnd();
    if (!kept) return "…";
    return kept.length + 2 <= width ? `${kept} …` : `${kept}…`;
  }
  return `${slice.join("")}…`;
}

/**
 * Wraps text at word boundaries and, when maxLines is finite, abbreviates the
 * last allowed line with `…`. Hidden content stays in the caller's original
 * field; only the visible lines are shortened.
 */
export function wrapTruncated(value, maxWidth, maxLines = Infinity) {
  const width = Math.max(1, Math.floor(Number(maxWidth) || 1));
  const lines = wrapLine(value, width);
  const limit = Number.isFinite(maxLines) ? Math.max(1, Math.floor(maxLines)) : Infinity;
  if (lines.length <= limit) return { lines, truncated: false };
  const kept = lines.slice(0, limit);
  kept[limit - 1] = appendEllipsis(kept[limit - 1], width);
  return { lines: kept, truncated: true };
}

function buildRowBlock(row, maxWidth, index, limits = {}) {
  const subject = compactSubject(row?.subject);
  const tone = deriveTone(subject, row?.status);
  const glyph = TONE_GLYPHS[tone];
  const parsed = parseProjectSubject(subject);
  const bodyWidth = Math.max(1, maxWidth - 2);
  const displayLabel = `#${index}`;
  const nameText = `${displayLabel} ${parsed.name}`;
  const nameResult = wrapTruncated(nameText, bodyWidth, limits.nameMaxLines ?? Infinity);
  if (nameResult.lines.length === 0) return null;
  const detailResult = parsed.detail
    ? wrapTruncated(parsed.detail, bodyWidth, limits.detailMaxLines ?? Infinity)
    : { lines: [], truncated: false };
  const truncated = nameResult.truncated || detailResult.truncated;
  const lines = [];
  nameResult.lines.forEach((wrappedLine, lineIndex) => {
    const segments = [];
    if (lineIndex === 0) {
      segments.push({ role: "glyph", text: glyph }, { role: "space", text: " " });
    } else {
      segments.push({ role: "indent", text: HANGING_INDENT });
    }
    if (wrappedLine) segments.push({ role: "name", text: wrappedLine });
    const lineTruncated = nameResult.truncated && lineIndex === nameResult.lines.length - 1;
    lines.push({
      text: `${lineIndex === 0 ? `${glyph} ` : HANGING_INDENT}${wrappedLine}`,
      segments,
      truncated: lineTruncated,
    });
  });
  detailResult.lines.forEach((wrappedLine, lineIndex) => {
    const lineTruncated =
      detailResult.truncated && lineIndex === detailResult.lines.length - 1;
    lines.push({
      text: `${HANGING_INDENT}${wrappedLine}`,
      segments: [
        { role: "indent", text: HANGING_INDENT },
        { role: "detail", text: wrappedLine },
      ],
      truncated: lineTruncated,
    });
  });
  return {
    id: row?.id,
    index,
    displayLabel,
    subject,
    status: row?.status,
    category: categoryForRow(row),
    tone,
    glyph,
    name: parsed.name,
    detail: parsed.detail,
    nameText,
    truncated,
    lines,
  };
}

export function contentWidth(width = DEFAULT_PANEL_WIDTH) {
  const columns = normalizeColumns(width);
  // The plugin's sidebar box has one column of padding on each side, so the
  // usable content width is columns - 2 (the fake host and any host-supplied
  // width are the full sidebar width, not already minus this box's padding).
  // A 4-column floor keeps pathological narrow panes renderable.
  return Math.max(MIN_CONTENT_WIDTH, columns - 2);
}

export function truncateLine(value, maxWidth) {
  const text = String(value ?? "");
  const width = Math.max(1, Math.floor(Number(maxWidth) || 1));
  const characters = Array.from(text);
  if (characters.length <= width) return text;
  if (width === 1) return "…";
  return `${characters.slice(0, width - 1).join("")}…`;
}

/**
 * Wraps text at word boundaries to fit maxWidth columns. Embedded newlines,
 * tabs, and control characters collapse to single spaces first. Words are
 * preserved in order; a word longer than maxWidth alone is split into
 * maxWidth-sized chunks. Lines never carry leading/trailing spaces and no
 * characters are dropped.
 */
export function wrapLine(value, maxWidth) {
  const width = Math.max(1, Math.floor(Number(maxWidth) || 1));
  const text = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return [];
  const lines = [];
  let current = "";
  let currentLength = 0;
  const flush = () => {
    if (currentLength > 0) {
      lines.push(current);
      current = "";
      currentLength = 0;
    }
  };
  for (const word of text.split(" ")) {
    const characters = Array.from(word);
    if (characters.length <= width) {
      const needed = currentLength === 0 ? characters.length : currentLength + 1 + characters.length;
      if (needed <= width) {
        current = currentLength === 0 ? characters.join("") : `${current} ${characters.join("")}`;
        currentLength = needed;
      } else {
        flush();
        current = characters.join("");
        currentLength = characters.length;
      }
      continue;
    }
    // Only an unbreakable token wider than the pane is split by characters.
    flush();
    let index = 0;
    while (characters.length - index > width) {
      lines.push(characters.slice(index, index + width).join(""));
      index += width;
    }
    const remainder = characters.slice(index);
    current = remainder.join("");
    currentLength = remainder.length;
  }
  flush();
  return lines;
}

function malformedDetail(error) {
  if (error && typeof error === "object" && error.code === "ENOENT") return null;
  const message = String(error?.message ?? "");
  if (typeof error?.code === "string" && error.code !== "ENOENT" && !/^(EACCES|EPERM)$/.test(error.code)) {
    return "Board file is unreadable.";
  }
  if (/Invalid|empty/i.test(message)) return "Board file is malformed.";
  return "Board file is unreadable.";
}

/**
 * Reads the shared board through the canonical resolver and returns a small,
 * safe render snapshot. Missing files and empty boards are empty; malformed
 * files/config are reported as an unavailable view rather than throwing.
 */
export function readStatusSnapshot(options = {}) {
  const env = options.env ?? process.env;
  const cwd = options.cwd;

  let boardPath;
  try {
    boardPath = resolveBoardPath({ env, cwd, boardPath: options.boardPath });
  } catch {
    return {
      kind: "error",
      boardPath: null,
      rows: [],
      message: UNAVAILABLE_MESSAGE,
      detail: "Board config is invalid.",
    };
  }

  let board;
  try {
    board = readBoard(boardPath);
  } catch (error) {
    if (error && typeof error === "object" && error.code === "ENOENT") {
      return {
        kind: "empty",
        boardPath,
        rows: [],
        message: EMPTY_MESSAGE,
        detail: null,
      };
    }
    return {
      kind: "error",
      boardPath,
      rows: [],
      message: UNAVAILABLE_MESSAGE,
      detail: malformedDetail(error),
    };
  }

  const rows = visibleRows(board.rows).map((row) => ({
    id: row.id,
    subject: row.subject,
    status: row.status,
  }));

  if (rows.length === 0) {
    return {
      kind: "empty",
      boardPath,
      rows: [],
      message: EMPTY_MESSAGE,
      detail: null,
    };
  }

  return {
    kind: "rows",
    boardPath,
    rows,
    message: null,
    detail: null,
  };
}

export function sameSnapshot(left, right) {
  if (!left || !right) return false;
  if (
    left.kind !== right.kind ||
    left.boardPath !== right.boardPath ||
    left.message !== right.message ||
    left.detail !== right.detail ||
    left.rows.length !== right.rows.length
  ) {
    return false;
  }
  for (let index = 0; index < left.rows.length; index += 1) {
    const a = left.rows[index];
    const b = right.rows[index];
    if (a.id !== b.id || a.subject !== b.subject || a.status !== b.status) return false;
  }
  return true;
}

/**
 * Structured panel model: styled header/divider plus categories in fixed
 * order (Apps, Homelab, Dev Tooling). Each group carries wrapped heading
 * lines and project blocks whose lines carry semantic segment roles
 * (glyph/name/detail). Rows are renumbered sequentially in display order; the
 * board id is retained on the block for actions. The name line is
 * `#<index> <name>`; detail lines sit under a two-column hanging indent.
 * Every emitted line fits within contentWidth(width). At width >= 36 all
 * content wraps as before; below 36 details are capped (2 lines at >= 24,
 * 1 line below 24) and names cap at 2 lines, abbreviated with `…` at a clause
 * or word boundary while blocks retain the full subject/detail/name. Empty and
 * error views stay wrapped too.
 */
export function buildPanelModel(snapshot, width = DEFAULT_PANEL_WIDTH) {
  const columns = normalizeColumns(width);
  const maxWidth = contentWidth(columns);
  const narrow = columns < FULL_WRAP_MIN_WIDTH;
  const limits = narrow
    ? {
        nameMaxLines: NARROW_NAME_MAX_LINES,
        detailMaxLines:
          columns >= MEDIUM_DETAIL_MIN_WIDTH
            ? MEDIUM_DETAIL_MAX_LINES
            : NARROW_DETAIL_MAX_LINES,
      }
    : {};
  const safeSnapshot = snapshot && typeof snapshot === "object" ? snapshot : null;
  const candidateRows =
    safeSnapshot?.kind === "rows" && Array.isArray(safeSnapshot.rows)
      ? safeSnapshot.rows.filter((row) => !isOperationsRow(row))
      : [];
  const rowsByCategory = new Map(CATEGORIES.map((category) => [category.title, []]));
  for (const row of candidateRows) {
    rowsByCategory.get(categoryForRow(row)).push(row);
  }
  let count = 0;
  const groups = [];
  for (const category of CATEGORIES) {
    const blocks = [];
    for (const row of rowsByCategory.get(category.title)) {
      const block = buildRowBlock(row, maxWidth, count + 1, limits);
      if (!block) continue;
      count += 1;
      blocks.push(block);
    }
    if (blocks.length === 0) continue;
    groups.push({
      title: category.title,
      headingLines: wrapLine(category.title, maxWidth),
      blocks,
    });
  }
  const header = truncateLine(`${PANEL_TITLE} · ${count}`, maxWidth);
  const divider = "─".repeat(Math.max(1, maxWidth));
  const messages = [];
  if (count === 0) {
    if (safeSnapshot?.kind === "rows") {
      messages.push(...wrapLine(EMPTY_MESSAGE, maxWidth).map((text) => ({ role: "muted", text })));
    } else if (safeSnapshot?.kind === "empty") {
      messages.push(
        ...wrapLine(safeSnapshot.message || EMPTY_MESSAGE, maxWidth).map((text) => ({
          role: "muted",
          text,
        })),
      );
    } else if (safeSnapshot?.kind === "error") {
      messages.push(
        ...wrapLine(safeSnapshot.message || UNAVAILABLE_MESSAGE, maxWidth).map((text) => ({
          role: "error",
          text,
        })),
      );
      if (nonEmptyString(safeSnapshot.detail)) {
        messages.push(
          ...wrapLine(safeSnapshot.detail, maxWidth).map((text) => ({ role: "muted", text })),
        );
      }
    } else {
      messages.push(
        ...wrapLine(UNAVAILABLE_MESSAGE, maxWidth).map((text) => ({ role: "error", text })),
      );
    }
  }
  return { width: maxWidth, header, divider, count, groups, messages };
}

/**
 * Plain body lines for a snapshot (no header/divider): category headings and
 * project blocks with no per-row blank spacer, and one blank line only
 * between category groups.
 */
export function statusLines(snapshot, width = DEFAULT_PANEL_WIDTH) {
  const model = buildPanelModel(snapshot, width);
  const lines = [];
  if (model.groups.length > 0) {
    model.groups.forEach((group, groupIndex) => {
      if (groupIndex > 0) lines.push("");
      for (const headingLine of group.headingLines) lines.push(headingLine);
      for (const block of group.blocks) {
        for (const line of block.lines) lines.push(line.text);
      }
    });
    return lines;
  }
  for (const message of model.messages) lines.push(message.text);
  return lines;
}

/**
 * Watches the resolved board directory so create/change/rename/delete events
 * refresh promptly. A light poll retries directory discovery (including a
 * missing parent directory) and acts as a cross-platform fallback. Atomic
 * board writes replace the file via rename, so watching the directory covers
 * inode replacement as well as ordinary writes.
 */
export function startStatusWatcher(options = {}) {
  const onChange = options.onChange;
  if (typeof onChange !== "function") {
    throw new TypeError("startStatusWatcher requires an onChange callback");
  }
  const env = options.env ?? process.env;
  const cwd = options.cwd;
  const explicitBoardPath = options.boardPath;
  const debounceMs = Number.isFinite(Number(options.debounceMs))
    ? Math.max(0, Number(options.debounceMs))
    : 30;
  const pollIntervalMs = Number.isFinite(Number(options.pollIntervalMs))
    ? Math.max(10, Number(options.pollIntervalMs))
    : DEFAULT_POLL_INTERVAL_MS;
  const fsWatch = typeof options.watchImpl === "function" ? options.watchImpl : nodeWatch;
  const exists = typeof options.existsSync === "function" ? options.existsSync : existsSync;

  let disposed = false;
  let debounceTimer;
  let dirWatcher;
  let watchedDir = null;

  const schedule = () => {
    if (disposed || debounceTimer) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      if (disposed) return;
      try {
        onChange();
      } catch {
        // A render callback must not tear down the watcher.
      }
    }, debounceMs);
    debounceTimer.unref?.();
  };

  const closeDirWatcher = () => {
    if (dirWatcher) {
      try {
        dirWatcher.close();
      } catch {}
    }
    dirWatcher = undefined;
    watchedDir = null;
  };

  const resolveDir = () => {
    try {
      return dirname(resolveBoardPath({ env, cwd, boardPath: explicitBoardPath }));
    } catch {
      return null;
    }
  };

  const attach = () => {
    if (disposed) return;
    const dir = resolveDir();
    if (!dir) {
      closeDirWatcher();
      return;
    }
    if (watchedDir === dir && dirWatcher) return;
    closeDirWatcher();
    if (!exists(dir)) return;
    try {
      const next = fsWatch(dir, { persistent: false }, () => schedule());
      next?.on?.("error", () => {
        if (dirWatcher === next) closeDirWatcher();
      });
      dirWatcher = next;
      watchedDir = dir;
    } catch {
      dirWatcher = undefined;
      watchedDir = null;
    }
  };

  attach();
  const interval = setInterval(() => {
    if (disposed) return;
    attach();
    schedule();
  }, pollIntervalMs);
  interval.unref?.();

  return function stopStatusWatcher() {
    if (disposed) return;
    disposed = true;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = undefined;
    clearInterval(interval);
    closeDirWatcher();
  };
}
