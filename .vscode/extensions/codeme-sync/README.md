# CODE-ME Selection Sync Extension

Automatically syncs your VS Code selection to the CODE-ME REPL for contextual AI assistance.

## First Time Setup

When you first use the sync command, you'll see a permission dialog:

> **CODE-ME wants to sync your editor selection to the REPL. This will write to .codeme/editor-context.json in your workspace.**
>
> [Allow] [Deny]

Click **Allow** to enable the feature. This permission is remembered, so you won't be asked again.

## Usage

1. Select code in VS Code
2. Press **Cmd+Shift+C** (Mac) or **Ctrl+Shift+C** (Windows/Linux)
3. See the selection appear in your CODE-ME REPL terminal
4. Ask questions about the selected code

## Commands

- `CODE-ME: Sync Selection to REPL` - Send selection to CODE-ME
- `CODE-ME: Clear Selection` - Clear current selection
- `CODE-ME: Grant Sync Permission` - Enable sync feature
- `CODE-ME: Revoke Sync Permission` - Disable sync feature

## Privacy

The extension only writes to `.codeme/editor-context.json` in your workspace folder. No data is sent to external servers.

## Installation

This extension is automatically available when you open the CODE-ME workspace in VS Code.

For full documentation, see: [docs/VSCODE.md](../../../docs/VSCODE.md)
