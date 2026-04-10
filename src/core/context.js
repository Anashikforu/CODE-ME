import fs from "node:fs/promises";
import path from "node:path";

import {
  assertPathInsideRoot,
  readTextFileRange,
  resolveProjectPath,
  toProjectRelativePath
} from "./fs.js";
import { readPersistentMemory } from "./memory.js";

const DEFAULT_MAX_FILE_BYTES = 24 * 1024;
const PROMPT_SELECTION_PATTERN =
  /\bline(?:s)?\s+(\d+)(?:\s*-\s*(\d+))?\s+@([^\s,;]+)/gi;

export { toProjectRelativePath } from "./fs.js";

export function normalizeFileList(
  projectRoot,
  filePaths,
  baseDir = process.cwd()
) {
  const normalized = new Set();

  for (const filePath of filePaths) {
    normalized.add(
      toProjectRelativePath(projectRoot, filePath, baseDir)
    );
  }

  return Array.from(normalized).sort();
}

function cleanupPromptText(prompt) {
  return String(prompt || "")
    .replace(/\s{2,}/g, " ")
    .replace(/^\s*[-:;,]+/, "")
    .replace(/\s+[-:;,]+/g, " ")
    .trim();
}

export function extractPromptFileSelections(
  projectRoot,
  prompt,
  baseDir = projectRoot
) {
  const selections = [];
  const matches = Array.from(
    String(prompt || "").matchAll(PROMPT_SELECTION_PATTERN)
  );

  for (const match of matches) {
    const startLine = Number(match[1]);
    const endLine = Number(match[2] || match[1]);
    const filePath = match[3];

    selections.push({
      file: toProjectRelativePath(projectRoot, filePath, baseDir),
      startLine: Math.max(1, startLine),
      endLine: Math.max(startLine, endLine),
      reference: match[0]
    });
  }

  const promptWithoutSelections = cleanupPromptText(
    String(prompt || "").replaceAll(PROMPT_SELECTION_PATTERN, " ")
  );

  return {
    prompt: promptWithoutSelections || String(prompt || "").trim(),
    selections
  };
}

async function readFileSnippet(absolutePath, maxBytes) {
  const buffer = await fs.readFile(absolutePath);
  if (buffer.byteLength <= maxBytes) {
    return {
      content: buffer.toString("utf8"),
      truncated: false
    };
  }

  return {
    content: buffer.subarray(0, maxBytes).toString("utf8"),
    truncated: true
  };
}

export async function buildFileContext(
  projectRoot,
  filePaths,
  options = {}
) {
  const maxBytes = options.maxBytes || DEFAULT_MAX_FILE_BYTES;
  const maxFiles = options.maxFiles || filePaths.length;
  const maxTotalBytes =
    options.maxTotalBytes || maxBytes * Math.max(1, maxFiles);
  const sections = [];
  let consumedBytes = 0;
  let renderedFiles = 0;

  for (const relativePath of filePaths) {
    if (renderedFiles >= maxFiles || consumedBytes >= maxTotalBytes) {
      break;
    }

    const remainingBytes = Math.max(1, maxTotalBytes - consumedBytes);
    const absolutePath = path.join(projectRoot, relativePath);
    const { content, truncated } = await readFileSnippet(
      absolutePath,
      Math.min(maxBytes, remainingBytes)
    );
    consumedBytes += Buffer.byteLength(content, "utf8");
    renderedFiles += 1;

    sections.push(
      [
        `File: ${relativePath}`,
        "```text",
        content,
        truncated ? "\n[truncated to fit context budget]" : "",
        "```"
      ].join("\n")
    );
  }

  if (renderedFiles < filePaths.length) {
    sections.push(
      `[${filePaths.length - renderedFiles} additional file(s) omitted to fit context budget]`
    );
  }

  return sections.join("\n\n");
}

export async function buildInstructionContext(config) {
  return readPersistentMemory(config);
}

export async function readProjectFileForPrompt(
  projectRoot,
  filePath,
  options = {}
) {
  const absolutePath = resolveProjectPath(projectRoot, filePath);
  const range = await readTextFileRange(
    absolutePath,
    options.startLine,
    options.endLine,
    options.maxBytes
  );

  return [
    `File: ${toProjectRelativePath(projectRoot, absolutePath)}`,
    `Lines: ${range.startLine}-${range.endLine}`,
    "```text",
    range.content,
    range.truncated ? "\n[truncated]" : "",
    "```"
  ].join("\n");
}

export async function buildConfiguredFileContext(config, filePaths) {
  return buildFileContext(config.projectRoot, filePaths, {
    maxBytes: config.contextMaxFileBytes,
    maxFiles: config.contextMaxFiles,
    maxTotalBytes: config.contextMaxTotalBytes
  });
}

export async function buildPromptSelectionContext(
  projectRoot,
  selections,
  options = {}
) {
  if (!Array.isArray(selections) || selections.length === 0) {
    return "";
  }

  const sections = [];

  for (const selection of selections) {
    try {
      sections.push(
        [
          `Prompt selection: ${selection.reference}`,
          await readProjectFileForPrompt(projectRoot, selection.file, {
            startLine: selection.startLine,
            endLine: selection.endLine,
            maxBytes: options.maxBytes
          })
        ].join("\n")
      );
    } catch (error) {
      sections.push(
        [
          `Prompt selection: ${selection.reference}`,
          `Unavailable: ${error.message}`
        ].join("\n")
      );
    }
  }

  return sections.join("\n\n");
}

export function ensureRelativeToRoot(projectRoot, inputPath) {
  const absolutePath = path.resolve(projectRoot, inputPath);
  assertPathInsideRoot(projectRoot, absolutePath);
  return path.relative(projectRoot, absolutePath);
}
