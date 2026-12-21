import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

export const BOARD_VERSION = 1;
export const BOARD_PATH_ENV = "OMP_PROJECT_STATUS_BOARD";
export const CONFIG_DIR_NAME = "omp-project-status";

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function homeDir(env = process.env) {
  return nonEmptyString(env.HOME) ? env.HOME.trim() : homedir();
}

export function defaultBoardPath(env = process.env) {
  // Compatibility: when the Moshi state dir already carries a board, read it
  // before falling back to the XDG/default state path. Missing files never
  // move the board path.
  if (nonEmptyString(env.MOSHI_STATE_DIR)) {
    const moshiBoard = join(env.MOSHI_STATE_DIR.trim(), CONFIG_DIR_NAME, "board.json");
    if (existsSync(moshiBoard)) return moshiBoard;
  }
  const stateHome = nonEmptyString(env.XDG_STATE_HOME)
    ? env.XDG_STATE_HOME.trim()
    : join(homeDir(env), ".local", "state");
  return join(stateHome, CONFIG_DIR_NAME, "board.json");
}

export function configPath(env = process.env) {
  const configHome = nonEmptyString(env.XDG_CONFIG_HOME)
    ? env.XDG_CONFIG_HOME.trim()
    : join(homeDir(env), ".config");
  return join(configHome, CONFIG_DIR_NAME, "config.json");
}

function expandHome(value, env) {
  if (value === "~") return homeDir(env);
  if (value.startsWith("~/")) return join(homeDir(env), value.slice(2));
  return value;
}

export function resolveBoardPath(options = {}) {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();

  if (nonEmptyString(options.boardPath)) {
    return resolve(cwd, expandHome(options.boardPath.trim(), env));
  }

  if (nonEmptyString(env[BOARD_PATH_ENV])) {
    return resolve(cwd, expandHome(env[BOARD_PATH_ENV].trim(), env));
  }

  const cfgPath = configPath(env);
  if (existsSync(cfgPath)) {
    let config;
    try {
      config = JSON.parse(readFileSync(cfgPath, "utf8"));
    } catch (error) {
      throw new Error(`Invalid config JSON in ${cfgPath}: ${error.message}`);
    }
    if (config === null || typeof config !== "object" || Array.isArray(config)) {
      throw new Error(`Invalid config in ${cfgPath}: expected a JSON object`);
    }
    if (config.boardPath !== undefined && !nonEmptyString(config.boardPath)) {
      throw new Error(`Invalid config in ${cfgPath}: boardPath must be a non-empty string`);
    }
    if (nonEmptyString(config.boardPath)) {
      const value = expandHome(config.boardPath.trim(), env);
      return resolve(dirname(cfgPath), value);
    }
  }

  return defaultBoardPath(env);
}

export function emptyBoard() {
  return { version: BOARD_VERSION, updatedAt: null, nextId: 1, rows: [] };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeRow(raw, index, source) {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid row ${index} in ${source}: expected an object`);
  }
  if (!Number.isInteger(raw.id) || raw.id < 1) {
    throw new Error(`Invalid row ${index} in ${source}: id must be a positive integer`);
  }
  if (!nonEmptyString(raw.subject)) {
    throw new Error(`Invalid row ${index} in ${source}: subject must be a non-empty string`);
  }
  if (!nonEmptyString(raw.status)) {
    throw new Error(`Invalid row ${index} in ${source}: status must be a non-empty string`);
  }
  if (raw.description !== undefined && typeof raw.description !== "string") {
    throw new Error(`Invalid row ${index} in ${source}: description must be a string`);
  }
  if (raw.owner !== undefined && typeof raw.owner !== "string") {
    throw new Error(`Invalid row ${index} in ${source}: owner must be a string`);
  }
  if (raw.metadata !== undefined && !isPlainObject(raw.metadata)) {
    throw new Error(`Invalid row ${index} in ${source}: metadata must be an object`);
  }
  if (raw.updatedAt !== undefined && raw.updatedAt !== null && typeof raw.updatedAt !== "string") {
    throw new Error(`Invalid row ${index} in ${source}: updatedAt must be a string or null`);
  }
  return {
    id: raw.id,
    subject: raw.subject.trim(),
    status: raw.status.trim(),
    description: raw.description ?? "",
    owner: raw.owner ?? "",
    metadata: raw.metadata ? { ...raw.metadata } : {},
    updatedAt: raw.updatedAt ?? null,
  };
}

export function normalizeBoard(raw, source = "board") {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${source}: expected a JSON object`);
  }
  if (raw.version !== BOARD_VERSION) {
    throw new Error(`Invalid ${source}: unsupported version ${JSON.stringify(raw.version)} (expected ${BOARD_VERSION})`);
  }
  if (!Array.isArray(raw.rows)) {
    throw new Error(`Invalid ${source}: rows must be an array`);
  }
  if (raw.updatedAt !== undefined && raw.updatedAt !== null && typeof raw.updatedAt !== "string") {
    throw new Error(`Invalid ${source}: updatedAt must be a string or null`);
  }
  if (raw.nextId !== undefined && (!Number.isInteger(raw.nextId) || raw.nextId < 1)) {
    throw new Error(`Invalid ${source}: nextId must be a positive integer`);
  }

  const rows = raw.rows.map((row, index) => normalizeRow(row, index, source));
  const seen = new Set();
  for (const row of rows) {
    if (seen.has(row.id)) {
      throw new Error(`Invalid ${source}: duplicate row id ${row.id}`);
    }
    seen.add(row.id);
  }
  const maxId = rows.reduce((max, row) => Math.max(max, row.id), 0);
  const nextId = Math.max(raw.nextId ?? 1, maxId + 1);

  return {
    version: BOARD_VERSION,
    updatedAt: raw.updatedAt ?? null,
    nextId,
    rows,
  };
}

