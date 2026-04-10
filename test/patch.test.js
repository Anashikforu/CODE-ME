import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { applyPatchText, extractPatch } from "../src/core/patch.js";

test("extractPatch returns the patch body when present", () => {
  const message = [
    "Plan:",
    "*** Begin Patch",
    "*** Add File: notes.txt",
    "+hello",
    "*** End Patch",
    "done"
  ].join("\n");

  assert.equal(
    extractPatch(message),
    ["*** Begin Patch", "*** Add File: notes.txt", "+hello", "*** End Patch"].join("\n")
  );
});

test("applyPatchText adds, updates, and deletes files", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codeme-"));
  const sourcePath = path.join(root, "src");
  await fs.mkdir(sourcePath, { recursive: true });
  await fs.writeFile(
    path.join(sourcePath, "app.js"),
    "const value = 1;\nconsole.log(value);\n",
    "utf8"
  );
  await fs.writeFile(path.join(root, "old.txt"), "remove me\n", "utf8");

  const patchText = [
    "*** Begin Patch",
    "*** Add File: README.md",
    "+# Demo",
    "+",
    "+Created by CODE-ME",
    "*** Update File: src/app.js",
    "@@",
    "-const value = 1;",
    "-console.log(value);",
    "+const value = 2;",
    "+console.log(value * 3);",
    "*** Delete File: old.txt",
    "*** End Patch"
  ].join("\n");

  const changedFiles = await applyPatchText(root, patchText);
  const readme = await fs.readFile(path.join(root, "README.md"), "utf8");
  const app = await fs.readFile(path.join(root, "src/app.js"), "utf8");

  assert.deepEqual(changedFiles, ["README.md", "src/app.js", "old.txt"]);
  assert.equal(readme, "# Demo\n\nCreated by CODE-ME");
  assert.equal(app, "const value = 2;\nconsole.log(value * 3);\n");
  await assert.rejects(() => fs.readFile(path.join(root, "old.txt"), "utf8"));
});

test("applyPatchText blocks path traversal", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codeme-"));

  const patchText = [
    "*** Begin Patch",
    "*** Add File: ../escape.txt",
    "+bad",
    "*** End Patch"
  ].join("\n");

  await assert.rejects(
    () => applyPatchText(root, patchText),
    /escapes project root/
  );
});
