import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import defaultPlugin, {
  chiefStatePath,
  createBoardPlugin,
  readChiefSessionIds,
} from "../opencode/plugin.js";
import { configPath, writeBoard } from "../src/board.js";
import { PROJECT_STATUS_TOOL_PARAMETERS } from "../src/board-actions.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const pluginUrl = pathToFileURL(join(root, "opencode", "plugin.js")).href;

function fakeHost(extra = {}) {
  const tools = new Map();
  const commands = new Map();
  return {
    tools,
    commands,
    ctx: {
      tool: {
        async transform(fn) {
          await fn({
            add(definition) {
              tools.set(definition.name, definition);
            },
          });
        },
      },
      command: {
        async transform(fn) {
          await fn({
            add(definition) {
              commands.set(definition.name, definition);
            },
          });
        },
      },
      ...extra,
    },
  };
}

function tempEnv() {
  const tmp = mkdtempSync(join(tmpdir(), "omp-project-status-opencode-"));
  const home = join(tmp, "home");
  mkdirSync(home, { recursive: true });
  const env = {
    HOME: home,
    XDG_CONFIG_HOME: join(tmp, "config"),
    XDG_STATE_HOME: join(tmp, "state"),
    MOSHI_STATE_DIR: join(tmp, "moshi"),
    OMP_PROJECT_STATUS_BOARD: join(tmp, "board", "board.json"),
  };
  return { tmp, home, env };
}

function writeChief(env, payload) {
  const path = chiefStatePath(env);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof payload === "string" ? payload : JSON.stringify(payload));
  return path;
}

function seedBoard(path, rows, nextId = rows.length + 1) {
  writeBoard(path, {
    version: 1,
    updatedAt: "2026-12-21T00:00:00.000Z",
    nextId,
    rows,
  });
}

