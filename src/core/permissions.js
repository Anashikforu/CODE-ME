import { analyzePatchText } from "./patch.js";
import {
  addSessionApproval,
  clearSessionApprovals,
  setSessionPermissionMode
} from "./session.js";

export const PERMISSION_MODES = [
  "read-only",
  "ask",
  "auto-safe",
  "full"
];

function normalizeMode(mode, fallback = "auto-safe") {
  const value = String(mode || "").trim().toLowerCase();
  if (PERMISSION_MODES.includes(value)) {
    return value;
  }
  return fallback;
}

function tryParseArguments(input) {
  if (!input || typeof input === "object") {
    return input || {};
  }

  try {
    return JSON.parse(input);
  } catch {
    return {};
  }
}

function normalizeStringArray(values) {
  if (!Array.isArray(values)) {
    return [];
  }

  return values.map((value) => String(value)).filter(Boolean);
}

function hasCommandPrefix(argv, prefix) {
  const prefixParts = Array.isArray(prefix)
    ? prefix.map(String)
    : String(prefix || "").split(/\s+/).filter(Boolean);

  if (prefixParts.length === 0 || prefixParts.length > argv.length) {
    return false;
  }

  return prefixParts.every((part, index) => argv[index] === part);
}

function matchesValue(expected, actual) {
  if (expected === undefined) {
    return true;
  }

  if (Array.isArray(expected)) {
    return expected.map(String).includes(String(actual));
  }

  return String(expected) === String(actual);
}

function matchesPathContains(expected, targetPaths) {
  if (expected === undefined) {
    return true;
  }

  const needles = Array.isArray(expected) ? expected : [expected];
  return needles.some((needle) => {
    const normalizedNeedle = String(needle);
    return targetPaths.some((targetPath) => {
      return String(targetPath).includes(normalizedNeedle);
    });
  });
}

function matchesHook(hook, invocation) {
  const match = hook.match || {};

  if (!matchesValue(match.tool, invocation.toolName)) {
    return false;
  }

  if (!matchesValue(match.kind, invocation.kind)) {
    return false;
  }

  if (!matchesValue(match.role, invocation.role)) {
    return false;
  }

  if (!matchesValue(match.mode, invocation.mode)) {
    return false;
  }

  if (match.writes !== undefined && Boolean(match.writes) !== Boolean(invocation.writes)) {
    return false;
  }

  if (
    match.commandPrefix !== undefined &&
    !hasCommandPrefix(invocation.argv, match.commandPrefix)
  ) {
    return false;
  }

  if (
    match.pathContains !== undefined &&
    !matchesPathContains(match.pathContains, invocation.targetPaths)
  ) {
    return false;
  }

  if (
    match.hasDelete !== undefined &&
    Boolean(match.hasDelete) !== Boolean(invocation.patchSummary?.counts?.deletes)
  ) {
    return false;
  }

  if (
    match.hasMove !== undefined &&
    Boolean(match.hasMove) !== Boolean(invocation.patchSummary?.counts?.moves)
  ) {
    return false;
  }

  return true;
}

function applyRewrite(argumentsObject, rewrite) {
  const nextArguments = {
    ...argumentsObject
  };

  for (const [key, value] of Object.entries(rewrite || {})) {
    nextArguments[key] = value;
  }

  return nextArguments;
}

function normalizeCommandArgv(toolName, parsedArguments, config) {
  if (toolName === "run_command") {
    return normalizeStringArray(parsedArguments.argv);
  }

  if (toolName === "run_verification") {
    const explicitArgv = normalizeStringArray(parsedArguments.argv);
    if (explicitArgv.length > 0) {
      return explicitArgv;
    }

    return String(config.verifyCommand || "")
      .split(/\s+/)
      .filter(Boolean);
  }

  return [];
}

function collectTargetPaths(toolName, parsedArguments, patchSummary) {
  if (patchSummary) {
    return patchSummary.filePaths;
  }

  const targetPaths = [];

  if (parsedArguments.path) {
    targetPaths.push(String(parsedArguments.path));
  }

  if (Array.isArray(parsedArguments.files)) {
    parsedArguments.files.forEach((filePath) => {
      targetPaths.push(String(filePath));
    });
  }

  return Array.from(new Set(targetPaths.filter(Boolean))).sort();
}

function buildInvocation(config, session, tool, rawArguments) {
  const parsedArguments = tryParseArguments(rawArguments);
  const patchSummary =
    tool.name === "apply_patch" && typeof parsedArguments.patch === "string"
      ? analyzePatchText(parsedArguments.patch)
      : null;
  const argv = normalizeCommandArgv(tool.name, parsedArguments, config);
  const targetPaths = collectTargetPaths(tool.name, parsedArguments, patchSummary);
  const mode = normalizeMode(
    session.permissionMode,
    normalizeMode(config.permissionMode, "auto-safe")
  );

  return {
    toolName: tool.name,
    kind: tool.kind,
    role: session.role || "main",
    mode,
    writes: tool.kind === "write",
    arguments: parsedArguments,
    argv,
    patchSummary,
    targetPaths
  };
}

function isSafeCommand(argv, config) {
  if (!Array.isArray(argv) || argv.length === 0) {
    return false;
  }

  return (config.safeCommandPrefixes || []).some((prefix) => {
    return hasCommandPrefix(argv, prefix);
  });
}

