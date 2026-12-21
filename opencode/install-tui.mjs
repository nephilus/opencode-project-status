#!/usr/bin/env node
import {
  lstatSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { atomicWriteFile } from "../src/board.js";

const USAGE = `usage:
  opencode/install-tui.mjs install --target-home <dir> [--config-dir <dir>]
  opencode/install-tui.mjs uninstall --target-home <dir> [--config-dir <dir>]

Installs the OpenCode V2 TUI project-status panel plugin into its own
directory inside the OpenCode config directory:
  <config-dir>/plugins/opencode-project-status/tui.js
  <config-dir>/plugins/opencode-project-status/status.js
  <config-dir>/plugins/opencode-project-status/compose.js
  <config-dir>/plugins/opencode-project-status/compose-dialog.js
  <config-dir>/plugins/opencode-project-status/suggest.js
  <config-dir>/plugins/opencode-project-status/runtime.js
  <config-dir>/plugins/opencode-project-status/board.js

This path is separate from the server board plugin's omp-project-status files.
Exactly one of --target-home or --config-dir is required; nothing is written to
a real HOME unless it is passed explicitly. --target-home resolves the OpenCode
config directory from XDG_CONFIG_HOME when set, else <target-home>/.config.

Existing files with different content are refused, not overwritten. Uninstall
removes only files whose content matches the installed TUI plugin files, then
removes empty directories it leaves behind.`;

class UsageError extends Error {}

function parseArgs(argv) {
  const flags = {};
  let action;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") return { help: true, flags };
    if (!arg.startsWith("--")) {
      if (action !== undefined) throw new UsageError(`Unexpected argument: ${arg}`);
      if (arg !== "install" && arg !== "uninstall") {
        throw new UsageError(`Unknown action: ${arg}`);
      }
      action = arg;
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
    if (!["target-home", "config-dir"].includes(name)) {
      throw new UsageError(`Unknown option: --${name}`);
    }
    let value;
    if (eq >= 0) {
      value = arg.slice(eq + 1);
    } else {
      value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new UsageError(`Missing value for --${name}`);
      }
      i += 1;
    }
    if (!value) throw new UsageError(`Missing value for --${name}`);
    flags[name] = value;
  }
  if (!action) throw new UsageError("Missing action: install or uninstall");
  return { help: false, action, flags };
}

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function resolveConfigDir(flags, env, action) {
  if (flags["config-dir"] && flags["target-home"]) {
    throw new UsageError("Pass only one of --target-home or --config-dir");
  }
  if (!flags["config-dir"] && !flags["target-home"]) {
    throw new UsageError(
      action === "install"
        ? "Refusing to write without --target-home or --config-dir"
        : "Refusing to uninstall without --target-home or --config-dir",
    );
  }
  if (flags["config-dir"]) {
    const configDir = resolve(flags["config-dir"]);
    if (configDir === "/") throw new Error("Refusing to target / as the OpenCode config directory");
    return configDir;
  }
  const targetHome = resolve(flags["target-home"]);
  if (targetHome === "/") throw new Error("Refusing to target --target-home /");
  const configHome = nonEmptyString(env.XDG_CONFIG_HOME)
    ? resolve(env.XDG_CONFIG_HOME)
    : join(targetHome, ".config");
  return join(configHome, "opencode");
}

