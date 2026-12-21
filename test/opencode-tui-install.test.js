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
const installer = join(root, "opencode", "install-tui.mjs");

function tempPaths() {
  const tmp = mkdtempSync(join(tmpdir(), "omp-project-status-tui-install-"));
  const home = join(tmp, "home");
  const config = join(tmp, "config");
  const state = join(tmp, "state");
  mkdirSync(home, { recursive: true });
  return { tmp, home, config, state };
}

function envFor(paths) {
  return {
    HOME: paths.home,
    XDG_CONFIG_HOME: paths.config,
    XDG_STATE_HOME: paths.state,
  };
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

test("TUI installer copies its own plugin directory into temp HOME, is idempotent, and installed plugin loads", async () => {
  const paths = tempPaths();
  try {
    const env = envFor(paths);
    const opencodeDir = join(paths.config, "opencode");
    const pluginDir = join(opencodeDir, "plugins", "opencode-project-status");
    const expectedFiles = ["board.js", "compose-dialog.js", "compose.js", "runtime.js", "status.js", "suggest.js", "tui.js"];

    const first = runInstaller(["install", "--target-home", paths.home], env);
    assert.equal(first.status, 0, first.stderr);
    for (const name of expectedFiles) {
      assert.match(first.stdout, new RegExp(`created .*plugins/opencode-project-status/${name.replace(".", "\\.")}`));
      const path = join(pluginDir, name);
      assert.ok(existsSync(path));
      assert.equal(statSync(path).mode & 0o777, 0o600);
    }
    assert.match(first.stdout, /config_dir=.*opencode/);

    const statusSource = readFileSync(join(pluginDir, "status.js"), "utf8");
    assert.match(statusSource, /from "\.\/board\.js";/);
    assert.doesNotMatch(statusSource, /\.\.\/\.\.\/src\/board\.js/);
    const composeSource = readFileSync(join(pluginDir, "compose.js"), "utf8");
    assert.match(composeSource, /from "\.\/board\.js";/);
    assert.doesNotMatch(composeSource, /\.\.\/\.\.\/src\/board\.js/);
    assert.equal(
      composeSource,
      readFileSync(join(root, "opencode", "tui", "compose.js"), "utf8").replace(
        /from "\.\.\/\.\.\/src\/board\.js";/,
        'from "./board.js";',
      ),
    );
    assert.equal(
      readFileSync(join(pluginDir, "board.js"), "utf8"),
      readFileSync(join(root, "src", "board.js"), "utf8"),
    );
    assert.equal(
      readFileSync(join(pluginDir, "tui.js"), "utf8"),
      readFileSync(join(root, "opencode", "tui", "plugin.js"), "utf8"),
    );
    assert.equal(
      readFileSync(join(pluginDir, "runtime.js"), "utf8"),
      readFileSync(join(root, "opencode", "tui", "runtime.js"), "utf8"),
    );
    assert.equal(
      readFileSync(join(pluginDir, "suggest.js"), "utf8"),
      readFileSync(join(root, "opencode", "tui", "suggest.js"), "utf8"),
    );

    const snapshot = listFiles(opencodeDir);
    assert.deepEqual(
      snapshot,
      expectedFiles.map((name) => join("plugins", "opencode-project-status", name)).sort(),
    );
    const second = runInstaller(["install", "--target-home", paths.home], env);
    assert.equal(second.status, 0, second.stderr);
    for (const name of expectedFiles) {
      assert.match(second.stdout, new RegExp(`unchanged .*plugins/opencode-project-status/${name.replace(".", "\\.")}`));
    }
    assert.deepEqual(listFiles(opencodeDir), snapshot);

    const mod = await import(`${pathToFileURL(join(pluginDir, "tui.js")).href}?test=${Date.now()}`);
    assert.equal(mod.default.id, "opencode-project-status");
    assert.equal(typeof mod.default.setup, "function");
    assert.equal(typeof mod.createTuiPlugin, "function");
  } finally {
    rmSync(paths.tmp, { recursive: true, force: true });
  }
});

test("TUI uninstall removes only its own files and leaves server plugin, unrelated files, and sentinels untouched", () => {
  const paths = tempPaths();
  try {
    const env = envFor(paths);
    const opencodeDir = join(paths.config, "opencode");
    const pluginDir = join(opencodeDir, "plugins", "opencode-project-status");
    const serverPlugin = join(opencodeDir, "plugins", "omp-project-status.js");
    const serverHelper = join(opencodeDir, "lib", "omp-project-status", "board.js");
    const unrelatedPluginDir = join(opencodeDir, "plugins", "someone-else");
    const unrelatedPlugin = join(unrelatedPluginDir, "tui.js");
    const piSentinel = join(paths.home, ".pi", "agent", "extensions", "sentinel.js");
    mkdirSync(dirname(serverPlugin), { recursive: true });
    mkdirSync(dirname(serverHelper), { recursive: true });
    mkdirSync(unrelatedPluginDir, { recursive: true });
    mkdirSync(dirname(piSentinel), { recursive: true });
    writeFileSync(serverPlugin, "// server plugin\n");
    writeFileSync(serverHelper, "// server helper\n");
    writeFileSync(unrelatedPlugin, "// unrelated tui\n");
    writeFileSync(piSentinel, "pi sentinel\n");

    assert.equal(runInstaller(["install", "--target-home", paths.home], env).status, 0);

    const unrelatedInsidePluginDir = join(pluginDir, "notes.txt");
    writeFileSync(unrelatedInsidePluginDir, "keep me\n");

    const uninstall = runInstaller(["uninstall", "--target-home", paths.home], env);
    assert.equal(uninstall.status, 0, uninstall.stderr);
    for (const name of ["board.js", "compose-dialog.js", "compose.js", "runtime.js", "status.js", "suggest.js", "tui.js"]) {
      assert.match(uninstall.stdout, new RegExp(`removed .*plugins/opencode-project-status/${name.replace(".", "\\.")}`));
      assert.equal(existsSync(join(pluginDir, name)), false);
    }
    assert.equal(readFileSync(serverPlugin, "utf8"), "// server plugin\n");
    assert.equal(readFileSync(serverHelper, "utf8"), "// server helper\n");
    assert.equal(readFileSync(unrelatedPlugin, "utf8"), "// unrelated tui\n");
    assert.equal(readFileSync(piSentinel, "utf8"), "pi sentinel\n");
    assert.equal(readFileSync(unrelatedInsidePluginDir, "utf8"), "keep me\n");
    assert.equal(existsSync(pluginDir), true);

    rmSync(unrelatedInsidePluginDir);
    const uninstallEmpty = runInstaller(["uninstall", "--target-home", paths.home], env);
    assert.equal(uninstallEmpty.status, 0, uninstallEmpty.stderr);
    for (const name of ["board.js", "compose-dialog.js", "compose.js", "runtime.js", "status.js", "suggest.js", "tui.js"]) {
      assert.match(uninstallEmpty.stdout, new RegExp(`absent .*plugins/opencode-project-status/${name.replace(".", "\\.")}`));
    }
    assert.equal(existsSync(pluginDir), false);
    assert.equal(existsSync(unrelatedPluginDir), true);
    assert.equal(existsSync(serverPlugin), true);
    assert.equal(existsSync(serverHelper), true);
  } finally {
    rmSync(paths.tmp, { recursive: true, force: true });
  }
});

test("TUI installer refuses missing/unsafe targets and modified or foreign files", () => {
  const paths = tempPaths();
  try {
    const env = envFor(paths);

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

    const both = runInstaller(
      ["install", "--target-home", paths.home, "--config-dir", paths.config],
      env,
    );
    assert.equal(both.status, 2);
    assert.match(both.stderr, /Pass only one of --target-home or --config-dir/);

    const rootTarget = runInstaller(["install", "--target-home", "/"], env);
    assert.equal(rootTarget.status, 1);
    assert.match(rootTarget.stderr, /Refusing to target --target-home \//);

    const directConfig = join(paths.tmp, "direct-config");
    const direct = runInstaller(["install", "--config-dir", directConfig], env);
    assert.equal(direct.status, 0, direct.stderr);
    assert.ok(existsSync(join(directConfig, "plugins", "opencode-project-status", "tui.js")));

    const statusPath = join(directConfig, "plugins", "opencode-project-status", "status.js");
    writeFileSync(statusPath, "// modified by owner\n");
    const refusesUninstall = runInstaller(["uninstall", "--config-dir", directConfig], env);
    assert.equal(refusesUninstall.status, 1);
    assert.match(refusesUninstall.stderr, /Refusing to remove modified or foreign file/);
    assert.equal(readFileSync(statusPath, "utf8"), "// modified by owner\n");

    const refusesInstall = runInstaller(["install", "--config-dir", directConfig], env);
    assert.equal(refusesInstall.status, 1);
    assert.match(refusesInstall.stderr, /Refusing to replace existing file with different content/);
    assert.equal(readFileSync(statusPath, "utf8"), "// modified by owner\n");
  } finally {
    rmSync(paths.tmp, { recursive: true, force: true });
  }
});
