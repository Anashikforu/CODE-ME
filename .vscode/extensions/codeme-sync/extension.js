const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

function activate(context) {
  console.log('CODE-ME sync extension activated');

  // Check if user has granted permission
  async function checkPermission() {
    const permissionGranted = context.globalState.get('codeme.permissionGranted', false);

    if (permissionGranted) {
      return true;
    }

    // First time - ask for permission
    const answer = await vscode.window.showInformationMessage(
      'CODE-ME wants to sync your editor selection to the REPL. This will write to .codeme/editor-context.json in your workspace.',
      { modal: true },
      'Allow',
      'Deny'
    );

    if (answer === 'Allow') {
      await context.globalState.update('codeme.permissionGranted', true);
      vscode.window.showInformationMessage('✓ CODE-ME sync enabled. Use Cmd+Shift+C to sync selections.');
      return true;
    } else {
      vscode.window.showWarningMessage('CODE-ME sync permission denied. You can enable it later from the command palette.');
      return false;
    }
  }

  // Command to grant permission manually
  let grantPermissionCommand = vscode.commands.registerCommand('codeme.grantPermission', async () => {
    await context.globalState.update('codeme.permissionGranted', true);
    vscode.window.showInformationMessage('✓ CODE-ME sync permission granted');
  });

  // Command to revoke permission
  let revokePermissionCommand = vscode.commands.registerCommand('codeme.revokePermission', async () => {
    await context.globalState.update('codeme.permissionGranted', false);
    vscode.window.showInformationMessage('CODE-ME sync permission revoked');
  });

  // Command to sync selection
  let syncCommand = vscode.commands.registerCommand('codeme.syncSelection', async () => {
    // Check permission first
    const hasPermission = await checkPermission();
    if (!hasPermission) {
      return;
    }

    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showWarningMessage('No active editor');
      return;
    }

    const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
    if (!workspaceFolder) {
      vscode.window.showWarningMessage('No workspace folder open');
      return;
    }

    const document = editor.document;
    const selection = editor.selection;
    const selectedText = document.getText(selection);

    // Create the context object
    const payload = {
      editor: 'vscode',
      file: document.uri.fsPath,
      cursorLine: selection.active.line + 1,
      cursorColumn: selection.active.character + 1,
      selectionStartLine: !selection.isEmpty ? selection.start.line + 1 : undefined,
      selectionStartColumn: !selection.isEmpty ? selection.start.character + 1 : undefined,
      selectionEndLine: !selection.isEmpty ? selection.end.line + 1 : undefined,
      selectionEndColumn: !selection.isEmpty ? selection.end.character + 1 : undefined,
      selectedText: !selection.isEmpty ? selectedText : ''
    };

    // Write to .codeme/editor-context.json in workspace
    const outputPath = path.join(workspaceFolder.uri.fsPath, '.codeme', 'editor-context.json');
    const outputDir = path.dirname(outputPath);

    try {
      // Create directory if it doesn't exist
      if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
      }

      // Write the context file
      fs.writeFileSync(outputPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');

      const fileName = path.basename(document.uri.fsPath);
      if (!selection.isEmpty) {
        const startLine = selection.start.line + 1;
        const endLine = selection.end.line + 1;
        vscode.window.setStatusBarMessage(
          `✓ Synced ${fileName}:${startLine}-${endLine} to CODE-ME`,
          3000
        );
      } else {
        vscode.window.setStatusBarMessage(
          `✓ Synced ${fileName} to CODE-ME`,
          3000
        );
      }
    } catch (error) {
      console.error('CODE-ME sync error:', error);
      vscode.window.showErrorMessage(`CODE-ME sync failed: ${error.message}`);
    }
  });

  // Command to clear selection
  let clearCommand = vscode.commands.registerCommand('codeme.clearSelection', async () => {
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
    if (!workspaceFolder) {
      return;
    }

    const outputPath = path.join(workspaceFolder.uri.fsPath, '.codeme', 'editor-context.json');

    try {
      if (fs.existsSync(outputPath)) {
        fs.unlinkSync(outputPath);
        vscode.window.setStatusBarMessage('✓ Cleared CODE-ME selection', 3000);
      }
    } catch (error) {
      console.error('Clear error:', error);
    }
  });

  context.subscriptions.push(syncCommand);
  context.subscriptions.push(clearCommand);
  context.subscriptions.push(grantPermissionCommand);
  context.subscriptions.push(revokePermissionCommand);
}

function deactivate() {}

module.exports = {
  activate,
  deactivate
};
