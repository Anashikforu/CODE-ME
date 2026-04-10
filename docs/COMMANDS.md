# CODE-ME Command Reference

This document lists every user-facing `CODE-ME` command and explains the intended use case for each one.

## Command Modes

`CODE-ME` has two user-facing command surfaces:

- CLI commands you run directly from the shell, such as `codeme doctor`
- REPL commands you run inside the interactive session after starting `codeme`

## Quick Behavior Summary

```bash
codeme
```

Starts the interactive REPL.

```bash
codeme <text...>
```

Treats the text as a one-shot `ask` prompt. This is the shortcut path for quick requests.

Example:

```bash
codeme explain src/core/agent.js
```

## CLI Commands

### `codeme`

Starts the REPL.

Use this when:
- you want an ongoing coding session
- you want to attach files, approve tools, inspect memory, or give feedback
- you want synced editor context from VS Code or Rider to persist across turns
- you want Rider selection changes to appear automatically in the prompt through the Rider bridge plugin
- you want behavior closer to `codex` or other interactive coding CLIs

Example:

```bash
codeme
```

### `codeme help`

Prints the available CLI and REPL commands.

Use this when:
- you need a quick syntax reminder
- you want to verify the installed CLI surface

Example:

```bash
codeme help
```

### `codeme doctor`

Prints the active configuration and checks whether the configured model backend is reachable.

Use this when:
- you just changed `codeme.config.json`
- you want to confirm the provider, endpoint, model, budgets, and permission mode
- you want to debug Ollama or OpenAI-compatible connectivity

Example:

```bash
codeme doctor
```

### `codeme ask "<prompt>" --file <path> --file <path> --steps <n>`

Runs a one-shot agent request.

Arguments:
- `"<prompt>"`: required task prompt
- `--file <path>`: optional tracked file to include in prompt context, repeatable
- `--steps <n>`: optional max agent steps for this request only

Use this when:
- you want one answer without entering REPL mode
- you want to explain or modify a small set of files
- you want to test the harness on a bounded task
- your UI includes inline file references such as `lines 35-39 @src/app.js`

Examples:

```bash
codeme ask "Explain src/cli.js" --file src/cli.js
codeme ask "Refactor the config loader" --file src/core/config.js --steps 8
codeme ask "lines 35-39 @src/core/config.js explain this fallback"
```

### `codeme <freeform prompt>`

Shortcut for a one-shot request without explicitly writing `ask`.

Use this when:
- you want the fastest shell workflow for simple questions
- you do not need flags beyond the prompt itself

Examples:

```bash
codeme summarize this repo
codeme review src/core/tools.js
```

### `codeme plan "<goal>" --file <path> --file <path> --steps <n>`

Runs the harness in planner mode.

Arguments:
- `"<goal>"`: required planning goal
- `--file <path>`: optional tracked file list
- `--steps <n>`: optional max planner steps

Use this when:
- the work is multi-step or large enough to decompose
- you want the model to create worker tasks
- you want to inspect how the harness breaks down a change before or during execution

Examples:

```bash
codeme plan "Break this feature into worker tasks"
codeme plan "Plan the refactor of src/core/agent.js" --file src/core/agent.js
```

### `codeme tasks`

Lists tasks associated with the current task store.

Use this when:
- you want to see worker task status
- you want to check whether planner-created tasks are pending, running, completed, or failed

Example:

```bash
codeme tasks
```

### `codeme tasks all`

Lists all tasks across the task store, not just the current session scope used by REPL helpers.

Use this when:
- you want a global task view
- you are debugging task persistence across sessions

Example:

```bash
codeme tasks all
```

### `codeme wait [task-id ...]`

Runs pending tasks and waits for them to complete.

Arguments:
- optional task ids

Behavior:
- with task ids: waits only for those tasks
- with no ids: waits for all pending or running tasks in the task store

Use this when:
- you want queued worker tasks to execute now
- you want to block until task results exist

Examples:

