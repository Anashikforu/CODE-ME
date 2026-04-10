#!/usr/bin/env node

import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

import * as ui from "./core/ui.js";
import { normalizeFileList } from "./core/context.js";
import { loadConfig } from "./core/config.js";
import {
  formatEditorContextLabel,
  loadEditorContextFromFile,
  renderEditorContext
} from "./core/editor-context.js";
import { startEditorContextWatcher } from "./core/editor-watch.js";
import {
  createRuntimeTaskManager,
  initializeSessionTools,
  runAgentPrompt,
  runPlannerPrompt
} from "./core/agent.js";
import { applyPatchText, extractPatch } from "./core/patch.js";
import {
  addExplicitPreference,
  ensureMemoryScaffold,
  getMemoryPaths,
  loadUserProfile,
  readPersistentMemory,
  recordRewardSignal,
  renderUserProfile,
  runDream
} from "./core/memory.js";
import {
  PERMISSION_MODES,
  createPermissionManager
} from "./core/permissions.js";
import {
  clearTranscript,
  clearSessionEditorContext,
  createSession,
  saveSession,
  setSessionEditorContext,
  setSessionFiles
} from "./core/session.js";
import { generateText } from "./providers/index.js";

function printHelp() {
  console.log(ui.logo());
  console.log("");
  console.log(ui.section("Usage"));
  console.log(ui.helpCommand("codeme help", "Show this help message"));
  console.log(ui.helpCommand("codeme doctor", "Check configuration and connection"));
  console.log(ui.helpCommand('codeme ask "<prompt>"', "Ask a question with optional --file and --steps"));
  console.log(ui.helpCommand('codeme plan "<goal>"', "Create a plan with worker tasks"));
  console.log(ui.helpCommand("codeme profile", "Show user profile"));
  console.log(ui.helpCommand("codeme tasks", "List tasks"));
  console.log(ui.helpCommand("codeme wait [task-id...]", "Wait for tasks to complete"));
  console.log(ui.helpCommand("codeme repl", "Start interactive REPL"));
  console.log(ui.helpCommand("codeme dream [--force]", "Run memory consolidation"));
  console.log("");
  console.log(ui.section("REPL Commands"));
  console.log(ui.helpCommand("/help", "Show help"));
  console.log(ui.helpCommand("/add <file...>", "Add files to context"));
  console.log(ui.helpCommand("/drop <file...>", "Remove files from context"));
  console.log(ui.helpCommand("/files", "List tracked files"));
  console.log(ui.helpCommand("/tools", "List available tools"));
  console.log(ui.helpCommand(`/mode [${PERMISSION_MODES.join("|")}]`, "Set permission mode"));
  console.log(ui.helpCommand("/approve write", "Approve all write operations"));
  console.log(ui.helpCommand("/approve tool <name>", "Approve specific tool"));
  console.log(ui.helpCommand("/approve command <argv...>", "Approve command prefix"));
  console.log(ui.helpCommand("/approvals", "List current approvals"));
  console.log(ui.helpCommand("/profile", "Show user profile"));
  console.log(ui.helpCommand("/profile add <note...>", "Add preference to profile"));
  console.log(ui.helpCommand("/feedback up [note...]", "Positive feedback"));
  console.log(ui.helpCommand("/feedback down [note...]", "Negative feedback"));
  console.log(ui.helpCommand("/plan <goal>", "Create planning tasks"));
  console.log(ui.helpCommand("/tasks [all]", "List tasks"));
  console.log(ui.helpCommand("/wait [task-id...]", "Wait for tasks"));
  console.log(ui.helpCommand("/editor [sync|clear]", "Manage editor context"));
  console.log(ui.helpCommand("/memory", "Show persistent memory"));
  console.log(ui.helpCommand("/dream [force]", "Run memory consolidation"));
  console.log(ui.helpCommand("/apply", "Apply last patch"));
  console.log(ui.helpCommand("/clear", "Clear conversation history"));
  console.log(ui.helpCommand("/quit", "Exit REPL"));
  console.log("");
}

