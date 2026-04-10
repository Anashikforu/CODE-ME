import fs from "node:fs/promises";
import path from "node:path";

import { pathExists } from "./fs.js";

const MEMORY_INDEX_FILE = "MEMORY.md";
const AUTO_MEMORY_FILE = "AUTO_MEMORY.md";
const SESSION_LOG_FILE = "session-log.jsonl";
const DREAM_STATE_FILE = "state.json";
const DREAM_LOCK_FILE = "dream.lock";
const USER_PROFILE_FILE = "USER_PROFILE.json";
const REWARD_LOG_FILE = "rewards.jsonl";
const MAX_PROFILE_NOTES = 12;

function createEmptyDreamState() {
  return {
    totalTurns: 0,
    lastDreamAt: null,
    lastDreamTurnCount: 0
  };
}

function createEmptyUserProfile() {
  const now = new Date().toISOString();
  return {
    version: 1,
    createdAt: now,
    updatedAt: now,
    communication: {
      tone: "direct",
      verbosity: "concise",
      structure: "phased",
      style: "practical"
    },
    workflow: {
      executionPreference: "implement-first",
      planningPreference: "stepwise",
      verificationPreference: "verify-changes"
    },
    behavioralSignals: {
      promptCount: 0,
      shortPromptCount: 0,
      implementationRequestCount: 0,
      planningRequestCount: 0,
      verificationRequestCount: 0,
      terseDirectiveCount: 0,
      positiveFeedbackCount: 0,
      negativeFeedbackCount: 0
    },
    explicitPreferences: [],
    likedPatterns: [],
    dislikedPatterns: [],
    lastFeedback: null
  };
}

function compactLine(text, limit = 220) {
  const normalized = text.replaceAll(/\s+/g, " ").trim();
  if (normalized.length <= limit) {
    return normalized;
  }
  return `${normalized.slice(0, limit - 3)}...`;
}