```bash
codeme wait
codeme wait task-2026-04-07-abc123
```

### `codeme profile`

Prints the current learned user-style profile.

Use this when:
- you want to inspect how the harness currently models your preferences
- you want to verify that feedback and explicit preferences were captured

Example:

```bash
codeme profile
```

### `codeme repl`

Explicitly starts REPL mode.

Use this when:
- you prefer being explicit in scripts or aliases
- you want to avoid relying on the default no-argument behavior

Example:

```bash
codeme repl
```

### `codeme dream`

Runs the memory consolidation pass if the dream gates are satisfied.

Use this when:
- enough work has accumulated and you want to refresh durable memory
- you want the assistant to consolidate logs and memory files into cleaner state

Example:

```bash
codeme dream
```

### `codeme dream --force`

Forces a dream run even if the time/turn gates are not yet satisfied.

Use this when:
- you are testing the dream subsystem
- you want to consolidate memory immediately after a burst of work

Example:

```bash
codeme dream --force
```

## REPL Commands

Start REPL with:

```bash
codeme
```

Then use the commands below at the `codeme>` prompt.

### `/help`

Prints the built-in help text.

Use this when:
- you need a syntax reminder mid-session

### `/add <file ...>`

Adds one or more files to the tracked file set for future turns.

Use this when:
- the next prompt should include specific files in context
- you want to keep a small working set attached across multiple turns

Example:

```text
/add src/core/agent.js src/core/tools.js
```

### `/drop <file ...>`

Removes one or more files from the tracked file set.

Use this when:
- old file context is no longer relevant
- you want to free prompt budget

Example:

```text
/drop src/core/tools.js
```

### `/files`

Prints the currently tracked files.

Use this when:
- you want to confirm what is attached before asking the next question

### `/editor`

Prints the currently attached editor context.

Use this when:
- you want to confirm which active editor file and selection will be sent to the model
- you are debugging VS Code or Rider editor-context sync

### `/editor sync [path]`

Reloads editor context from the configured `editorContextPath` or from an explicit JSON file path.

Use this when:
- your editor wrote a new selection handoff file and you want to refresh it immediately
- you are testing editor integrations without restarting REPL

### `/editor clear`

Clears the currently attached editor context.

Use this when:
- the synced selection is stale
- you want the next request to rely only on tracked files and your prompt text

### `/tools`

Shows currently exposed tools and deferred tools.

Use this when:
- you want to inspect the harness surface available to the model
- you are debugging tool discovery or deferred exposure

### `/mode [read-only|ask|auto-safe|full]`

Without an argument, prints the current permission mode.

With an argument, sets the permission mode for the current session.

Use this when:
- you want stricter or looser write behavior
- you want to force review before edits

Common modes:
- `read-only`: inspection only
- `ask`: write actions require approval
- `auto-safe`: reads plus conservative safe writes
- `full`: all allowed tools, subject to command allowlists and hooks

Examples:

```text
/mode
/mode ask
/mode read-only
```

### `/approve write`

Approves all write tools for the current session.

Use this when:
- you trust the current session and do not want repeated write approvals

### `/approve tool <tool-name>`

Approves a single tool for the current session.

Use this when:
- you want narrow approval instead of global write access

Example:

```text
/approve tool apply_patch
```

### `/approve command <argv ...>`

Approves a specific command prefix for the current session.

Use this when:
- the assistant needs to run a command that is blocked in `ask` mode
- you want to approve a specific verification or inspection command

Example:

```text
/approve command node --test
```

### `/approvals`

Prints the current session approvals.

Use this when:
- you want to audit what has already been allowed

### `/profile`

Prints the learned user-style profile.

Use this when:
- you want to inspect how the harness currently models your personality and workflow

### `/profile add <note ...>`

Adds an explicit preference to the durable user profile.

Use this when:
- you want to teach the assistant a stable behavior directly
- you do not want to rely only on inferred behavior

Examples:

```text
/profile add Keep answers concise and direct.
/profile add Use step-by-step plans for larger changes.
```

