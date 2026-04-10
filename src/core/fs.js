import fs from "node:fs/promises";
import path from "node:path";

const DEFAULT_IGNORED_DIRS = new Set([
  ".codeme",
  ".git",
  "node_modules"
]);

export async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export function assertPathInsideRoot(projectRoot, absolutePath) {
  const relativePath = path.relative(projectRoot, absolutePath);
  if (
    relativePath.startsWith("..") ||
    path.isAbsolute(relativePath)
  ) {
    throw new Error(`Path is outside the project root: ${absolutePath}`);
  }
}

export function resolveProjectPath(
  projectRoot,
  inputPath = ".",
  baseDir = projectRoot
) {
  const absolutePath = path.resolve(baseDir, inputPath);
  assertPathInsideRoot(projectRoot, absolutePath);
  return absolutePath;
}

export function toProjectRelativePath(
  projectRoot,
  inputPath,
  baseDir = projectRoot
) {
  const absolutePath = resolveProjectPath(
    projectRoot,
    inputPath,
    baseDir
  );
  const relativePath = path.relative(projectRoot, absolutePath);
  return relativePath || ".";
}

export async function readTextFileRange(
  absolutePath,
  startLine = 1,
  endLine = 200,
  maxBytes = 64 * 1024
) {
  const buffer = await fs.readFile(absolutePath);
  const truncated = buffer.byteLength > maxBytes;
  const content = buffer.subarray(0, maxBytes).toString("utf8");
  const lines = content.replaceAll("\r\n", "\n").split("\n");
  const safeStartLine = Math.max(1, startLine);
  const safeEndLine = Math.max(safeStartLine, endLine);
  const slice = lines.slice(safeStartLine - 1, safeEndLine);

  return {
    content: slice.join("\n"),
    startLine: safeStartLine,
    endLine: safeStartLine + slice.length - 1,
    truncated
  };
}

export async function walkProject(
  rootPath,
  options = {}
) {
  const maxDepth = options.maxDepth ?? 4;
  const maxEntries = options.maxEntries ?? 200;
  const ignoredDirs = new Set([
    ...DEFAULT_IGNORED_DIRS,
    ...(options.ignoredDirs || [])
  ]);
  const entries = [];

  async function visit(currentPath, depth) {
    if (entries.length >= maxEntries || depth > maxDepth) {
      return;
    }

    const dirEntries = await fs.readdir(currentPath, {
      withFileTypes: true
    });
    dirEntries.sort((left, right) => {
      return left.name.localeCompare(right.name);
    });

    for (const entry of dirEntries) {
      if (entries.length >= maxEntries) {
        return;
      }

      const absolutePath = path.join(currentPath, entry.name);
      const relativePath = path.relative(rootPath, absolutePath);

      if (entry.isDirectory()) {
        if (ignoredDirs.has(entry.name)) {
          continue;
        }

        entries.push({
          type: "dir",
          path: relativePath,
          depth
        });
        await visit(absolutePath, depth + 1);
        continue;
      }

      entries.push({
        type: "file",
        path: relativePath,
        depth
      });
    }
  }

  await visit(rootPath, 0);
  return entries;
}

export function renderTree(entries) {
  return entries
    .map((entry) => {
      const indent = "  ".repeat(entry.depth);
      const suffix = entry.type === "dir" ? "/" : "";
      return `${indent}${entry.path}${suffix}`;
    })
    .join("\n");
}
