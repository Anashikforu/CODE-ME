import fs from "node:fs/promises";
import path from "node:path";

import { pathExists } from "./fs.js";

export const CONFIG_FILE = "codeme.config.json";
const DEFAULT_PROVIDER = "ollama";
const DEFAULT_MODEL = "gemma4:e4b";
const DEFAULT_EDITOR_CONTEXT_PATH = ".codeme/editor-context.json";

const DEFAULT_ALLOWED_COMMAND_PREFIXES = [
  "bun test",
  "cat",
  "find",
  "git diff",
  "git status",
  "ls",
  "node --test",
  "npm run test",
  "npm test",
  "pnpm test",
  "pytest",
  "rg",
  "sed",
  "wc"
];

const DEFAULT_SAFE_COMMAND_PREFIXES = [
  "cat",
  "find",
  "git diff",
  "git status",
  "ls",
  "node --test",
  "npm run test",
  "npm test",
  "pnpm test",
  "pytest",
  "rg",
  "sed",
  "wc"
];

const PROFILE_PRESETS = {
  "macbook-air-m2-16gb-gemma4-e4b": {
    provider: "ollama",
    endpoint: "http://127.0.0.1:11434",
    model: "gemma4:e4b",
    temperature: 0.7,
    topP: 0.95,
    topK: 64,
    contextWindow: 8192,
    thinkingMode: "off",
    stripThinkingOutput: true,
    maxTokens: 1024,
    maxSteps: 6,
    compactThreshold: 10,
    maxConcurrentTools: 2,
    commandTimeoutMs: 15000,
    maxCommandOutputChars: 6000,
    contextMaxFileBytes: 12 * 1024,
    contextMaxFiles: 4,
    contextMaxTotalBytes: 32 * 1024,
    memoryMaxBytesPerFile: 8 * 1024,
    memoryMaxTotalBytes: 16 * 1024,
    workerMaxSteps: 3,
    safePatchMaxFiles: 8,
    verifyCommand: "node --test"
  }
};

const DEFAULT_SYSTEM_PROMPT = [
  "You are CODE-ME, a local coding assistant operating inside a source repository.",
  "You are inside a harness with tools, memory, and verification hooks.",
  "Inspect before editing.",
  "Ask concise clarifying questions when requirements are ambiguous or critical context is missing.",
  "Prefer read-only tools before write tools.",
  "Respect the active permission mode and do not fight the harness when it blocks a tool.",
  "Use apply_patch for code changes instead of emitting large inline rewrites.",
  "After changing code, run verification when an allowed test or lint command is available.",
  "If a needed tool is not currently available, call tool_search.",
  "Keep final answers concise and practical."
].join(" ");

function readBoolean(value, fallback) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }

  if (typeof value === "boolean") {
    return value;
  }

  const normalized = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }

  return fallback;
}

async function readJsonIfPresent(filePath) {
  if (!(await pathExists(filePath))) {
    return {};
  }

  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw);
}

export async function findProjectRoot(startDir = process.cwd()) {
  let currentDir = path.resolve(startDir);

  while (true) {
    const configPath = path.join(currentDir, CONFIG_FILE);
    const gitPath = path.join(currentDir, ".git");
    const packagePath = path.join(currentDir, "package.json");

    if (
      (await pathExists(configPath)) ||
      (await pathExists(gitPath)) ||
      (await pathExists(packagePath))
    ) {
      return currentDir;
    }

    const parentDir = path.dirname(currentDir);
    if (parentDir === currentDir) {
      return path.resolve(startDir);
    }

    currentDir = parentDir;
  }
}