### `/feedback up [note ...]`

Records positive feedback about the last assistant response.

Behavior:
- requires a previous assistant response in the current REPL session
- optional note is stored in the reward log and can influence the learned profile

Use this when:
- the assistant responded in a style you want repeated
- you want to build reward data for later offline tuning

Example:

```text
/feedback up good structure
```

### `/feedback down [note ...]`

Records negative feedback about the last assistant response.

Behavior:
- requires a previous assistant response in the current REPL session
- optional note is stored as a disliked pattern

Use this when:
- the assistant was too verbose, too vague, or used the wrong workflow

Example:

```text
/feedback down too verbose
```

### `/plan <goal>`

Runs planner mode from inside the REPL.

Use this when:
- you are already in an interactive session and want a decomposition step
- you want the planner to create and manage tasks using the current session context

Example:

```text
/plan break this refactor into worker tasks
```

### `/tasks [all]`

Lists task status.

Behavior:
- no argument: shows tasks linked to the current session
- `all`: shows all tasks in the task store

Use this when:
- you want to monitor planner-created work

Examples:

```text
/tasks
/tasks all
```

### `/wait [task-id ...]`

Runs and waits for worker tasks.

Behavior:
- no arguments: waits for tasks linked to the current session
- `all`: waits for all pending/running tasks
- specific ids: waits for only those tasks

Use this when:
- you want to materialize worker outputs before continuing

Examples:

```text
/wait
/wait all
/wait task-2026-04-07-abc123
```

### `/memory`

Prints the persistent instruction and memory context currently available to the harness.

Use this when:
- you want to inspect what durable memory is being injected into prompts
- you want to debug why the assistant is behaving a certain way

### `/dream [force]`

Runs the dream memory consolidation pass from inside REPL.

Behavior:
- `/dream`: respects readiness gates
- `/dream force`: forces a dream run

Use this when:
- you want to consolidate memory without leaving the session

Examples:

```text
/dream
/dream force
```

### `/apply`

Extracts an `apply_patch` block from the last assistant response and applies it to the repo.

Use this when:
- the assistant returned a patch and you want to apply it manually
- `autoApply` is disabled and you want review before applying changes

Important:
- this only works if the last assistant response actually contains a valid patch block

### `/clear`

Clears the current session transcript.

Use this when:
- the conversation has drifted
- you want a fresh reasoning context without starting a brand-new process

Important:
- this clears conversation history, not durable memory

### `/quit`

Exits the REPL.

Use this when:
- you are done with the interactive session

### `/exit`

Alias for `/quit`.

## Common Workflows

### Validate The Local Backend

Use:

```bash
codeme doctor
```

Best for:
- first-time setup
- endpoint/model debugging

### Quick One-Shot Question

Use:

```bash
codeme ask "Explain src/core/agent.js" --file src/core/agent.js
```

Best for:
- explanation
- review
- a bounded change request

### Terminal-First Interactive Work

Use:

```bash
codeme
```

Then:

```text
/add src/core/agent.js
/mode ask
Refactor the retry flow.
```

Best for:
- iterative coding
- approvals
- memory and feedback loops

### Planner / Worker Flow

Use:

```text
/plan break the feature into tasks
/tasks
/wait
```

Best for:
- larger features
- refactors with separable subtasks

### Teach The Assistant Your Style

Use:

```text
/profile add Keep answers concise, direct, and step by step.
/feedback up good structure
/feedback down too verbose
```

Best for:
- personality shaping
- building reward data for later training

### Consolidate Durable Memory

Use:

```bash
codeme dream --force
```

Best for:
- memory cleanup after a long session
- testing dream behavior

## Notes

- Command execution still obeys permission mode, allowlists, and hooks.
- `/feedback` requires a prior assistant response in the current REPL session.
- `/apply` requires the last assistant response to contain a valid `apply_patch` block.
- `codeme <freeform prompt>` is a shortcut for a one-shot request, not REPL mode.