function parseAskArguments(args) {
  const files = [];
  const promptParts = [];
  let steps;

  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];

    if (token === "--file") {
      const filePath = args[index + 1];
      if (!filePath) {
        throw new Error("--file requires a path");
      }
      files.push(filePath);
      index += 1;
      continue;
    }

    if (token === "--steps") {
      const value = Number(args[index + 1]);
      if (!Number.isFinite(value) || value < 1) {
        throw new Error("--steps requires a positive integer");
      }
      steps = value;
      index += 1;
      continue;
    }

    promptParts.push(token);
  }

  return {
    files,
    prompt: promptParts.join(" ").trim(),
    steps
  };
}

async function runDoctor(config) {
  await ensureMemoryScaffold(config);
  const memoryPaths = getMemoryPaths(config);

  console.log(ui.section("Configuration"));
  console.log(ui.configItem("Project root:", config.projectRoot));
  console.log(ui.configItem("Config file:", config.configPath));
  console.log(ui.configItem("Performance profile:", config.performanceProfile || "(none)"));
  console.log("");
  console.log(ui.section("Model Configuration"));
  console.log(ui.configItem("Provider:", config.provider));
  console.log(ui.configItem("Endpoint:", config.endpoint));
  console.log(ui.configItem("Model:", config.model));
  console.log(ui.configItem("Thinking mode:", config.thinkingMode));
  console.log(ui.configItem("Temperature/topP/topK:", `${config.temperature} / ${config.topP} / ${config.topK}`));
  console.log(ui.configItem("Context window:", config.contextWindow));
  console.log("");
  console.log(ui.section("Directories"));
  console.log(ui.configItem("Session dir:", config.sessionDir));
  console.log(ui.configItem("Task dir:", config.taskDir));
  console.log(ui.configItem("Trace dir:", config.traceDir));
  console.log(ui.configItem("Memory dir:", config.memoryDir));
  console.log(ui.configItem("Editor context file:", config.editorContextPath || "(none configured)"));
  console.log(ui.configItem("User profile:", memoryPaths.userProfilePath));
  console.log(ui.configItem("Reward log:", memoryPaths.rewardLogPath));
  console.log(ui.configItem("Memory index:", memoryPaths.indexPath));
  console.log("");
  console.log(ui.section("Agent Settings"));
  console.log(ui.configItem("Verify command:", config.verifyCommand || "(none configured)"));
  console.log(ui.configItem("Worker max steps:", config.workerMaxSteps));
  console.log(ui.configItem("Permission mode:", config.permissionMode));
  console.log("");
  console.log(ui.section("Context Budgets"));
  console.log(ui.configItem("File context:", `${config.contextMaxFiles} file(s), ${config.contextMaxFileBytes} bytes/file, ${config.contextMaxTotalBytes} bytes total`));
  console.log(ui.configItem("Memory budget:", `${config.memoryMaxBytesPerFile} bytes/file, ${config.memoryMaxTotalBytes} bytes total`));
  console.log("");
  console.log(ui.section("Command Prefixes"));
  console.log(ui.configItem("Allowed prefixes:", config.allowedCommandPrefixes.join(", ")));
  console.log(ui.configItem("Safe prefixes:", config.safeCommandPrefixes.join(", ")));
  console.log("");

  const spinner = ui.spinner("Testing model connection...");
  spinner.start();

  try {
    const text = await generateText(config, "Reply with exactly OK.");
    spinner.succeed(ui.success(`Model connection successful: ${text.trim()}`));
  } catch (error) {
    spinner.fail(ui.error(`Connection check failed: ${error.message}`));
    process.exitCode = 1;
  }
}

