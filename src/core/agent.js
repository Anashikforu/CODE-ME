import {
  buildConfiguredFileContext,
  buildInstructionContext,
  buildPromptSelectionContext,
  extractPromptFileSelections
} from "./context.js";
import { buildEditorContextPrompt } from "./editor-context.js";
import { applyPatchText, extractPatch } from "./patch.js";
import {
  observeUserBehavior,
  recordCompletedTurn
} from "./memory.js";
import { createPermissionManager } from "./permissions.js";
import {
  addTaskToSession,
  appendMessage,
  createSession,
  exposeTools,
  recordTrace,
  saveSession,
  saveTrace,
  setSessionFiles
} from "./session.js";
import { createTaskManager } from "./tasks.js";
import { createToolRegistry } from "./tools.js";
import { sendAssistantTurn } from "../providers/index.js";

function truncate(text, limit = 240) {
  const normalized = String(text || "").replaceAll(/\s+/g, " ").trim();
  if (normalized.length <= limit) {
    return normalized;
  }
  return `${normalized.slice(0, limit - 3)}...`;
}

function summarizeMessage(message) {
  if (message.role === "tool") {
    return `Tool ${message.name || "unknown"} returned ${truncate(message.content, 180)}`;
  }

  if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
    const names = message.tool_calls.map((toolCall) => {
      return toolCall?.function?.name || "unknown";
    });
    return `Assistant requested tools: ${names.join(", ")}`;
  }

  if (message.content) {
    return `${message.role}: ${truncate(message.content, 180)}`;
  }

  return `${message.role}: [empty]`;
}

function compactTranscript(transcript, threshold) {
  if (transcript.length <= threshold) {
    return transcript;
  }

  const retained = transcript.slice(-threshold);
  const removed = transcript.slice(0, -threshold);
  const summaryLines = removed
    .map(summarizeMessage)
    .filter(Boolean)
    .slice(-12);

  return [
    {
      role: "user",
      content: [
        "Compacted conversation summary from previous steps:",
        ...summaryLines,
        "Resume directly. No apology. No recap."
      ].join("\n")
    },
    ...retained
  ];
}

function normalizeAssistantMessage(turn) {
  return {
    role: "assistant",
    content: turn.content || "",
    tool_calls: turn.toolCalls.map((toolCall) => ({
      id: toolCall.id,
      type: "function",
      function: {
        name: toolCall.name,
        arguments: toolCall.rawArguments
      }
    }))
  };
}

function buildRolePreamble(role, session) {
  if (role === "planner") {
    return [
      "Planner mode is active.",
      "Break the work into concrete subtasks.",
      "Use task_create for independent worker tasks when decomposition will help.",
      "Use task_wait to collect worker outputs and task_result if you need the full stored result.",
      "Synthesize the task results into a final answer."
    ].join(" ");
  }

  if (role === "worker") {
    return [
      "Worker mode is active.",
      "Focus only on the assigned subtask.",
      "Do not create more tasks.",
      `Parent task: ${session.parentTaskId || "(none)"}.`
    ].join(" ");
  }

  return "";
}

function getAttachedFiles(session) {
  return Array.from(
    new Set([
      ...(session.files || []),
      session.editorContext?.file || ""
    ].filter(Boolean))
  ).sort();
}

function buildUserPrompt(config, session, prompt, contexts, role = "main") {
  const sections = [
    `Project root: ${config.projectRoot}`,
    `Working directory: ${process.cwd()}`,
    `Agent role: ${role}`,
    `Permission mode: ${
      session.permissionMode ||
      config.permissionMode ||
      "auto-safe"
    }`,
    `Tracked files: ${contexts.attachedFiles.length > 0 ? contexts.attachedFiles.join(", ") : "(none)"}`,
    `Task:\n${prompt}`
  ];

  const rolePreamble = buildRolePreamble(role, session);
  if (rolePreamble) {
    sections.splice(3, 0, `Harness guidance:\n${rolePreamble}`);
  }

  if (contexts.instructions) {
    sections.push(`Persistent instructions and memory:\n${contexts.instructions}`);
  }

  if (contexts.files) {
    sections.push(`Attached repository context:\n${contexts.files}`);
  }

  if (contexts.editor) {
    sections.push(`Active editor context:\n${contexts.editor}`);
  }

  if (contexts.promptSelections) {
    sections.push(`Prompt file references:\n${contexts.promptSelections}`);
  }

  return sections.join("\n\n");
}

function isContextPressureError(error) {
  const text = String(error?.message || "").toLowerCase();
  return (
    text.includes("context") ||
    text.includes("token") ||
    text.includes("too long") ||
    text.includes("maximum context")
  );
}