export async function loadConfig(startDir = process.cwd()) {
  const projectRoot = await findProjectRoot(startDir);
  const configPath = path.join(projectRoot, CONFIG_FILE);
  const fileConfig = await readJsonIfPresent(configPath);
  const performanceProfile =
    process.env.CODEME_PERFORMANCE_PROFILE ||
    fileConfig.performanceProfile ||
    "";
  const profileDefaults = PROFILE_PRESETS[performanceProfile] || {};

  const provider =
    process.env.CODEME_PROVIDER ||
    fileConfig.provider ||
    profileDefaults.provider ||
    DEFAULT_PROVIDER;

  const endpoint =
    process.env.CODEME_ENDPOINT ||
    fileConfig.endpoint ||
    profileDefaults.endpoint ||
    (provider === "ollama"
      ? "http://127.0.0.1:11434"
      : "http://127.0.0.1:11434/v1");

  const model =
    process.env.CODEME_MODEL ||
    fileConfig.model ||
    profileDefaults.model ||
    DEFAULT_MODEL;

  const config = {
    performanceProfile,
    provider,
    endpoint,
    model,
    fallbackEndpoint:
      process.env.CODEME_FALLBACK_ENDPOINT ||
      fileConfig.fallbackEndpoint ||
      "",
    fallbackModel:
      process.env.CODEME_FALLBACK_MODEL ||
      fileConfig.fallbackModel ||
      "",
    apiKey: process.env.CODEME_API_KEY || fileConfig.apiKey || "",
    temperature: Number(
      process.env.CODEME_TEMPERATURE ||
        fileConfig.temperature ||
        profileDefaults.temperature ||
        0.2
    ),
    topP: Number(
      process.env.CODEME_TOP_P ||
        fileConfig.topP ||
        profileDefaults.topP ||
        1
    ),
    topK: Number(
      process.env.CODEME_TOP_K ||
        fileConfig.topK ||
        profileDefaults.topK ||
        0
    ),
    contextWindow: Number(
      process.env.CODEME_CONTEXT_WINDOW ||
        fileConfig.contextWindow ||
        profileDefaults.contextWindow ||
        16384
    ),
    thinkingMode:
      process.env.CODEME_THINKING_MODE ||
      fileConfig.thinkingMode ||
      profileDefaults.thinkingMode ||
      "off",
    stripThinkingOutput: readBoolean(
      process.env.CODEME_STRIP_THINKING_OUTPUT ??
        fileConfig.stripThinkingOutput ??
        profileDefaults.stripThinkingOutput,
      true
    ),
    maxTokens: Number(
      process.env.CODEME_MAX_TOKENS ||
        fileConfig.maxTokens ||
        profileDefaults.maxTokens ||
        2048
    ),
    maxSteps: Number(
      process.env.CODEME_MAX_STEPS ||
        fileConfig.maxSteps ||
        profileDefaults.maxSteps ||
        10
    ),
    compactThreshold: Number(
      process.env.CODEME_COMPACT_THRESHOLD ||
        fileConfig.compactThreshold ||
        profileDefaults.compactThreshold ||
        18
    ),
    maxConcurrentTools: Number(
      process.env.CODEME_MAX_CONCURRENT_TOOLS ||
        fileConfig.maxConcurrentTools ||
        profileDefaults.maxConcurrentTools ||
        6
    ),
    maxCommandOutputChars: Number(
      process.env.CODEME_MAX_COMMAND_OUTPUT_CHARS ||
        fileConfig.maxCommandOutputChars ||
        profileDefaults.maxCommandOutputChars ||
        12000
    ),
    commandTimeoutMs: Number(
      process.env.CODEME_COMMAND_TIMEOUT_MS ||
        fileConfig.commandTimeoutMs ||
        profileDefaults.commandTimeoutMs ||
        20000
    ),
    contextMaxFileBytes: Number(
      process.env.CODEME_CONTEXT_MAX_FILE_BYTES ||
        fileConfig.contextMaxFileBytes ||
        profileDefaults.contextMaxFileBytes ||
        24 * 1024
    ),
    contextMaxFiles: Number(
      process.env.CODEME_CONTEXT_MAX_FILES ||
        fileConfig.contextMaxFiles ||
        profileDefaults.contextMaxFiles ||
        8
    ),
    contextMaxTotalBytes: Number(
      process.env.CODEME_CONTEXT_MAX_TOTAL_BYTES ||
        fileConfig.contextMaxTotalBytes ||
        profileDefaults.contextMaxTotalBytes ||
        64 * 1024
    ),
    memoryMaxBytesPerFile: Number(
      process.env.CODEME_MEMORY_MAX_BYTES_PER_FILE ||
        fileConfig.memoryMaxBytesPerFile ||
        profileDefaults.memoryMaxBytesPerFile ||
        12 * 1024
    ),
    memoryMaxTotalBytes: Number(
      process.env.CODEME_MEMORY_MAX_TOTAL_BYTES ||
        fileConfig.memoryMaxTotalBytes ||
        profileDefaults.memoryMaxTotalBytes ||
        24 * 1024
    ),
    autoApply: readBoolean(
      process.env.CODEME_AUTO_APPLY ?? fileConfig.autoApply,
      false
    ),
    autoVerify: readBoolean(
      process.env.CODEME_AUTO_VERIFY ?? fileConfig.autoVerify,
      true
    ),
    verifyCommand:
      process.env.CODEME_VERIFY_COMMAND ||
      fileConfig.verifyCommand ||
      profileDefaults.verifyCommand ||
      "",
    allowedCommandPrefixes:
      fileConfig.allowedCommandPrefixes ||
      profileDefaults.allowedCommandPrefixes ||
      DEFAULT_ALLOWED_COMMAND_PREFIXES,
    safeCommandPrefixes:
      fileConfig.safeCommandPrefixes ||
      profileDefaults.safeCommandPrefixes ||
      DEFAULT_SAFE_COMMAND_PREFIXES,
    safePatchMaxFiles: Number(
      process.env.CODEME_SAFE_PATCH_MAX_FILES ||
        fileConfig.safePatchMaxFiles ||
        profileDefaults.safePatchMaxFiles ||
        12
    ),
    preExecutionHooks:
      fileConfig.preExecutionHooks ||
      profileDefaults.preExecutionHooks ||
      [],
    permissionMode:
      process.env.CODEME_PERMISSION_MODE ||
      fileConfig.permissionMode ||
      profileDefaults.permissionMode ||
      "auto-safe",
    systemPrompt:
      process.env.CODEME_SYSTEM_PROMPT ||
      fileConfig.systemPrompt ||
      profileDefaults.systemPrompt ||
      DEFAULT_SYSTEM_PROMPT,
    sessionDir: path.join(
      projectRoot,
      fileConfig.sessionDir || ".codeme/sessions"
    ),
    taskDir: path.join(
      projectRoot,
      fileConfig.taskDir || ".codeme/tasks"
    ),
    traceDir: path.join(
      projectRoot,
      fileConfig.traceDir || ".codeme/traces"
    ),
    memoryDir: path.join(
      projectRoot,
      fileConfig.memoryDir || ".codeme/memory"
    ),
    editorContextPath: path.resolve(
      projectRoot,
      process.env.CODEME_EDITOR_CONTEXT_FILE ||
        fileConfig.editorContextPath ||
        DEFAULT_EDITOR_CONTEXT_PATH
    ),
    dreamMinHours: Number(
      process.env.CODEME_DREAM_MIN_HOURS ||
        fileConfig.dreamMinHours ||
        24
    ),
    dreamMinTurns: Number(
      process.env.CODEME_DREAM_MIN_TURNS ||
        fileConfig.dreamMinTurns ||
        5
    ),
    workerMaxSteps: Number(
      process.env.CODEME_WORKER_MAX_STEPS ||
        fileConfig.workerMaxSteps ||
        profileDefaults.workerMaxSteps ||
        Math.max(4, Math.ceil(Number(
          process.env.CODEME_MAX_STEPS ||
            fileConfig.maxSteps ||
            10
        ) / 2))
    ),
    projectRoot,
    configPath
  };

  await fs.mkdir(config.sessionDir, { recursive: true });
  await fs.mkdir(config.taskDir, { recursive: true });
  await fs.mkdir(config.traceDir, { recursive: true });
  await fs.mkdir(config.memoryDir, { recursive: true });
  if (config.editorContextPath) {
    await fs.mkdir(path.dirname(config.editorContextPath), {
      recursive: true
    });
  }

  return config;
}
