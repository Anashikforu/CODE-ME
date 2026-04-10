import {
  buildSystemPrompt,
  sanitizeAssistantContent
} from "./prompting.js";

function trimTrailingSlash(input) {
  return input.endsWith("/") ? input.slice(0, -1) : input;
}

function normalizeContent(content) {
  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === "string") {
          return item;
        }
        if (item && typeof item.text === "string") {
          return item.text;
        }
        return "";
      })
      .join("");
  }

  return "";
}

function normalizeToolCalls(toolCalls) {
  if (!Array.isArray(toolCalls)) {
    return [];
  }

  return toolCalls.map((toolCall, index) => {
    const rawArguments = toolCall?.function?.arguments || "{}";
    let parsedArguments = {};

    try {
      parsedArguments = JSON.parse(rawArguments);
    } catch {
      parsedArguments = rawArguments;
    }

    return {
      id: toolCall.id || `tool-call-${index + 1}`,
      name: toolCall?.function?.name || "",
      arguments: parsedArguments,
      rawArguments
    };
  });
}

export async function sendOpenAICompatibleTurn(
  config,
  payload
) {
  const url = `${trimTrailingSlash(config.endpoint)}/chat/completions`;
  const headers = {
    "content-type": "application/json"
  };

  if (config.apiKey) {
    headers.authorization = `Bearer ${config.apiKey}`;
  }

  const body = {
    model: config.model,
    temperature: config.temperature,
    top_p: config.topP,
    max_tokens: config.maxTokens,
    messages: [
      { role: "system", content: buildSystemPrompt(config) },
      ...payload.messages
    ]
  };

  if (Array.isArray(payload.tools) && payload.tools.length > 0) {
    body.tools = payload.tools;
    body.tool_choice = "auto";
  }

  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error(
      `Model request failed (${response.status}): ${details.slice(0, 500)}`
    );
  }

  const data = await response.json();
  const message = data?.choices?.[0]?.message;

  if (!message) {
    throw new Error("Model response did not include a message.");
  }

  return {
    role: "assistant",
    content: sanitizeAssistantContent(
      config,
      normalizeContent(message.content)
    ),
    toolCalls: normalizeToolCalls(message.tool_calls),
    raw: data
  };
}
