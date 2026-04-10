import fs from "node:fs/promises";
import path from "node:path";

import {
  pathExists,
  readTextFileRange,
  resolveProjectPath,
  toProjectRelativePath
} from "./fs.js";

const DEFAULT_SNIPPET_MAX_BYTES = 8 * 1024;

function hasLineSelection(context) {
  return Boolean(
    context &&
      Number(context.selectionStartLine) > 0 &&
      Number(context.selectionEndLine) > 0
  );
}

function normalizeNumber(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 0;
  }
  return Math.floor(parsed);
}

function normalizeText(value, maxBytes = DEFAULT_SNIPPET_MAX_BYTES) {
  if (value === undefined || value === null) {
    return "";
  }

  const buffer = Buffer.from(String(value), "utf8");
  if (buffer.byteLength <= maxBytes) {
    return buffer.toString("utf8");
  }

  return buffer.subarray(0, maxBytes).toString("utf8");
}

function normalizeSelection(context) {
  const startLine =
    normalizeNumber(context.selectionStartLine) ||
    normalizeNumber(context.selectionLine) ||
    0;
  const endLine =
    normalizeNumber(context.selectionEndLine) ||
    startLine;
  const startColumn = normalizeNumber(context.selectionStartColumn);
  const endColumn = normalizeNumber(context.selectionEndColumn);

  if (!startLine) {
    return {
      selectionStartLine: 0,
      selectionEndLine: 0,
      selectionStartColumn: 0,
      selectionEndColumn: 0
    };
  }

  return {
    selectionStartLine: startLine,
    selectionEndLine: Math.max(startLine, endLine),
    selectionStartColumn: startColumn,
    selectionEndColumn:
      endColumn >= startColumn && endLine >= startLine
        ? endColumn
        : startColumn
  };
}

export function normalizeEditorContext(
  projectRoot,
  rawContext,
  options = {}
) {
  if (!rawContext || typeof rawContext !== "object") {
    return null;
  }

  const baseDir = options.baseDir || projectRoot;
  const filePath =
    rawContext.file ||
    rawContext.path ||
    rawContext.filePath ||
    rawContext.activeFile ||
    "";

  const normalized = {
    source:
      options.source ||
      rawContext.source ||
      "",
    editor: String(
      rawContext.editor ||
        rawContext.ide ||
        rawContext.client ||
        ""
    ).trim(),
    file: filePath
      ? toProjectRelativePath(projectRoot, filePath, baseDir)
      : "",
    cursorLine: normalizeNumber(
      rawContext.cursorLine || rawContext.line || rawContext.caretLine
    ),
    cursorColumn: normalizeNumber(
      rawContext.cursorColumn ||
        rawContext.column ||
        rawContext.caretColumn
    ),
    selectedText: normalizeText(
      rawContext.selectedText || rawContext.selectionText
    )
  };

  const selection = normalizeSelection(rawContext);
  normalized.selectionStartLine = selection.selectionStartLine;
  normalized.selectionEndLine = selection.selectionEndLine;
  normalized.selectionStartColumn = selection.selectionStartColumn;
  normalized.selectionEndColumn = selection.selectionEndColumn;

  if (!normalized.file || !hasLineSelection(normalized)) {
    return null;
  }

  return normalized;
}

export async function loadEditorContextFromFile(
  projectRoot,
  contextPath
) {
  if (!contextPath) {
    return null;
  }

  const absolutePath = path.resolve(projectRoot, contextPath);
  if (!(await pathExists(absolutePath))) {
    return null;
  }

  const raw = JSON.parse(
    await fs.readFile(absolutePath, "utf8")
  );
  return normalizeEditorContext(projectRoot, raw, {
    baseDir: path.dirname(absolutePath),
    source: absolutePath
  });
}

function formatCaret(context) {
  if (!context.cursorLine) {
    return "";
  }

  if (context.cursorColumn) {
    return `Caret: line ${context.cursorLine}, column ${context.cursorColumn}`;
  }

  return `Caret: line ${context.cursorLine}`;
}

function formatSelection(context) {
  if (!context.selectionStartLine) {
    return "";
  }

  const lineLabel =
    context.selectionStartLine === context.selectionEndLine
      ? `line ${context.selectionStartLine}`
      : `lines ${context.selectionStartLine}-${context.selectionEndLine}`;
  const hasColumns =
    context.selectionStartColumn > 0 ||
    context.selectionEndColumn > 0;

  if (!hasColumns) {
    return `Selection: ${lineLabel}`;
  }

  if (
    context.selectionStartLine === context.selectionEndLine &&
    context.selectionStartColumn === context.selectionEndColumn
  ) {
    return `Selection: ${lineLabel}, column ${context.selectionStartColumn}`;
  }

  return [
    `Selection: ${lineLabel},`,
    `columns ${context.selectionStartColumn || 1}-${context.selectionEndColumn || context.selectionStartColumn || 1}`
  ].join(" ");
}

export function renderEditorContext(context) {
  if (!context) {
    return "No editor context is attached.";
  }

  const lines = [];
  if (context.editor) {
    lines.push(`Editor: ${context.editor}`);
  }
  if (context.file) {
    lines.push(`File: ${context.file}`);
  }

  const caret = formatCaret(context);
  if (caret) {
    lines.push(caret);
  }

  const selection = formatSelection(context);
  if (selection) {
    lines.push(selection);
  }

  if (context.source) {
    lines.push(`Source: ${context.source}`);
  }

  if (context.selectedText) {
    lines.push("Selected text:");
    lines.push("```text");
    lines.push(context.selectedText);
    lines.push("```");
  }

  return lines.join("\n");
}

export function formatEditorContextLabel(context) {
  if (!context?.file || !hasLineSelection(context)) {
    return "";
  }

  if (context.selectionStartLine === context.selectionEndLine) {
    return `${context.file}:${context.selectionStartLine}`;
  }

  return `${context.file}:${context.selectionStartLine}-${context.selectionEndLine}`;
}

export async function buildEditorContextPrompt(
  projectRoot,
  context,
  options = {}
) {
  if (!context) {
    return "";
  }

  if (!hasLineSelection(context)) {
    return "";
  }

  const maxBytes = options.maxBytes || DEFAULT_SNIPPET_MAX_BYTES;
  const sections = [];
  const summary = renderEditorContext({
    ...context,
    selectedText: context.selectedText
      ? normalizeText(context.selectedText, maxBytes)
      : ""
  });

  if (summary) {
    sections.push(summary);
  }

  if (!context.file) {
    return sections.join("\n\n");
  }

  try {
    const absolutePath = resolveProjectPath(projectRoot, context.file);
    const startLine = context.selectionStartLine ||
      Math.max(1, (context.cursorLine || 1) - 2);
    const endLine = context.selectionEndLine ||
      Math.max(startLine, (context.cursorLine || startLine) + 2);
    const snippet = await readTextFileRange(
      absolutePath,
      startLine,
      endLine,
      maxBytes
    );

    sections.push(
      [
        `Focused file excerpt: ${toProjectRelativePath(projectRoot, absolutePath)}`,
        `Lines: ${snippet.startLine}-${snippet.endLine}`,
        "```text",
        snippet.content,
        snippet.truncated ? "\n[truncated]" : "",
        "```"
      ].join("\n")
    );
  } catch (error) {
    sections.push(`Focused file excerpt unavailable: ${error.message}`);
  }

  return sections.join("\n\n");
}