export function readBoard(path) {
  if (!existsSync(path)) return emptyBoard();
  const text = readFileSync(path, "utf8");
  if (text.trim().length === 0) {
    throw new Error(`Invalid board in ${path}: file is empty`);
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid board JSON in ${path}: ${error.message}`);
  }
  return normalizeBoard(raw, path);
}

export function atomicWriteFile(path, text) {
  const target = resolve(path);
  const dir = dirname(target);
  const dirExisted = existsSync(dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!dirExisted) {
    try {
      chmodSync(dir, 0o700);
    } catch {
      // Mode enforcement is best effort on filesystems without POSIX modes.
    }
  }

  const tmpPath = join(
    dir,
    `.${basename(target)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`,
  );
  let fd;
  try {
    fd = openSync(tmpPath, "wx", 0o600);
    writeSync(fd, text);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    chmodSync(tmpPath, 0o600);
    renameSync(tmpPath, target);
    chmodSync(target, 0o600);
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
    try {
      unlinkSync(tmpPath);
    } catch {}
    throw error;
  }
}

export function writeBoard(path, board, options = {}) {
  const now = options.now ?? new Date().toISOString();
  const normalized = normalizeBoard(board, "board update");
  const toWrite = {
    ...normalized,
    updatedAt: normalized.updatedAt ?? now,
  };
  atomicWriteFile(path, `${JSON.stringify(toWrite, null, 2)}\n`);
  return toWrite;
}

function requireOptionalString(value, field) {
  if (value !== undefined && typeof value !== "string") {
    throw new Error(`${field} must be a string`);
  }
}

export function upsertRow(board, input, options = {}) {
  const now = options.now ?? new Date().toISOString();
  if (!isPlainObject(input)) throw new Error("upsert input must be an object");

  if (input.id !== undefined && (!Number.isInteger(input.id) || input.id < 1)) {
    throw new Error("id must be a positive integer");
  }
  for (const field of ["subject", "status", "description", "owner"]) {
    requireOptionalString(input[field], field);
  }
  if (input.subject !== undefined && !nonEmptyString(input.subject)) {
    throw new Error("subject must be a non-empty string");
  }
  if (input.status !== undefined && !nonEmptyString(input.status)) {
    throw new Error("status must be a non-empty string");
  }

  const base = normalizeBoard(board, "board update");
  const rows = base.rows.map((row) => ({ ...row, metadata: { ...row.metadata } }));
  let index = -1;
  if (input.id !== undefined) {
    index = rows.findIndex((row) => row.id === input.id);
  }

  if (index >= 0) {
    const row = rows[index];
    rows[index] = {
      ...row,
      subject: input.subject !== undefined ? input.subject.trim() : row.subject,
      status: input.status !== undefined ? input.status.trim() : row.status,
      description: input.description !== undefined ? input.description : row.description,
      owner: input.owner !== undefined ? input.owner : row.owner,
      updatedAt: now,
    };
    const next = { ...base, rows, updatedAt: now };
    return { board: next, row: rows[index], created: false };
  }

  if (!nonEmptyString(input.subject)) {
    throw new Error("subject is required to create a row");
  }
  const id = input.id ?? base.nextId;
  const row = {
    id,
    subject: input.subject.trim(),
    status: input.status !== undefined ? input.status.trim() : "pending",
    description: input.description ?? "",
    owner: input.owner ?? "",
    metadata: {},
    updatedAt: now,
  };
  const nextRows = [...rows, row].sort((a, b) => a.id - b.id);
  const next = {
    ...base,
    nextId: Math.max(base.nextId, id + 1),
    rows: nextRows,
    updatedAt: now,
  };
  return { board: next, row, created: true };
}

export function deleteRow(board, id, options = {}) {
  const now = options.now ?? new Date().toISOString();
  if (!Number.isInteger(id) || id < 1) {
    throw new Error("id must be a positive integer");
  }
  const base = normalizeBoard(board, "board update");
  const index = base.rows.findIndex((row) => row.id === id);
  if (index < 0) {
    throw new Error(`Row #${id} not found`);
  }
  const deleted = base.rows[index];
  const rows = base.rows.filter((row) => row.id !== id);
  return {
    board: { ...base, rows, updatedAt: now },
    deleted,
  };
}

export function formatRow(row) {
  const lines = [`#${row.id} [${row.status}] ${row.subject}`];
  if (row.description) lines.push(`    ${row.description}`);
  if (row.owner) lines.push(`    Owner: ${row.owner}`);
  lines.push(`    Updated: ${row.updatedAt ?? "unknown"}`);
  return lines.join("\n");
}

export function formatBoard(board, options = {}) {
  const rows = Array.isArray(board.rows) ? board.rows : [];
  const header = `Project status board (${rows.length} ${rows.length === 1 ? "row" : "rows"})${
    board.updatedAt ? ` - updated ${board.updatedAt}` : ""
  }`;
  const lines = [header];
  if (options.path) lines.push(`Board: ${options.path}`);
  if (rows.length === 0) {
    lines.push("No rows.");
    return lines.join("\n");
  }
  for (const row of rows) {
    lines.push(formatRow(row));
  }
  return lines.join("\n");
}