function safeJsonParse(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function extractJsonBlock(text) {
  const fencedMatch = text.match(/```json\s*([\s\S]*?)```/i);
  if (fencedMatch) {
    return fencedMatch[1].trim();
  }

  const objectStart = text.indexOf("{");
  const objectEnd = text.lastIndexOf("}");
  if (objectStart === -1 || objectEnd === -1 || objectEnd <= objectStart) {
    return null;
  }

  return text.slice(objectStart, objectEnd + 1);
}

function normalizeStringList(values, limit = MAX_PROFILE_NOTES) {
  if (!Array.isArray(values)) {
    return [];
  }

  const unique = Array.from(
    new Set(
      values
        .map((value) => compactLine(String(value || ""), 180))
        .filter(Boolean)
    )
  );

  return unique.slice(-limit);
}

function mergeUserProfile(profile = {}) {
  const defaults = createEmptyUserProfile();
  return {
    ...defaults,
    ...profile,
    communication: {
      ...defaults.communication,
      ...(profile.communication || {})
    },
    workflow: {
      ...defaults.workflow,
      ...(profile.workflow || {})
    },
    behavioralSignals: {
      ...defaults.behavioralSignals,
      ...(profile.behavioralSignals || {})
    },
    explicitPreferences: normalizeStringList(profile.explicitPreferences),
    likedPatterns: normalizeStringList(profile.likedPatterns),
    dislikedPatterns: normalizeStringList(profile.dislikedPatterns),
    lastFeedback: profile.lastFeedback || null
  };
}

function applyPreferenceHeuristics(profile, note) {
  const text = String(note || "").trim().toLowerCase();
  if (!text) {
    return profile;
  }

  if (
    /\b(concise|brief|short|less verbose|too verbose|minimal)\b/.test(text) &&
    !/\b(more detail|more detailed|more context)\b/.test(text)
  ) {
    profile.communication.verbosity = "concise";
  }

  if (/\b(detailed|detail|more context|more detail|deeper)\b/.test(text)) {
    profile.communication.verbosity = "balanced";
  }

  if (/\b(step by step|phased|phase|structured|plan first|break it down)\b/.test(text)) {
    profile.communication.structure = "phased";
    profile.workflow.planningPreference = "stepwise";
  }

  if (/\b(implement|execute|do it|build it|fix it|make the change)\b/.test(text)) {
    profile.workflow.executionPreference = "implement-first";
  }

  if (/\b(test|verify|check|review)\b/.test(text)) {
    profile.workflow.verificationPreference = "verify-changes";
  }

  if (/\b(direct|pragmatic|practical)\b/.test(text)) {
    profile.communication.tone = "direct";
    profile.communication.style = "practical";
  }

  return profile;
}

function deriveUserProfile(profileInput = {}) {
  const profile = mergeUserProfile(profileInput);
  const signals = profile.behavioralSignals;
  const allNotes = [
    ...profile.explicitPreferences,
    ...profile.likedPatterns,
    ...profile.dislikedPatterns
  ];

  if (
    signals.shortPromptCount >= Math.max(2, Math.ceil(signals.promptCount / 2)) ||
    signals.terseDirectiveCount >= 2
  ) {
    profile.communication.verbosity = "concise";
  }

  if (signals.planningRequestCount > 0) {
    profile.communication.structure = "phased";
    profile.workflow.planningPreference = "stepwise";
  }

  if (signals.implementationRequestCount >= Math.max(1, signals.planningRequestCount)) {
    profile.workflow.executionPreference = "implement-first";
  }

  if (signals.verificationRequestCount > 0) {
    profile.workflow.verificationPreference = "verify-changes";
  }

  for (const note of allNotes) {
    applyPreferenceHeuristics(profile, note);
  }

  return profile;
}

async function readLimitedText(filePath, maxBytes) {
  const buffer = await fs.readFile(filePath);
  const truncated = buffer.byteLength > maxBytes;
  return {
    content: buffer.subarray(0, maxBytes).toString("utf8"),
    truncated
  };
}

export function getMemoryPaths(config) {
  return {
    indexPath: path.join(config.memoryDir, MEMORY_INDEX_FILE),
    autoMemoryPath: path.join(config.memoryDir, AUTO_MEMORY_FILE),
    sessionLogPath: path.join(config.memoryDir, SESSION_LOG_FILE),
    statePath: path.join(config.memoryDir, DREAM_STATE_FILE),
    lockPath: path.join(config.memoryDir, DREAM_LOCK_FILE),
    userProfilePath: path.join(config.memoryDir, USER_PROFILE_FILE),
    rewardLogPath: path.join(config.memoryDir, REWARD_LOG_FILE)
  };
}

export async function ensureMemoryScaffold(config) {
  const paths = getMemoryPaths(config);
  await fs.mkdir(config.memoryDir, { recursive: true });

  if (!(await pathExists(paths.indexPath))) {
    const initialIndex = [
      "# Memory Index",
      "",
      "- `AUTO_MEMORY.md`: automatically collected durable notes"
    ].join("\n");
    await fs.writeFile(paths.indexPath, `${initialIndex}\n`, "utf8");
  }

  if (!(await pathExists(paths.autoMemoryPath))) {
    await fs.writeFile(
      paths.autoMemoryPath,
      "# Auto Memory\n\n",
      "utf8"
    );
  }

  if (!(await pathExists(paths.sessionLogPath))) {
    await fs.writeFile(paths.sessionLogPath, "", "utf8");
  }

  if (!(await pathExists(paths.statePath))) {
    await fs.writeFile(
      paths.statePath,
      `${JSON.stringify(createEmptyDreamState(), null, 2)}\n`,
      "utf8"
    );
  }

  if (!(await pathExists(paths.userProfilePath))) {
    await fs.writeFile(
      paths.userProfilePath,
      `${JSON.stringify(createEmptyUserProfile(), null, 2)}\n`,
      "utf8"
    );
  }

  if (!(await pathExists(paths.rewardLogPath))) {
    await fs.writeFile(paths.rewardLogPath, "", "utf8");
  }
}

export async function loadDreamState(config) {
  const { statePath } = getMemoryPaths(config);
  await ensureMemoryScaffold(config);
  const raw = await fs.readFile(statePath, "utf8");
  return {
    ...createEmptyDreamState(),
    ...safeJsonParse(raw, {})
  };
}

export async function saveDreamState(config, state) {
  const { statePath } = getMemoryPaths(config);
  await fs.writeFile(
    statePath,
    `${JSON.stringify(state, null, 2)}\n`,
    "utf8"
  );
}

export async function loadUserProfile(config) {
  const { userProfilePath } = getMemoryPaths(config);
  await ensureMemoryScaffold(config);
  const raw = await fs.readFile(userProfilePath, "utf8");
  return deriveUserProfile(safeJsonParse(raw, {}));
}

export async function saveUserProfile(config, profile) {
  const { userProfilePath } = getMemoryPaths(config);
  const nextProfile = deriveUserProfile({
    ...profile,
    updatedAt: new Date().toISOString()
  });
  await fs.writeFile(
    userProfilePath,
    `${JSON.stringify(nextProfile, null, 2)}\n`,
    "utf8"
  );
  return nextProfile;
}

export function renderUserProfile(profileInput = {}) {
  const profile = deriveUserProfile(profileInput);
  const lines = [
    `tone: ${profile.communication.tone}`,
    `verbosity: ${profile.communication.verbosity}`,
    `structure: ${profile.communication.structure}`,
    `style: ${profile.communication.style}`,
    `execution_preference: ${profile.workflow.executionPreference}`,
    `planning_preference: ${profile.workflow.planningPreference}`,
    `verification_preference: ${profile.workflow.verificationPreference}`
  ];

  if (profile.explicitPreferences.length > 0) {
    lines.push("explicit_preferences:");
    profile.explicitPreferences.forEach((entry) => {
      lines.push(`- ${entry}`);
    });
  }

  if (profile.likedPatterns.length > 0) {
    lines.push("liked_patterns:");
    profile.likedPatterns.forEach((entry) => {
      lines.push(`- ${entry}`);
    });
  }

  if (profile.dislikedPatterns.length > 0) {
    lines.push("disliked_patterns:");
    profile.dislikedPatterns.forEach((entry) => {
      lines.push(`- ${entry}`);
    });
  }

  lines.push("behavioral_signals:");
  for (const [key, value] of Object.entries(profile.behavioralSignals)) {
    lines.push(`- ${key}: ${value}`);
  }

  if (profile.lastFeedback) {
    lines.push("last_feedback:");
    lines.push(`- value: ${profile.lastFeedback.value}`);
    lines.push(`- note: ${profile.lastFeedback.note || "(none)"}`);
    lines.push(`- at: ${profile.lastFeedback.at}`);
  }

  return lines.join("\n");
}

export async function observeUserBehavior(config, prompt, metadata = {}) {
  const text = compactLine(String(prompt || ""), 400);
  if (!text) {
    return loadUserProfile(config);
  }

  const profile = await loadUserProfile(config);
  const lowered = text.toLowerCase();
  const signals = profile.behavioralSignals;

  signals.promptCount += 1;

  if (text.length <= 120) {
    signals.shortPromptCount += 1;
  }

  if (
    metadata.role === "planner" ||
    /\b(step by step|phased|phase|plan|break.*down|roadmap)\b/.test(lowered)
  ) {
    signals.planningRequestCount += 1;
  }

  if (/\b(implement|build|create|add|fix|finish|make|optimi[sz]e|document)\b/.test(lowered)) {
    signals.implementationRequestCount += 1;
  }

  if (/\b(test|verify|review|check|doctor)\b/.test(lowered)) {
    signals.verificationRequestCount += 1;
  }

  if (
    /^no\b/.test(lowered) ||
    /\b(now|just|only|do it|do not|don't)\b/.test(lowered) ||
    text.split(/\s+/).length <= 6
  ) {
    signals.terseDirectiveCount += 1;
  }

  profile.updatedAt = new Date().toISOString();
  return saveUserProfile(config, profile);
}

export async function addExplicitPreference(config, note) {
  const nextNote = compactLine(String(note || ""), 180);
  if (!nextNote) {
    throw new Error("Preference note is required.");
  }

  const profile = await loadUserProfile(config);
  profile.explicitPreferences = normalizeStringList([
    ...profile.explicitPreferences,
    nextNote
  ]);
  applyPreferenceHeuristics(profile, nextNote);
  profile.updatedAt = new Date().toISOString();
  return saveUserProfile(config, profile);
}

export async function recordRewardSignal(config, input = {}) {
  const { rewardLogPath } = getMemoryPaths(config);
  await ensureMemoryScaffold(config);

  const value = Number(input.value) >= 0 ? 1 : -1;
  const note = compactLine(String(input.note || ""), 180);
  const entry = {
    at: new Date().toISOString(),
    value,
    source: input.source || "user",
    sessionId: input.sessionId || "",
    prompt: compactLine(String(input.prompt || ""), 220),
    assistant: compactLine(String(input.assistant || ""), 220),
    note
  };

  await fs.appendFile(
    rewardLogPath,
    `${JSON.stringify(entry)}\n`,
    "utf8"
  );

  const profile = await loadUserProfile(config);
  if (value > 0) {
    profile.behavioralSignals.positiveFeedbackCount += 1;
    if (note) {
      profile.likedPatterns = normalizeStringList([
        ...profile.likedPatterns,
        note
      ]);
    }
  } else {
    profile.behavioralSignals.negativeFeedbackCount += 1;
    if (note) {
      profile.dislikedPatterns = normalizeStringList([
        ...profile.dislikedPatterns,
        note
      ]);
    }
  }

  if (note) {
    applyPreferenceHeuristics(profile, note);
  }

  profile.lastFeedback = {
    at: entry.at,
    value: entry.value,
    note: entry.note
  };
  profile.updatedAt = entry.at;
  const nextProfile = await saveUserProfile(config, profile);

  return {
    entry,
    profile: nextProfile
  };
}

export async function readPersistentMemory(config) {
  await ensureMemoryScaffold(config);
  const sections = [];
  const instructionFiles = ["CLAUDE.md", "CODEME.md"];
  const perFileMaxBytes = config.memoryMaxBytesPerFile || 8 * 1024;
  const totalMaxBytes = config.memoryMaxTotalBytes || 20 * 1024;
  let consumedBytes = 0;

  for (const fileName of instructionFiles) {
    const absolutePath = path.join(config.projectRoot, fileName);
    if (await pathExists(absolutePath) && consumedBytes < totalMaxBytes) {
      const remainingBytes = Math.max(1, totalMaxBytes - consumedBytes);
      const { content, truncated } = await readLimitedText(
        absolutePath,
        Math.min(perFileMaxBytes, remainingBytes)
      );
      consumedBytes += Buffer.byteLength(content, "utf8");
      sections.push(
        [
          `Instruction File: ${fileName}`,
          "```markdown",
          content,
          truncated ? "\n[truncated]" : "",
          "```"
        ].join("\n")
      );
    }
  }

  if (consumedBytes < totalMaxBytes) {
    const profileText = renderUserProfile(await loadUserProfile(config));
    const profileBytes = Buffer.byteLength(profileText, "utf8");
    if (profileBytes <= totalMaxBytes - consumedBytes) {
      sections.push(
        [
          "User Style Profile",
          "```yaml",
          profileText,
          "```"
        ].join("\n")
      );
      consumedBytes += profileBytes;
    }
  }

  const paths = getMemoryPaths(config);
  if (consumedBytes < totalMaxBytes) {
    const remainingBytes = Math.max(1, totalMaxBytes - consumedBytes);
    const index = await readLimitedText(
      paths.indexPath,
      Math.min(perFileMaxBytes, remainingBytes)
    );
    consumedBytes += Buffer.byteLength(index.content, "utf8");
    sections.push(
      [
        "Memory Index",
        "```markdown",
        index.content,
        index.truncated ? "\n[truncated]" : "",
        "```"
      ].join("\n")
    );
  }

  if (consumedBytes < totalMaxBytes) {
    const remainingBytes = Math.max(1, totalMaxBytes - consumedBytes);
    const autoMemory = await readLimitedText(
      paths.autoMemoryPath,
      Math.min(perFileMaxBytes, remainingBytes)
    );
    sections.push(
      [
        "Auto Memory",
        "```markdown",
        autoMemory.content,
        autoMemory.truncated ? "\n[truncated]" : "",
        "```"
      ].join("\n")
    );
  }

  return sections.join("\n\n");
}

export async function appendAutoMemory(config, note, source = "session") {
  await ensureMemoryScaffold(config);
  const { autoMemoryPath } = getMemoryPaths(config);
  const timestamp = new Date().toISOString();
  const line = `- ${timestamp} [${source}] ${compactLine(note)}`;
  await fs.appendFile(autoMemoryPath, `${line}\n`, "utf8");
}

export async function recordCompletedTurn(
  config,
  session,
  prompt,
  finalResponse
) {
  await ensureMemoryScaffold(config);
  const paths = getMemoryPaths(config);
  const state = await loadDreamState(config);
  state.totalTurns += 1;
  await saveDreamState(config, state);

  const toolNames = session.trace
    .filter((event) => event.type === "tool_result")
    .map((event) => event.payload.name);

  const record = {
    sessionId: session.id,
    createdAt: new Date().toISOString(),
    prompt: compactLine(prompt, 400),
    files: session.files,
    toolNames: Array.from(new Set(toolNames)).sort(),
    finalResponse: compactLine(finalResponse, 400)
  };

  await fs.appendFile(
    paths.sessionLogPath,
    `${JSON.stringify(record)}\n`,
    "utf8"
  );
}

export function evaluateDreamReadiness(
  config,
  state,
  now = new Date()
) {
  if (!state.lastDreamAt) {
    return {
      ready: state.totalTurns >= config.dreamMinTurns,
      reasons: state.totalTurns >= config.dreamMinTurns
        ? []
        : [`Need ${config.dreamMinTurns - state.totalTurns} more completed turns.`]
    };
  }

  const nowValue = now.getTime();
  const hoursSinceLastDream =
    (nowValue - new Date(state.lastDreamAt).getTime()) / 36e5;
  const turnsSinceLastDream =
    state.totalTurns - state.lastDreamTurnCount;
  const reasons = [];

  if (hoursSinceLastDream < config.dreamMinHours) {
    reasons.push(
      `Need ${Math.ceil(config.dreamMinHours - hoursSinceLastDream)} more hour(s).`
    );
  }

  if (turnsSinceLastDream < config.dreamMinTurns) {
    reasons.push(
      `Need ${config.dreamMinTurns - turnsSinceLastDream} more completed turns.`
    );
  }

  return {
    ready: reasons.length === 0,
    reasons
  };
}

export async function runDream(
  config,
  generateText,
  options = {}
) {
  await ensureMemoryScaffold(config);
  const state = await loadDreamState(config);
  const readiness = evaluateDreamReadiness(config, state);
  const { lockPath, indexPath, autoMemoryPath, sessionLogPath } =
    getMemoryPaths(config);

  if (!options.force && !readiness.ready) {
    return {
      ran: false,
      reason: readiness.reasons.join(" ")
    };
  }

  let lockHandle;
  try {
    lockHandle = await fs.open(lockPath, "wx");
  } catch {
    return {
      ran: false,
      reason: "Another dream run is already active."
    };
  }

  try {
    const existingIndex = await fs.readFile(indexPath, "utf8");
    const existingAutoMemory = await fs.readFile(autoMemoryPath, "utf8");
    const sessionLogRaw = await fs.readFile(sessionLogPath, "utf8");
    const recentRecords = sessionLogRaw
      .trim()
      .split("\n")
      .filter(Boolean)
      .slice(-20)
      .map((line) => safeJsonParse(line, null))
      .filter(Boolean);

    const prompt = [
      "Perform a memory consolidation dream for CODE-ME.",
      "Update the memory index and auto memory so future sessions orient faster.",
      "Convert relative dates to absolute ISO dates when needed.",
      "Remove stale or contradictory facts.",
      "Keep the memory index concise and under 200 lines.",
      "Return strict JSON with keys memoryIndex and autoMemory.",
      "",
      "Existing MEMORY.md:",
      existingIndex,
      "",
      "Existing AUTO_MEMORY.md:",
      existingAutoMemory,
      "",
      "Recent session records:",
      JSON.stringify(recentRecords, null, 2)
    ].join("\n");

    const rawResponse = await generateText(prompt);
    const jsonBlock = extractJsonBlock(rawResponse);

    if (!jsonBlock) {
      throw new Error("Dream response did not contain JSON.");
    }

    const parsed = JSON.parse(jsonBlock);
    const nextIndex = String(parsed.memoryIndex || "").trim();
    const nextAutoMemory = String(parsed.autoMemory || "").trim();

    if (!nextIndex || !nextAutoMemory) {
      throw new Error("Dream response omitted memoryIndex or autoMemory.");
    }

    await fs.writeFile(indexPath, `${nextIndex}\n`, "utf8");
    await fs.writeFile(autoMemoryPath, `${nextAutoMemory}\n`, "utf8");

    state.lastDreamAt = new Date().toISOString();
    state.lastDreamTurnCount = state.totalTurns;
    await saveDreamState(config, state);

    return {
      ran: true,
      indexPath,
      autoMemoryPath
    };
  } finally {
    await lockHandle.close();
    await fs.rm(lockPath, { force: true });
  }
}
