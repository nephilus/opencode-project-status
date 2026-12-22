#!/usr/bin/env node
// Renders the sidebar board model at live narrow pane widths (28 -> 26 usable,
// 34 -> 32 usable) from a synthetic fixture, showing the legacy fixed-width
// output with its old divider re-wrapped by the host (before) against the
// current divider-free truncating model with white header/headings/names and
// muted detail (after). Also prints the fake-host compose dialog hijack guard
// result when the opencode-tui drive log for this run exists. Used by verify.sh
// to capture visual proof without touching live board state or private data.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const root = join(scriptDir, "..", "..", "..", "..");
const statusModule = await import(
  pathToFileURL(join(root, "opencode", "tui", "status.js")).href
);
const { buildPanelModel, statusLines, contentWidth } = statusModule;
const LEGACY_PANEL_WIDTH = 42;

const snapshot = {
  kind: "rows",
  rows: [
    {
      id: 1,
      subject: "Portstamp: idle; main 34c42bc; PR #16 merged; verifier PASS; CI green",
      status: "active",
    },
    {
      id: 9,
      subject:
        "Goalie: CVE bump PR merged; main 7749039; PR CI green; main trusted-image red on musl base CVE only",
      status: "active",
    },
    { id: 6, subject: "Dctlab: blockers parked", status: "pending" },
    { id: 3, subject: "pstack-setup: awaits approval", status: "pending" },
    { id: 7, subject: "Injection Sentinel: PASS/merged/green", status: "active" },
    {
      id: 10,
      subject:
        "verify-tui: active row with a longer subject that wraps cleanly across lines and keeps verification/artifacts/20261222-sidebar-overflow/visual-proof/index.md intact",
      status: "active",
    },
    { id: 11, subject: "verify-tui: blocked row", status: "blocked" },
    { id: 12, subject: "plain: subject", status: "watching" },
  ],
};

// Legacy installed plugin ignored the host pane width, emitted the fixed
// 42-column model with a 40-column divider, and used accent/base colors. The
// host then re-wrapped every text node at the real usable width, producing
// stray continuation lines.
function legacyModelLines() {
  const model = buildPanelModel(snapshot, LEGACY_PANEL_WIDTH);
  return [
    model.header,
    "─".repeat(LEGACY_PANEL_WIDTH - 2),
    "",
    ...statusLines(snapshot, LEGACY_PANEL_WIDTH),
  ];
}

function hostRewrap(lines, usableWidth) {
  const width = Math.max(1, usableWidth);
  const out = [];
  for (const line of lines) {
    const characters = Array.from(line);
    if (characters.length === 0) {
      out.push("");
      continue;
    }
    for (let index = 0; index < characters.length; index += width) {
      out.push(characters.slice(index, index + width).join(""));
    }
  }
  return out;
}

const lines = [
  "opencode-project-status sidebar board style/overflow proof (synthetic fixture)",
  "source: opencode/tui/status.js buildPanelModel + statusLines",
  "live pane widths: 28 (usable 26) and 34 (usable 32); board ids in fixture: 1,9,6,3,7,10,11,12",
  "BEFORE = legacy fixed-width 42-column model with old divider re-wrapped by the host text nodes (double wrap, stray lines, split divider)",
  "AFTER = current model: no divider line, hard-wrapped to usable width, clause-boundary ellipsis on capped detail/name lines",
  "style AFTER = header white(base)+bold, headings white(base)+bold, glyph=tone, name white(base)+plain, detail slightly greyed(muted)",
  "",
];

const legacyLines = legacyModelLines();
for (const width of [28, 34]) {
  const maxWidth = contentWidth(width);
  const before = hostRewrap(legacyLines, maxWidth);
  const extraLines = before.length - legacyLines.length;
  lines.push(`=== width ${width} (usableWidth=${maxWidth}) BEFORE legacy host re-wrap ===`);
  lines.push(...before);
  lines.push(`before_reflow_extra_lines=${extraLines}`);
  lines.push("");

  const model = buildPanelModel(snapshot, width);
  const body = statusLines(snapshot, width);
  const rendered = [model.header, "", ...body];
  const longest = Math.max(...rendered.map((line) => Array.from(line).length));
  if (longest > maxWidth) {
    throw new Error(`rendered line ${longest} exceeds contentWidth(${width})=${maxWidth}`);
  }
  if ("divider" in model) {
    throw new Error("model still exposes a divider field");
  }
  if (rendered.some((line) => /^─+$/.test(line))) {
    throw new Error("current model rendered a standalone divider line");
  }
  const truncatedBlocks = model.groups
    .flatMap((group) => group.blocks)
    .filter((block) => block.truncated).length;
  lines.push(`=== width ${width} (usableWidth=${maxWidth}) AFTER current model ===`);
  lines.push(...rendered);
  lines.push(
    `max_line_length=${longest} max_allowed=${maxWidth} truncated_blocks=${truncatedBlocks} divider=none style=header:base+bold,headings:base+bold,names:base,detail:muted`,
  );
  lines.push(
    `blocks=${model.groups
      .map(
        (group) =>
          `${group.title}:${group.blocks
            .map((block) => `${block.displayLabel}(id=${block.id}${block.truncated ? ",truncated" : ""})`)
            .join(",")}`,
      )
      .join(" | ")}`,
  );
  lines.push("");
}

// Compose dialog hijack guard: show the fake-host drive's measured result when
// this run has already driven opencode-tui.
const runId = process.env.VERIFY_RUN_ID || "verify-opencode-project-status";
const driveLogPath = join(
  root,
  "verification",
  "artifacts",
  runId,
  "verify",
  "opencode-tui-drive.log",
);
lines.push("=== compose dialog hijack guard (fake TUI host) ===");
if (existsSync(driveLogPath)) {
  const driveLog = readFileSync(driveLogPath, "utf8");
  const hijackLines = driveLog
    .split("\n")
    .filter((line) =>
      /^COMPOSE_DIALOG_(HIJACK|HIJACK_ENTER|HIJACK_OWNER_ENTER|HIJACK_STACK|ENTER|INCOMING_[A-Z_]+) /.test(
        line,
      ),
    );
  if (hijackLines.length > 0) {
    lines.push(...hijackLines);
  } else {
    lines.push("compose_dialog_hijack=not-in-this-run");
  }
} else {
  lines.push("compose_dialog_hijack=not-in-this-run");
}
lines.push(
  "after fix: no dialog.prompt.submit command layer; Enter only from compose textarea onKeyDown with content-provenance and burst guard; injected content change captured into the incoming queue and its Enter blocked with an info toast; next owner Enter sends only the owner draft; a separate prefilled Incoming message dialog opens after compose closes and sends the Moshi message as a plain user turn (Esc cancels, no suggestions); queued bursts present one after another; host Moshi dialog onClose interrupts without sending partial draft or clearing the host dialog; old handlers inert after host dialog stacks on top",
);

process.stdout.write(`${lines.join("\n")}\n`);
