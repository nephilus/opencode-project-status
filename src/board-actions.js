import {
  deleteRow,
  formatBoard,
  formatRow,
  readBoard,
  resolveBoardPath,
  upsertRow,
  writeBoard,
} from "./board.js";

export const PROJECT_STATUS_TOOL_DESCRIPTION =
  "Read or update a static, file-backed project status board. Rows carry id, subject/status line, current detail, and updated timestamp. This is for standing project rows, not live session todos.";

export const PROJECT_STATUS_TOOL_PARAMETERS = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["list", "upsert", "delete"],
      description: "Board operation: list rows, upsert a row, or delete a row.",
    },
    id: {
      type: "integer",
      minimum: 1,
      description: "Existing row id to update or delete. Omit on upsert to create a new row.",
    },
    subject: {
      type: "string",
      description:
        "Row subject/status line, for example 'project-name: concise current state'. Required when creating a row.",
    },
    status: {
      type: "string",
      description: "Row status label. Defaults to 'pending' for a new row.",
    },
    description: {
      type: "string",
      description: "Current detail for the row.",
    },
    owner: {
      type: "string",
      description: "Optional owner for the row.",
    },
  },
  required: ["action"],
  additionalProperties: false,
};

function listAt(boardPath) {
  const board = readBoard(boardPath);
  return {
    text: formatBoard(board, { path: boardPath }),
    details: {
      action: "list",
      boardPath,
      count: board.rows.length,
      updatedAt: board.updatedAt,
      nextId: board.nextId,
      rows: board.rows,
    },
  };
}

function upsertAt(boardPath, params = {}) {
  const before = readBoard(boardPath);
  const now = new Date().toISOString();
  const { board, row, created } = upsertRow(
    before,
    {
      id: params.id,
      subject: params.subject,
      status: params.status,
      description: params.description,
      owner: params.owner,
    },
    { now },
  );
  const written = writeBoard(boardPath, board, { now });
  const verb = created ? "Created" : "Updated";
  return {
    text: `${verb} row.\n${formatRow(row)}\nBoard: ${boardPath} (${written.rows.length} ${
      written.rows.length === 1 ? "row" : "rows"
    })`,
    details: {
      action: "upsert",
      boardPath,
      created,
      row,
      count: written.rows.length,
      updatedAt: written.updatedAt,
    },
  };
}

function deleteAt(boardPath, params = {}) {
  const before = readBoard(boardPath);
  const now = new Date().toISOString();
  const { board, deleted } = deleteRow(before, params.id, { now });
  const written = writeBoard(boardPath, board, { now });
  return {
    text: `Deleted row.\n${formatRow(deleted)}\nBoard: ${boardPath} (${written.rows.length} ${
      written.rows.length === 1 ? "row" : "rows"
    } remaining)`,
    details: {
      action: "delete",
      boardPath,
      deleted,
      count: written.rows.length,
      updatedAt: written.updatedAt,
    },
  };
}

function showAt(boardPath) {
  const board = readBoard(boardPath);
  return {
    boardPath,
    board,
    text: formatBoard(board, { path: boardPath }),
  };
}

export function createBoardActions(options = {}) {
  const env = options.env ?? process.env;
  const getBoardPath = () =>
    resolveBoardPath({
      boardPath: options.boardPath,
      env,
      cwd: options.cwd,
    });

  return {
    getBoardPath,
    list() {
      return listAt(getBoardPath());
    },
    upsert(params) {
      return upsertAt(getBoardPath(), params);
    },
    delete(params) {
      return deleteAt(getBoardPath(), params);
    },
    show() {
      return showAt(getBoardPath());
    },
    run(params = {}) {
      const action = params.action;
      const boardPath = getBoardPath();
      if (action === "list") return listAt(boardPath);
      if (action === "upsert") return upsertAt(boardPath, params);
      if (action === "delete") return deleteAt(boardPath, params);
      throw new Error(`Unknown project_status action: ${String(action)}`);
    },
  };
}
