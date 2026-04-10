import fs from "node:fs/promises";
import path from "node:path";

function normalizeLineEndings(text) {
  return text.replaceAll("\r\n", "\n");
}

function safeJoin(projectRoot, relativePath) {
  if (!relativePath || path.isAbsolute(relativePath)) {
    throw new Error(`Invalid patch path: ${relativePath}`);
  }

  const absolutePath = path.resolve(projectRoot, relativePath);
  const relativeFromRoot = path.relative(projectRoot, absolutePath);
  if (
    relativeFromRoot.startsWith("..") ||
    path.isAbsolute(relativeFromRoot)
  ) {
    throw new Error(`Patch path escapes project root: ${relativePath}`);
  }

  return absolutePath;
}

function findSequence(lines, sequence, startIndex) {
  if (sequence.length === 0) {
    return startIndex;
  }

  for (let index = startIndex; index <= lines.length - sequence.length; index += 1) {
    let matches = true;

    for (let offset = 0; offset < sequence.length; offset += 1) {
      if (lines[index + offset] !== sequence[offset]) {
        matches = false;
        break;
      }
    }

    if (matches) {
      return index;
    }
  }

  return -1;
}

function parsePatchText(patchText) {
  const lines = normalizeLineEndings(patchText).split("\n");
  let index = 0;

  if (lines[index] !== "*** Begin Patch") {
    throw new Error("Patch must start with *** Begin Patch");
  }

  index += 1;
  const operations = [];

  while (index < lines.length) {
    const line = lines[index];

    if (line === "*** End Patch") {
      return operations;
    }

    if (!line) {
      index += 1;
      continue;
    }

    if (line.startsWith("*** Add File: ")) {
      const filePath = line.slice("*** Add File: ".length);
      index += 1;
      const contentLines = [];

      while (index < lines.length && !lines[index].startsWith("*** ")) {
        if (!lines[index].startsWith("+")) {
          throw new Error(`Invalid add-file patch line: ${lines[index]}`);
        }
        contentLines.push(lines[index].slice(1));
        index += 1;
      }

      operations.push({
        type: "add",
        filePath,
        content: contentLines.join("\n")
      });
      continue;
    }

    if (line.startsWith("*** Delete File: ")) {
      operations.push({
        type: "delete",
        filePath: line.slice("*** Delete File: ".length)
      });
      index += 1;
      continue;
    }

    if (line.startsWith("*** Update File: ")) {
      const filePath = line.slice("*** Update File: ".length);
      index += 1;
      let moveTo = null;

      if (index < lines.length && lines[index].startsWith("*** Move to: ")) {
        moveTo = lines[index].slice("*** Move to: ".length);
        index += 1;
      }

      const hunks = [];
      while (
        index < lines.length &&
        !lines[index].startsWith("*** ")
      ) {
        if (!lines[index].startsWith("@@")) {
          throw new Error(`Invalid update hunk header: ${lines[index]}`);
        }

        index += 1;
        const hunkLines = [];

        while (
          index < lines.length &&
          !lines[index].startsWith("@@") &&
          !lines[index].startsWith("*** ")
        ) {
          const prefix = lines[index][0];
          if (![" ", "+", "-"].includes(prefix)) {
            throw new Error(`Invalid patch body line: ${lines[index]}`);
          }

          hunkLines.push({
            prefix,
            text: lines[index].slice(1)
          });
          index += 1;
        }

        hunks.push(hunkLines);
      }

      if (hunks.length === 0) {
        throw new Error(`Update operation has no hunks for ${filePath}`);
      }

      operations.push({
        type: "update",
        filePath,
        moveTo,
        hunks
      });
      continue;
    }

    throw new Error(`Unexpected patch line: ${line}`);
  }

  throw new Error("Patch ended before *** End Patch");
}

