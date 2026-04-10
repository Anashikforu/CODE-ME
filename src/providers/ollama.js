import {
  buildSystemPrompt,
  sanitizeAssistantContent
} from "./prompting.js";

function trimTrailingSlash(input) {
  return input.endsWith("/") ? input.slice(0, -1) : input;
}

function parseArguments(value) {
  if (!value) {
    return {};
  }

  if (typeof value === "object") {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

function normalizeToolCalls(toolCalls) {
  if (!Array.isArray(toolCalls)) {
    return [];
  }

  return toolCalls.map((toolCall, index) => ({
    id: toolCall.id || `tool-call-${index + 1}`,
    name:
      toolCall?.function?.name ||
      toolCall?.name ||
      "",
    arguments:
      toolCall?.function?.arguments ||
      toolCall?.arguments ||
      {},
    rawArguments: JSON.stringify(
      toolCall?.function?.arguments ||
        toolCall?.arguments ||
        {}
    )
  }));
}

export function normalizeMessagesForOllama(messages) {
  if (!Array.isArray(messages)) {
    return [];
  }

  return messages.map((message) => {
    if (!message || typeof message !== "object") {
      return message;
    }

    if (
      message.role === "assistant" &&
      Array.isArray(message.tool_calls)
    ) {
      return {
        role: "assistant",
        content: message.content || "",
        tool_calls: message.tool_calls.map((toolCall, index) => ({
          type: toolCall.type || "function",
          function: {
            index,
            name: toolCall?.function?.name || "",
            arguments: parseArguments(
              toolCall?.function?.arguments
            )
          }
        }))
      };
    }

    if (message.role === "tool") {
      return {
        role: "tool",
        tool_name: message.tool_name || message.name || "",
        content: message.content || ""
      };
    }

    return {
      role: message.role,
      content: message.content || ""
    };
  });
}

export async function sendOllamaTurn(config, payload) {
  const url = `${trimTrailingSlash(config.endpoint)}/api/chat`;
  const body = {
    model: config.model,
    stream: false,
    messages: [
      { role: "system", content: buildSystemPrompt(config) },
      ...normalizeMessagesForOllama(payload.messages)
    ],
    options: {
      temperature: config.temperature,
      top_p: config.topP,
      top_k: config.topK,
      num_ctx: config.contextWindow,
      num_predict: config.maxTokens
    }
  };

  if (Array.isArray(payload.tools) && payload.tools.length > 0) {
    body.tools = payload.tools;
  }

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error(
      `Ollama request failed (${response.status}): ${details.slice(0, 500)}`
    );
  }

  const data = await response.json();
  const message = data?.message;

  if (!message) {
    throw new Error("Ollama response did not include a message.");
  }

  return {
    role: "assistant",
    content: sanitizeAssistantContent(
      config,
      typeof message.content === "string" ? message.content : ""
    ),
    toolCalls: normalizeToolCalls(message.tool_calls),
    raw: data
  };
}
