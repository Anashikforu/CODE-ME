import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { buildFileContext } from "../src/core/context.js";
import { sanitizeAssistantContent } from "../src/providers/prompting.js";

test("buildFileContext respects file and total byte budgets", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codeme-context-"));
  await fs.writeFile(path.join(root, "a.txt"), "a".repeat(200), "utf8");
  await fs.writeFile(path.join(root, "b.txt"), "b".repeat(200), "utf8");
  await fs.writeFile(path.join(root, "c.txt"), "c".repeat(200), "utf8");

  const context = await buildFileContext(root, ["a.txt", "b.txt", "c.txt"], {
    maxBytes: 120,
    maxFiles: 2,
    maxTotalBytes: 180
  });

  assert.match(context, /File: a\.txt/);
  assert.match(context, /File: b\.txt/);
  assert.doesNotMatch(context, /File: c\.txt/);
  assert.match(context, /omitted to fit context budget/);
});

test("sanitizeAssistantContent strips Gemma-style thought tags", () => {
  const config = {
    stripThinkingOutput: true
  };
  const content = [
    "<|channel>thought",
    "internal reasoning",
    "<channel|>",
    "",
    "final answer"
  ].join("\n");

  assert.equal(
    sanitizeAssistantContent(config, content),
    "final answer"
  );
});

test("sanitizeAssistantContent strips think blocks", () => {
  const config = {
    stripThinkingOutput: true
  };

  assert.equal(
    sanitizeAssistantContent(
      config,
      "<think>reasoning</think>\n\nFinal"
    ),
    "Final"
  );
});