async function callModelWithRecovery(config, payload, sendTurn) {
  const triedConfigs = [config];
  if (config.fallbackModel) {
    triedConfigs.push({
      ...config,
      model: config.fallbackModel,
      endpoint: config.fallbackEndpoint || config.endpoint
    });
  }

  let lastError;

  for (const activeConfig of triedConfigs) {
    let workingPayload = {
      ...payload,
      messages: [...payload.messages]
    };

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await sendTurn(activeConfig, workingPayload);
      } catch (error) {
        lastError = error;

        if (attempt < 2 && isContextPressureError(error)) {
          workingPayload = {
            ...workingPayload,
            messages: compactTranscript(
              workingPayload.messages,
              Math.max(6, Math.floor(config.compactThreshold / 2))
            ).concat({
              role: "user",
              content: "Context was compacted by the harness. Resume directly. No apology. No recap."
            })
          };
          continue;
        }

        break;
      }
    }
  }

  throw lastError;
}

async function executeToolBatch(batch, context) {
  if (batch.length === 0) {
    return [];
  }

  if (batch[0].tool.concurrencySafe) {
    return Promise.all(
      batch.map(({ toolCall, tool }) => {
        return executeSingleTool(toolCall, tool, context);
      })
    );
  }

  const results = [];
  for (const { toolCall, tool } of batch) {
    results.push(await executeSingleTool(toolCall, tool, context));
  }
  return results;
}

async function executeSingleTool(toolCall, tool, context) {
  recordTrace(context.session, "tool_call", {
    name: tool.name,
    arguments: toolCall.arguments
  });

  try {
    const result = await context.registry.executeToolCall(toolCall, context);
    recordTrace(context.session, "permission_decision", {
      name: tool.name,
      mode: result.permission?.mode || "",
      source: result.permission?.source || "",
      hooks: result.permission?.hooks || [],
      rewritten: Boolean(result.permission?.rewritten)
    });
    recordTrace(context.session, "tool_result", {
      name: tool.name,
      ok: true,
      preview: truncate(result.content, 240)
    });

    return {
      role: "tool",
      tool_call_id: toolCall.id,
      name: tool.name,
      content: result.content
    };
  } catch (error) {
    const content = `Tool error: ${error.message}`;
    if (error.permission) {
      recordTrace(context.session, "permission_decision", {
        name: tool.name,
        mode: error.permission.invocation?.mode || "",
        source: "deny",
        hooks: error.permission.hooks || [],
        rewritten: false
      });
    }
    recordTrace(context.session, "tool_result", {
      name: tool.name,
      ok: false,
      preview: truncate(content, 240)
    });

    return {
      role: "tool",
      tool_call_id: toolCall.id,
      name: tool.name,
      content
    };
  }
}

async function executeToolCalls(config, registry, session, toolCalls) {
  const enrichedCalls = toolCalls.map((toolCall) => {
    const tool = registry.getTool(toolCall.name);
    if (!tool) {
      throw new Error(`Unknown tool requested: ${toolCall.name}`);
    }

    return { toolCall, tool };
  });

  const context = {
    config,
    registry,
    session,
    taskManager: registry.taskManager || null,
    exposeTools(toolNames) {
      exposeTools(session, toolNames);
      recordTrace(session, "tool_exposure", { toolNames });
    },
    addTask(taskId) {
      addTaskToSession(session, taskId);
      recordTrace(session, "task_link", { taskId });
    }
  };

  const results = [];
  let currentBatch = [];

  for (const entry of enrichedCalls) {
    if (currentBatch.length === 0) {
      currentBatch.push(entry);
      continue;
    }

    const currentIsSafe = currentBatch[0].tool.concurrencySafe;
    const nextIsSafe = entry.tool.concurrencySafe;

    if (
      currentIsSafe &&
      nextIsSafe &&
      currentBatch.length < config.maxConcurrentTools
    ) {
      currentBatch.push(entry);
      continue;
    }

    results.push(...(await executeToolBatch(currentBatch, context)));
    currentBatch = [entry];
  }

  results.push(...(await executeToolBatch(currentBatch, context)));
  return results;
}

export function createRuntimeTaskManager(config, options = {}) {
  const sendTurn = options.sendTurn || sendAssistantTurn;

  return createTaskManager(config, {
    async runWorkerTask(task) {
      const workerSession = createSession({
        role: "worker",
        parentSessionId: task.parentSessionId || "",
        parentTaskId: task.id,
        permissionMode: task.permissionMode || config.permissionMode,
        approvals: task.approvals || []
      });

      if (task.files.length > 0) {
        setSessionFiles(workerSession, task.files);
      }

      const workerConfig = {
        ...config,
        maxSteps: task.maxSteps || config.workerMaxSteps || config.maxSteps
      };

      const result = await runAgentPrompt(
        workerConfig,
        workerSession,
        task.goal,
        {
          sendTurn,
          role: "worker",
          enableTaskTools: false,
          skipMemoryLog: true
        }
      );

      return {
        text: result.text,
        summary: result.text,
        sessionId: workerSession.id,
        steps: result.steps
      };
    }
  });
}

