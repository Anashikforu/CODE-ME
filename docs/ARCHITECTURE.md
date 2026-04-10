# CODE-ME Architecture

This document describes the current runtime architecture of `CODE-ME` as implemented today. It is a harness-first local coding assistant: the model is only one layer inside a larger loop that manages tools, permissions, memory, task orchestration, and persistence.

## Design Goals

- Run against local or self-hosted models.
- Keep the runtime deterministic enough to debug.
- Prefer patch-based editing over free-form rewrites.
- Make tool execution explicit, inspectable, and permission-gated.
- Persist useful state across turns and sessions without replaying the entire repository every time.
- Stay light enough to run on a MacBook Air M2 with 16 GB RAM.

## System Overview

```text
User / Terminal
    |
    v
src/cli.js
    |
    v
src/core/config.js -----------+
    |                         |
    v                         v
src/core/session.js      src/core/memory.js
    |                         |
    +-----------+-------------+
                |
                v
         src/core/agent.js
                |
     +----------+----------+
     |                     |
     v                     v
src/core/tools.js    src/providers/*
     |                     |
     v                     v
Local repo / shell    Ollama or OpenAI-compatible API
```

At runtime, the CLI creates a session, loads instruction and memory context, exposes an initial tool set, and enters a multi-step query loop. The model either returns a final answer or requests tool calls. Tool results are appended back into the transcript until the loop terminates or reaches the step limit.

## Main Modules

### Entry Layer

- `src/cli.js`
  - Parses commands like `doctor`, `ask`, `plan`, `tasks`, `wait`, `dream`, and `repl`.
  - Defaults bare `codeme` to REPL mode.
  - Creates sessions and task managers for user-facing flows.
  - Exposes REPL commands for file tracking, approvals, task control, and memory access.

### Configuration Layer

- `src/core/config.js`
  - Finds the project root from `codeme.config.json`, `.git`, or `package.json`.
  - Merges configuration from:
    1. environment variables
    2. `codeme.config.json`
    3. built-in performance profile presets
    4. internal defaults
  - Encodes the shipped MacBook Air M2 + `gemma4:e4b` tuning profile.
  - Stores model settings, tool limits, memory budgets, permission defaults, and artifact paths.

### Session And Trace Layer

- `src/core/session.js`
  - Creates in-memory session objects.
  - Tracks:
    - session identity and role
    - tracked files
    - transcript messages
    - exposed tools
    - approvals
    - linked task ids
    - trace events
  - Persists sessions into `.codeme/sessions/`.
  - Persists trace logs into `.codeme/traces/`.

### Agent Loop

- `src/core/agent.js`
  - Builds the prompt envelope around the user task.
  - Loads persistent instructions and durable memory.
  - Loads bounded file context for tracked files.
  - Runs the model/tool loop.
  - Applies transcript compaction when the history grows.
  - Batches concurrency-safe tool calls together.
  - Saves session state and traces after each tool cycle.
  - Records completed turns for later memory consolidation.

### Tool Layer

- `src/core/tools.js`
  - Defines the tool registry and tool schemas.
  - Separates tools by:
    - `kind`: read or write
    - `concurrencySafe`: whether parallel execution is allowed
    - `deferred`: whether the schema is hidden until discovered
  - Handles file reading, file listing, repository search, git inspection, command execution, patch application, task management, and memory writes.
  - Enforces non-shell command execution with `execFile`, not `sh -c`.

### Permission Layer

- `src/core/permissions.js`
  - Evaluates every write-capable tool call before execution.
  - Supports permission modes:
    - `read-only`
    - `ask`
    - `auto-safe`
    - `full`
  - Supports session-local approvals such as:
    - `write:*`
    - `tool:apply_patch`
    - `command:node --test`
  - Supports hook-based `allow`, `deny`, and `rewrite` actions before normal policy evaluation.

### Task Orchestration

- `src/core/tasks.js`
  - Persists worker tasks into `.codeme/tasks/`.
  - Tracks task lifecycle: `pending`, `running`, `completed`, `failed`.
  - Preserves task file scope, permission mode, and approvals.
  - Allows planner-mode sessions to decompose work and wait for worker results.

- `src/core/agent.js:createRuntimeTaskManager`
  - Runs worker tasks by creating narrow worker sessions.
  - Disables recursive task creation inside workers.
  - Uses shorter step budgets for workers.

