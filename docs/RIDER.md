# Rider Integration

`CODE-ME` can now consume live file-selection updates from Rider through the included Rider plugin project in [`rider-plugin/`](../rider-plugin).

## What It Does

When the plugin is installed in Rider:

- selecting code writes the active file path, line range, caret, and selected text into `CODE-ME`'s editor-context JSON file
- clearing the selection removes that file so the REPL prompt clears immediately
- switching files republishes the new selection automatically

The CLI side already watches that file, so the REPL prompt updates without any manual `/editor sync`.

## Build Requirements

- Java 17
- Gradle 8.13 or newer
- Rider 2024.3 or newer

These requirements follow JetBrains' current IntelliJ Platform plugin guidance for Rider and the IntelliJ Platform Gradle Plugin 2.x.

## Build The Plugin

```bash
cd rider-plugin
gradle buildPlugin
```

The output ZIP is written under:

```text
rider-plugin/build/distributions/
```

## Install In Rider

1. Open Rider.
2. Go to `Settings` -> `Plugins`.
3. Click the gear icon.
4. Choose `Install Plugin from Disk...`.
5. Select the ZIP built in `rider-plugin/build/distributions/`.
6. Restart Rider.

## Use It With CODE-ME

1. Open the same project in Rider and in the terminal.
2. Make sure `codeme.config.json` uses the default `editorContextPath`, or keep the configured `editorContextPath` field in the project root config.
3. Start the REPL with `codeme`.
4. Select text in Rider.

The REPL prompt should switch to a label like:

```text
codeme [src/core/config.js:35-39]>
```

If you clear the selection, the prompt should drop the editor label and print:

```text
[editor cleared]
```

## Notes

- The plugin reads `editorContextPath` from the project root `codeme.config.json` when present.
- If no text is selected, nothing is sent to `CODE-ME`.
- This repo does not currently ship a prebuilt Rider plugin ZIP; the included project is the source module for building it.
