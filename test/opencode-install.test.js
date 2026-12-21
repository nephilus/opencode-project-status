import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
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

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const installer = join(root, "opencode", "install.mjs");

function tempPaths() {
  const tmp = mkdtempSync(join(tmpdir(), "omp-project-status-opencode-install-"));
  const home = join(tmp, "home");
  const config = join(tmp, "config");
  const state = join(tmp, "state");
  mkdirSync(home, { recursive: true });
  return { tmp, home, config, state };
}

function runInstaller(args, env) {
  return spawnSync(process.execPath, [installer, ...args], {
    cwd: root,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: env.HOME,
      ...(env.XDG_CONFIG_HOME ? { XDG_CONFIG_HOME: env.XDG_CONFIG_HOME } : {}),
      ...(env.XDG_STATE_HOME ? { XDG_STATE_HOME: env.XDG_STATE_HOME } : {}),
    },
  });
}

function listFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  const walk = (current, prefix) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const rel = join(prefix, entry.name);
      if (entry.isDirectory()) walk(join(current, entry.name), rel);
      else out.push(rel);
    }
  };
  walk(dir, "");
  return out.sort();
}

function fakeHost() {
  const tools = new Map();
  const commands = new Map();
  return {
    tools,
    commands,
    ctx: {
      tool: {
        async transform(fn) {
          await fn({ add(d) { tools.set(d.name, d); } });
        },
      },
      command: {
        async transform(fn) {
          await fn({ add(d) { commands.set(d.name, d); } });
        },
      },
    },
  };
}

test("installer copies plugin and shared helper into temp HOME, is idempotent, and installed plugin runs", async () => {
  const paths = tempPaths();
  try {
    const env = {
      HOME: paths.home,
      XDG_CONFIG_HOME: paths.config,
      XDG_STATE_HOME: paths.state,
    };
    const opencodeDir = join(paths.config, "opencode");
    const pluginPath = join(opencodeDir, "plugins", "omp-project-status.js");
    const helperDir = join(opencodeDir, "lib", "omp-project-status");

    const first = runInstaller(["install", "--target-home", paths.home], env);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /created .*plugins\/omp-project-status\.js/);
    assert.match(first.stdout, /created .*lib\/omp-project-status\/board\.js/);
    assert.match(first.stdout, /created .*lib\/omp-project-status\/board-actions\.js/);
    assert.match(first.stdout, new RegExp(`config_dir=.*opencode`));

    assert.ok(existsSync(pluginPath));
    assert.ok(existsSync(join(helperDir, "board.js")));
    assert.ok(existsSync(join(helperDir, "board-actions.js")));
    assert.equal(statSync(pluginPath).mode & 0o777, 0o600);
    assert.equal(statSync(join(helperDir, "board.js")).mode & 0o777, 0o600);
    assert.equal(statSync(join(helperDir, "board-actions.js")).mode & 0o777, 0o600);

    const pluginSource = readFileSync(pluginPath, "utf8");
    assert.match(pluginSource, /from "\.\.\/lib\/omp-project-status\/board-actions\.js";/);
    assert.equal(
      readFileSync(join(helperDir, "board.js"), "utf8"),
      readFileSync(join(root, "src", "board.js"), "utf8"),
    );
    assert.equal(
      readFileSync(join(helperDir, "board-actions.js"), "utf8"),
      readFileSync(join(root, "src", "board-actions.js"), "utf8"),
    );

    const snapshot = listFiles(opencodeDir);
    const second = runInstaller(["install", "--target-home", paths.home], env);
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /unchanged .*plugins\/omp-project-status\.js/);
    assert.match(second.stdout, /unchanged .*lib\/omp-project-status\/board\.js/);
    assert.match(second.stdout, /unchanged .*lib\/omp-project-status\/board-actions\.js/);
    assert.deepEqual(listFiles(opencodeDir), snapshot);

    const mod = await import(`${pathToFileURL(pluginPath).href}?test=${Date.now()}`);
    assert.equal(mod.default.id, "omp-project-status");
    const moshi = join(paths.tmp, "moshi");
    mkdirSync(moshi, { recursive: true });
    writeFileSync(join(moshi, "chief.json"), JSON.stringify({ sessionId: "installed-chief" }));
    const boardPath = join(paths.tmp, "state", "board.json");
    const plugin = mod.createBoardPlugin({
      env: {
        ...env,
        MOSHI_STATE_DIR: moshi,
        OMP_PROJECT_STATUS_BOARD: boardPath,
      },
    });
    const host = fakeHost();
    await plugin.setup(host.ctx);
    const created = await host.tools
      .get("project_status")
      .execute({ action: "upsert", subject: "installed: ready" }, { sessionID: "installed-chief" });
    assert.match(created.content, /^Created row\./);
    assert.equal(JSON.parse(readFileSync(boardPath, "utf8")).rows[0].subject, "installed: ready");
  } finally {
    rmSync(paths.tmp, { recursive: true, force: true });
  }
});