### Memory Layer

- `src/core/memory.js`
  - Creates and maintains `.codeme/memory/`.
  - Reads durable memory with strict byte budgets.
  - Maintains the user style profile and reward log.
  - Appends turn summaries to `session-log.jsonl`.
  - Tracks dream readiness in `state.json`.
  - Runs the `dream` consolidation pass on demand.

### Provider Layer

- `src/providers/index.js`
  - Dispatches to the active model backend.

- `src/providers/ollama.js`
  - Talks to Ollama's native API.
  - Passes Ollama-native generation options such as `top_k` and `num_ctx`.

- `src/providers/openai-compatible.js`
  - Talks to `/v1/chat/completions` style backends.

- `src/providers/prompting.js`
  - Adds provider-specific prompt shaping for Gemma/Ollama.
  - Strips Gemma-style thinking output from assistant history when configured.

## Request Lifecycle

### 1. Bootstrap

When the user runs `codeme`, the CLI:

1. loads config
2. finds or creates the memory scaffold
3. creates a session
4. initializes the tool registry
5. enters REPL mode or runs the requested command

### 2. Context Assembly

Before the model call, the harness builds a prompt out of:

- project root
- working directory
- agent role: `main`, `planner`, or `worker`
- active permission mode
- tracked file list
- the user task
- persistent instructions from `CLAUDE.md` or `CODEME.md`
- durable user style profile inferred from previous interactions
- durable memory from `.codeme/memory/`
- bounded file excerpts for attached files

The file and memory context are aggressively budgeted so the system can run on lower-memory machines.

### 3. Model Call

The agent loop sends:

- compacted transcript messages
- exposed tool schemas
- system prompt from config
- provider-specific sampling settings

If the provider throws a context-pressure error, the loop retries with a more aggressively compacted transcript. If a fallback model is configured, the loop can retry on the fallback endpoint/model pair.

### 4. Tool Execution

If the model requests tools:

1. tool calls are resolved against the registry
2. each tool invocation is checked by the permission manager
3. safe read tools may run concurrently
4. write tools run serially
5. each result is appended to the transcript as a tool message
6. session and trace data are persisted

The loop then continues into the next model step.

### 5. Finalization

If the model returns a normal assistant response with no tool calls:

1. the assistant message is stored
2. optional patch auto-apply can run if enabled
3. the session and trace are saved
4. a compact turn record is appended to memory logs
5. the response is returned to the terminal

## Tool Architecture

The tool layer is deliberately structured for prompt efficiency and execution safety.

### Tool Categories

- Read tools
  - examples: file reads, tree listing, text search, git inspection, memory reads
- Write tools
  - examples: patch application, memory writes, command execution, task creation

### Tool Exposure

The registry exposes only a base set of tools initially. Deferred tools stay hidden until the model calls `tool_search`. This keeps the prompt smaller and closer to a stable prefix.

### Concurrency Model

Tools are executed in batches:

- concurrency-safe tools can be grouped together
- write or side-effecting tools execute one at a time
- batches alternate based on the order of tool calls returned by the model

This is a simple, explicit scheduler. It is not yet a detached executor or background daemon.

## Permission Architecture

Every tool execution passes through `createPermissionManager`.

### Policy Flow

```text
tool call
  -> build invocation summary
  -> match pre-execution hooks
  -> maybe rewrite arguments
  -> maybe deny or allow immediately
  -> evaluate permission mode
  -> execute or reject
```

### Invocation Summary

Permission checks operate on a normalized invocation object containing:

- tool name
- tool kind
- agent role
- active mode
- whether the tool writes
- command argv, if any
- target paths
- patch summary, if the tool is `apply_patch`

### Safe Write Definition

`auto-safe` allows only a conservative subset of writes:

- `write_memory`
- task control operations
- verification or command runs that match safe command prefixes
- `apply_patch` only when:
  - the patch has no deletes
  - the patch has no moves
  - the number of touched files is under `safePatchMaxFiles`

Anything outside those rules requires `ask` approvals or `full` mode.

### Hook System

Pre-execution hooks can match on:

- tool name
- tool kind
- agent role
- permission mode
- whether the action writes
- command prefix
- path substring
- patch delete/move behavior

