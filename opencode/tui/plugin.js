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
export const PANEL_NAME = "opencode-project-status.board";
export const COMMAND_ID = "opencode-project-status.toggle";
export const KEYBIND = "<leader>d";
export const PANEL_HEADER = PANEL_TITLE;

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
        children: jsx("b", { children: segment.text }),
      });
    }
    return jsx("span", {
      ...spanStyle(color),
      children: segment.text,
    });
  });
}

function notifyPanelUnavailable(context) {
  try {
    context.ui?.toast?.show?.({
      title: "Project status",
      message: "Open a session to toggle the project status panel.",
      variant: "info",
    });
  } catch {}
}

export function toggleProjectStatusPanel(context) {
  const route = context.ui.router.current();
  if (!route || route.type !== "session" || !route.sessionID) {
    notifyPanelUnavailable(context);
    return;
  }
  const panelApi = context.ui.panel;
  const current = typeof panelApi?.current === "function" ? panelApi.current() : undefined;
  if (current && current.name === PANEL_NAME && current.sessionID === route.sessionID) {
    panelApi.close();
    return;
  }
  const opened = typeof panelApi?.open === "function" ? panelApi.open(PANEL_NAME) : false;
  if (!opened) notifyPanelUnavailable(context);
}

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

      function ProjectStatusPanel(props) {
        const [snapshot, setSnapshot] = createSignal(readStatusSnapshot(readOptions()));

        const refresh = () => {
          const next = readStatusSnapshot(readOptions());
          setSnapshot((previous) => (sameSnapshot(previous, next) ? previous : next));
        };

        // Route/session changes must re-read the board even when no file event fired.
        createEffect(() => {
          const sessionID = props.panel.sessionID;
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
            if (!props.panel || props.panel.name !== PANEL_NAME) return null;
            const current = snapshot();
            const width =
              typeof props.panel.width === "number" ? props.panel.width : undefined;
            const model = buildPanelModel(current, width);
            const palette = readPalette(context);
            const lines = [
              jsx("text", {
                ...fgProps(palette.header),
                children: jsx("b", { children: model.header }),
              }),
              jsx("text", {
                ...fgProps(palette.divider),
                children: model.divider,
              }),
            ];
            if (model.blocks.length > 0 || model.messages.length > 0) {
              lines.push(jsx("text", { children: "" }));
              if (model.blocks.length > 0) {
                model.blocks.forEach((block, index) => {
                  if (index > 0) lines.push(jsx("text", { children: "" }));
                  for (const line of block.lines) {
                    lines.push(
                      jsx("text", {
                        children: renderSegments(
                          line.segments,
                          palette,
                          block.tone,
                          jsx,
                        ),
                      }),
                    );
                  }
                });
              } else {
                for (const message of model.messages) {
                  lines.push(
                    jsx("text", {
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
        // Auto-open the board panel on entering/refreshing a session route.
        // Only route.current() is tracked here: manually closing the panel must
        // not immediately retrigger this effect for the same route.
        createEffect(() => {
          const route = context.ui.router.current();
          if (route && route.type === "session" && route.sessionID) {
            if (context.ui.panel && typeof context.ui.panel.open === "function") {
              context.ui.panel.open(PANEL_NAME);
            }
          }
        });
        return null;
      }

      context.ui.slot({
        append: "session.panel",
        render: (panel) => jsx(ProjectStatusPanel, { panel }),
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
            title: "Toggle project status panel",
            group: "Project",
            palette: true,
            bind: KEYBIND,
            run() {
              toggleProjectStatusPanel(context);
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
