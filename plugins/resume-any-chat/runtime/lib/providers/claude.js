import fs from "node:fs";
import path from "node:path";
import {
  fileExists,
  guessTitleFromText,
  isoOrNull,
  normalizeText,
  readJsonLines,
  sortSessionsByUpdatedAt,
  summarizeJson,
  truncate
} from "../utils.js";

function loadClaudeHistory(historyPath) {
  if (!fileExists(historyPath)) {
    return new Map();
  }

  const map = new Map();
  for (const entry of readJsonLines(historyPath)) {
    if (entry.__parseError || !entry.sessionId || !entry.display) {
      continue;
    }
    if (!map.has(entry.sessionId)) {
      map.set(entry.sessionId, []);
    }
    map.get(entry.sessionId).push({
      display: normalizeText(entry.display),
      timestamp: Number(entry.timestamp || 0)
    });
  }

  for (const entries of map.values()) {
    entries.sort((left, right) => left.timestamp - right.timestamp);
  }

  return map;
}

export function loadClaudeSessionFromPath(filePath, providerHomes) {
  const historyMap = loadClaudeHistory(providerHomes.claudeHistory);
  return parseClaudeSession(filePath, historyMap);
}

function pickHistoryFallback(historyEntries, timestamp, pointer) {
  if (!historyEntries?.length) {
    return { pointer, text: "" };
  }

  for (let index = pointer; index < historyEntries.length; index += 1) {
    const candidate = historyEntries[index];
    if (!candidate.display || candidate.display.startsWith("/")) {
      continue;
    }
    if (!timestamp || !candidate.timestamp || Math.abs(candidate.timestamp - timestamp) < 10000) {
      return { pointer: index + 1, text: candidate.display };
    }
  }

  return { pointer, text: "" };
}

function summarizeToolResult(toolResult) {
  if (typeof toolResult?.content === "string") {
    return truncate(toolResult.content, 300);
  }

  if (Array.isArray(toolResult?.content)) {
    const text = toolResult.content
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }
        if (part?.text) {
          return part.text;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
    return truncate(text, 300);
  }

  return summarizeJson(toolResult?.content, 300);
}

function extractClaudeUserContent(content) {
  if (typeof content === "string") {
    return { text: normalizeText(content), toolMessages: [] };
  }

  if (!Array.isArray(content)) {
    return { text: "", toolMessages: [] };
  }

  const textParts = [];
  const toolMessages = [];

  for (const item of content) {
    if (!item) {
      continue;
    }

    if (typeof item === "string") {
      textParts.push(item);
      continue;
    }

    if (item.type === "text" && item.text) {
      textParts.push(item.text);
      continue;
    }

    if (item.type === "tool_result") {
      toolMessages.push({
        role: "tool",
        kind: "result",
        content: summarizeToolResult(item),
        meta: {
          toolUseId: item.tool_use_id || null
        }
      });
    }
  }

  return {
    text: normalizeText(textParts.join("\n\n")),
    toolMessages
  };
}

function buildResumeCommand(sessionId) {
  return `claude --resume ${sessionId}`;
}

export function parseClaudeSession(filePath, historyMap) {
  const lines = readJsonLines(filePath);
  const fallbackSessionId = path.basename(filePath, ".jsonl");
  let sessionId = fallbackSessionId;
  const historyEntries = historyMap.get(fallbackSessionId) || [];
  let historyPointer = 0;
  let cwd = "";
  let title = "";
  let startedAt = null;
  let updatedAt = null;
  let toolCallCount = 0;
  const messages = [];

  for (const entry of lines) {
    if (entry.__parseError) {
      continue;
    }

    startedAt ||= isoOrNull(entry.timestamp);
    updatedAt = isoOrNull(entry.timestamp) || updatedAt;
    cwd ||= normalizeText(entry.cwd);
    sessionId = normalizeText(entry.sessionId) || sessionId;

    if (entry.type === "ai-title" && entry.aiTitle) {
      title = normalizeText(entry.aiTitle);
      continue;
    }

    if (entry.type === "user") {
      const extracted = extractClaudeUserContent(entry.message?.content);
      let userText = extracted.text;
      const fallback = pickHistoryFallback(historyEntries, new Date(entry.timestamp).getTime(), historyPointer);
      historyPointer = fallback.pointer;

      if ((!userText || userText.length > 2000) && fallback.text) {
        userText = fallback.text;
      }

      if (userText) {
        messages.push({
          id: entry.uuid || `${sessionId}-user-${messages.length}`,
          role: "user",
          kind: "text",
          content: userText,
          createdAt: isoOrNull(entry.timestamp),
          meta: {}
        });
      }

      for (const toolMessage of extracted.toolMessages) {
        messages.push({
          id: `${entry.uuid || sessionId}-tool-${messages.length}`,
          role: toolMessage.role,
          kind: toolMessage.kind,
          content: toolMessage.content,
          createdAt: isoOrNull(entry.timestamp),
          meta: toolMessage.meta
        });
      }
      continue;
    }

    if (entry.type === "assistant") {
      const contentItems = Array.isArray(entry.message?.content) ? entry.message.content : [];
      for (const item of contentItems) {
        if (item.type === "thinking" && item.thinking) {
          messages.push({
            id: `${entry.uuid || sessionId}-thinking-${messages.length}`,
            role: "assistant",
            kind: "thinking",
            content: normalizeText(item.thinking),
            createdAt: isoOrNull(entry.timestamp),
            meta: {}
          });
        }

        if (item.type === "text" && item.text) {
          messages.push({
            id: `${entry.uuid || sessionId}-assistant-${messages.length}`,
            role: "assistant",
            kind: "text",
            content: normalizeText(item.text),
            createdAt: isoOrNull(entry.timestamp),
            meta: {}
          });
        }

        if (item.type === "tool_use") {
          toolCallCount += 1;
          messages.push({
            id: `${entry.uuid || sessionId}-toolcall-${messages.length}`,
            role: "tool",
            kind: "call",
            content: truncate(
              `${item.name || "Tool"}\n${item.input ? summarizeJson(item.input, 320) : ""}`.trim(),
              320,
            ),
            createdAt: isoOrNull(entry.timestamp),
            meta: {
              name: item.name || null
            }
          });
        }
      }
    }
  }

  const previewSource =
    [...messages].reverse().find((message) => message.role === "assistant" && message.kind === "text") ||
    messages.find((message) => message.role === "user");

  const preview = truncate(previewSource?.content || "", 180);
  const displayTitle = title || guessTitleFromText(previewSource?.content || "", "Claude session");

  return {
    provider: "claude",
    providerLabel: "Claude",
    id: sessionId,
    title: displayTitle,
    preview,
    cwd: cwd || "",
    path: filePath,
    startedAt,
    updatedAt,
    messageCount: messages.filter((message) => message.role !== "tool").length,
    toolCallCount,
    nativeResumeCommand: buildResumeCommand(sessionId),
    messages
  };
}

export function scanClaudeSessions(providerHomes) {
  const historyMap = loadClaudeHistory(providerHomes.claudeHistory);
  const files = [];
  const stack = [providerHomes.claudeProjects];
  while (stack.length) {
    const currentDir = stack.pop();
    let entries = [];
    try {
      entries = currentDir ? fs.readdirSync(currentDir, { withFileTypes: true }) : [];
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        files.push(fullPath);
      }
    }
  }

  return sortSessionsByUpdatedAt(files.map((filePath) => parseClaudeSession(filePath, historyMap)));
}
