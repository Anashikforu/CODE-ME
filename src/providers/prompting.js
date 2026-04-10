function collapseBlankLines(text) {
  return text.replaceAll(/\n{3,}/g, "\n\n").trim();
}

export function buildSystemPrompt(config) {
  const basePrompt = String(config.systemPrompt || "").trim();

  if (
    config.provider === "ollama" &&
    String(config.model || "").toLowerCase().includes("gemma4") &&
    config.thinkingMode === "on" &&
    !basePrompt.startsWith("<|think|>")
  ) {
    return `<|think|>\n${basePrompt}`;
  }

  return basePrompt;
}

export function sanitizeAssistantContent(config, content) {
  let output = typeof content === "string" ? content : "";

  if (config.stripThinkingOutput !== false) {
    const patterns = [
      /<think>[\s\S]*?<\/think>/gi,
      /<\|channel\>thought[\s\S]*?<channel\|>/g,
      /<\|channel\|>thought[\s\S]*?<\|\/channel\|>/g,
      /<\|channel\>thought\s*/g,
      /<channel\|>/g
    ];

    for (const pattern of patterns) {
      output = output.replace(pattern, "");
    }
  }

  return collapseBlankLines(output);
}
