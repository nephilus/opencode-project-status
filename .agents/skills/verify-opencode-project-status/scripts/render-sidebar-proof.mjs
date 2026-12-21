#!/usr/bin/env node
// Renders the sidebar board model at narrow (30) and default (42) widths from a
// synthetic fixture. Used by verify.sh to capture visual proof of wrapping,
// sequential display numbering, and category ordering without touching live
// board state.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const root = join(scriptDir, "..", "..", "..", "..");
const statusModule = await import(
  pathToFileURL(join(root, "opencode", "tui", "status.js")).href
);
const { buildPanelModel, statusLines, contentWidth } = statusModule;

const snapshot = {
  kind: "rows",
  rows: [
    {
      id: 1,
      subject: "Portstamp: idle; main 34c42bc; PR #16 merged; verifier PASS; CI green",
      status: "active",
    },
    { id: 6, subject: "Dctlab: blockers parked", status: "pending" },
    { id: 3, subject: "pstack-setup: awaits approval", status: "pending" },
    { id: 7, subject: "Injection Sentinel: PASS/merged/green", status: "active" },
    {
      id: 9,
      subject:
        "verify-tui: active row with a longer subject that wraps cleanly across lines and keeps verification/artifacts/20261222-sidebar-format/visual-proof/index.md intact",
      status: "active",
    },
    { id: 10, subject: "verify-tui: blocked row", status: "blocked" },
    { id: 11, subject: "plain: subject", status: "watched" },
  ],
};

const lines = [
  "opencode-project-status sidebar board render (synthetic fixture)",
  "source: opencode/tui/status.js buildPanelModel + statusLines",
  "display numbers are sequential in sorted category order; board ids stay on blocks for compose",
  "fixture board ids: 1,6,3,7,9,10,11",
  "",
];

for (const width of [30, 42]) {
  const model = buildPanelModel(snapshot, width);
  const body = statusLines(snapshot, width);
  const maxWidth = contentWidth(width);
  const rendered = [model.header, model.divider, "", ...body];
  const longest = Math.max(...rendered.map((line) => Array.from(line).length));
  if (longest > maxWidth) {
    throw new Error(`rendered line ${longest} exceeds contentWidth(${width})=${maxWidth}`);
  }
  lines.push(`=== width ${width} (contentWidth=${maxWidth}) ===`);
  lines.push(...rendered);
  lines.push(`max_line_length=${longest} max_allowed=${maxWidth}`);
  lines.push(`blocks=${model.groups.map((group) => `${group.title}:${group.blocks.map((block) => `${block.displayLabel}(id=${block.id})`).join(",")}`).join(" | ")}`);
  lines.push("");
}

process.stdout.write(`${lines.join("\n")}\n`);