export function analyzePatchText(patchText) {
  const operations = parsePatchText(patchText);
  const filePaths = [];
  let adds = 0;
  let updates = 0;
  let deletes = 0;
  let moves = 0;

  for (const operation of operations) {
    if (operation.type === "add") {
      adds += 1;
      filePaths.push(operation.filePath);
      continue;
    }

    if (operation.type === "delete") {
      deletes += 1;
      filePaths.push(operation.filePath);
      continue;
    }

    if (operation.type === "update") {
      updates += 1;
      filePaths.push(operation.filePath);
      if (operation.moveTo) {
        moves += 1;
        filePaths.push(operation.moveTo);
      }
    }
  }

  return {
    operations,
    counts: {
      adds,
      updates,
      deletes,
      moves
    },
    filePaths: Array.from(new Set(filePaths)).sort()
  };
}

function splitFileContent(text) {
  const normalized = normalizeLineEndings(text);
  return {
    hadTrailingNewline: normalized.endsWith("\n"),
    lines: normalized.split("\n")
  };
}

function joinFileContent(lines, hadTrailingNewline) {
  let output = lines.join("\n");
  if (hadTrailingNewline && !output.endsWith("\n")) {
    output += "\n";
  }
  if (!hadTrailingNewline && output.endsWith("\n")) {
    output = output.slice(0, -1);
  }
  return output;
}

function applyHunksToLines(originalLines, hunks) {
  let lines = [...originalLines];
  let searchFrom = 0;

  for (const hunk of hunks) {
    const oldBlock = hunk
      .filter((entry) => entry.prefix !== "+")
      .map((entry) => entry.text);
    const newBlock = hunk
      .filter((entry) => entry.prefix !== "-")
      .map((entry) => entry.text);

    let matchIndex = findSequence(lines, oldBlock, searchFrom);
    if (matchIndex === -1) {
      matchIndex = findSequence(lines, oldBlock, 0);
    }

    if (matchIndex === -1) {
      throw new Error(
        `Unable to match patch hunk starting with: ${oldBlock[0] || "[empty]"}`
      );
    }

    lines = [
      ...lines.slice(0, matchIndex),
      ...newBlock,
      ...lines.slice(matchIndex + oldBlock.length)
    ];
    searchFrom = matchIndex + newBlock.length;
  }

  return lines;
}

export function extractPatch(message) {
  const startIndex = message.indexOf("*** Begin Patch");
  if (startIndex === -1) {
    return null;
  }

  const endIndex = message.indexOf("*** End Patch", startIndex);
  if (endIndex === -1) {
    return null;
  }

  return message.slice(
    startIndex,
    endIndex + "*** End Patch".length
  );
}

export async function applyPatchText(projectRoot, patchText) {
  const operations = parsePatchText(patchText);
  const changedFiles = [];

  for (const operation of operations) {
    if (operation.type === "add") {
      const targetPath = safeJoin(projectRoot, operation.filePath);
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.writeFile(targetPath, operation.content, "utf8");
      changedFiles.push(operation.filePath);
      continue;
    }

    if (operation.type === "delete") {
      const targetPath = safeJoin(projectRoot, operation.filePath);
      await fs.rm(targetPath);
      changedFiles.push(operation.filePath);
      continue;
    }

    if (operation.type === "update") {
      const sourcePath = safeJoin(projectRoot, operation.filePath);
      const originalText = await fs.readFile(sourcePath, "utf8");
      const { lines, hadTrailingNewline } = splitFileContent(originalText);
      const updatedLines = applyHunksToLines(lines, operation.hunks);
      const outputText = joinFileContent(
        updatedLines,
        hadTrailingNewline
      );

      const destinationRelative =
        operation.moveTo || operation.filePath;
      const destinationPath = safeJoin(
        projectRoot,
        destinationRelative
      );

      await fs.mkdir(path.dirname(destinationPath), {
        recursive: true
      });
      await fs.writeFile(destinationPath, outputText, "utf8");

      if (operation.moveTo && destinationPath !== sourcePath) {
        await fs.rm(sourcePath);
        changedFiles.push(`${operation.filePath} -> ${operation.moveTo}`);
      } else {
        changedFiles.push(operation.filePath);
      }
    }
  }

  return changedFiles;
}
