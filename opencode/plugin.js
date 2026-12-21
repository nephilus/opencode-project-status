import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  createBoardActions,
  PROJECT_STATUS_TOOL_DESCRIPTION,
  PROJECT_STATUS_TOOL_PARAMETERS,
} from "../src/board-actions.js";

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function homeDir(env) {
  return nonEmptyString(env.HOME) ? env.HOME.trim() : homedir();
}

export function chiefStatePath(env = process.env) {
  const stateDir = nonEmptyString(env.MOSHI_STATE_DIR)
    ? env.MOSHI_STATE_DIR.trim()
    : join(homeDir(env), ".local", "state", "moshi");
  return join(stateDir, "chief.json");
}

export function readChiefSessionIds(env = process.env) {
  const path = chiefStatePath(env);
  if (!existsSync(path)) return [];
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return [];
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return [];

  const ids = [];
  const add = (value) => {
    if (nonEmptyString(value)) ids.push(value.trim());
  };
  for (const key of [
    "chiefSessionId",
    "chiefSessionID",
    "sessionId",
    "sessionID",
    "session_id",
    "session",
  ]) {
    add(raw[key]);
  }
  if (raw.chief && typeof raw.chief === "object" && !Array.isArray(raw.chief)) {
    for (const key of ["sessionId", "sessionID", "session_id", "session"]) {
      add(raw.chief[key]);
    }
  }
  // Only explicit live Chief fields authorize access. Session ids recorded in
  // ended[], nextTask, or task records belong to past or worker sessions.
  return [...new Set(ids)];
}

export function isChiefSession(sessionId, env = process.env) {
  if (!nonEmptyString(sessionId)) return false;
  return readChiefSessionIds(env).includes(sessionId.trim());
}

export function createBoardPlugin(options = {}) {
  const chiefGating = options.chiefGating !== false;

  return {
    id: "omp-project-status",
    async setup(ctx) {
      const env = options.env ?? process.env;
      const actions = createBoardActions({
        boardPath: options.boardPath,
        env,
        cwd: options.cwd,
      });
      const allowed = (sessionId) => !chiefGating || isChiefSession(sessionId, env);

      await ctx.tool.transform((editor) => {
        editor.add({
          name: "project_status",
          description: PROJECT_STATUS_TOOL_DESCRIPTION,
          input: PROJECT_STATUS_TOOL_PARAMETERS,
          options: { codemode: false },
          execute: async (input = {}, context = {}) => {
            if (!allowed(context && context.sessionID)) {
              return { content: "" };
            }
            const result = actions.run(input);
            return {
              content: result.text,
              details: result.details,
            };
          },
        });
      });

      await ctx.command.transform((editor) => {
        editor.add({
          name: "project-status",
          description: "Show the static project status board",
          execute: async (invocation = {}) => {
            const sessionId =
              invocation.sessionID ??
              invocation.sessionId ??
              (invocation.context && invocation.context.sessionID);
            if (!allowed(sessionId)) return "";
            const { text } = actions.show();
            if (ctx && ctx.ui && typeof ctx.ui.notify === "function") {
              ctx.ui.notify(text, "info");
            } else if (
              typeof process !== "undefined" &&
              process.stdout &&
              typeof process.stdout.write === "function"
            ) {
              process.stdout.write(`${text}\n`);
            }
            return text;
          },
        });
      });
    },
  };
}

export default createBoardPlugin();