test("uninstall removes only installed plugin/helper files and leaves omp, Pi, and unrelated files untouched", () => {
  const paths = tempPaths();
  try {
    const env = {
      HOME: paths.home,
      XDG_CONFIG_HOME: paths.config,
      XDG_STATE_HOME: paths.state,
    };
    const opencodeDir = join(paths.config, "opencode");
    const pluginPath = join(opencodeDir, "plugins", "omp-project-status.js");
    const helperDir = join(opencodeDir, "lib", "omp-project-status");
    const piSentinel = join(paths.home, ".pi", "agent", "extensions", "sentinel.js");
    const ompSentinel = join(
      paths.home,
      ".omp",
      "profiles",
      "chief",
      "agent",
      "extensions",
      "sentinel.js",
    );
    mkdirSync(dirname(piSentinel), { recursive: true });
    writeFileSync(piSentinel, "pi sentinel\n");
    mkdirSync(dirname(ompSentinel), { recursive: true });
    writeFileSync(ompSentinel, "omp sentinel\n");

    assert.equal(runInstaller(["install", "--target-home", paths.home], env).status, 0);

    const unrelatedPlugin = join(opencodeDir, "plugins", "other.js");
    const unrelatedLib = join(opencodeDir, "lib", "other.js");
    writeFileSync(unrelatedPlugin, "export default {};\n");
    writeFileSync(unrelatedLib, "export const other = true;\n");

    const uninstall = runInstaller(["uninstall", "--target-home", paths.home], env);
    assert.equal(uninstall.status, 0, uninstall.stderr);
    assert.match(uninstall.stdout, /removed .*plugins\/omp-project-status\.js/);
    assert.match(uninstall.stdout, /removed .*lib\/omp-project-status\/board\.js/);
    assert.match(uninstall.stdout, /removed .*lib\/omp-project-status\/board-actions\.js/);
    assert.equal(existsSync(pluginPath), false);
    assert.equal(existsSync(helperDir), false);
    assert.equal(readFileSync(unrelatedPlugin, "utf8"), "export default {};\n");
    assert.equal(readFileSync(unrelatedLib, "utf8"), "export const other = true;\n");
    assert.equal(readFileSync(piSentinel, "utf8"), "pi sentinel\n");
    assert.equal(readFileSync(ompSentinel, "utf8"), "omp sentinel\n");

    const second = runInstaller(["uninstall", "--target-home", paths.home], env);
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /absent .*plugins\/omp-project-status\.js/);
    assert.match(second.stdout, /absent .*lib\/omp-project-status\/board\.js/);
    assert.equal(readFileSync(unrelatedPlugin, "utf8"), "export default {};\n");
    assert.equal(readFileSync(piSentinel, "utf8"), "pi sentinel\n");
  } finally {
    rmSync(paths.tmp, { recursive: true, force: true });
  }
});

test("installer refuses without explicit target, refuses unsafe targets, and refuses to overwrite or remove foreign files", () => {
  const paths = tempPaths();
  try {
    const env = {
      HOME: paths.home,
      XDG_CONFIG_HOME: paths.config,
      XDG_STATE_HOME: paths.state,
    };

    const noTarget = runInstaller(["install"], env);
    assert.equal(noTarget.status, 2);
    assert.match(noTarget.stderr, /Refusing to write without --target-home or --config-dir/);
    assert.deepEqual(readdirSync(paths.home), []);

    const noTargetUninstall = runInstaller(["uninstall"], env);
    assert.equal(noTargetUninstall.status, 2);
    assert.match(
      noTargetUninstall.stderr,
      /Refusing to uninstall without --target-home or --config-dir/,
    );

    const bothTargets = runInstaller(
      ["install", "--target-home", paths.home, "--config-dir", paths.config],
      env,
    );
    assert.equal(bothTargets.status, 2);
    assert.match(bothTargets.stderr, /Pass only one of --target-home or --config-dir/);

    const rootTarget = runInstaller(["install", "--target-home", "/"], env);
    assert.equal(rootTarget.status, 1);
    assert.match(rootTarget.stderr, /Refusing to target --target-home \//);

    const directConfig = join(paths.tmp, "direct-config");
    const direct = runInstaller(["install", "--config-dir", directConfig], env);
    assert.equal(direct.status, 0, direct.stderr);
    assert.ok(existsSync(join(directConfig, "plugins", "omp-project-status.js")));
    const directUninstall = runInstaller(["uninstall", "--config-dir", directConfig], env);
    assert.equal(directUninstall.status, 0, directUninstall.stderr);
    assert.equal(existsSync(join(directConfig, "plugins", "omp-project-status.js")), false);

    const foreignPlugin = join(paths.config, "opencode", "plugins", "omp-project-status.js");
    mkdirSync(dirname(foreignPlugin), { recursive: true });
    writeFileSync(foreignPlugin, "// foreign plugin\n");
    const refuseInstall = runInstaller(["install", "--target-home", paths.home], env);
    assert.equal(refuseInstall.status, 1);
    assert.match(refuseInstall.stderr, /Refusing to replace existing file with different content/);
    assert.equal(readFileSync(foreignPlugin, "utf8"), "// foreign plugin\n");
    assert.equal(existsSync(join(paths.config, "opencode", "lib", "omp-project-status")), false);

    const refuseUninstall = runInstaller(["uninstall", "--target-home", paths.home], env);
    assert.equal(refuseUninstall.status, 1);
    assert.match(refuseUninstall.stderr, /Refusing to remove modified or foreign file/);
    assert.equal(readFileSync(foreignPlugin, "utf8"), "// foreign plugin\n");
  } finally {
    rmSync(paths.tmp, { recursive: true, force: true });
  }
});

test("installer falls back to <target-home>/.config when XDG_CONFIG_HOME is unset", () => {
  const paths = tempPaths();
  try {
    const result = runInstaller(["install", "--target-home", paths.home], {
      HOME: paths.home,
      XDG_STATE_HOME: paths.state,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      existsSync(join(paths.home, ".config", "opencode", "plugins", "omp-project-status.js")),
    );
    const uninstall = runInstaller(["uninstall", "--target-home", paths.home], {
      HOME: paths.home,
      XDG_STATE_HOME: paths.state,
    });
    assert.equal(uninstall.status, 0, uninstall.stderr);
    assert.equal(
      existsSync(join(paths.home, ".config", "opencode", "plugins", "omp-project-status.js")),
      false,
    );
  } finally {
    rmSync(paths.tmp, { recursive: true, force: true });
  }
});
