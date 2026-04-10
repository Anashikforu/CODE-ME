#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";

function parseArgs(argv) {
  const values = {};

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      continue;
    }

    const key = token.slice(2);
    const nextValue = argv[index + 1];
    if (nextValue === undefined || nextValue.startsWith("--")) {
      values[key] = "true";
      continue;
    }

    values[key] = nextValue;
    index += 1;
  }

  return values;
}

function toNumber(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return undefined;
  }
  return Math.floor(parsed);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outputPath = args.out || args.output;

  if (!outputPath) {
    throw new Error("Missing required --out <path> argument.");
  }

  const payload = {
    editor: args.editor || "",
    file: args.file || args.path || "",
    cursorLine: toNumber(args["cursor-line"] || args.line),
    cursorColumn: toNumber(args["cursor-column"] || args.column),
    selectionStartLine: toNumber(
      args["selection-start-line"] || args["selection-line"]
    ),
    selectionStartColumn: toNumber(args["selection-start-column"]),
    selectionEndLine: toNumber(args["selection-end-line"]),
    selectionEndColumn: toNumber(args["selection-end-column"]),
    selectedText: args["selected-text"] || ""
  };

  const absoluteOutputPath = path.resolve(process.cwd(), outputPath);
  await fs.mkdir(path.dirname(absoluteOutputPath), {
    recursive: true
  });
  await fs.writeFile(
    absoluteOutputPath,
    `${JSON.stringify(payload, null, 2)}\n`,
    "utf8"
  );

  process.stdout.write(`${absoluteOutputPath}\n`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
