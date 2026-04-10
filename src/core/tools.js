import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { applyPatchText } from "./patch.js";
import {
  appendAutoMemory,
  ensureMemoryScaffold,
  readPersistentMemory
} from "./memory.js";
import {
  readTextFileRange,
  renderTree,
  resolveProjectPath,
  toProjectRelativePath,
  walkProject
} from "./fs.js";
import { fetchUrlAsText } from "./web.js";

const execFileAsync = promisify(execFile);

function truncate(text, limit = 2000) {
  if (!text) {
    return "";
  }

  if (text.length <= limit) {
    return text;
  }

  return `${text.slice(0, limit - 3)}...`;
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

function serializeResult(result) {
  if (typeof result === "string") {
    return result;
  }

  return JSON.stringify(result, null, 2);
}

function normalizeArgv(argv) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new Error("argv must be a non-empty array of strings.");
  }

  return argv.map((value) => String(value));
}

function isAllowedCommand(argv, allowedPrefixes) {
  return allowedPrefixes.some((prefix) => {
    const prefixParts = prefix.split(/\s+/).filter(Boolean);
    if (prefixParts.length > argv.length) {
      return false;
    }

    return prefixParts.every((part, index) => part === argv[index]);
  });
}

async function runCommand(argv, options = {}) {
  const timeout = options.timeout ?? 20000;
  const maxBuffer = options.maxBuffer ?? 1024 * 1024;

  try {
    const { stdout, stderr } = await execFileAsync(argv[0], argv.slice(1), {
      cwd: options.cwd,
      timeout,
      maxBuffer
    });

    return {
      ok: true,
      exitCode: 0,
      stdout,
      stderr
    };
  } catch (error) {
    return {
      ok: false,
      exitCode: Number(error.code || 1),
      stdout: error.stdout || "",
      stderr: error.stderr || error.message
    };
  }
}

function buildToolDefinition(input) {
  return {
    ...input,
    parameters: input.parameters || {
      type: "object",
      properties: {},
      additionalProperties: false
    }
  };
}

async function renderProjectSubtree(projectRoot, subPath, options = {}) {
  const absolutePath = resolveProjectPath(projectRoot, subPath);
  const stat = await fs.stat(absolutePath);

  if (stat.isFile()) {
    return toProjectRelativePath(projectRoot, absolutePath);
  }

  const relativeRoot = toProjectRelativePath(projectRoot, absolutePath);
  const tree = await walkProject(absolutePath, {
    maxDepth: options.maxDepth,
    maxEntries: options.maxEntries
  });
  const prefixedTree = tree.map((entry) => {
    const nextPath =
      relativeRoot === "."
        ? entry.path
        : path.join(relativeRoot, entry.path);
    return { ...entry, path: nextPath };
  });

  return renderTree(prefixedTree);
}

async function fallbackSearch(projectRoot, query, subPath, maxResults) {
  const absolutePath = resolveProjectPath(projectRoot, subPath);
  const stat = await fs.stat(absolutePath);
  const results = [];

  if (stat.isFile()) {
    const content = await fs.readFile(absolutePath, "utf8");
    const lines = content.replaceAll("\r\n", "\n").split("\n");
    lines.forEach((line, index) => {
      if (results.length >= maxResults) {
        return;
      }
      if (line.includes(query)) {
        results.push(
          `${toProjectRelativePath(projectRoot, absolutePath)}:${index + 1}:${line}`
        );
      }
    });

    return results;
  }

  const entries = await walkProject(absolutePath, {
    maxDepth: 8,
    maxEntries: 400
  });

  for (const entry of entries) {
    if (results.length >= maxResults || entry.type !== "file") {
      continue;
    }

    const entryPath = path.join(absolutePath, entry.path);
    const content = await fs.readFile(entryPath, "utf8");
    const lines = content.replaceAll("\r\n", "\n").split("\n");

    lines.forEach((line, index) => {
      if (results.length >= maxResults) {
        return;
      }
      if (line.includes(query)) {
        results.push(
          `${toProjectRelativePath(projectRoot, entryPath)}:${index + 1}:${line}`
        );
      }
    });
  }

  return results;
}