Hooks can:

- `allow`
- `deny`
- `rewrite`

The rewrite path is useful for policy normalization such as replacing `npm test` with `node --test`.

## Planner / Worker Architecture

The system supports a persistent planner/worker pattern, but not true multi-process parallelism yet.

### Planner Sessions

Planner mode:

- exposes task tools immediately
- encourages the model to break work into smaller subtasks
- links created task ids back into the parent session

### Worker Tasks

Each worker task stores:

- goal
- status
- parent session and parent task linkage
- file scope
- permission mode
- approvals
- result summary
- full result text

When a worker runs, the harness creates a new `worker` session with narrower scope and fewer steps. Workers cannot spawn more tasks.

### Current Execution Model

`task_wait` drives task execution through the same Node process. Tasks are persisted and replayable, but they are not yet distributed across detached workers or a background daemon.

## Memory Architecture

Memory is split into four practical layers:

1. Instruction files
   - `CLAUDE.md`
   - `CODEME.md`
2. User style profile and reward log
   - `.codeme/memory/USER_PROFILE.json`
   - `.codeme/memory/rewards.jsonl`
3. Memory index
   - `.codeme/memory/MEMORY.md`
4. Auto memory
   - `.codeme/memory/AUTO_MEMORY.md`
5. Session log and dream state
   - `.codeme/memory/session-log.jsonl`
   - `.codeme/memory/state.json`

### Personality Mirroring

The system does not do live weight updates. Instead, it learns at the harness layer:

- each user prompt updates behavioral counters
- explicit preferences are stored by the user
- positive or negative feedback is appended to a reward log
- the consolidated profile is injected into future prompts

This is the correct local-first foundation for later offline RL or preference tuning.

### Turn Logging

After a completed turn, the harness writes a compact JSON record containing:

- session id
- timestamp
- prompt summary
- tracked files
- used tools
- final response summary

### Dream Consolidation

The dream subsystem is currently on-demand, not daemonized.

It uses:

- turn count gating
- minimum-hours gating
- a lock file to avoid overlap

The goal is to consolidate recent activity into durable notes without replaying full transcripts into every future turn.

## Persistence Layout

```text
.codeme/
  sessions/
    <session-id>.json
  traces/
    <session-id>.json
  tasks/
    <task-id>.json
  memory/
    MEMORY.md
    AUTO_MEMORY.md
    USER_PROFILE.json
    rewards.jsonl
    session-log.jsonl
    state.json
    dream.lock
```

These artifacts are intentionally plain text or JSON so they are easy to inspect and debug by hand.

## Performance Model

The shipped runtime is tuned for constrained local hardware.

### Current Optimization Strategy

- use a small exposed tool set plus deferred discovery
- cap context budgets for files and memory
- keep transcript compaction simple and deterministic
- keep write execution serial
- use lower tool concurrency on memory-limited machines
- strip Gemma-style thinking output from history

### MacBook Air M2 Profile

The preset `macbook-air-m2-16gb-gemma4-e4b` favors:

- `gemma4:e4b`
- `contextWindow: 8192`
- `maxConcurrentTools: 2`
- reduced file and memory replay budgets
- shorter worker step limits

If the machine swaps or throttles, the intended fallback is `gemma4:e2b`.

## Trust Boundaries

The main safety boundaries in the current code are:

- project-relative path resolution only
- non-shell command execution
- command prefix allowlists
- separate safe command prefixes for `auto-safe`
- permission modes and session-local approvals
- patch analysis before safe write approval
- trace logging for permission decisions and tool activity

This is a pragmatic local harness, not a hard security sandbox. The current model is meant to reduce accidental damage and make behavior auditable.

## Current Limitations

- No streaming terminal UI yet.
- No detached background worker or daemon process.
- No automatic verification/retry loop after edits yet.
- No live filesystem watcher.
- No embeddings or semantic retrieval layer.
- No online model-weight RL. The current system learns through profile updates and reward logging, and keeps the data needed for later offline tuning.

## Planned Near-Term Evolution

The next architectural step should be a verification loop:

1. detect code-changing actions
2. run configured verification automatically
3. feed failures back into the agent
4. retry within a bounded budget

After that, the largest remaining runtime gap is a richer terminal UI and detached task execution.
