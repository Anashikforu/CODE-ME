# Publishing CODE-ME Extension to VS Code Marketplace

## Prerequisites

1. **Create a Publisher Account**
   - Go to: https://marketplace.visualstudio.com/manage
   - Sign in with Microsoft/GitHub account
   - Create a new publisher with ID: `Ash` (or your preferred name)

2. **Install vsce (VS Code Extension Manager)**
   ```bash
   npm install -g @vscode/vsce
   ```

## Publishing Steps

### 1. Update Version (if needed)
Edit `package.json` and bump the version:
```json
{
  "version": "0.1.1"
}
```

### 2. Package the Extension
```bash
cd .vscode/extensions/codeme-sync
vsce package
```

This creates `codeme-sync-0.1.0.vsix`

### 3. Test the Package Locally
```bash
code --install-extension codeme-sync-0.1.0.vsix
```

### 4. Publish to Marketplace

**Option A: Via Command Line**
```bash
vsce publish
```

You'll be asked for a Personal Access Token (PAT):
1. Go to: https://dev.azure.com/
2. User Settings → Personal Access Tokens → New Token
3. Name: `VS Code Extensions`
4. Organization: All accessible organizations
5. Scopes: **Marketplace → Manage**
6. Copy the token and paste when prompted

**Option B: Manual Upload**
1. Go to: https://marketplace.visualstudio.com/manage/publishers/Ash
2. Click "+ New extension"
3. Upload the `.vsix` file
4. Fill in details and publish

## Current Extension Info

- **Name:** codeme-sync
- **Display Name:** CODE-ME by Ash
- **Publisher:** Ash
- **Version:** 0.1.0
- **Description:** AI-powered coding assistant with editor selection sync - by Ash

## Logo

The extension includes:
- `icon.svg` - Source vector logo (purple gradient with code brackets)
- `icon.png` - 128x128 PNG (required for marketplace)
- Design: Code brackets `< >` with lightning bolt, purple gradient background

## Repository

Update the repository URL in `package.json` to your actual GitHub repo:
```json
{
  "repository": {
    "type": "git",
    "url": "https://github.com/YOUR_USERNAME/codeme"
  }
}
```

## Keywords for Discovery

The extension is tagged with:
- ai
- coding-assistant
- llm
- local-ai
- code-completion

## Support

Add these optional fields to `package.json`:
```json
{
  "bugs": {
    "url": "https://github.com/YOUR_USERNAME/codeme/issues"
  },
  "homepage": "https://github.com/YOUR_USERNAME/codeme#readme",
  "license": "MIT"
}
```

## Local Installation (Without Publishing)

Users can install directly from the `.vsix` file:
```bash
code --install-extension codeme-sync-0.1.0.vsix
```

Or via VS Code UI:
1. Extensions panel (Cmd+Shift+X)
2. "..." menu → "Install from VSIX..."
3. Select the `.vsix` file

## Updating the Extension

After making changes:
1. Bump version in `package.json`
2. Run `vsce package`
3. Run `vsce publish` or manually upload

## Unpublishing

To remove from marketplace:
```bash
vsce unpublish
```

Or via web interface:
https://marketplace.visualstudio.com/manage/publishers/Ash
