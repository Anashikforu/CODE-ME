import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { runAgentPrompt } from "../src/core/agent.js";
import {
  formatEditorContextLabel,
  loadEditorContextFromFile,
  renderEditorContext
} from "../src/core/editor-context.js";
import {
  createSession,
  setSessionEditorContext
} from "../src/core/session.js";

async function createProject() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codeme-editor-"));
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
    editorContextPath: path.join(root, ".codeme", "editor-context.json")
  };

  await fs.mkdir(path.join(root, "src"), { recursive: true });
  await fs.mkdir(path.dirname(config.editorContextPath), {
    recursive: true
  });
  await fs.mkdir(config.sessionDir, { recursive: true });
  await fs.mkdir(config.taskDir, { recursive: true });
  await fs.mkdir(config.traceDir, { recursive: true });
  await fs.mkdir(config.memoryDir, { recursive: true });
  await fs.writeFile(
    path.join(root, "src", "app.js"),
    [
      "export function greet(name) {",
      "  return `hi ${name}`;",
      "}",
      "",
      "console.log(greet(\"world\"));"
    ].join("\n"),
    "utf8"
  );

  return { root, config };
}

test("loadEditorContextFromFile normalizes the selected editor file", async () => {
  const { root, config } = await createProject();
  await fs.writeFile(
    config.editorContextPath,
    JSON.stringify({
      editor: "vscode",
      file: path.join(root, "src", "app.js"),
      cursorLine: 2,
      cursorColumn: 10,
      selectionStartLine: 2,
      selectionEndLine: 2,
      selectedText: "return `hi ${name}`;"
    }),
    "utf8"
  );

  const editorContext = await loadEditorContextFromFile(
    root,
    config.editorContextPath
  );

  assert.equal(editorContext.file, "src/app.js");
  assert.equal(editorContext.cursorLine, 2);
  assert.match(
    renderEditorContext(editorContext),
    /Selected text:/
  );
});

test("formatEditorContextLabel renders file and selected line range", () => {
  assert.equal(
    formatEditorContextLabel({
      file: "src/app.js",
      selectionStartLine: 35,
      selectionEndLine: 39
    }),
    "src/app.js:35-39"
  );

  assert.equal(
    formatEditorContextLabel({
      file: "src/app.js",
      cursorLine: 12
    }),
    ""
  );
});

test("loadEditorContextFromFile returns null when there is no selected range", async () => {
  const { root, config } = await createProject();
  await fs.writeFile(
    config.editorContextPath,
    JSON.stringify({
      editor: "vscode",
      file: path.join(root, "src", "app.js"),
      cursorLine: 3,
      cursorColumn: 8,
      selectedText: ""
    }),
    "utf8"
  );

  const editorContext = await loadEditorContextFromFile(
    root,
    config.editorContextPath
  );

  assert.equal(editorContext, null);
});

test("runAgentPrompt includes active editor context in the prompt", async () => {
  const { root, config } = await createProject();
  const session = createSession();

  setSessionEditorContext(session, {
    editor: "rider",
    file: "src/app.js",
    cursorLine: 2,
    cursorColumn: 3,
    selectionStartLine: 1,
    selectionEndLine: 2,
    selectedText: [
      "export function greet(name) {",
      "  return `hi ${name}`;"
    ].join("\n")
  });

  assert.deepEqual(session.files, []);

  let capturedPrompt = "";
  const result = await runAgentPrompt(
    config,
    session,
    "Explain the selected code.",
    {
      async sendTurn(_activeConfig, payload) {
        capturedPrompt = payload.messages[payload.messages.length - 1].content;
        return {
          content: "Used the selected code.",
          toolCalls: []
        };
      }
    }
  );

  assert.equal(result.text, "Used the selected code.");
  assert.match(capturedPrompt, /Active editor context:/);
  assert.match(capturedPrompt, /Editor: rider/);
  assert.match(capturedPrompt, /Tracked files: src\/app\.js/);
  assert.match(capturedPrompt, /Selection: lines 1-2/);
  assert.match(capturedPrompt, /Focused file excerpt: src\/app\.js/);
  assert.match(capturedPrompt, /export function greet/);
  assert.match(capturedPrompt, /return `hi \$\{name\}`;/);
  await assert.doesNotReject(() =>
    fs.access(path.join(root, ".codeme", "sessions"))
  );
});