async function runAsk(config, args) {
  const parsed = parseAskArguments(args);
  if (!parsed.prompt) {
    throw new Error("ask requires a prompt");
  }

  const runConfig = parsed.steps
    ? { ...config, maxSteps: parsed.steps }
    : config;
  const session = createSession({
    role: "main",
    permissionMode: runConfig.permissionMode
  });
  initializeSessionTools(session, runConfig);
  await syncEditorContext(runConfig, session);

  if (parsed.files.length) {
    setSessionFiles(
      session,
      normalizeFileList(runConfig.projectRoot, parsed.files)
    );
  }

  const result = await runAgentPrompt(runConfig, session, parsed.prompt);
  console.log(result.text);
}

async function runPlan(config, args) {
  const parsed = parseAskArguments(args);
  if (!parsed.prompt) {
    throw new Error("plan requires a goal");
  }

  const runConfig = parsed.steps
    ? { ...config, maxSteps: parsed.steps }
    : config;
  const session = createSession({
    role: "planner",
    permissionMode: runConfig.permissionMode
  });
  initializeSessionTools(session, runConfig, {
    role: "planner",
    taskManager: createRuntimeTaskManager(runConfig),
    enableTaskTools: true
  });
  await syncEditorContext(runConfig, session);

  if (parsed.files.length) {
    setSessionFiles(
      session,
      normalizeFileList(runConfig.projectRoot, parsed.files)
    );
  }

  const result = await runPlannerPrompt(runConfig, session, parsed.prompt);
  console.log(result.text);
}

async function runTasksCommand(config, options = {}) {
  const taskManager = createRuntimeTaskManager(config);
  const tasks = await taskManager.getTasks({
    parentSessionId: options.all ? "" : options.parentSessionId || ""
  });
  console.log(taskManager.formatTasks(tasks));
}

async function runWaitCommand(config, taskIds = []) {
  const taskManager = createRuntimeTaskManager(config);
  const tasks = await taskManager.waitForTasks(taskIds);
  console.log(taskManager.formatTasks(tasks));
}

async function runDreamCommand(config, force) {
  const spinner = ui.spinner("Running memory consolidation...");
  spinner.start();

  const result = await runDream(
    config,
    (prompt) => generateText(config, prompt),
    { force }
  );

  if (!result.ran) {
    spinner.info(ui.info(`Dream skipped: ${result.reason}`));
    return;
  }

  spinner.succeed(ui.success("Dream updated memory files"));
  console.log(ui.fileName(result.indexPath));
  console.log(ui.fileName(result.autoMemoryPath));
}

async function runProfileCommand(config) {
  const profile = await loadUserProfile(config);
  console.log(renderUserProfile(profile));
}

async function syncEditorContext(config, session, overridePath = "") {
  const sourcePath = overridePath || config.editorContextPath;
  if (!sourcePath) {
    return null;
  }

  const editorContext = await loadEditorContextFromFile(
    config.projectRoot,
    sourcePath
  );
  setSessionEditorContext(session, editorContext);
  await saveSession(config.sessionDir, session);
  return editorContext;
}

function buildReplPrompt(session) {
  const label = formatEditorContextLabel(session.editorContext);
  return ui.replPrompt(label);
}

function printLiveEditorSelection(session) {
  const label = formatEditorContextLabel(session.editorContext);
  if (!label) {
    return;
  }

  output.write(`\n${ui.editorLabel(label)}\n`);
}

function printClearedEditorSelection() {
  output.write(`\n${ui.info("Editor context cleared")}\n`);
}

function formatApprovals(approvals) {
  if (!Array.isArray(approvals) || approvals.length === 0) {
    return ui.muted("No approvals granted.");
  }

  return approvals.map((approval) => ui.approval(approval)).join("\n");
}

function getLastUserMessage(session) {
  for (let index = session.transcript.length - 1; index >= 0; index -= 1) {
    const message = session.transcript[index];
    if (message.role === "user" && message.content) {
      return message.content;
    }
  }

  return "";
}

