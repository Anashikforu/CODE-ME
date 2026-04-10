import fs from "node:fs/promises";
import path from "node:path";

function createTaskId() {
  const timestamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
  const suffix = Math.random().toString(36).slice(2, 8);
  return `task-${timestamp}-${suffix}`;
}

function truncate(text, limit = 240) {
  const normalized = String(text || "").replaceAll(/\s+/g, " ").trim();
  if (normalized.length <= limit) {
    return normalized;
  }
  return `${normalized.slice(0, limit - 3)}...`;
}

function normalizeTaskFiles(files) {
  if (!Array.isArray(files)) {
    return [];
  }

  return Array.from(
    new Set(files.map((value) => String(value)).filter(Boolean))
  ).sort();
}

function normalizeApprovals(approvals) {
  if (!Array.isArray(approvals)) {
    return [];
  }

  return Array.from(
    new Set(approvals.map((value) => String(value)).filter(Boolean))
  ).sort();
}

function buildTaskPath(taskDir, taskId) {
  return path.join(taskDir, `${taskId}.json`);
}

function createTaskRecord(input = {}) {
  const timestamp = new Date().toISOString();

  return {
    id: createTaskId(),
    goal: String(input.goal || "").trim(),
    status: "pending",
    createdAt: timestamp,
    updatedAt: timestamp,
    startedAt: null,
    completedAt: null,
    requestedBy: input.requestedBy || "user",
    role: input.role || "worker",
    parentSessionId: input.parentSessionId || "",
    parentTaskId: input.parentTaskId || "",
    permissionMode: input.permissionMode || "",
    approvals: normalizeApprovals(input.approvals),
    workerSessionId: "",
    files: normalizeTaskFiles(input.files),
    maxSteps: Number(input.maxSteps || 0) || input.defaultMaxSteps || 6,
    attempts: 0,
    summary: "",
    result: "",
    error: ""
  };
}

async function saveTask(taskDir, task) {
  task.updatedAt = new Date().toISOString();
  const taskPath = buildTaskPath(taskDir, task.id);
  await fs.mkdir(taskDir, { recursive: true });
  await fs.writeFile(taskPath, `${JSON.stringify(task, null, 2)}\n`, "utf8");
  return task;
}

async function loadTask(taskDir, taskId) {
  const taskPath = buildTaskPath(taskDir, taskId);
  const raw = await fs.readFile(taskPath, "utf8");
  return JSON.parse(raw);
}

async function listTasks(taskDir) {
  await fs.mkdir(taskDir, { recursive: true });
  const entries = await fs.readdir(taskDir, { withFileTypes: true });
  const tasks = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) {
      continue;
    }

    const raw = await fs.readFile(path.join(taskDir, entry.name), "utf8");
    tasks.push(JSON.parse(raw));
  }

  return tasks.sort((left, right) => {
    return left.createdAt.localeCompare(right.createdAt);
  });
}

function formatTaskLine(task) {
  const summary = task.summary || task.error || task.goal;
  return `${task.id} | ${task.status} | ${truncate(summary, 100)}`;
}

export function createTaskManager(config, options = {}) {
  const taskDir = config.taskDir || path.join(config.projectRoot, ".codeme/tasks");
  const defaultMaxSteps =
    Number(config.workerMaxSteps || 0) ||
    Math.max(4, Math.ceil(config.maxSteps / 2));

  async function createTask(input = {}) {
    const task = createTaskRecord({
      ...input,
      defaultMaxSteps
    });

    if (!task.goal) {
      throw new Error("Task goal is required.");
    }

    await saveTask(taskDir, task);
    return task;
  }

  async function getTask(taskId) {
    return loadTask(taskDir, taskId);
  }

  async function getTasks(filters = {}) {
    const tasks = await listTasks(taskDir);
    return tasks.filter((task) => {
      if (filters.status && task.status !== filters.status) {
        return false;
      }

      if (
        filters.parentSessionId &&
        task.parentSessionId !== filters.parentSessionId
      ) {
        return false;
      }

      if (filters.ids && filters.ids.length > 0 && !filters.ids.includes(task.id)) {
        return false;
      }

      return true;
    });
  }

  async function runTask(taskId) {
    const task = await getTask(taskId);

    if (task.status === "completed") {
      return task;
    }

    if (task.status === "running") {
      return task;
    }

    if (typeof options.runWorkerTask !== "function") {
      throw new Error("Task manager requires a runWorkerTask callback.");
    }

    task.status = "running";
    task.startedAt = new Date().toISOString();
    task.attempts += 1;
    await saveTask(taskDir, task);

    try {
      const result = await options.runWorkerTask(task);
      task.status = "completed";
      task.completedAt = new Date().toISOString();
      task.workerSessionId = result.sessionId || "";
      task.summary = truncate(result.text || result.summary || "", 240);
      task.result = String(result.text || "");
      task.error = "";
      await saveTask(taskDir, task);
      return task;
    } catch (error) {
      task.status = "failed";
      task.completedAt = new Date().toISOString();
      task.error = String(error.message || error);
      task.summary = truncate(task.error, 240);
      await saveTask(taskDir, task);
      return task;
    }
  }

  async function waitForTasks(taskIds = []) {
    const targets = taskIds.length > 0
      ? await getTasks({ ids: taskIds })
      : (await getTasks()).filter((task) => {
          return task.status === "pending" || task.status === "running";
        });

    const completed = [];
    for (const task of targets) {
      completed.push(await runTask(task.id));
    }
    return completed;
  }

  async function getTaskResult(taskId) {
    const task = await getTask(taskId);
    return {
      id: task.id,
      status: task.status,
      goal: task.goal,
      summary: task.summary,
      result: task.result,
      error: task.error,
      workerSessionId: task.workerSessionId,
      permissionMode: task.permissionMode,
      approvals: task.approvals,
      files: task.files
    };
  }

  return {
    taskDir,
    createTask,
    getTask,
    getTasks,
    runTask,
    waitForTasks,
    getTaskResult,
    formatTasks(tasks) {
      if (!Array.isArray(tasks) || tasks.length === 0) {
        return "No tasks found.";
      }

      return tasks.map(formatTaskLine).join("\n");
    }
  };
}
