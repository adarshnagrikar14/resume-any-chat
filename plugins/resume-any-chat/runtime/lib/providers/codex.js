import path from "node:path";
import {
  fileExists,
  guessTitleFromText,
  isoOrNull,
  normalizeText,
  readJsonLines,
  sortSessionsByUpdatedAt,
  summarizeJson,
  truncate,
  walkFiles
} from "../utils.js";

function pushMessage(messages, nextMessage) {
  if (!nextMessage.content) {
    return;
  }
  messages.push(nextMessage);
}

function extractTextByType(content, allowedTypes) {
  const values = [];
  if (!Array.isArray(content)) {
    return "";
  }
  for (const item of content) {
    if (allowedTypes.has(item?.type) && item.text) {
      values.push(item.text);
    }
  }
  return normalizeText(values.join("\n\n"));
}

function summarizeToolPayload(payload) {
  return truncate(summarizeJson(payload, 360), 360);
}

function buildResumeCommand(sessionId) {
  return `codex resume ${sessionId}`;
}

export function parseCodexSession(filePath) {
  const lines = readJsonLines(filePath);
  const fallbackId = path.basename(filePath, ".jsonl").replace(/^rollout-/, "");
  let sessionMeta = null;
  let title = "";
  let cwd = "";
  let startedAt = null;
  let updatedAt = null;
  let toolCallCount = 0;
  let sawStructuredMessages = false;
  const messages = [];

  for (const entry of lines) {
    if (entry.__parseError) {
      continue;
    }

    startedAt ||= isoOrNull(entry.timestamp || entry.payload?.timestamp);
    updatedAt = isoOrNull(entry.timestamp || entry.payload?.timestamp) || updatedAt;

    if (entry.type === "session_meta") {
      sessionMeta = entry.payload || null;
      cwd ||= normalizeText(entry.payload?.cwd);
      startedAt = isoOrNull(entry.payload?.timestamp) || startedAt;
      continue;
    }

    if (entry.type === "response_item") {
      const payload = entry.payload || {};
      if (payload.type === "message") {
        sawStructuredMessages = true;
        const createdAt = isoOrNull(entry.timestamp);
        const content = Array.isArray(payload.content) ? payload.content : [];

        if (payload.role === "user") {
          const text = extractTextByType(content, new Set(["input_text", "text"]));
          if (text) {
            pushMessage(messages, {
              id: `${fallbackId}-user-${messages.length}`,
              role: "user",
              kind: "text",
              content: text,
              createdAt,
              meta: {}
            });
            title ||= guessTitleFromText(text, "");
          }
        }

        if (payload.role === "assistant") {
          const outputText = extractTextByType(content, new Set(["output_text", "text"]));
          if (outputText) {
            pushMessage(messages, {
              id: `${fallbackId}-assistant-${messages.length}`,
              role: "assistant",
              kind: "text",
              content: outputText,
              createdAt,
              meta: {}
            });
          }

          for (const item of content) {
            if (item?.type === "reasoning" && item.text) {
              pushMessage(messages, {
                id: `${fallbackId}-thinking-${messages.length}`,
                role: "assistant",
                kind: "thinking",
                content: normalizeText(item.text),
                createdAt,
                meta: {}
              });
            }

            if (/(tool|function)_call$/.test(item?.type || "")) {
              toolCallCount += 1;
              pushMessage(messages, {
                id: `${fallbackId}-toolcall-${messages.length}`,
                role: "tool",
                kind: "call",
                content: summarizeToolPayload(item),
                createdAt,
                meta: {}
              });
            }
          }
        }
      }

      if (payload.type === "reasoning" && Array.isArray(payload.summary) && payload.summary.length) {
        sawStructuredMessages = true;
        pushMessage(messages, {
          id: `${fallbackId}-summary-${messages.length}`,
          role: "assistant",
          kind: "thinking",
          content: normalizeText(payload.summary.join("\n")),
          createdAt: isoOrNull(entry.timestamp),
          meta: {}
        });
      }

      if (/(custom_tool_call|function_call)$/.test(payload.type || "")) {
        sawStructuredMessages = true;
        toolCallCount += 1;
        pushMessage(messages, {
          id: `${fallbackId}-toolcall-${messages.length}`,
          role: "tool",
          kind: "call",
          content: summarizeToolPayload(payload),
          createdAt: isoOrNull(entry.timestamp),
          meta: {}
        });
      }

      if (/(custom_tool_call_output|function_call_output)$/.test(payload.type || "")) {
        sawStructuredMessages = true;
        pushMessage(messages, {
          id: `${fallbackId}-toolresult-${messages.length}`,
          role: "tool",
          kind: "result",
          content: summarizeToolPayload(payload),
          createdAt: isoOrNull(entry.timestamp),
          meta: {}
        });
      }

      continue;
    }

    if (!sawStructuredMessages && entry.type === "event_msg") {
      const payload = entry.payload || {};
      if (payload.type === "user_message" && payload.message) {
        const text = truncate(payload.message, 2400);
        pushMessage(messages, {
          id: `${fallbackId}-event-user-${messages.length}`,
          role: "user",
          kind: "text",
          content: text,
          createdAt: isoOrNull(entry.timestamp),
          meta: {}
        });
        title ||= guessTitleFromText(text, "");
      }

      if (payload.type === "agent_message" && payload.message) {
        pushMessage(messages, {
          id: `${fallbackId}-event-assistant-${messages.length}`,
          role: "assistant",
          kind: "text",
          content: normalizeText(payload.message),
          createdAt: isoOrNull(entry.timestamp),
          meta: {
            phase: payload.phase || null
          }
        });
      }
    }
  }

  const previewSource =
    [...messages].reverse().find((message) => message.role === "assistant" && message.kind === "text") ||
    messages.find((message) => message.role === "user");

  const sessionId = sessionMeta?.id || fallbackId;
  return {
    provider: "codex",
    providerLabel: "Codex",
    id: sessionId,
    title: title || guessTitleFromText(previewSource?.content || "", "Codex session"),
    preview: truncate(previewSource?.content || "", 180),
    cwd: cwd || normalizeText(sessionMeta?.cwd),
    path: filePath,
    startedAt,
    updatedAt,
    messageCount: messages.filter((message) => message.role !== "tool").length,
    toolCallCount,
    nativeResumeCommand: buildResumeCommand(sessionId),
    messages,
    meta: {
      source: sessionMeta?.source || null,
      threadSource: sessionMeta?.thread_source || null
    }
  };
}

export function loadCodexSessionFromPath(filePath) {
  return parseCodexSession(filePath);
}

export function scanCodexSessions(providerHomes) {
  if (!fileExists(providerHomes.codex)) {
    return [];
  }

  const files = walkFiles(providerHomes.codex, (filePath) => path.basename(filePath).startsWith("rollout-") && filePath.endsWith(".jsonl"));
  return sortSessionsByUpdatedAt(files.map((filePath) => parseCodexSession(filePath)));
}