async function handleReplCommand(config, session, line) {
  const [command, ...rest] = line.slice(1).trim().split(/\s+/);
  const permissionManager = createPermissionManager(config, session);

  if (!command) {
    return false;
  }

  if (command === "help") {
    printHelp();
    return false;
  }

  if (command === "add") {
    if (rest.length === 0) {
      console.log(ui.warning("Usage: /add <file ...>"));
      return false;
    }

    const nextFiles = normalizeFileList(config.projectRoot, rest);
    setSessionFiles(session, [...session.files, ...nextFiles]);
    await saveSession(config.sessionDir, session);
    console.log(ui.success(`Tracking ${session.files.length} file(s)`));
    return false;
  }

  if (command === "drop") {
    if (rest.length === 0) {
      console.log(ui.warning("Usage: /drop <file ...>"));
      return false;
    }

    const dropSet = new Set(
      normalizeFileList(config.projectRoot, rest)
    );
    setSessionFiles(
      session,
      session.files.filter((filePath) => !dropSet.has(filePath))
    );
    await saveSession(config.sessionDir, session);
    console.log(ui.success(`Tracking ${session.files.length} file(s)`));
    return false;
  }

  if (command === "files") {
    if (
      session.files.length === 0 &&
      !session.editorContext?.file
    ) {
      console.log(ui.muted("No files are attached"));
      return false;
    }

    console.log(ui.section("Tracked Files"));
    for (const filePath of session.files) {
      console.log(ui.fileName(filePath));
    }

    if (
      session.editorContext?.file &&
      !session.files.includes(session.editorContext.file)
    ) {
      console.log(`${ui.fileName(session.editorContext.file)} ${ui.muted("[editor]")}`);
    }
    return false;
  }

  if (command === "tools") {
    const registry = initializeSessionTools(session, config, {
      role: session.role,
      taskManager: createRuntimeTaskManager(config),
      enableTaskTools: session.role !== "worker",
      permissionManager
    });
    console.log(ui.section("Available Tools"));
    registry.getExposedTools(session.availableTools).forEach((tool) => {
      const suffix = tool.deferred ? ui.muted(" [deferred]") : "";
      console.log(ui.toolName(tool.name) + suffix);
    });
    console.log(ui.section("Deferred Tools"));
    registry.getDeferredToolNames().forEach((toolName) => {
      if (!session.availableTools.includes(toolName)) {
        console.log(ui.toolName(toolName));
      }
    });
    return false;
  }

  if (command === "mode") {
    if (rest.length === 0) {
      console.log(ui.info(`Current mode: ${ui.highlight(permissionManager.getMode())}`));
      return false;
    }

    const nextMode = permissionManager.setMode(rest[0]);
    await saveSession(config.sessionDir, session);
    console.log(ui.success(`Permission mode set to ${nextMode}`));
    return false;
  }

  if (command === "approve") {
    if (rest.length === 0) {
      console.log("Usage: /approve write | /approve tool <tool-name> | /approve command <argv ...>");
      return false;
    }

    if (rest[0] === "write") {
      permissionManager.addApproval("write:*");
      await saveSession(config.sessionDir, session);
      console.log(ui.success("Approved all write tools for this session"));
      return false;
    }

    if (rest[0] === "tool" && rest[1]) {
      permissionManager.addApproval(`tool:${rest[1]}`);
      await saveSession(config.sessionDir, session);
      console.log(ui.success(`Approved tool ${rest[1]} for this session`));
      return false;
    }

    if (rest[0] === "command" && rest.length > 1) {
      permissionManager.addApproval(`command:${rest.slice(1).join(" ")}`);
      await saveSession(config.sessionDir, session);
      console.log(ui.success(`Approved command prefix: ${rest.slice(1).join(" ")}`));
      return false;
    }

    console.log("Usage: /approve write | /approve tool <tool-name> | /approve command <argv ...>");
    return false;
  }

  if (command === "approvals") {
    console.log(formatApprovals(permissionManager.listApprovals()));
    return false;
  }

  if (command === "profile") {
    if (rest.length === 0 || rest[0] === "show") {
      const profile = await loadUserProfile(config);
      console.log(renderUserProfile(profile));
      return false;
    }

    if (rest[0] === "add" && rest.length > 1) {
      const profile = await addExplicitPreference(config, rest.slice(1).join(" "));
      console.log(ui.success("Saved user preference"));
      console.log(renderUserProfile(profile));
      return false;
    }

    console.log("Usage: /profile | /profile add <note ...>");
    return false;
  }

  if (command === "feedback") {
    if (rest.length === 0 || !["up", "down"].includes(rest[0])) {
      console.log("Usage: /feedback up [note ...] | /feedback down [note ...]");
      return false;
    }

    if (!session.lastAssistantMessage) {
      console.log("No assistant response is available for feedback yet.");
      return false;
    }

    const value = rest[0] === "up" ? 1 : -1;
    await recordRewardSignal(config, {
      value,
      note: rest.slice(1).join(" "),
      source: "repl-feedback",
      sessionId: session.id,
      prompt: getLastUserMessage(session),
      assistant: session.lastAssistantMessage
    });
    console.log(ui.success(`Recorded ${value > 0 ? "positive" : "negative"} feedback`));
    return false;
  }

  if (command === "plan") {
    if (rest.length === 0) {
      console.log("Usage: /plan <goal>");
      return false;
    }

    try {
      const result = await runPlannerPrompt(
        config,
        session,
        rest.join(" "),
        {
          taskManager: createRuntimeTaskManager(config),
          permissionManager
        }
      );
      console.log(`\n${result.text}\n`);
    } catch (error) {
      console.error(`\nPlan failed: ${error.message}\n`);
    }
    return false;
  }

  if (command === "tasks") {
    const taskManager = createRuntimeTaskManager(config);
    const tasks = await taskManager.getTasks({
      parentSessionId: rest[0] === "all" ? "" : session.id
    });
    console.log(taskManager.formatTasks(tasks));
    return false;
  }

  if (command === "wait") {
    const taskManager = createRuntimeTaskManager(config);
    const taskIds = rest[0] === "all"
      ? []
      : rest.length > 0
        ? rest
        : session.taskIds;
    const tasks = await taskManager.waitForTasks(taskIds);
    console.log(taskManager.formatTasks(tasks));
    return false;
  }

  if (command === "memory") {
    const memory = await readPersistentMemory(config);
    console.log(memory);
    return false;
  }

  if (command === "editor") {
    if (rest.length === 0) {
      console.log(renderEditorContext(session.editorContext));
      return false;
    }

    if (rest[0] === "clear") {
      clearSessionEditorContext(session);
      await saveSession(config.sessionDir, session);
      console.log(ui.success("Cleared editor context"));
      return false;
    }

    if (rest[0] === "sync") {
      const editorContext = await syncEditorContext(
        config,
        session,
        rest[1] || ""
      );

      if (!editorContext) {
        if (rest[1] || config.editorContextPath) {
          console.log(ui.warning("No editor context file was found"));
          return false;
        }

        console.log(ui.warning("Usage: /editor | /editor sync [path] | /editor clear"));
        return false;
      }

      console.log(ui.success("Editor context synced"));
      console.log(renderEditorContext(editorContext));
      return false;
    }

    console.log(ui.warning("Usage: /editor | /editor sync [path] | /editor clear"));
    return false;
  }

  if (command === "dream") {
    await runDreamCommand(config, rest[0] === "force" || rest[0] === "--force");
    return false;
  }

  if (command === "apply") {
    const patchText = extractPatch(session.lastAssistantMessage);
    if (!patchText) {
      console.log(ui.warning("The last assistant message does not contain a patch"));
      return false;
    }

    const changedFiles = await applyPatchText(
      config.projectRoot,
      patchText
    );
    console.log(ui.success(`Applied patch to ${changedFiles.length} file(s)`));
    for (const filePath of changedFiles) {
      console.log(ui.fileName(filePath));
    }
    return false;
  }

  if (command === "clear") {
    clearTranscript(session);
    await saveSession(config.sessionDir, session);
    console.log(ui.success("Conversation history cleared"));
    return false;
  }

  if (command === "quit" || command === "exit") {
    return true;
  }

  console.log(ui.error(`Unknown command: /${command}`));
  console.log(ui.muted("Type /help for available commands"));
  return false;
}

