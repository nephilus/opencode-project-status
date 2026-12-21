import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  atomicWriteFile,
  configPath,
  defaultBoardPath,
  deleteRow,
  formatBoard,
  formatRow,
  normalizeBoard,
  readBoard,
  resolveBoardPath,
  upsertRow,
  writeBoard,
} from "../src/board.js";

function tempDir() {
  return mkdtempSync(join(tmpdir(), "omp-project-status-board-"));
}

test("resolveBoardPath precedence: explicit, env, config, default", () => {
  const tmp = tempDir();
  try {
    const env = {
      HOME: join(tmp, "home"),
      XDG_CONFIG_HOME: join(tmp, "config"),
      XDG_STATE_HOME: join(tmp, "state"),
    };
    const fallback = join(tmp, "state", "omp-project-status", "board.json");
    assert.equal(defaultBoardPath(env), fallback);
    assert.equal(resolveBoardPath({ env, cwd: tmp }), fallback);

    const cfg = configPath(env);
    mkdirSync(join(tmp, "config", "omp-project-status"), { recursive: true });
    writeFileSync(cfg, JSON.stringify({ boardPath: "../custom/board.json" }));
    assert.equal(resolveBoardPath({ env, cwd: tmp }), join(tmp, "config", "custom", "board.json"));

    const fromEnv = resolveBoardPath({
      env: { ...env, OMP_PROJECT_STATUS_BOARD: "relative/board.json" },
      cwd: tmp,
    });
    assert.equal(fromEnv, join(tmp, "relative", "board.json"));

    const explicit = resolveBoardPath({
      env: { ...env, OMP_PROJECT_STATUS_BOARD: "env.json" },
      cwd: tmp,
      boardPath: join(tmp, "explicit.json"),
    });
    assert.equal(explicit, join(tmp, "explicit.json"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("defaultBoardPath uses an existing MOSHI_STATE_DIR board for compatibility", () => {
  const tmp = tempDir();
  try {
    const env = {
      HOME: join(tmp, "home"),
      XDG_CONFIG_HOME: join(tmp, "config"),
      XDG_STATE_HOME: join(tmp, "state"),
      MOSHI_STATE_DIR: join(tmp, "moshi"),
    };
    assert.equal(
      defaultBoardPath(env),
      join(tmp, "state", "omp-project-status", "board.json"),
    );
    const moshiBoard = join(tmp, "moshi", "omp-project-status", "board.json");
    mkdirSync(dirname(moshiBoard), { recursive: true });
    writeFileSync(moshiBoard, JSON.stringify({ version: 1, nextId: 1, rows: [] }));
    assert.equal(defaultBoardPath(env), moshiBoard);
    assert.equal(resolveBoardPath({ env, cwd: tmp }), moshiBoard);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("readBoard missing file returns empty board; malformed boards are rejected", () => {
  const tmp = tempDir();
  try {
    const path = join(tmp, "missing.json");
    assert.deepEqual(readBoard(path), { version: 1, updatedAt: null, nextId: 1, rows: [] });

    writeFileSync(path, "not json");
    assert.throws(() => readBoard(path), /Invalid board JSON/);

    writeFileSync(path, JSON.stringify({ version: 2, rows: [] }));
    assert.throws(() => readBoard(path), /unsupported version/);

    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        nextId: 3,
        rows: [
          { id: 1, subject: "a: one", status: "pending" },
          { id: 1, subject: "b: two", status: "pending" },
        ],
      }),
    );
    assert.throws(() => readBoard(path), /duplicate row id 1/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("upsertRow creates, updates, preserves metadata, and deleteRow removes", () => {
  const now = "2026-12-20T01:00:00.000Z";
  const first = upsertRow(
    { version: 1, updatedAt: null, nextId: 1, rows: [] },
    { subject: "alpha: active", description: "initial detail", owner: "owner-a" },
    { now },
  );
  assert.equal(first.created, true);
  assert.equal(first.row.id, 1);
  assert.equal(first.row.status, "pending");
  assert.equal(first.board.nextId, 2);
  assert.equal(first.row.updatedAt, now);

  const withMetadata = {
    ...first.board,
    rows: [{ ...first.row, metadata: { source: "fixture" } }],
  };
  const second = upsertRow(
    withMetadata,
    { id: 1, subject: "alpha: waiting", status: "waiting", description: "new detail" },
    { now: "2026-12-20T02:00:00.000Z" },
  );
  assert.equal(second.created, false);
  assert.equal(second.row.subject, "alpha: waiting");
  assert.equal(second.row.status, "waiting");
  assert.equal(second.row.description, "new detail");
  assert.equal(second.row.owner, "owner-a");
  assert.deepEqual(second.row.metadata, { source: "fixture" });
  assert.equal(second.board.rows.length, 1);

  const third = upsertRow(second.board, { subject: "beta: queued" }, { now });
  assert.equal(third.row.id, 2);
  assert.equal(third.board.nextId, 3);
  assert.deepEqual(third.board.rows.map((row) => row.id), [1, 2]);

  const removed = deleteRow(third.board, 1, { now: "2026-12-20T03:00:00.000Z" });
  assert.equal(removed.deleted.id, 1);
  assert.deepEqual(removed.board.rows.map((row) => row.id), [2]);
  assert.throws(() => deleteRow(removed.board, 99), /Row #99 not found/);
  assert.throws(() => upsertRow(removed.board, { description: "no subject" }), /subject is required/);
  assert.throws(() => upsertRow(removed.board, { subject: "  " }), /subject must be a non-empty string/);
  assert.throws(() => upsertRow(removed.board, { id: 0, subject: "x: y" }), /id must be a positive integer/);
});

test("writeBoard writes readable JSON atomically with 0600 file and 0700 new parent", () => {
  const tmp = tempDir();
  try {
    const boardPath = join(tmp, "state", "board.json");
    const written = writeBoard(
      boardPath,
      {
        version: 1,
        updatedAt: "2026-12-20T04:00:00.000Z",
        nextId: 2,
        rows: [
          {
            id: 1,
            subject: "alpha: active",
            status: "pending",
            description: "detail",
            owner: "owner-a",
            metadata: { source: "test" },
            updatedAt: "2026-12-20T04:00:00.000Z",
          },
        ],
      },
    );
    assert.equal(written.rows.length, 1);
    const fileMode = statSync(boardPath).mode & 0o777;
    const dirMode = statSync(join(tmp, "state")).mode & 0o777;
    assert.equal(fileMode, 0o600);
    assert.equal(dirMode, 0o700);
    assert.deepEqual(readdirSync(join(tmp, "state")), ["board.json"]);

    const text = readFileSync(boardPath, "utf8");
    assert.match(text, /\n  "rows": \[/);
    assert.ok(text.endsWith("\n"));
    assert.deepEqual(readBoard(boardPath), written);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("atomicWriteFile replaces existing file and leaves no temp files", () => {
  const tmp = tempDir();
  try {
    const target = join(tmp, "out", "file.txt");
    atomicWriteFile(target, "one\n");
    atomicWriteFile(target, "two\n");
    assert.equal(readFileSync(target, "utf8"), "two\n");
    assert.deepEqual(readdirSync(join(tmp, "out")), ["file.txt"]);
    assert.throws(() => normalizeBoard({ version: 1, rows: "bad" }), /rows must be an array/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("formatBoard and formatRow render readable status lines", () => {
  const board = {
    version: 1,
    updatedAt: "2026-12-20T05:00:00.000Z",
    nextId: 2,
    rows: [
      {
        id: 1,
        subject: "alpha: waiting on review",
        status: "waiting",
        description: "Review open PR",
        owner: "owner-a",
        metadata: {},
        updatedAt: "2026-12-20T04:00:00.000Z",
      },
    ],
  };
  const rowText = formatRow(board.rows[0]);
  assert.match(rowText, /^#1 \[waiting\] alpha: waiting on review/);
  assert.match(rowText, /Review open PR/);
  assert.match(rowText, /Owner: owner-a/);

  const boardText = formatBoard(board, { path: "/tmp/board.json" });
  assert.match(boardText, /Project status board \(1 row\) - updated 2026-12-20T05:00:00.000Z/);
  assert.match(boardText, /Board: \/tmp\/board.json/);
  assert.match(boardText, /#1 \[waiting\] alpha: waiting on review/);
  assert.equal(formatBoard({ version: 1, updatedAt: null, nextId: 1, rows: [] }), "Project status board (0 rows)\nNo rows.");
});