export function createToolRegistry(config, options = {}) {
  const taskManager = options.taskManager || null;
  const permissionManager = options.permissionManager || null;
  const enableTaskTools =
    options.enableTaskTools !== false && !!taskManager;
  const toolDefinitions = [
    buildToolDefinition({
      name: "apply_patch",
      description: "Apply an apply_patch style diff to files inside the project root.",
      kind: "write",
      concurrencySafe: false,
      deferred: false,
      parameters: {
        type: "object",
        properties: {
          patch: {
            type: "string",
            description: "Patch text using *** Begin Patch / *** End Patch format."
          }
        },
        required: ["patch"],
        additionalProperties: false
      },
      async handler(args) {
        const parsed = tryParseArguments(args);
        const changedFiles = await applyPatchText(
          config.projectRoot,
          parsed.patch
        );
        return {
          applied: true,
          changedFiles
        };
      }
    }),
    buildToolDefinition({
      name: "list_files",
      description: "List files under a project path with depth and entry limits.",
      kind: "read",
      concurrencySafe: true,
      deferred: false,
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Project-relative directory or file path.",
            default: "."
          },
          depth: {
            type: "integer",
            minimum: 0,
            maximum: 8,
            default: 4
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 400,
            default: 200
          }
        },
        additionalProperties: false
      },
      async handler(args) {
        const parsed = tryParseArguments(args);
        return renderProjectSubtree(config.projectRoot, parsed.path || ".", {
          maxDepth: parsed.depth ?? 4,
          maxEntries: parsed.limit ?? 200
        });
      }
    }),
    buildToolDefinition({
      name: "read_file",
      description: "Read a file from the project with optional line ranges.",
      kind: "read",
      concurrencySafe: true,
      deferred: false,
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Project-relative file path."
          },
          startLine: {
            type: "integer",
            minimum: 1,
            default: 1
          },
          endLine: {
            type: "integer",
            minimum: 1,
            default: 200
          }
        },
        required: ["path"],
        additionalProperties: false
      },
      async handler(args) {
        const parsed = tryParseArguments(args);
        const absolutePath = resolveProjectPath(
          config.projectRoot,
          parsed.path
        );
        const range = await readTextFileRange(
          absolutePath,
          parsed.startLine,
          parsed.endLine
        );

        return [
          `Path: ${toProjectRelativePath(config.projectRoot, absolutePath)}`,
          `Lines: ${range.startLine}-${range.endLine}`,
          "```text",
          range.content,
          range.truncated ? "\n[truncated]" : "",
          "```"
        ].join("\n");
      }
    }),
    buildToolDefinition({
      name: "repo_map",
      description: "Render a concise tree view of the repository or a subdirectory.",
      kind: "read",
      concurrencySafe: true,
      deferred: false,
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            default: "."
          },
          depth: {
            type: "integer",
            minimum: 0,
            maximum: 8,
            default: 3
          }
        },
        additionalProperties: false
      },
      async handler(args) {
        const parsed = tryParseArguments(args);
        return renderProjectSubtree(config.projectRoot, parsed.path || ".", {
          maxDepth: parsed.depth ?? 3,
          maxEntries: 250
        });
      }
    }),
    buildToolDefinition({
      name: "search_text",
      description: "Search repository text using ripgrep when available.",
      kind: "read",
      concurrencySafe: true,
      deferred: false,
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Text or regex pattern to search for."
          },
          path: {
            type: "string",
            default: "."
          },
          maxResults: {
            type: "integer",
            minimum: 1,
            maximum: 200,
            default: 50
          }
        },
        required: ["query"],
        additionalProperties: false
      },
      async handler(args) {
        const parsed = tryParseArguments(args);
        const targetPath = resolveProjectPath(
          config.projectRoot,
          parsed.path || "."
        );
        const relativeTarget = toProjectRelativePath(
          config.projectRoot,
          targetPath
        );

        try {
          const argv = [
            "rg",
            "-n",
            "--hidden",
            "--glob",
            "!.git",
            "--glob",
            "!node_modules",
            parsed.query
          ];

          if (relativeTarget !== ".") {
            argv.push(relativeTarget);
          } else {
            argv.push(".");
          }

          const result = await runCommand(argv, {
            cwd: config.projectRoot,
            timeout: config.commandTimeoutMs
          });

          if (!result.ok && result.exitCode !== 1) {
            throw new Error(result.stderr || "ripgrep failed");
          }

          const lines = `${result.stdout}${result.stderr}`
            .trim()
            .split("\n")
            .filter(Boolean)
            .slice(0, parsed.maxResults ?? 50);

          return lines.length > 0
            ? lines.join("\n")
            : "No matches found.";
        } catch {
          const fallback = await fallbackSearch(
            config.projectRoot,
            parsed.query,
            parsed.path || ".",
            parsed.maxResults ?? 50
          );

          return fallback.length > 0
            ? fallback.join("\n")
            : "No matches found.";
        }
      }
    }),
    buildToolDefinition({
      name: "tool_search",
      description: "Discover deferred tools by capability so only needed schemas enter the prompt.",
      kind: "read",
      concurrencySafe: true,
      deferred: false,
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Capability or task the tool should help with."
          }
        },
        required: ["query"],
        additionalProperties: false
      },
      async handler(args, context) {
        const parsed = tryParseArguments(args);
        const query = String(parsed.query || "").toLowerCase();
        const queryParts = query.split(/\s+/).filter(Boolean);
        const matches = deferredTools
          .map((tool) => {
            const haystack = `${tool.name} ${tool.description}`.toLowerCase();
            const score = queryParts.reduce((sum, part) => {
              return sum + (haystack.includes(part) ? 1 : 0);
            }, 0);
            return { tool, score };
          })
          .filter((entry) => entry.score > 0)
          .sort((left, right) => {
            return right.score - left.score || left.tool.name.localeCompare(right.tool.name);
          })
          .slice(0, 5);

        const names = matches.map((entry) => entry.tool.name);
        context.exposeTools(names);

        return {
          discovered: matches.map((entry) => ({
            name: entry.tool.name,
            description: entry.tool.description,
            parameters: entry.tool.parameters
          }))
        };
      }
    }),
    buildToolDefinition({
      name: "git_diff",
      description: "Show git diff output for the repository or a specific path.",
      kind: "read",
      concurrencySafe: true,
      deferred: true,
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            default: ""
          },
          staged: {
            type: "boolean",
            default: false
          }
        },
        additionalProperties: false
      },
      async handler(args) {
        const parsed = tryParseArguments(args);
        const argv = ["git", "diff"];
        if (parsed.staged) {
          argv.push("--staged");
        }

        if (parsed.path) {
          argv.push("--", toProjectRelativePath(config.projectRoot, parsed.path, config.projectRoot));
        }

        const result = await runCommand(argv, {
          cwd: config.projectRoot,
          timeout: config.commandTimeoutMs
        });

        return truncate(`${result.stdout}${result.stderr}`.trim(), 12000) || "No diff output.";
      }
    }),
    buildToolDefinition({
      name: "git_status",
      description: "Inspect git status for the current repository.",
      kind: "read",
      concurrencySafe: true,
      deferred: true,
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      async handler() {
        const result = await runCommand(
          ["git", "status", "--short", "--branch"],
          {
            cwd: config.projectRoot,
            timeout: config.commandTimeoutMs
          }
        );

        return truncate(`${result.stdout}${result.stderr}`.trim(), 8000) || "No git status output.";
      }
    }),
    buildToolDefinition({
      name: "read_memory",
      description: "Read persistent project memory files and instruction context.",
      kind: "read",
      concurrencySafe: true,
      deferred: true,
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      async handler() {
        return readPersistentMemory(config);
      }
    }),
    buildToolDefinition({
      name: "run_command",
      description: "Run an allowed local command without a shell. Use for tests, lint, or safe inspection commands.",
      kind: "write",
      concurrencySafe: false,
      deferred: true,
      parameters: {
        type: "object",
        properties: {
          argv: {
            type: "array",
            items: { type: "string" },
            description: "Command and arguments as an array."
          },
          cwd: {
            type: "string",
            default: "."
          },
          timeoutMs: {
            type: "integer",
            minimum: 1000,
            maximum: 120000,
            default: 20000
          }
        },
        required: ["argv"],
        additionalProperties: false
      },
      async handler(args) {
        const parsed = tryParseArguments(args);
        const argv = normalizeArgv(parsed.argv);

        if (!isAllowedCommand(argv, config.allowedCommandPrefixes)) {
          throw new Error(
            `Command prefix is not allowed: ${argv.join(" ")}`
          );
        }

        const cwd = resolveProjectPath(
          config.projectRoot,
          parsed.cwd || "."
        );
        const result = await runCommand(argv, {
          cwd,
          timeout: parsed.timeoutMs ?? config.commandTimeoutMs
        });

        return {
          ok: result.ok,
          exitCode: result.exitCode,
          stdout: truncate(result.stdout, config.maxCommandOutputChars),
          stderr: truncate(result.stderr, config.maxCommandOutputChars)
        };
      }
    }),
    buildToolDefinition({
      name: "run_verification",
      description: "Run the configured verification command for the repository.",
      kind: "write",
      concurrencySafe: false,
      deferred: true,
      parameters: {
        type: "object",
        properties: {
          argv: {
            type: "array",
            items: { type: "string" },
            description: "Optional explicit verification command."
          }
        },
        additionalProperties: false
      },
      async handler(args) {
        const parsed = tryParseArguments(args);
        const argv = Array.isArray(parsed.argv) && parsed.argv.length > 0
          ? normalizeArgv(parsed.argv)
          : config.verifyCommand.split(/\s+/).filter(Boolean);

        if (argv.length === 0) {
          return {
            ran: false,
            reason: "No verification command is configured."
          };
        }

        if (!isAllowedCommand(argv, config.allowedCommandPrefixes)) {
          throw new Error(
            `Verification command prefix is not allowed: ${argv.join(" ")}`
          );
        }

        const result = await runCommand(argv, {
          cwd: config.projectRoot,
          timeout: config.commandTimeoutMs
        });

        return {
          ran: true,
          ok: result.ok,
          exitCode: result.exitCode,
          stdout: truncate(result.stdout, config.maxCommandOutputChars),
          stderr: truncate(result.stderr, config.maxCommandOutputChars)
        };
      }
    }),
    buildToolDefinition({
      name: "write_memory",
      description: "Persist a durable note into auto memory for future sessions.",
      kind: "write",
      concurrencySafe: false,
      deferred: true,
      parameters: {
        type: "object",
        properties: {
          note: {
            type: "string",
            description: "Durable project memory worth carrying into future sessions."
          }
        },
        required: ["note"],
        additionalProperties: false
      },
      async handler(args) {
        const parsed = tryParseArguments(args);
        await ensureMemoryScaffold(config);
        await appendAutoMemory(config, parsed.note, "agent");
        return {
          saved: true,
          note: truncate(parsed.note, 400)
        };
      }
    }),
    buildToolDefinition({
      name: "web_fetch",
      description: "Fetch and read content from a URL. Returns web page content as text.",
      kind: "read",
      concurrencySafe: true,
      deferred: true,
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "The URL to fetch content from."
          },
          prompt: {
            type: "string",
            description: "Optional prompt describing what information to extract from the page.",
            default: "Summarize the main content"
          }
        },
        required: ["url"],
        additionalProperties: false
      },
      async handler(args) {
        const parsed = tryParseArguments(args);
        const content = await fetchUrlAsText(parsed.url);
        return `URL: ${parsed.url}\n\nContent:\n${truncate(content, 8000)}`;
      }
    }),
    ...(enableTaskTools
      ? [
          buildToolDefinition({
            name: "task_create",
            description: "Create a worker task for an independent subproblem.",
            kind: "write",
            concurrencySafe: false,
            deferred: true,
            parameters: {
              type: "object",
              properties: {
                goal: {
                  type: "string",
                  description: "Concrete worker subtask to execute."
                },
                files: {
                  type: "array",
                  items: { type: "string" },
                  description: "Optional project-relative files relevant to the task."
                },
                maxSteps: {
                  type: "integer",
                  minimum: 1,
                  maximum: 20
                }
              },
              required: ["goal"],
              additionalProperties: false
            },
            async handler(args, context) {
              const parsed = tryParseArguments(args);
              const files = Array.isArray(parsed.files)
                ? parsed.files.map((filePath) => {
                    return toProjectRelativePath(
                      config.projectRoot,
                      filePath,
                      config.projectRoot
                    );
                  })
                : [];
              const task = await taskManager.createTask({
                goal: parsed.goal,
                files,
                maxSteps: parsed.maxSteps,
                requestedBy: "agent",
                parentSessionId: context.session.id,
                parentTaskId: context.session.parentTaskId || "",
                permissionMode:
                  context.session.permissionMode ||
                  config.permissionMode,
                approvals: context.session.approvals || []
              });
              context.addTask(task.id);
              return {
                id: task.id,
                status: task.status,
                goal: task.goal,
                files: task.files,
                maxSteps: task.maxSteps
              };
            }
          }),
          buildToolDefinition({
            name: "task_list",
            description: "List queued or completed worker tasks.",
            kind: "read",
            concurrencySafe: true,
            deferred: true,
            parameters: {
              type: "object",
              properties: {
                status: {
                  type: "string",
                  enum: ["pending", "running", "completed", "failed"]
                },
                scope: {
                  type: "string",
                  enum: ["session", "all"],
                  default: "session"
                }
              },
              additionalProperties: false
            },
            async handler(args, context) {
              const parsed = tryParseArguments(args);
              const tasks = await taskManager.getTasks({
                status: parsed.status,
                parentSessionId:
                  parsed.scope === "all" ? "" : context.session.id
              });
              return {
                tasks: tasks.map((task) => ({
                  id: task.id,
                  status: task.status,
                  goal: task.goal,
                  summary: task.summary,
                  files: task.files,
                  workerSessionId: task.workerSessionId
                }))
              };
            }
          }),
          buildToolDefinition({
            name: "task_wait",
            description: "Run and wait for worker tasks, then return concise summaries.",
            kind: "write",
            concurrencySafe: false,
            deferred: true,
            parameters: {
              type: "object",
              properties: {
                ids: {
                  type: "array",
                  items: { type: "string" }
                },
                scope: {
                  type: "string",
                  enum: ["session", "all"],
                  default: "session"
                }
              },
              additionalProperties: false
            },
            async handler(args, context) {
              const parsed = tryParseArguments(args);
              const ids =
                Array.isArray(parsed.ids) && parsed.ids.length > 0
                  ? parsed.ids
                  : parsed.scope === "all"
                    ? []
                    : context.session.taskIds;
              const tasks = await taskManager.waitForTasks(ids);
              return {
                tasks: tasks.map((task) => ({
                  id: task.id,
                  status: task.status,
                  goal: task.goal,
                  summary: task.summary,
                  workerSessionId: task.workerSessionId
                }))
              };
            }
          }),
          buildToolDefinition({
            name: "task_result",
            description: "Fetch the full stored result for a worker task.",
            kind: "read",
            concurrencySafe: true,
            deferred: true,
            parameters: {
              type: "object",
              properties: {
                id: {
                  type: "string",
                  description: "Task identifier."
                }
              },
              required: ["id"],
              additionalProperties: false
            },
            async handler(args) {
              const parsed = tryParseArguments(args);
              return taskManager.getTaskResult(parsed.id);
            }
          })
        ]
      : [])
  ];

  const allTools = toolDefinitions.sort((left, right) => {
    return left.name.localeCompare(right.name);
  });
  const deferredTools = allTools.filter((tool) => tool.deferred);
  const byName = new Map(allTools.map((tool) => [tool.name, tool]));

  return {
    taskManager,
    permissionManager,
    getBaseToolNames() {
      return allTools
        .filter((tool) => !tool.deferred)
        .map((tool) => tool.name);
    },
    getPlannerToolNames() {
      return allTools
        .filter((tool) => tool.name.startsWith("task_"))
        .map((tool) => tool.name);
    },
    getDeferredToolNames() {
      return deferredTools.map((tool) => tool.name);
    },
    getTool(name) {
      return byName.get(name) || null;
    },
    getExposedTools(toolNames) {
      return toolNames
        .map((name) => byName.get(name))
        .filter(Boolean)
        .sort((left, right) => left.name.localeCompare(right.name));
    },
    toOpenAITools(toolNames) {
      return this.getExposedTools(toolNames).map((tool) => ({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters
        }
      }));
    },
    async executeToolCall(toolCall, context) {
      const tool = byName.get(toolCall.name);
      if (!tool) {
        throw new Error(`Unknown tool: ${toolCall.name}`);
      }

      const permission = permissionManager
        ? permissionManager.evaluate(tool, toolCall.arguments)
        : {
            allowed: true,
            invocation: {
              mode: config.permissionMode || "",
              arguments: tryParseArguments(toolCall.arguments)
            },
            hooks: [],
            source: "none"
          };

      if (!permission.allowed) {
        const error = new Error(permission.reason);
        error.permission = permission;
        throw error;
      }

      const result = await tool.handler(
        permission.invocation.arguments,
        context
      );
      return {
        name: tool.name,
        kind: tool.kind,
        concurrencySafe: tool.concurrencySafe,
        content: serializeResult(result),
        permission: {
          mode: permission.invocation.mode,
          hooks: permission.hooks,
          source: permission.source || "unknown",
          rewritten: JSON.stringify(permission.invocation.arguments) !==
            JSON.stringify(tryParseArguments(toolCall.arguments))
        }
      };
    }
  };
}