test("opencode plugin registers project_status tool and project-status command with matching schema", async () => {
  const { tmp, env } = tempEnv();
  try {
    const chiefId = "opencode-chief-1";
    writeChief(env, { sessionId: chiefId });
    assert.equal(defaultPlugin.id, "omp-project-status");
    assert.equal(typeof defaultPlugin.setup, "function");

    const plugin = createBoardPlugin({ env });
    assert.equal(plugin.id, "omp-project-status");
    const host = fakeHost();
    await plugin.setup(host.ctx);

    assert.deepEqual([...host.tools.keys()], ["project_status"]);
    assert.deepEqual([...host.commands.keys()], ["project-status"]);
    const tool = host.tools.get("project_status");
    assert.deepEqual(tool.input, PROJECT_STATUS_TOOL_PARAMETERS);
    assert.deepEqual(tool.input.required, ["action"]);
    assert.deepEqual(tool.input.properties.action.enum, ["list", "upsert", "delete"]);
    assert.equal(tool.input.additionalProperties, false);
    assert.deepEqual(tool.options, { codemode: false });
    assert.equal(typeof tool.execute, "function");
    assert.equal(typeof host.commands.get("project-status").execute, "function");

    await assert.rejects(
      () => tool.execute({ action: "bogus" }, { sessionID: chiefId }),
      /Unknown project_status action/,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("opencode tool lists missing board, upserts, updates while preserving owner/metadata/nextId, and deletes", async () => {
  const { tmp, env } = tempEnv();
  try {
    const chiefId = "opencode-chief-1";
    writeChief(env, { sessionId: chiefId });
    const boardPath = env.OMP_PROJECT_STATUS_BOARD;
    const plugin = createBoardPlugin({ env });
    const host = fakeHost();
    await plugin.setup(host.ctx);
    const tool = host.tools.get("project_status");

    const empty = await tool.execute({ action: "list" }, { sessionID: chiefId });
    assert.equal(typeof empty.content, "string");
    assert.match(empty.content, /Project status board \(0 rows\)/);
    assert.ok(empty.content.includes(`Board: ${boardPath}`));
    assert.match(empty.content, /No rows\./);
    assert.equal(empty.details.action, "list");
    assert.equal(empty.details.boardPath, boardPath);
    assert.equal(empty.details.count, 0);
    assert.equal(empty.details.updatedAt, null);
    assert.equal(empty.details.nextId, 1);
    assert.deepEqual(empty.details.rows, []);

    const created = await tool.execute(
      {
        action: "upsert",
        subject: "alpha: active",
        description: "first detail",
        owner: "owner-a",
      },
      { sessionID: chiefId },
    );
    assert.match(created.content, /^Created row\./);
    assert.match(created.content, /#1 \[pending\] alpha: active/);
    assert.match(created.content, /first detail/);
    assert.match(created.content, /Owner: owner-a/);
    assert.equal(created.details.created, true);
    assert.equal(created.details.row.id, 1);
    assert.deepEqual(created.details.row.metadata, {});
    assert.equal(created.details.count, 1);
    assert.equal(statSync(boardPath).mode & 0o777, 0o600);
    assert.equal(statSync(dirname(boardPath)).mode & 0o777, 0o700);
    assert.deepEqual(readdirSync(dirname(boardPath)), ["board.json"]);

    const onDisk = JSON.parse(readFileSync(boardPath, "utf8"));
    assert.equal(onDisk.version, 1);
    assert.equal(onDisk.nextId, 2);
    assert.equal(onDisk.rows[0].description, "first detail");
    assert.equal(onDisk.rows[0].owner, "owner-a");

    seedBoard(
      boardPath,
      [
        {
          id: 1,
          subject: "alpha: active",
          status: "pending",
          description: "first detail",
          owner: "owner-a",
          metadata: { source: "fixture" },
          updatedAt: "2026-12-21T00:00:00.000Z",
        },
      ],
      2,
    );

    const updated = await tool.execute(
      {
        action: "upsert",
        id: 1,
        subject: "alpha: blocked",
        status: "blocked",
        description: "waiting on reviewer",
      },
      { sessionID: chiefId },
    );
    assert.match(updated.content, /^Updated row\./);
    assert.match(updated.content, /#1 \[blocked\] alpha: blocked/);
    assert.match(updated.content, /Owner: owner-a/);
    assert.equal(updated.details.created, false);
    assert.equal(updated.details.row.owner, "owner-a");
    assert.deepEqual(updated.details.row.metadata, { source: "fixture" });
    assert.notEqual(updated.details.row.updatedAt, "2026-12-21T00:00:00.000Z");
    const afterUpdate = JSON.parse(readFileSync(boardPath, "utf8"));
    assert.equal(afterUpdate.nextId, 2);
    assert.equal(afterUpdate.rows[0].status, "blocked");
    assert.equal(afterUpdate.rows[0].owner, "owner-a");
    assert.deepEqual(afterUpdate.rows[0].metadata, { source: "fixture" });

    const listed = await tool.execute({ action: "list" }, { sessionID: chiefId });
    assert.match(listed.content, /Project status board \(1 row\)/);
    assert.match(listed.content, /#1 \[blocked\] alpha: blocked/);
    assert.match(listed.content, /waiting on reviewer/);
    assert.match(listed.content, /Owner: owner-a/);
    assert.equal(listed.details.count, 1);
    assert.equal(listed.details.nextId, 2);

    const deleted = await tool.execute({ action: "delete", id: 1 }, { sessionID: chiefId });
    assert.match(deleted.content, /^Deleted row\./);
    assert.match(deleted.content, /0 rows remaining/);
    assert.equal(deleted.details.count, 0);
    assert.equal(deleted.details.deleted.id, 1);
    const afterDelete = JSON.parse(readFileSync(boardPath, "utf8"));
    assert.equal(afterDelete.rows.length, 0);
    assert.equal(afterDelete.nextId, 2);
    assert.equal(statSync(boardPath).mode & 0o777, 0o600);
    assert.deepEqual(readdirSync(dirname(boardPath)), ["board.json"]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("opencode tool fails closed on invalid JSON, invalid rows, unknown actions, and leaves board unmutated", async () => {
  const { tmp, env } = tempEnv();
  try {
    const chiefId = "opencode-chief-1";
    writeChief(env, { sessionId: chiefId });
    const boardPath = env.OMP_PROJECT_STATUS_BOARD;
    const plugin = createBoardPlugin({ env });
    const host = fakeHost();
    await plugin.setup(host.ctx);
    const tool = host.tools.get("project_status");

    await assert.rejects(
      () => tool.execute({ action: "upsert" }, { sessionID: chiefId }),
      /subject is required/,
    );
    await assert.rejects(
      () => tool.execute({ action: "upsert", subject: "   " }, { sessionID: chiefId }),
      /subject must be a non-empty string/,
    );
    await assert.rejects(
      () => tool.execute({ action: "upsert", id: 0, subject: "x: y" }, { sessionID: chiefId }),
      /id must be a positive integer/,
    );
    await assert.rejects(
      () => tool.execute({ action: "bogus" }, { sessionID: chiefId }),
      /Unknown project_status action: bogus/,
    );
    assert.equal(statSync(dirname(boardPath), { throwIfNoEntry: false }), undefined);

    mkdirSync(dirname(boardPath), { recursive: true });
    writeFileSync(boardPath, "not json");
    const invalidJsonBefore = readFileSync(boardPath, "utf8");
    await assert.rejects(
      () => tool.execute({ action: "list" }, { sessionID: chiefId }),
      /Invalid board JSON/,
    );
    assert.equal(readFileSync(boardPath, "utf8"), invalidJsonBefore);

    writeFileSync(
      boardPath,
      JSON.stringify({
        version: 1,
        nextId: 2,
        rows: [{ id: 0, subject: "bad row", status: "pending" }],
      }),
    );
    const invalidRowBefore = readFileSync(boardPath, "utf8");
    await assert.rejects(
      () => tool.execute({ action: "list" }, { sessionID: chiefId }),
      /Invalid row 0 .*id must be a positive integer/,
    );
    assert.equal(readFileSync(boardPath, "utf8"), invalidRowBefore);

    seedBoard(boardPath, [
      {
        id: 1,
        subject: "alpha: active",
        status: "pending",
        description: "detail",
        owner: "",
        metadata: {},
        updatedAt: "2026-12-21T00:00:00.000Z",
      },
    ]);
    const validBefore = readFileSync(boardPath, "utf8");
    await assert.rejects(
      () => tool.execute({ action: "delete", id: 99 }, { sessionID: chiefId }),
      /Row #99 not found/,
    );
    await assert.rejects(
      () => tool.execute({ action: "upsert", id: 1, subject: " " }, { sessionID: chiefId }),
      /subject must be a non-empty string/,
    );
    assert.equal(readFileSync(boardPath, "utf8"), validBefore);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("opencode plugin board path precedence: explicit option, env, config, then default", async () => {
  const { tmp, env } = tempEnv();
  try {
    const chiefId = "opencode-chief-1";
    writeChief(env, { sessionId: chiefId });
    const defaultEnv = {
      HOME: env.HOME,
      XDG_CONFIG_HOME: env.XDG_CONFIG_HOME,
      XDG_STATE_HOME: env.XDG_STATE_HOME,
      MOSHI_STATE_DIR: env.MOSHI_STATE_DIR,
    };

    const checkPath = async (options) => {
      const plugin = createBoardPlugin(options);
      const host = fakeHost();
      await plugin.setup(host.ctx);
      const result = await host.tools
        .get("project_status")
        .execute({ action: "list" }, { sessionID: chiefId });
      return result.details.boardPath;
    };

    assert.equal(
      await checkPath({ env: defaultEnv }),
      join(env.XDG_STATE_HOME, "omp-project-status", "board.json"),
    );
    assert.equal(
      await checkPath({
        env: { HOME: env.HOME, MOSHI_STATE_DIR: env.MOSHI_STATE_DIR },
      }),
      join(env.HOME, ".local", "state", "omp-project-status", "board.json"),
    );

    const cfgPath = configPath(defaultEnv);
    mkdirSync(dirname(cfgPath), { recursive: true });
    writeFileSync(cfgPath, JSON.stringify({ boardPath: "../custom/board.json" }));
    assert.equal(
      await checkPath({ env: defaultEnv }),
      join(env.XDG_CONFIG_HOME, "custom", "board.json"),
    );

    const envBoard = join(tmp, "env-board", "board.json");
    assert.equal(
      await checkPath({
        env: { ...defaultEnv, OMP_PROJECT_STATUS_BOARD: envBoard },
      }),
      envBoard,
    );

    const explicitBoard = join(tmp, "explicit-board", "board.json");
    assert.equal(
      await checkPath({
        env: { ...defaultEnv, OMP_PROJECT_STATUS_BOARD: envBoard },
        boardPath: explicitBoard,
      }),
      explicitBoard,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("opencode command shows board via ctx.ui.notify when present and stdout fallback when absent", async () => {
  const { tmp, env } = tempEnv();
  try {
    const chiefId = "opencode-chief-1";
    writeChief(env, { sessionId: chiefId });
    const boardPath = env.OMP_PROJECT_STATUS_BOARD;
    seedBoard(boardPath, [
      {
        id: 1,
        subject: "example: current state",
        status: "pending",
        description: "Waiting on review",
        owner: "team",
        metadata: { source: "example" },
        updatedAt: "2026-12-21T00:00:00.000Z",
      },
      {
        id: 2,
        subject: "other: queued",
        status: "pending",
        description: "",
        owner: "",
        metadata: {},
        updatedAt: "2026-12-21T00:00:00.000Z",
      },
    ]);

    const notified = [];
    const plugin = createBoardPlugin({ env });
    const host = fakeHost({
      ui: { notify: (text, level) => notified.push({ text, level }) },
    });
    await plugin.setup(host.ctx);
    const command = host.commands.get("project-status");
    const returned = await command.execute({
      sessionID: chiefId,
      prompt: "/project-status",
      delivery: "inline",
    });
    assert.equal(notified.length, 1);
    assert.equal(notified[0].level, "info");
    assert.equal(returned, notified[0].text);
    assert.match(returned, /Project status board \(2 rows\)/);
    assert.match(returned, /#1 \[pending\] example: current state/);
    assert.match(returned, /#2 \[pending\] other: queued/);
    assert.ok(returned.includes(`Board: ${boardPath}`));

    const script = `
      import plugin from ${JSON.stringify(pluginUrl)};
      const tools = new Map();
      const commands = new Map();
      const ctx = {
        tool: { async transform(fn) { await fn({ add(d) { tools.set(d.name, d); } }); } },
        command: { async transform(fn) { await fn({ add(d) { commands.set(d.name, d); } }); } },
      };
      await plugin.setup(ctx);
      const result = await commands.get("project-status").execute({
        sessionID: ${JSON.stringify(chiefId)},
        prompt: "/project-status",
        delivery: "inline",
      });
      if (typeof result !== "string" || !result.includes("Project status board")) {
        throw new Error("command did not return board text");
      }
    `;
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: tmp,
      encoding: "utf8",
      env: { PATH: process.env.PATH, ...env },
    });
    assert.equal(child.status, 0, child.stderr);
    assert.match(child.stdout, /Project status board \(2 rows\)/);
    assert.match(child.stdout, /#1 \[pending\] example: current state/);
    assert.match(child.stdout, /#2 \[pending\] other: queued/);
    assert.ok(child.stdout.includes(`Board: ${boardPath}`));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("opencode Chief-session gating trusts only explicit live Chief fields, not ended/nextTask/task session ids", async () => {
  const { tmp, env } = tempEnv();
  try {
    const fixturePath = join(root, "examples", "chief-state-regression.example.json");
    const fixtureText = readFileSync(fixturePath, "utf8");
    const fixture = JSON.parse(fixtureText);
    const chiefId = fixture.chief.sessionId;
    const shadowId = "ses_d694fc52cffesvImA5F7sV5KnX";
    assert.equal(chiefId, "01a29492-e8f0-71d3-b2b8-af8125800b26");
    assert.ok(fixture.ended.some((entry) => entry.sessionId === shadowId));
    assert.ok(fixture.nextTask.session.sessionId);

    const chiefPath = writeChief(env, fixtureText);
    assert.deepEqual(readChiefSessionIds(env), [chiefId]);

    const boardPath = env.OMP_PROJECT_STATUS_BOARD;
    seedBoard(boardPath, [
      {
        id: 1,
        subject: "regression: seeded",
        status: "pending",
        description: "existing row",
        owner: "team",
        metadata: {},
        updatedAt: "2026-12-21T00:00:00.000Z",
      },
    ]);
    const boardBefore = readFileSync(boardPath, "utf8");

    const plugin = createBoardPlugin({ env });
    const notified = [];
    const host = fakeHost({
      ui: { notify: (...args) => notified.push(args) },
    });
    await plugin.setup(host.ctx);
    const tool = host.tools.get("project_status");
    const command = host.commands.get("project-status");

    const nonChiefSessionIds = [
      shadowId,
      fixture.nextTask.session.sessionId,
      fixture.taskRecords[0].session_id,
    ];
    for (const sessionId of nonChiefSessionIds) {
      assert.deepEqual(
        await tool.execute({ action: "list" }, { sessionID: sessionId }),
        { content: "" },
      );
      assert.deepEqual(
        await tool.execute({ action: "upsert", subject: "shadow: denied" }, { sessionID: sessionId }),
        { content: "" },
      );
      assert.deepEqual(
        await tool.execute({ action: "delete", id: 1 }, { sessionID: sessionId }),
        { content: "" },
      );
      assert.equal(await command.execute({ sessionID: sessionId }), "");
    }
    assert.equal(notified.length, 0);
    assert.equal(readFileSync(boardPath, "utf8"), boardBefore);
    assert.equal(readFileSync(chiefPath, "utf8"), fixtureText);

    const listed = await tool.execute({ action: "list" }, { sessionID: chiefId });
    assert.match(listed.content, /Project status board \(1 row\)/);
    assert.match(listed.content, /#1 \[pending\] regression: seeded/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("opencode Chief-session gating allows matching chief.json and silently no-ops on missing or mismatched chief.json", async () => {
  const { tmp, env } = tempEnv();
  try {
    const chiefId = "opencode-chief-1";
    const boardPath = env.OMP_PROJECT_STATUS_BOARD;
    const plugin = createBoardPlugin({ env });

    // Missing chief.json: no tool/command effect and no board write.
    const missingHost = fakeHost();
    await plugin.setup(missingHost.ctx);
    const missingTool = missingHost.tools.get("project_status");
    assert.deepEqual(
      await missingTool.execute({ action: "upsert", subject: "missing: state" }, { sessionID: chiefId }),
      { content: "" },
    );
    assert.equal(
      await missingHost.commands.get("project-status").execute({ sessionID: chiefId }),
      "",
    );
    assert.equal(statSync(dirname(boardPath), { throwIfNoEntry: false }), undefined);

    // Mismatched chief.json: silent no-op and chief.json stays read-only.
    const mismatchPath = writeChief(env, { sessionId: "different-session" });
    const mismatchText = readFileSync(mismatchPath, "utf8");
    const mismatchHost = fakeHost();
    await plugin.setup(mismatchHost.ctx);
    const mismatchTool = mismatchHost.tools.get("project_status");
    assert.deepEqual(
      await mismatchTool.execute({ action: "upsert", subject: "mismatch: state" }, { sessionID: chiefId }),
      { content: "" },
    );
    assert.deepEqual(
      await mismatchTool.execute({ action: "list" }, { sessionID: chiefId }),
      { content: "" },
    );
    assert.equal(
      await mismatchHost.commands.get("project-status").execute({ sessionID: chiefId }),
      "",
    );
    assert.equal(readFileSync(mismatchPath, "utf8"), mismatchText);
    assert.equal(statSync(dirname(boardPath), { throwIfNoEntry: false }), undefined);

    // Matching chief.json in a nested session field: tool/command work.
    writeChief(env, { chief: { sessionID: chiefId } });
    assert.deepEqual(readChiefSessionIds(env), [chiefId]);
    const matchHost = fakeHost({ ui: { notify() {} } });
    await plugin.setup(matchHost.ctx);
    const created = await matchHost.tools
      .get("project_status")
      .execute({ action: "upsert", subject: "match: state" }, { sessionID: chiefId });
    assert.match(created.content, /^Created row\./);
    assert.equal(JSON.parse(readFileSync(boardPath, "utf8")).rows.length, 1);
    const commandText = await matchHost.commands
      .get("project-status")
      .execute({ sessionID: chiefId });
    assert.match(commandText, /Project status board \(1 row\)/);
    assert.equal(readFileSync(mismatchPath, "utf8"), JSON.stringify({ chief: { sessionID: chiefId } }));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
