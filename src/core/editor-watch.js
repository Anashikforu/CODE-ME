import fs from "node:fs";

import { loadEditorContextFromFile } from "./editor-context.js";

export function startEditorContextWatcher(
  config,
  onChange
) {
  if (!config.editorContextPath) {
    return () => {};
  }

  let closed = false;
  let timeoutId = null;
  let lastSerialized = "";

  async function emitLatest() {
    if (closed) {
      return;
    }

    try {
      const editorContext = await loadEditorContextFromFile(
        config.projectRoot,
        config.editorContextPath
      );
      const serialized = JSON.stringify(editorContext || null);

      if (serialized === lastSerialized) {
        return;
      }

      lastSerialized = serialized;
      await onChange(editorContext);
    } catch (error) {
      await onChange(null, error);
    }
  }

  function schedule() {
    if (closed) {
      return;
    }

    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      emitLatest().catch(() => {});
    }, 100);
  }

  fs.watchFile(
    config.editorContextPath,
    { interval: 250 },
    () => {
      schedule();
    }
  );

  schedule();

  return () => {
    closed = true;
    clearTimeout(timeoutId);
    fs.unwatchFile(config.editorContextPath);
  };
}
