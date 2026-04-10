# CODE-ME

`CODE-ME` is a clean-room local coding assistant CLI built around the harness patterns that matter in production: a multi-step query loop, planner/worker orchestration, permission-gated tool execution, persistent memory, trace logging, and a sleep-time memory consolidation pass.

For the runtime design, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
For the full command reference, see [docs/COMMANDS.md](docs/COMMANDS.md).

## Implemented Harness Features

- Autonomous agent loop with configurable step limits.
- Structured tool calling for file reads, repo mapping, grep/search, git inspection, patch application, memory access, and allowed command execution.
- Deferred tool discovery through `tool_search` so less-used tools can stay out of the prompt until needed.
- Planner/worker task orchestration with persistent task records in `.codeme/tasks/`.
- Permission modes: `read-only`, `ask`, `auto-safe`, and `full`.
- Pre-execution hooks that can deny or rewrite tool calls before they execute.
- Transcript compaction and retry logic when the model runs into context pressure.
- Session persistence in `.codeme/sessions/` and trace logs in `.codeme/traces/`.
- Persistent memory in `.codeme/memory/` with `MEMORY.md`, `AUTO_MEMORY.md`, turn logging, and `dream` consolidation.
- User-style profiling in `.codeme/memory/USER_PROFILE.json` plus reward logging in `.codeme/memory/rewards.jsonl`.
- Manual instruction files via root-level `CLAUDE.md` or `CODEME.md`.

## Quick Start

```bash
cd /Users/ashiks/Documents/CODE-ME
node src/cli.js doctor
node src/cli.js repl
```

You can also use the executable entrypoint:

```bash
chmod +x src/cli.js
./src/cli.js repl
```

## Configuration

Edit `codeme.config.json`:

```json
{
  "performanceProfile": "macbook-air-m2-16gb-gemma4-e4b",
  "provider": "ollama",
  "endpoint": "http://127.0.0.1:11434",
  "model": "gemma4:e4b",
  "temperature": 0.7,
  "topP": 0.95,
  "topK": 64,
  "contextWindow": 8192,
  "thinkingMode": "off",
  "stripThinkingOutput": true,
  "maxTokens": 1024,
  "maxSteps": 6,
  "compactThreshold": 10,
  "maxConcurrentTools": 2,
  "commandTimeoutMs": 15000,
  "maxCommandOutputChars": 6000,
  "contextMaxFileBytes": 12288,
  "contextMaxFiles": 4,
  "contextMaxTotalBytes": 32768,
  "memoryMaxBytesPerFile": 8192,
  "memoryMaxTotalBytes": 16384,
  "sessionDir": ".codeme/sessions",
  "taskDir": ".codeme/tasks",
  "traceDir": ".codeme/traces",
  "memoryDir": ".codeme/memory",
  "editorContextPath": ".codeme/editor-context.json",
  "permissionMode": "auto-safe",
  "verifyCommand": "node --test",
  "autoApply": false,
  "autoVerify": true,
  "dreamMinHours": 24,
  "dreamMinTurns": 5,
  "workerMaxSteps": 3,
  "safePatchMaxFiles": 8
}
```

### M2/Gemma4 Profile

The shipped config is tuned for a MacBook Air M2 with 16 GB RAM and `gemma4:e4b` through Ollama:

- `gemma4:e4b` is the default target model.
- `contextWindow` is capped at `8192` to reduce RAM pressure.
- Tool concurrency is reduced to `2`.
- File and memory context budgets are capped so the harness does not replay large blobs into every turn.
- Thinking output is stripped from assistant history to avoid wasting context on Gemma-style thought tags.

If the Air throttles or the model feels too slow, downgrade the model in `codeme.config.json` to `gemma4:e2b`.

### Local Model Backends

Use `provider: "openai-compatible"` for local servers that expose `/v1/chat/completions`.

Example:

```json
{
  "provider": "openai-compatible",
  "endpoint": "http://127.0.0.1:11434/v1",
  "model": "gemma-local"
}
```

If you want Ollama's native API instead:

```json
{
  "provider": "ollama",
  "endpoint": "http://127.0.0.1:11434",
  "model": "gemma4:e4b"
}
```

## Commands

```bash
node src/cli.js help
node src/cli.js doctor
node src/cli.js ask "Explain src/cli.js" --file src/cli.js --steps 6
node src/cli.js plan "Break this bugfix into worker tasks"
node src/cli.js profile
node src/cli.js tasks
node src/cli.js wait
node src/cli.js repl
node src/cli.js dream
```

## Bundle And Install

Create an installable CLI tarball from the repo:

```bash
npm run bundle
```

Install that tarball globally on the same machine:

```bash
npm install -g ./code-me-0.1.0.tgz
```

The npm bundle now also includes the Rider bridge source under `rider-plugin/` so the editor integration can be built from the same package.

## REPL Commands

