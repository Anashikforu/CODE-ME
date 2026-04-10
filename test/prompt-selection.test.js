import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  buildPromptSelectionContext,
  extractPromptFileSelections
} from "../src/core/context.js";
import { runAgentPrompt } from "../src/core/agent.js";
import { createSession } from "../src/core/session.js";

async function createProject() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codeme-prompt-"));
  const config = {
    provider: "openai-compatible",
    endpoint: "http://127.0.0.1:11434/v1",
    model: "test-model",
    apiKey: "",
    temperature: 0,
    topP: 1,
    topK: 0,
    contextWindow: 8192,
    thinkingMode: "off",
    stripThinkingOutput: true,
    maxTokens: 512,
    maxSteps: 4,
    compactThreshold: 10,
    maxConcurrentTools: 4,
    maxCommandOutputChars: 4000,
    commandTimeoutMs: 5000,
    contextMaxFileBytes: 4096,
    contextMaxFiles: 4,
    contextMaxTotalBytes: 8192,
    memoryMaxBytesPerFile: 4096,
    memoryMaxTotalBytes: 8192,
    autoApply: false,
    autoVerify: false,
    verifyCommand: "",
    workerMaxSteps: 2,
    safePatchMaxFiles: 12,
    preExecutionHooks: [],
    permissionMode: "auto-safe",
    systemPrompt: "Ask clarifying questions when required.",
    allowedCommandPrefixes: ["cat", "git diff", "git status", "ls", "node --test", "rg"],
    safeCommandPrefixes: ["cat", "git diff", "git status", "ls", "node --test", "rg"],
    projectRoot: root,
    configPath: path.join(root, "codeme.config.json"),
    sessionDir: path.join(root, ".codeme", "sessions"),
    taskDir: path.join(root, ".codeme", "tasks"),
    traceDir: path.join(root, ".codeme", "traces"),
    memoryDir: path.join(root, ".codeme", "memory"),
    dreamMinHours: 24,
    dreamMinTurns: 5,
    editorContextPath: ""
  };

  await fs.mkdir(path.join(root, "src"), { recursive: true });
  await fs.mkdir(config.sessionDir, { recursive: true });
  await fs.mkdir(config.taskDir, { recursive: true });
  await fs.mkdir(config.traceDir, { recursive: true });
  await fs.mkdir(config.memoryDir, { recursive: true });
  await fs.writeFile(
    path.join(root, "src", "app.js"),
    [
      "const first = 1;",
      "const second = 2;",
      "const third = first + second;",
      "console.log(third);"
    ].join("\n"),
    "utf8"
  );

  return { root, config };
}

test("extractPromptFileSelections parses UI-style line references", () => {
  const result = extractPromptFileSelections(
    "/repo",
    "lines 2-3 @src/app.js - explain this calculation"
  );

  assert.equal(result.prompt, "explain this calculation");
  assert.deepEqual(result.selections, [
    {
      file: "src/app.js",
      startLine: 2,
      endLine: 3,
      reference: "lines 2-3 @src/app.js"
    }
  ]);
});

test("buildPromptSelectionContext renders the referenced file range", async () => {
  const { root } = await createProject();
  const context = await buildPromptSelectionContext(root, [
    {
      file: "src/app.js",
      startLine: 2,
      endLine: 3,
      reference: "lines 2-3 @src/app.js"
    }
  ]);

  assert.match(context, /Prompt selection: lines 2-3 @src\/app\.js/);
  assert.match(context, /File: src\/app\.js/);
  assert.match(context, /Lines: 2-3/);
  assert.match(context, /const second = 2;/);
  assert.match(context, /const third = first \+ second;/);
});

test("runAgentPrompt injects UI-style prompt references as context", async () => {
  const { config } = await createProject();
  const session = createSession();
  let capturedPrompt = "";

  const result = await runAgentPrompt(
    config,
    session,
    "lines 2-3 @src/app.js - explain this calculation",
    {
      async sendTurn(_activeConfig, payload) {
        capturedPrompt = payload.messages[payload.messages.length - 1].content;
        return {
          content: "Explained the selected lines.",
          toolCalls: []
        };
      }
    }
  );

  assert.equal(result.text, "Explained the selected lines.");
  assert.match(capturedPrompt, /Task:\nexplain this calculation/);
  assert.doesNotMatch(capturedPrompt, /Task:\nlines 2-3 @src\/app\.js/);
  assert.match(capturedPrompt, /Prompt file references:/);
  assert.match(capturedPrompt, /Lines: 2-3/);
  assert.match(capturedPrompt, /const second = 2;/);
});
