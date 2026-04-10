import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createRuntimeTaskManager,
  initializeSessionTools,
  runAgentPrompt,
  runPlannerPrompt
} from "../src/core/agent.js";
import {
  addExplicitPreference,
  evaluateDreamReadiness,
  ensureMemoryScaffold,
  loadDreamState,
  loadUserProfile,
  observeUserBehavior,
  readPersistentMemory,
  recordRewardSignal,
  renderUserProfile
} from "../src/core/memory.js";
import { createPermissionManager } from "../src/core/permissions.js";
import { createSession } from "../src/core/session.js";
import { createTaskManager } from "../src/core/tasks.js";
import { createToolRegistry } from "../src/core/tools.js";

async function createProject() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "codeme-harness-"));
  const config = {
    provider: "openai-compatible",
    endpoint: "http://127.0.0.1:11434/v1",
    model: "test-model",
    apiKey: "",
    temperature: 0,
    maxTokens: 512,
    maxSteps: 4,
    compactThreshold: 10,
    maxConcurrentTools: 4,
    maxCommandOutputChars: 4000,
    commandTimeoutMs: 5000,
    autoApply: false,
    autoVerify: false,
    permissionMode: "auto-safe",
    verifyCommand: "",
    allowedCommandPrefixes: ["cat", "ls", "node --test", "git status", "git diff", "rg"],
    safeCommandPrefixes: ["cat", "node --test", "git status", "git diff", "rg"],
    safePatchMaxFiles: 12,
    preExecutionHooks: [],
    systemPrompt: "You are CODE-ME test harness.",
    projectRoot: root,
    configPath: path.join(root, "codeme.config.json"),
    sessionDir: path.join(root, ".codeme", "sessions"),
    taskDir: path.join(root, ".codeme", "tasks"),
    traceDir: path.join(root, ".codeme", "traces"),
    memoryDir: path.join(root, ".codeme", "memory"),
    dreamMinHours: 24,
    dreamMinTurns: 5,
    workerMaxSteps: 3
  };

  await fs.mkdir(path.join(root, "src"), { recursive: true });
  await fs.mkdir(config.sessionDir, { recursive: true });
  await fs.mkdir(config.taskDir, { recursive: true });
  await fs.mkdir(config.traceDir, { recursive: true });
  await fs.mkdir(config.memoryDir, { recursive: true });
  await fs.writeFile(
    path.join(root, "src", "app.js"),
    "export const answer = 42;\nconsole.log(answer);\n",
    "utf8"
  );

  return { root, config };
}

test("tool registry discovers deferred tools and blocks disallowed commands", async () => {
  const { config } = await createProject();
  const registry = createToolRegistry(config);
  const discovered = [];

  const searchResult = await registry.executeToolCall(
    {
      name: "tool_search",
      arguments: { query: "git status diff" }
    },
    {
      exposeTools(toolNames) {
        discovered.push(...toolNames);
      }
    }
  );

  assert.match(searchResult.content, /git_status/);
  assert.ok(discovered.includes("git_status"));
  assert.ok(discovered.includes("git_diff"));

  await assert.rejects(
    () =>
      registry.executeToolCall(
        {
          name: "run_command",
          arguments: { argv: ["npm", "install"] }
        },
        {}
      ),
    /not allowed/
  );
});

test("agent loop executes tools and returns final text", async () => {
  const { config } = await createProject();
  const session = createSession();
  const turns = [
    {
      content: "",
      toolCalls: [
        {
          id: "call-1",
          name: "read_file",
          arguments: {
            path: "src/app.js",
            startLine: 1,
            endLine: 20
          },
          rawArguments:
            "{\"path\":\"src/app.js\",\"startLine\":1,\"endLine\":20}"
        }
      ]
    },
    {
      content: "The file exports `answer = 42` and logs it.",
      toolCalls: []
    }
  ];

  const result = await runAgentPrompt(
    config,
    session,
    "Explain src/app.js",
    {
      async sendTurn() {
        return turns.shift();
      }
    }
  );

  assert.equal(result.text, "The file exports `answer = 42` and logs it.");
  assert.equal(turns.length, 0);
  assert.match(
    JSON.stringify(session.transcript),
    /export const answer = 42/
  );
});

