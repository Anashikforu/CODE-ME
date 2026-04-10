import assert from "node:assert/strict";
import test from "node:test";

import { normalizeMessagesForOllama } from "../src/providers/ollama.js";

test("normalizeMessagesForOllama converts assistant tool arguments to objects", () => {
  const messages = normalizeMessagesForOllama([
    {
      role: "assistant",
      content: "",
      tool_calls: [
        {
          id: "call-1",
          type: "function",
          function: {
            name: "list_files",
            arguments: "{\"path\":\".\"}"
          }
        }
      ]
    },
    {
      role: "tool",
      tool_call_id: "call-1",
      name: "list_files",
      content: "API/\nCore/"
    }
  ]);

  assert.deepEqual(messages, [
    {
      role: "assistant",
      content: "",
      tool_calls: [
        {
          type: "function",
          function: {
            index: 0,
            name: "list_files",
            arguments: {
              path: "."
            }
          }
        }
      ]
    },
    {
      role: "tool",
      tool_name: "list_files",
      content: "API/\nCore/"
    }
  ]);
});

test("normalizeMessagesForOllama falls back safely on malformed tool arguments", () => {
  const messages = normalizeMessagesForOllama([
    {
      role: "assistant",
      content: "",
      tool_calls: [
        {
          type: "function",
          function: {
            name: "read_file",
            arguments: "{\"path\":\"API/Program.cs\""
          }
        }
      ]
    }
  ]);

  assert.deepEqual(messages[0].tool_calls[0].function.arguments, {});
});