async function runRepl(config) {
  const session = createSession({
    role: "main",
    permissionMode: config.permissionMode
  });
  initializeSessionTools(session, config);
  await syncEditorContext(config, session);
  await saveSession(config.sessionDir, session);
  let stopWatching = () => {};

  const rl = readline.createInterface({ input, output });
  stopWatching = startEditorContextWatcher(
    config,
    async (editorContext, error) => {
      if (error) {
        return;
      }

      const previousLabel = formatEditorContextLabel(
        session.editorContext
      );
      setSessionEditorContext(session, editorContext);
      await saveSession(config.sessionDir, session);
      const nextLabel = formatEditorContextLabel(session.editorContext);

      if (nextLabel && nextLabel !== previousLabel) {
        printLiveEditorSelection(session);
        return;
      }

      if (!nextLabel && previousLabel) {
        printClearedEditorSelection();
      }
    }
  );

  console.log(ui.box(
    ui.brandText("CODE-ME REPL") + "\n" +
    ui.muted("by Ash") + "\n\n" +
    ui.keyValue("Working directory", process.cwd()) + "\n" +
    ui.keyValue("Project root", config.projectRoot) + "\n" +
    ui.keyValue("Permission mode", config.permissionMode) + "\n" +
    ui.muted("Type /help for commands"),
    { borderColor: "cyan" }
  ));
  if (session.editorContext) {
    printLiveEditorSelection(session);
  }

  try {
    while (true) {
      const line = (await rl.question(buildReplPrompt(session))).trim();
      if (!line) {
        continue;
      }

      if (line.startsWith("/")) {
        const shouldExit = await handleReplCommand(
          config,
          session,
          line
        );
        if (shouldExit) {
          break;
        }
        continue;
      }

      try {
        await syncEditorContext(config, session);
        const spinner = ui.spinner("Processing...");
        spinner.start();
        const result = await runAgentPrompt(config, session, line);
        spinner.stop();
        console.log(`\n${result.text}\n`);
      } catch (error) {
        console.log(`\n${ui.errorBox(error.message)}\n`);
      }
    }
  } finally {
    stopWatching();
    rl.close();
  }
}