function isSafeWrite(invocation, config) {
  if (invocation.toolName === "write_memory") {
    return true;
  }

  if (invocation.toolName === "task_create") {
    return true;
  }

  if (invocation.toolName === "task_wait") {
    return true;
  }

  if (invocation.toolName === "run_command") {
    return isSafeCommand(invocation.argv, config);
  }

  if (invocation.toolName === "run_verification") {
    return isSafeCommand(invocation.argv, config);
  }

  if (invocation.toolName === "apply_patch") {
    if (!invocation.patchSummary) {
      return false;
    }

    const counts = invocation.patchSummary.counts;
    if (counts.deletes > 0 || counts.moves > 0) {
      return false;
    }

    return invocation.patchSummary.filePaths.length <=
      Number(config.safePatchMaxFiles || 12);
  }

  return false;
}

function hasApproval(session, invocation) {
  const approvals = Array.isArray(session.approvals)
    ? session.approvals
    : [];

  if (approvals.includes("write:*")) {
    return true;
  }

  if (approvals.includes(`tool:${invocation.toolName}`)) {
    return true;
  }

  if (invocation.argv.length > 0) {
    return approvals.some((approval) => {
      if (!approval.startsWith("command:")) {
        return false;
      }

      const prefix = approval.slice("command:".length);
      return hasCommandPrefix(invocation.argv, prefix);
    });
  }

  return false;
}

function approvalMessage(invocation) {
  if (invocation.argv.length > 0) {
    return [
      `Permission mode 'ask' requires approval for ${invocation.toolName}.`,
      `Use /approve command ${invocation.argv.join(" ")} or /approve tool ${invocation.toolName}.`
    ].join(" ");
  }

  return [
    `Permission mode 'ask' requires approval for ${invocation.toolName}.`,
    `Use /approve tool ${invocation.toolName} or /approve write.`
  ].join(" ");
}

function applyHooks(config, invocation) {
  const hooks = Array.isArray(config.preExecutionHooks)
    ? config.preExecutionHooks
    : [];
  const applied = [];
  let currentInvocation = invocation;

  for (const hook of hooks) {
    if (!matchesHook(hook, currentInvocation)) {
      continue;
    }

    const name = hook.name || "unnamed-hook";
    const action = hook.action || "deny";

    if (action === "rewrite") {
      currentInvocation = {
        ...currentInvocation,
        arguments: applyRewrite(currentInvocation.arguments, hook.rewrite)
      };
      currentInvocation = buildInvocation(
        config,
        {
          permissionMode: currentInvocation.mode,
          role: currentInvocation.role
        },
        {
          name: currentInvocation.toolName,
          kind: currentInvocation.kind
        },
        currentInvocation.arguments
      );
      applied.push({
        name,
        action,
        reason: hook.reason || ""
      });
      continue;
    }

    if (action === "allow") {
      applied.push({
        name,
        action,
        reason: hook.reason || ""
      });
      return {
        decision: "allow",
        invocation: currentInvocation,
        applied
      };
    }

    applied.push({
      name,
      action: "deny",
      reason: hook.reason || `Blocked by pre-execution hook '${name}'.`
    });
    return {
      decision: "deny",
      invocation: currentInvocation,
      applied,
      reason: hook.reason || `Blocked by pre-execution hook '${name}'.`
    };
  }

  return {
    decision: "continue",
    invocation: currentInvocation,
    applied
  };
}

export function createPermissionManager(config, session) {
  function getMode() {
    return normalizeMode(
      session.permissionMode,
      normalizeMode(config.permissionMode, "auto-safe")
    );
  }

  function setMode(mode) {
    const normalizedMode = normalizeMode(mode, getMode());
    setSessionPermissionMode(session, normalizedMode);
    return normalizedMode;
  }

  function addApproval(spec) {
    addSessionApproval(session, spec);
    return Array.from(session.approvals || []);
  }

  function clearApprovals() {
    clearSessionApprovals(session);
    return [];
  }

  function listApprovals() {
    return Array.from(session.approvals || []);
  }

  function evaluate(tool, rawArguments) {
    let invocation = buildInvocation(config, session, tool, rawArguments);
    const hookResult = applyHooks(config, invocation);
    invocation = hookResult.invocation;

    if (hookResult.decision === "deny") {
      return {
        allowed: false,
        reason: hookResult.reason,
        invocation,
        hooks: hookResult.applied
      };
    }

    if (hookResult.decision === "allow") {
      return {
        allowed: true,
        invocation,
        hooks: hookResult.applied,
        source: "hook"
      };
    }

    if (!invocation.writes) {
      return {
        allowed: true,
        invocation,
        hooks: hookResult.applied,
        source: "read"
      };
    }

    const mode = invocation.mode;

    if (mode === "read-only") {
      return {
        allowed: false,
        reason: `Permission mode '${mode}' blocks write tool ${tool.name}.`,
        invocation,
        hooks: hookResult.applied
      };
    }

    if (mode === "ask") {
      if (hasApproval(session, invocation)) {
        return {
          allowed: true,
          invocation,
          hooks: hookResult.applied,
          source: "approval"
        };
      }

      return {
        allowed: false,
        reason: approvalMessage(invocation),
        invocation,
        hooks: hookResult.applied
      };
    }

    if (mode === "auto-safe") {
      if (isSafeWrite(invocation, config)) {
        return {
          allowed: true,
          invocation,
          hooks: hookResult.applied,
          source: "auto-safe"
        };
      }

      return {
        allowed: false,
        reason: `Permission mode '${mode}' blocks ${tool.name} because it is not classified as safe. Switch to /mode full or use /mode ask with approval.`,
        invocation,
        hooks: hookResult.applied
      };
    }

    return {
      allowed: true,
      invocation,
      hooks: hookResult.applied,
      source: "full"
    };
  }

  return {
    getMode,
    setMode,
    addApproval,
    clearApprovals,
    listApprovals,
    evaluate
  };
}