test("memory scaffold initializes and dream readiness gates on time and turns", async () => {
  const { config } = await createProject();
  await ensureMemoryScaffold(config);
  const state = await loadDreamState(config);

  assert.deepEqual(state, {
    totalTurns: 0,
    lastDreamAt: null,
    lastDreamTurnCount: 0
  });

  const notReady = evaluateDreamReadiness(config, state);
  assert.equal(notReady.ready, false);

  const ready = evaluateDreamReadiness(config, {
    totalTurns: 7,
    lastDreamAt: new Date(Date.now() - 30 * 36e5).toISOString(),
    lastDreamTurnCount: 1
  });
  assert.equal(ready.ready, true);
});

test("behavior observation and feedback update the user profile", async () => {
  const { config } = await createProject();
  await ensureMemoryScaffold(config);

  await observeUserBehavior(
    config,
    "No, implement this step by step and verify it now."
  );
  await addExplicitPreference(config, "Keep answers concise and practical.");
  await recordRewardSignal(config, {
    value: -1,
    note: "too verbose"
  });
  await recordRewardSignal(config, {
    value: 1,
    note: "step-by-step implementation is good"
  });

  const profile = await loadUserProfile(config);
  const rendered = renderUserProfile(profile);

  assert.equal(profile.communication.verbosity, "concise");
  assert.equal(profile.communication.structure, "phased");
  assert.equal(profile.workflow.executionPreference, "implement-first");
  assert.equal(profile.behavioralSignals.positiveFeedbackCount, 1);
  assert.equal(profile.behavioralSignals.negativeFeedbackCount, 1);
  assert.match(rendered, /Keep answers concise and practical/);
  assert.match(rendered, /too verbose/);
});

test("persistent memory includes the user style profile", async () => {
  const { config } = await createProject();
  await ensureMemoryScaffold(config);
  await addExplicitPreference(config, "Prefer direct answers.");

  const memory = await readPersistentMemory(config);

  assert.match(memory, /User Style Profile/);
  assert.match(memory, /Prefer direct answers/);
});

test("task manager runs worker tasks and stores results", async () => {
  const { config } = await createProject();
  const taskManager = createTaskManager(config, {
    async runWorkerTask(task) {
      return {
        text: `Worker finished: ${task.goal}`,
        sessionId: "worker-session-1"
      };
    }
  });

  const task = await taskManager.createTask({
    goal: "Inspect src/app.js",
    files: ["src/app.js"],
    parentSessionId: "session-1"
  });
  const completed = await taskManager.waitForTasks([task.id]);
  const result = await taskManager.getTaskResult(task.id);

  assert.equal(completed[0].status, "completed");
  assert.equal(result.workerSessionId, "worker-session-1");
  assert.match(result.result, /Inspect src\/app\.js/);
});

test("planner mode exposes task tools and can orchestrate worker tasks", async () => {
  const { config } = await createProject();
  const session = createSession({ role: "planner" });
  const taskManager = createTaskManager(config, {
    async runWorkerTask(task) {
      return {
        text: `Worker result for ${task.goal}`,
        sessionId: "worker-session-2"
      };
    }
  });

  initializeSessionTools(session, config, {
    role: "planner",
    taskManager,
    enableTaskTools: true
  });
  assert.ok(session.availableTools.includes("task_create"));
  assert.ok(session.availableTools.includes("task_wait"));

  let modelCallCount = 0;
  const result = await runPlannerPrompt(config, session, "Break down the repo work", {
    taskManager,
    async sendTurn(_activeConfig, payload) {
      modelCallCount += 1;

      if (modelCallCount === 1) {
        return {
          content: "",
          toolCalls: [
            {
              id: "plan-call-1",
              name: "task_create",
              arguments: {
                goal: "Inspect src/app.js",
                files: ["src/app.js"]
              },
              rawArguments:
                "{\"goal\":\"Inspect src/app.js\",\"files\":[\"src/app.js\"]}"
            }
          ]
        };
      }

      if (modelCallCount === 2) {
        const lastToolMessage = payload.messages[payload.messages.length - 1];
        const createdTask = JSON.parse(lastToolMessage.content);

        return {
          content: "",
          toolCalls: [
            {
              id: "plan-call-2",
              name: "task_wait",
              arguments: {
                ids: [createdTask.id]
              },
              rawArguments: `{"ids":["${createdTask.id}"]}`
            }
          ]
        };
      }

      return {
        content: "Planner finished after reviewing the worker result.",
        toolCalls: []
      };
    }
  });

  assert.equal(
    result.text,
    "Planner finished after reviewing the worker result."
  );
  assert.ok(session.taskIds.length > 0);
});