- `/help`
- `/add <file ...>`
- `/drop <file ...>`
- `/files`
- `/tools`
- `/mode [read-only|ask|auto-safe|full]`
- `/approve write`
- `/approve tool <tool-name>`
- `/approve command <argv ...>`
- `/approvals`
- `/profile`
- `/profile add <note ...>`
- `/feedback up [note ...]`
- `/feedback down [note ...]`
- `/plan <goal>`
- `/tasks [all]`
- `/wait [task-id ...]`
- `/editor [sync [path]|clear]`
- `/memory`
- `/dream [force]`
- `/apply`
- `/clear`
- `/quit`

## Editor Context

`CODE-ME` can now ingest the active editor file, caret, and selection from VS Code or Rider through a small JSON handoff file. Set `editorContextPath` in `codeme.config.json` and point your editor integration at the included helper:

```bash
node scripts/write-editor-context.js \
  --out .codeme/editor-context.json \
  --editor vscode \
  --file /absolute/path/to/file.js \
  --cursor-line 12 \
  --cursor-column 4 \
  --selection-start-line 10 \
  --selection-end-line 18 \
  --selected-text "selected source here"
```

At runtime:

- `codeme`, `codeme ask`, and `codeme plan` auto-load that file before prompting.
- the active editor file is attached to prompt context automatically
- REPL watches that file live and prints updates such as `src/app.js:35-39` when the selection changes
- `/editor` shows the current synced context
- `/editor sync` reloads the file on demand
- `/editor clear` drops the current editor context

VS Code can supply `${file}`, `${lineNumber}`, `${columnNumber}`, and `${selectedText}` through task variables.

For automatic live sync in Rider, build and install the included Rider plugin project in [`rider-plugin/`](rider-plugin). Setup instructions are in [docs/RIDER.md](docs/RIDER.md).

If your UI already sends file references inline with the prompt, `CODE-ME` also understands:

```text
lines 35-39 @src/app.js fix this logic
line 12 @src/core/config.js explain this fallback
```

Those references are resolved into explicit line-range context before the model sees the task text.

## Planner And Tasks

`CODE-ME` now supports a planner/worker flow:

- `plan` runs the agent in planner mode and exposes task tools immediately.
- `task_create`, `task_list`, `task_wait`, and `task_result` are available to the model.
- Worker tasks are stored as JSON in `.codeme/tasks/`.
- `wait` runs queued tasks through the same harness using worker sessions with narrower scope.

## Permission Pipeline

Phase 3 adds a policy layer in front of tool execution.

- `read-only`: blocks every write tool.
- `ask`: blocks write tools until you approve them in the current REPL session.
- `auto-safe`: allows reads and a conservative subset of write operations.
- `full`: allows all configured tools, still subject to command allowlists and hooks.

Approvals are session-local:

- `/approve write`
- `/approve tool apply_patch`
- `/approve command node --test`

## Pre-Execution Hooks

Hooks are configured in `codeme.config.json` under `preExecutionHooks`. They run before the default permission policy and can:

- `deny` a tool call
- `allow` a tool call
- `rewrite` the arguments before execution

Example:

```json
{
  "name": "rewrite-test-command",
  "match": {
    "tool": "run_command",
    "commandPrefix": ["npm", "test"]
  },
  "action": "rewrite",
  "rewrite": {
    "argv": ["node", "--test"]
  }
}
```

## Memory Layout

`CODE-ME` creates:

- `.codeme/memory/MEMORY.md`
- `.codeme/memory/AUTO_MEMORY.md`
- `.codeme/memory/USER_PROFILE.json`
- `.codeme/memory/rewards.jsonl`
- `.codeme/memory/session-log.jsonl`
- `.codeme/memory/state.json`
- `.codeme/tasks/*.json`

You can also add root-level `CLAUDE.md` or `CODEME.md` files for static instructions that should load into every agent turn.

## Continuous Learning

`CODE-ME` does not fine-tune model weights online. On this hardware, the practical version of continuous learning is harness-level adaptation:

- behavior observation updates the durable user style profile on each prompt
- `/profile add ...` stores explicit preferences
- `/feedback up ...` and `/feedback down ...` append reward signals and update the profile
- the profile is injected back into future prompts through persistent memory

This gives you imitation of user style plus a clean reward dataset for later offline SFT/DPO/GRPO work.

## Safety Model

- Paths are restricted to the project root.
- `run_command` executes without a shell.
- Commands are allowed only if they match configured prefixes.
- Safe-vs-full command policy is separated through `safeCommandPrefixes`.
- `apply_patch` is the preferred write path for code edits.
- Permission decisions and hook rewrites are recorded in traces.
- Tool outputs and loop activity are recorded in session traces.

## Current Gaps

- No streaming UI yet.
- No detached background dream worker yet; `dream` runs on demand.
- Task execution is persisted and staged, but not truly daemonized or parallelized in a separate process yet.
- No RL training pipeline yet; the current code now logs the traces you would need to build one.

## Verification

```bash
node --test
node src/cli.js help
node src/cli.js doctor
```

`doctor` will fail until a local model server is actually running at the configured endpoint.
