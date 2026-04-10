import { sendOllamaTurn } from "./ollama.js";
import { sendOpenAICompatibleTurn } from "./openai-compatible.js";

export async function sendAssistantTurn(
  config,
  payload
) {
  if (config.provider === "ollama") {
    return sendOllamaTurn(config, payload);
  }

  if (config.provider === "openai-compatible") {
    return sendOpenAICompatibleTurn(config, payload);
  }

  throw new Error(`Unsupported provider: ${config.provider}`);
}

export async function generateText(config, prompt) {
  const result = await sendAssistantTurn(config, {
    messages: [
      {
        role: "user",
        content: prompt
      }
    ],
    tools: []
  });

  return result.content;
}
