# VS Code Integration

CODE-ME includes a VS Code extension for seamless editor-to-REPL context synchronization.

## Features

When you select code in VS Code:
- The selection is automatically synced to the CODE-ME REPL
- The REPL displays: `📝 filename.js:15-19`
- Selected code becomes context for your next query
- Works in real-time while REPL is running

## Setup

### 1. Install the Extension

The extension is located in `.vscode/extensions/codeme-sync/`

**Option A: Copy to VS Code Extensions Folder**
```bash
# macOS
cp -r .vscode/extensions/codeme-sync ~/.vscode/extensions/

# Linux
cp -r .vscode/extensions/codeme-sync ~/.vscode/extensions/

# Windows
xcopy .vscode\extensions\codeme-sync %USERPROFILE%\.vscode\extensions\codeme-sync\ /E /I
```

**Option B: Use from Workspace (Simpler)**

The extension will work automatically when you open this folder in VS Code since it's in `.vscode/extensions/`.

### 2. Reload VS Code

After installation:
1. Press `Cmd+Shift+P` (Mac) or `Ctrl+Shift+P` (Windows/Linux)
2. Type "Reload Window" and press Enter

### 3. Start Using

#### Keyboard Shortcuts

- **Cmd+Shift+C** (Mac) / **Ctrl+Shift+C** (Windows/Linux)
  - Sync current selection to CODE-ME REPL
  - If no text selected, syncs current cursor position

- **Cmd+Shift+X** (Mac) / **Ctrl+Shift+X** (Windows/Linux)
  - Clear current selection from CODE-ME REPL

#### Command Palette

1. Press `Cmd+Shift+P` / `Ctrl+Shift+P`
2. Type "CODE-ME"
3. Select:
   - **CODE-ME: Sync Selection to REPL**
   - **CODE-ME: Clear Selection**

## How It Works

1. **Start CODE-ME REPL**
   ```bash
   cd /Users/ashiks/Documents/CODE-ME
   codeme repl
   ```

2. **Open any file in VS Code**

3. **Select code** (or just position cursor)

4. **Press Cmd+Shift+C** (Mac) or **Ctrl+Shift+C** (Windows/Linux)

5. **See in REPL:**
   ```
   📝 src/cli.js:127-145
   ```

6. **Ask about it:**
   ```
   codeme> explain this code
   ```

The selected code is automatically included as context!

## Example Workflow

```javascript
// 1. Select this function in VS Code
function buildReplPrompt(session) {
  const label = formatEditorContextLabel(session.editorContext);
  return ui.replPrompt(label);
}

// 2. Press Cmd+Shift+C

// 3. In CODE-ME REPL, you'll see:
// 📝 src/cli.js:287-290

// 4. Ask questions:
codeme> what does this function do?
codeme> how can I improve this?
codeme> add error handling to this
```

## Configuration

The extension writes to `.codeme/editor-context.json`. The REPL watches this file and updates automatically.

You can customize the output path in:
- `.vscode/extensions/codeme-sync/extension.js` (line with `outputPath`)
- `codeme.config.json` (`editorContextPath` setting)

## Troubleshooting

**Extension not working?**
1. Check Output panel: View → Output → Select "CODE-ME Sync"
2. Verify script exists: `scripts/write-editor-context.js`
3. Verify REPL is running in the correct directory

**Selection not showing in REPL?**
1. Make sure REPL is running (`codeme repl`)
2. Check `.codeme/editor-context.json` was created
3. Try clearing and syncing again (Cmd+Shift+X, then Cmd+Shift+C)

**Status bar shows error?**
- Check Console: Help → Toggle Developer Tools → Console tab
- Verify Node.js is in PATH: `which node`

## Alternative: Manual Tasks (No Extension)

If you prefer not to use the extension, you can use VS Code tasks:

Press `Cmd+Shift+P` → "Run Task" → "CODE-ME: Sync Selection"

This uses the tasks defined in `.vscode/tasks.json`.

**Note:** Tasks have limited access to VS Code variables and cannot capture exact selection line numbers.