test("runtime task manager runs worker prompts through the agent harness", async () => {
  const { config } = await createProject();
  const taskManager = createRuntimeTaskManager(config, {
    async sendTurn() {
      return {
        content: "Worker completed the assigned subtask.",
        toolCalls: []
      };
    }
  });

  const task = await taskManager.createTask({
    goal: "Summarize src/app.js",
    files: ["src/app.js"],
    parentSessionId: "planner-session"
  });
  const completed = await taskManager.waitForTasks([task.id]);

  assert.equal(completed[0].status, "completed");
  assert.ok(completed[0].workerSessionId);
  assert.match(completed[0].result, /assigned subtask/);
});

test("read-only mode blocks write tools", async () => {
  const { config, root } = await createProject();
  config.permissionMode = "read-only";
  const session = createSession({
    permissionMode: "read-only"
  });
  const permissionManager = createPermissionManager(config, session);
  const registry = createToolRegistry(config, { permissionManager });

  await assert.rejects(
    () =>
      registry.executeToolCall(
        {
          name: "apply_patch",
          arguments: {
            patch: [
              "*** Begin Patch",
              "*** Add File: demo.txt",
              "+hello",
              "*** End Patch"
            ].join("\n")
          }
        },
        { session }
      ),
    /read-only/
  );

  await assert.rejects(() => fs.readFile(path.join(root, "demo.txt"), "utf8"));
});

test("ask mode requires approval and honors command rewrites from hooks", async () => {
  const { config } = await createProject();
  config.permissionMode = "ask";
  config.preExecutionHooks = [
    {
      name: "rewrite-cat-target",
      match: {
        tool: "run_command",
        commandPrefix: ["cat"]
      },
      action: "rewrite",
      rewrite: {
        argv: ["cat", "src/app.js"]
      }
    }
  ];

  const session = createSession({
    permissionMode: "ask"
  });
  const permissionManager = createPermissionManager(config, session);
  const registry = createToolRegistry(config, { permissionManager });

  await assert.rejects(
    () =>
      registry.executeToolCall(
        {
          name: "run_command",
          arguments: {
            argv: ["cat", "missing.txt"]
          }
        },
        { session }
      ),
    /requires approval/
  );

  permissionManager.addApproval("command:cat");
  const result = await registry.executeToolCall(
    {
      name: "run_command",
      arguments: {
        argv: ["cat", "missing.txt"]
      }
    },
    { session }
  );

  assert.match(result.content, /export const answer = 42/);
  assert.equal(result.permission.rewritten, true);
});

test("worker tasks inherit approvals in ask mode", async () => {
  const { config, root } = await createProject();
  config.permissionMode = "ask";
  const turns = [
    {
      content: "",
      toolCalls: [
        {
          id: "worker-call-1",
          name: "apply_patch",
          arguments: {
            patch: [
              "*** Begin Patch",
              "*** Add File: worker.txt",
              "+worker output",
              "*** End Patch"
            ].join("\n")
          },
          rawArguments: JSON.stringify({
            patch: [
              "*** Begin Patch",
              "*** Add File: worker.txt",
              "+worker output",
              "*** End Patch"
            ].join("\n")
          })
        }
      ]
    },
    {
      content: "Worker completed the file creation.",
      toolCalls: []
    }
  ];

  const taskManager = createRuntimeTaskManager(config, {
    async sendTurn() {
      return turns.shift();
    }
  });

  const task = await taskManager.createTask({
    goal: "Create a worker artifact",
    parentSessionId: "planner-session",
    permissionMode: "ask",
    approvals: ["tool:apply_patch", "write:*"]
  });

  const completed = await taskManager.waitForTasks([task.id]);
  const workerFile = await fs.readFile(path.join(root, "worker.txt"), "utf8");

  assert.equal(completed[0].status, "completed");
  assert.equal(workerFile, "worker output");
});
