import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { loadConfig } from "../src/core/config.js";

async function withoutCodemeEnv(callback) {
  const savedEntries = Object.entries(process.env).filter(([key]) =>
    key.startsWith("CODEME_")
  );

  for (const [key] of savedEntries) {
    delete process.env[key];
  }

  try {
    return await callback();
  } finally {
    for (const [key, value] of savedEntries) {
      process.env[key] = value;
    }
  }
}

test("loadConfig uses local Ollama defaults when no config file exists", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codeme-config-"));

  await withoutCodemeEnv(async () => {
    const config = await loadConfig(root);

    assert.equal(config.projectRoot, root);
    assert.equal(config.provider, "ollama");
    assert.equal(config.endpoint, "http://127.0.0.1:11434");
    assert.equal(config.model, "gemma4:e4b");
    assert.equal(
      config.editorContextPath,
      path.join(root, ".codeme", "editor-context.json")
    );
    assert.match(config.systemPrompt, /clarifying questions/i);
    await assert.doesNotReject(() => fs.access(config.sessionDir));
    await assert.doesNotReject(() => fs.access(config.taskDir));
    await assert.doesNotReject(() => fs.access(config.traceDir));
    await assert.doesNotReject(() => fs.access(config.memoryDir));
    await assert.doesNotReject(() =>
      fs.access(path.join(root, ".codeme"))
    );
  });
});

test("loadConfig resolves editor context path inside the project root", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codeme-config-"));
  await fs.writeFile(
    path.join(root, "codeme.config.json"),
    JSON.stringify({
      editorContextPath: ".codeme/editor-context.json"
    }),
    "utf8"
  );

  await withoutCodemeEnv(async () => {
    const config = await loadConfig(root);

    assert.equal(
      config.editorContextPath,
      path.join(root, ".codeme", "editor-context.json")
    );
    await assert.doesNotReject(() =>
      fs.access(path.join(root, ".codeme"))
    );
  });
});
