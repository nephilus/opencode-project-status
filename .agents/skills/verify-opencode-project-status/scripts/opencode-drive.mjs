#!/usr/bin/env node
import { pathToFileURL } from "node:url";

const [mode, arg] = process.argv.slice(2);

if (!process.env.OPENCODE_PLUGIN_PATH) {
  process.stderr.write("opencode-drive.mjs: OPENCODE_PLUGIN_PATH is required\n");
  process.exit(2);
}
if (mode !== "tool" && mode !== "command") {
  process.stderr.write("usage: opencode-drive.mjs <tool <json-input>|command [--ui-notify]>\n");
  process.exit(2);
}

const pluginUrl = pathToFileURL(process.env.OPENCODE_PLUGIN_PATH).href;
const mod = await import(`${pluginUrl}?drive=${Date.now()}`);
const plugin = mod.default;

const tools = new Map();
const commands = new Map();
const ctx = {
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
};

if (mode === "command" && arg === "--ui-notify") {
  ctx.ui = {
    notify(text, level) {
      process.stdout.write(`NOTIFY level=${level}\n${text}\n`);
    },
  };
}

await plugin.setup(ctx);
process.stdout.write(`PLUGIN_ID ${plugin.id}\n`);
process.stdout.write(
  `REGISTERED tool=${[...tools.keys()].join(",")} command=${[...commands.keys()].join(",")}\n`,
);

const sessionID = process.env.OPENCODE_SESSION_ID ?? "";

if (mode === "tool") {
  let input;
  try {
    input = JSON.parse(arg ?? "{}");
  } catch (error) {
    process.stderr.write(`invalid tool input JSON: ${error.message}\n`);
    process.exit(2);
  }
  try {
    const result = await tools.get("project_status").execute(input, { sessionID });
    process.stdout.write(`RESULT_CONTENT:\n${result?.content ?? ""}\n`);
    process.stdout.write(`RESULT_DETAILS:\n${JSON.stringify(result?.details ?? null)}\n`);
  } catch (error) {
    process.stdout.write(`TOOL_ERROR: ${error.message}\n`);
  }
} else {
  try {
    const returned = await commands.get("project-status").execute({
      sessionID,
      prompt: "/project-status",
      delivery: "inline",
    });
    process.stdout.write("COMMAND_RETURNED:\n");
    if (typeof returned === "string") {
      if (returned.length > 0) process.stdout.write(`${returned}\n`);
    } else {
      process.stdout.write(`${JSON.stringify(returned)}\n`);
    }
  } catch (error) {
    process.stdout.write(`COMMAND_ERROR: ${error.message}\n`);
    process.exitCode = 1;
  }
}