function rewriteBoardImport(source, name) {
  const importRe = /from\s+["']\.\.\/\.\.\/src\/board\.js["'];/;
  if (!importRe.test(source)) {
    throw new Error(`Could not find the shared board helper import in opencode/tui/${name}`);
  }
  return source.replace(importRe, 'from "./board.js";');
}

function repoFiles() {
  const here = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(here, "..");
  const statusSource = readFileSync(join(repoRoot, "opencode", "tui", "status.js"), "utf8");
  const composeSource = readFileSync(join(repoRoot, "opencode", "tui", "compose.js"), "utf8");
  return [
    {
      path: join("plugins", "opencode-project-status", "board.js"),
      content: readFileSync(join(repoRoot, "src", "board.js"), "utf8"),
    },
    {
      path: join("plugins", "opencode-project-status", "status.js"),
      content: rewriteBoardImport(statusSource, "status.js"),
    },
    {
      path: join("plugins", "opencode-project-status", "compose.js"),
      content: rewriteBoardImport(composeSource, "compose.js"),
    },
    {
      path: join("plugins", "opencode-project-status", "compose-dialog.js"),
      content: readFileSync(join(repoRoot, "opencode", "tui", "compose-dialog.js"), "utf8"),
    },
    {
      path: join("plugins", "opencode-project-status", "suggest.js"),
      content: readFileSync(join(repoRoot, "opencode", "tui", "suggest.js"), "utf8"),
    },
    {
      path: join("plugins", "opencode-project-status", "runtime.js"),
      content: readFileSync(join(repoRoot, "opencode", "tui", "runtime.js"), "utf8"),
    },
    {
      path: join("plugins", "opencode-project-status", "tui.js"),
      content: readFileSync(join(repoRoot, "opencode", "tui", "plugin.js"), "utf8"),
    },
  ];
}

function checkRegularFile(path) {
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if (error && error.code === "ENOENT") return false;
    throw error;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Refusing to use non-regular file: ${path}`);
  }
  return true;
}

function install(configDir) {
  const desired = repoFiles().map((file) => ({
    ...file,
    absolutePath: join(configDir, file.path),
  }));

  const planned = [];
  for (const file of desired) {
    if (checkRegularFile(file.absolutePath)) {
      const existing = readFileSync(file.absolutePath, "utf8");
      if (existing !== file.content) {
        throw new Error(
          `Refusing to replace existing file with different content: ${file.absolutePath}`,
        );
      }
      planned.push({ ...file, state: "unchanged" });
    } else {
      planned.push({ ...file, state: "created" });
    }
  }

  for (const file of planned) {
    if (file.state === "created") {
      atomicWriteFile(file.absolutePath, file.content);
    }
    process.stdout.write(`${file.state} ${file.absolutePath}\n`);
  }
  process.stdout.write(`config_dir=${configDir}\n`);
  return 0;
}

function removeEmptyDir(path) {
  try {
    if (readdirSync(path).length === 0) rmdirSync(path);
  } catch (error) {
    if (error && error.code !== "ENOENT") return;
  }
}

function uninstall(configDir) {
  const desired = repoFiles().map((file) => ({
    ...file,
    absolutePath: join(configDir, file.path),
  }));

  const planned = [];
  for (const file of desired) {
    if (!checkRegularFile(file.absolutePath)) {
      planned.push({ ...file, state: "absent" });
      continue;
    }
    const existing = readFileSync(file.absolutePath, "utf8");
    if (existing !== file.content) {
      throw new Error(
        `Refusing to remove modified or foreign file: ${file.absolutePath}`,
      );
    }
    planned.push({ ...file, state: "removed" });
  }

  for (const file of planned) {
    if (file.state === "removed") unlinkSync(file.absolutePath);
    process.stdout.write(`${file.state} ${file.absolutePath}\n`);
  }

  const pluginDir = join(configDir, "plugins", "opencode-project-status");
  removeEmptyDir(pluginDir);
  removeEmptyDir(join(configDir, "plugins"));
  process.stdout.write(`config_dir=${configDir}\n`);
  return 0;
}

function main(argv) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`error: ${error.message}\n\n${USAGE}\n`);
      return 2;
    }
    throw error;
  }
  if (parsed.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }

  try {
    const configDir = resolveConfigDir(parsed.flags, process.env, parsed.action);
    return parsed.action === "install" ? install(configDir) : uninstall(configDir);
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`error: ${error.message}\n\n${USAGE}\n`);
      return 2;
    }
    process.stderr.write(`error: ${error.message}\n`);
    return 1;
  }
}

process.exit(main(process.argv.slice(2)));