async function main() {
  const [command = "repl", ...rest] = process.argv.slice(2);
  const config = await loadConfig(process.cwd());
  await ensureMemoryScaffold(config);

  if (command === "help" || command === "--help" || command === "-h") {
    printHelp();
    return;
  }

  if (command === "doctor") {
    await runDoctor(config);
    return;
  }

  if (command === "ask") {
    await runAsk(config, rest);
    return;
  }

  if (command === "plan") {
    await runPlan(config, rest);
    return;
  }

  if (command === "tasks") {
    await runTasksCommand(config, { all: rest.includes("all") });
    return;
  }

  if (command === "wait") {
    await runWaitCommand(config, rest.filter((value) => value !== "all"));
    return;
  }

  if (command === "repl") {
    await runRepl(config);
    return;
  }

  if (command === "profile") {
    await runProfileCommand(config);
    return;
  }

  if (command === "dream") {
    await runDreamCommand(
      config,
      rest.includes("--force") || rest.includes("force")
    );
    return;
  }

  const inferredPrompt = [command, ...rest].join(" ").trim();
  if (!inferredPrompt) {
    printHelp();
    return;
  }

  await runAsk(config, [inferredPrompt]);
}

main().catch((error) => {
  console.log(ui.errorBox(error.message));
  process.exit(1);
});
