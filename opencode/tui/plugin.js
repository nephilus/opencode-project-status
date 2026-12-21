import {
  COMPOSE_COMMAND_ID,
  COMPOSE_GROUP,
  COMPOSE_KEYBIND,
  COMPOSE_TITLE,
  composeFromProjectStatus,
} from "./compose.js";
import { loadTuiRuntime } from "./runtime.js";
import {
  PANEL_TITLE,
  buildPanelModel,
  readStatusSnapshot,
  resolveThemePalette,
  sameSnapshot,
  startStatusWatcher,
} from "./status.js";

export {
  COMPOSE_COMMAND_ID,
  COMPOSE_GROUP,
  COMPOSE_KEYBIND,
  COMPOSE_TITLE,
} from "./compose.js";

export const PLUGIN_ID = "opencode-project-status";
export const SIDEBAR_SLOT = "sidebar.content";
export const COMMAND_ID = "opencode-project-status.toggle";
export const KEYBIND = "<leader>d";
export const PANEL_HEADER = PANEL_TITLE;

const boardStates = new WeakMap();

function readPalette(context) {
  try {
    return resolveThemePalette(context?.theme);
  } catch {
    return resolveThemePalette(undefined);
  }
}

function fgProps(color) {
  return color ? { fg: color } : {};
}

function spanStyle(color) {
  return color ? { style: { fg: color } } : {};
}

function segmentColor(role, palette, tone) {
  if (role === "glyph") return palette.tones[tone];
  if (role === "name") return palette.name;
  if (role === "detail") return palette.detail;
  if (role === "error") return palette.tones.error;
  if (role === "muted") return palette.detail;
  return undefined;
}

function renderSegments(segments, palette, tone, jsx) {
  return segments.map((segment) => {
    if (segment.role === "space" || segment.role === "indent") return segment.text;
    const color = segmentColor(segment.role, palette, tone);
    if (segment.role === "glyph" || segment.role === "name") {
      return jsx("span", {
        ...spanStyle(color),
        children: segment.text,
      });
    }
    return jsx("span", {
      ...spanStyle(color),
      children: segment.text,
    });
  });
}

function notifyBoardUnavailable(context) {
  try {
    context.ui?.toast?.show?.({
      title: "Project status",
      message: "Open a session to toggle the project status board.",
      variant: "info",
    });
  } catch {}
}

export function toggleProjectStatusBoard(context) {
  const route = context.ui.router.current();
  if (!route || route.type !== "session" || !route.sessionID) {
    notifyBoardUnavailable(context);
    return false;
  }
  const state = boardStates.get(context);
  if (!state) {
    notifyBoardUnavailable(context);
    return false;
  }
  state.setCollapsed((collapsed) => !collapsed);
  return true;
}

export const toggleProjectStatusPanel = toggleProjectStatusBoard;

export function createTuiPlugin(options = {}) {
  const watchEnabled = options.watch !== false;
  const pollIntervalMs = options.pollIntervalMs;
  const explicitBoardPath = options.boardPath;
  const configuredEnv = options.env;
  const cwd = options.cwd;
  const runtimeOverride = options.runtime;

  return {
    id: PLUGIN_ID,
    async setup(context) {
      const runtime = await loadTuiRuntime(runtimeOverride);
      const { createSignal, createEffect, onCleanup } = runtime.solid;
      const { jsx } = runtime.jsx;
      const env = configuredEnv ?? process.env;
      const readOptions = () => ({ env, cwd, boardPath: explicitBoardPath });
      const [collapsed, setCollapsed] = createSignal(false);
      boardStates.set(context, { setCollapsed });

      function ProjectStatusBoard(props) {
        const [snapshot, setSnapshot] = createSignal(readStatusSnapshot(readOptions()));

        const refresh = () => {
          const next = readStatusSnapshot(readOptions());
          setSnapshot((previous) => (sameSnapshot(previous, next) ? previous : next));
        };

        // Route/session changes must re-read the board even when no file event fired.
        createEffect(() => {
          const sessionID = props.sessionID;
          if (sessionID !== undefined) refresh();
        });

        if (watchEnabled) {
          createEffect(() => {
            const stop = startStatusWatcher({
              ...readOptions(),
              pollIntervalMs,
              onChange: refresh,
            });
            onCleanup(stop);
          });
        }

        return jsx("box", {
          flexDirection: "column",
          flexGrow: 1,
          minWidth: 0,
          gap: 0,
          paddingLeft: 1,
          paddingRight: 1,
          get children() {
            if (!props.sessionID || collapsed()) return null;
            const current = snapshot();
            const width = typeof props.width === "number" ? props.width : undefined;
            const model = buildPanelModel(current, width);
            const palette = readPalette(context);
            const lines = [
              jsx("text", {
                wrapMode: "none",
                ...fgProps(palette.header),
                children: jsx("b", { children: model.header }),
              }),
              jsx("text", {
                wrapMode: "none",
                ...fgProps(palette.divider),
                children: model.divider,
              }),
            ];
            if (model.groups.length > 0 || model.messages.length > 0) {
              lines.push(jsx("text", { wrapMode: "none", children: "" }));
              if (model.groups.length > 0) {
                model.groups.forEach((group, groupIndex) => {
                  if (groupIndex > 0) lines.push(jsx("text", { wrapMode: "none", children: "" }));
                  for (const headingLine of group.headingLines) {
                    lines.push(
                      jsx("text", {
                        wrapMode: "none",
                        ...fgProps(palette.name),
                        children: jsx("b", { children: headingLine }),
                      }),
                    );
                  }
                  for (const block of group.blocks) {
                    for (const line of block.lines) {
                      lines.push(
                        jsx("text", {
                          wrapMode: "none",
                          children: renderSegments(
                            line.segments,
                            palette,
                            block.tone,
                            jsx,
                          ),
                        }),
                      );
                    }
                  }
                });
              } else {
                for (const message of model.messages) {
                  lines.push(
                    jsx("text", {
                      wrapMode: "none",
                      ...fgProps(segmentColor(message.role, palette)),
                      children: message.text,
                    }),
                  );
                }
              }
            }
            return lines;
          },
        });
      }

      function ProjectStatusApp() {
        // Auto-show the board on entering/refreshing a session route. Only
        // route.current() is tracked here: toggling the board off on the same
        // route must not immediately retrigger this effect.
        createEffect(() => {
          const route = context.ui.router.current();
          if (route && route.type === "session" && route.sessionID) {
            setCollapsed(false);
          }
        });
        return null;
      }

      context.ui.slot({
        append: SIDEBAR_SLOT,
        render: (input = {}) =>
          jsx(ProjectStatusBoard, {
            get sessionID() {
              return input.sessionID;
            },
            get width() {
              return input.width;
            },
          }),
      });

      context.ui.slot({
        append: "app",
        render: () => jsx(ProjectStatusApp, { context }),
      });

      context.keymap.layer(() => ({
        mode: "global",
        commands: [
          {
            id: COMMAND_ID,
            title: "Toggle project status board",
            group: "Project",
            palette: true,
            bind: KEYBIND,
            run() {
              return toggleProjectStatusBoard(context);
            },
          },
          {
            id: COMPOSE_COMMAND_ID,
            title: COMPOSE_TITLE,
            group: COMPOSE_GROUP,
            palette: true,
            bind: COMPOSE_KEYBIND,
            run(arg) {
              return composeFromProjectStatus(context, {
                ...readOptions(),
                arg,
              });
            },
          },
        ],
      }));
    },
  };
}

export default createTuiPlugin();