export function initializeSessionTools(session, config, options = {}) {
  const permissionManager =
    options.permissionManager ||
    createPermissionManager(config, session);
  const registry = createToolRegistry(config, {
    ...options,
    permissionManager
  });
  if (session.availableTools.length === 0) {
    exposeTools(session, registry.getBaseToolNames());
  }
  if (options.role === "planner") {
    exposeTools(session, registry.getPlannerToolNames());
  }
  return registry;
}

export async function runAgentPrompt(
  config,
  session,
  prompt,
  options = {}
) {
  const sendTurn = options.sendTurn || sendAssistantTurn;
  const role = options.role || session.role || "main";
  const permissionManager =
    options.permissionManager ||
    createPermissionManager(config, session);
  const enableTaskTools = options.enableTaskTools !== false;
  const taskManager = enableTaskTools
    ? options.taskManager || createRuntimeTaskManager(config, { sendTurn })
    : null;
  const registry = initializeSessionTools(session, config, {
    role,
    enableTaskTools,
    taskManager,
    permissionManager
  });
  const parsedPrompt = extractPromptFileSelections(
    config.projectRoot,
    prompt
  );
  const attachedFiles = getAttachedFiles(session);
  await observeUserBehavior(config, parsedPrompt.prompt, {
    role,
    files: attachedFiles
  });
  const contexts = {
    attachedFiles,
    instructions: await buildInstructionContext(config),
    files: attachedFiles.length
      ? await buildConfiguredFileContext(config, attachedFiles)
      : "",
    editor: session.editorContext
      ? await buildEditorContextPrompt(
          config.projectRoot,
          session.editorContext,
          { maxBytes: config.contextMaxFileBytes }
        )
      : "",
    promptSelections: parsedPrompt.selections.length
      ? await buildPromptSelectionContext(
          config.projectRoot,
          parsedPrompt.selections,
          { maxBytes: config.contextMaxFileBytes }
        )
      : ""
  };
  const userMessage = {
    role: "user",
    content: buildUserPrompt(
      config,
      session,
      parsedPrompt.prompt,
      contexts,
      role
    )
  };

  appendMessage(session, userMessage);
  recordTrace(session, "user_prompt", {
    prompt: truncate(parsedPrompt.prompt, 400),
    files: attachedFiles,
    editorContext: session.editorContext,
    promptSelections: parsedPrompt.selections
  });

  for (let step = 1; step <= config.maxSteps; step += 1) {
    const messages = compactTranscript(
      session.transcript,
      config.compactThreshold
    );
    const tools = registry.toOpenAITools(session.availableTools);

    recordTrace(session, "model_call", {
      step,
      toolCount: tools.length
    });

    const assistantTurn = await callModelWithRecovery(
      config,
      {
        messages,
        tools
      },
      sendTurn
    );

    const assistantMessage = normalizeAssistantMessage(assistantTurn);
    appendMessage(session, assistantMessage);
    session.lastAssistantMessage = assistantTurn.content || "";
    recordTrace(session, "assistant_response", {
      step,
      contentPreview: truncate(assistantTurn.content, 400),
      toolCalls: assistantTurn.toolCalls.map((toolCall) => toolCall.name)
    });

    if (assistantTurn.toolCalls.length === 0) {
      if (config.autoApply) {
        const patchText = extractPatch(assistantTurn.content || "");
        if (patchText) {
          const changedFiles = await applyPatchText(
            config.projectRoot,
            patchText
          );
          recordTrace(session, "auto_apply", { changedFiles });
        }
      }

      await saveSession(config.sessionDir, session);
      await saveTrace(config.traceDir, session);
      if (!options.skipMemoryLog) {
        await recordCompletedTurn(
          config,
          session,
          parsedPrompt.prompt,
          assistantTurn.content || ""
        );
      }

      return {
        text: assistantTurn.content || "",
        steps: step
      };
    }

    const toolMessages = await executeToolCalls(
      config,
      registry,
      session,
      assistantTurn.toolCalls
    );

    toolMessages.forEach((message) => appendMessage(session, message));
    await saveSession(config.sessionDir, session);
    await saveTrace(config.traceDir, session);
  }

  const finalMessage = session.lastAssistantMessage ||
    "Stopped because the agent hit the maximum step limit.";
  await saveSession(config.sessionDir, session);
  await saveTrace(config.traceDir, session);
  if (!options.skipMemoryLog) {
    await recordCompletedTurn(
      config,
      session,
      parsedPrompt.prompt,
      finalMessage
    );
  }

  return {
    text: finalMessage,
    steps: config.maxSteps,
    stopped: true
  };
}

export async function runPlannerPrompt(
  config,
  session,
  prompt,
  options = {}
) {
  return runAgentPrompt(config, session, prompt, {
    ...options,
    role: "planner",
    enableTaskTools: true
  });
}
