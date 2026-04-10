import fs from "node:fs/promises";
import path from "node:path";

function createSessionId() {
  return new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
}

export function createSession(options = {}) {
  const normalized = Array.isArray(options)
    ? { initialTools: options }
    : options;

  return {
    id: createSessionId(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    role: normalized.role || "main",
    parentSessionId: normalized.parentSessionId || "",
    parentTaskId: normalized.parentTaskId || "",
    permissionMode: normalized.permissionMode || "",
    approvals: Array.isArray(normalized.approvals)
      ? Array.from(new Set(normalized.approvals.map(String))).sort()
      : [],
    files: [],
    editorContext: null,
    transcript: [],
    trace: [],
    taskIds: [],
    lastAssistantMessage: "",
    availableTools: Array.from(
      new Set(normalized.initialTools || [])
    ).sort()
  };
}

export function setSessionFiles(session, filePaths) {
  session.files = Array.from(new Set(filePaths)).sort();
  session.updatedAt = new Date().toISOString();
}

export function setSessionEditorContext(session, editorContext) {
  session.editorContext = editorContext || null;
  session.updatedAt = new Date().toISOString();
}

export function clearSessionEditorContext(session) {
  session.editorContext = null;
  session.updatedAt = new Date().toISOString();
}

export function appendMessage(session, message) {
  session.transcript.push(message);
  session.updatedAt = new Date().toISOString();
}

export function exposeTools(session, toolNames) {
  session.availableTools = Array.from(
    new Set([...session.availableTools, ...toolNames])
  ).sort();
  session.updatedAt = new Date().toISOString();
}

export function addTaskToSession(session, taskId) {
  session.taskIds = Array.from(
    new Set([...session.taskIds, taskId])
  ).sort();
  session.updatedAt = new Date().toISOString();
}

export function setSessionPermissionMode(session, mode) {
  session.permissionMode = String(mode || "").trim();
  session.updatedAt = new Date().toISOString();
}

export function addSessionApproval(session, approval) {
  session.approvals = Array.from(
    new Set([...(session.approvals || []), String(approval)])
  ).sort();
  session.updatedAt = new Date().toISOString();
}

export function clearSessionApprovals(session) {
  session.approvals = [];
  session.updatedAt = new Date().toISOString();
}

export function clearTranscript(session) {
  session.transcript = [];
  session.lastAssistantMessage = "";
  session.updatedAt = new Date().toISOString();
}

export function recordTrace(session, type, payload) {
  session.trace.push({
    at: new Date().toISOString(),
    type,
    payload
  });
  session.updatedAt = new Date().toISOString();
}

export async function saveSession(sessionDir, session) {
  const sessionPath = path.join(sessionDir, `${session.id}.json`);
  await fs.writeFile(
    sessionPath,
    `${JSON.stringify(session, null, 2)}\n`,
    "utf8"
  );
  return sessionPath;
}

export async function saveTrace(traceDir, session) {
  const tracePath = path.join(traceDir, `${session.id}.json`);
  await fs.writeFile(
    tracePath,
    `${JSON.stringify(session.trace, null, 2)}\n`,
    "utf8"
  );
  return tracePath;
}
