import fs from "node:fs";
import path from "node:path";
import {
  extractTaggedBlock,
  fileExists,
  guessTitleFromText,
  isoOrNull,
  normalizeText,
  readJsonLines,
  sampleLines,
  sortSessionsByUpdatedAt,
  summarizeJson,
  truncate
} from "../utils.js";

const TOOLISH_TYPES = new Set([
  "RUN_COMMAND",
  "VIEW_FILE",
  "READ_URL_CONTENT",
  "WRITE_TO_FILE",
  "CODE_ACTION",
  "RUN_TERMINAL_COMMAND",
  "RUN_PYTHON",
  "READ_FILE"
]);

function extractUserText(content) {
  return (
    extractTaggedBlock(content, "USER_REQUEST") ||
    normalizeText(content)
  );
}

function summarizeToolCall(toolCall) {
  const args = toolCall?.args || {};
  const importantBits = [
    toolCall?.name || "tool",
    args.CommandLine || args.Command || args.AbsolutePath || args.Url || args.TargetFile || ""
  ]
    .filter(Boolean)
    .join("\n");

  return truncate(importantBits || summarizeJson(toolCall, 320), 320);
}

function maybeExtractCwdFromPlannerResponse(entry, currentCwd) {
  if (currentCwd) {
    return currentCwd;
  }

  for (const toolCall of entry.tool_calls || []) {
    const maybeCwd = normalizeText(toolCall?.args?.Cwd);
    if (maybeCwd) {
      return maybeCwd;
    }
  }

  return currentCwd;
}

function buildResumeCommand(sessionId) {
  return `agy --conversation ${sessionId}`;
}

function pickTranscriptFile(brainPath) {
  const fullPath = path.join(brainPath, ".system_generated", "logs", "transcript_full.jsonl");
  const lightPath = path.join(brainPath, ".system_generated", "logs", "transcript.jsonl");
  if (fileExists(fullPath)) {
    return fullPath;
  }
  if (fileExists(lightPath)) {
    return lightPath;
  }
  return "";
}

function inferBrainPathFromTranscriptPath(transcriptPath) {
  return path.resolve(transcriptPath, "..", "..", "..");
}

export function parseAntigravitySession(brainPath) {
  const transcriptPath = pickTranscriptFile(brainPath);
  const sessionId = path.basename(brainPath);
  const lines = transcriptPath ? readJsonLines(transcriptPath) : [];
  let title = "";
  let cwd = "";
  let startedAt = null;
  let updatedAt = null;
  let toolCallCount = 0;
  const messages = [];

  for (const entry of lines) {
    if (entry.__parseError) {
      continue;
    }

    const createdAt = isoOrNull(entry.created_at);
    startedAt ||= createdAt;
    updatedAt = createdAt || updatedAt;

    if (entry.type === "USER_INPUT") {
      const text = extractUserText(entry.content);
      if (text) {
        title ||= guessTitleFromText(text, "");
        messages.push({
          id: `${sessionId}-user-${messages.length}`,
          role: "user",
          kind: "text",
          content: text,
          createdAt,
          meta: {}
        });
      }
      continue;
    }

    if (entry.type === "PLANNER_RESPONSE") {
      cwd = maybeExtractCwdFromPlannerResponse(entry, cwd);

      if (entry.thinking) {
        messages.push({
          id: `${sessionId}-thinking-${messages.length}`,
          role: "assistant",
          kind: "thinking",
          content: normalizeText(entry.thinking),
          createdAt,
          meta: {}
        });
      }

      if (entry.content) {
        messages.push({
          id: `${sessionId}-assistant-${messages.length}`,
          role: "assistant",
          kind: "text",
          content: normalizeText(entry.content),
          createdAt,
          meta: {}
        });
      }

      for (const toolCall of entry.tool_calls || []) {
        toolCallCount += 1;
        messages.push({
          id: `${sessionId}-toolcall-${messages.length}`,
          role: "tool",
          kind: "call",
          content: summarizeToolCall(toolCall),
          createdAt,
          meta: {
            name: toolCall?.name || null
          }
        });
      }
      continue;
    }

    if (TOOLISH_TYPES.has(entry.type) && entry.content) {
      messages.push({
        id: `${sessionId}-toolresult-${messages.length}`,
        role: "tool",
        kind: "result",
        content: sampleLines(entry.content, 10),
        createdAt,
        meta: {
          type: entry.type
        }
      });
      continue;
    }

    if (entry.type === "SYSTEM_MESSAGE" && entry.content) {
      messages.push({
        id: `${sessionId}-system-${messages.length}`,
        role: "system",
        kind: "note",
        content: truncate(entry.content, 320),
        createdAt,
        meta: {}
      });
    }
  }

  const previewSource =
    [...messages].reverse().find((message) => message.role === "assistant" && message.kind === "text") ||
    messages.find((message) => message.role === "user");

  return {
    provider: "antigravity",
    providerLabel: "Antigravity",
    id: sessionId,
    title: title || guessTitleFromText(previewSource?.content || "", "Antigravity session"),
    preview: truncate(previewSource?.content || "", 180),
    cwd,
    path: transcriptPath,
    startedAt,
    updatedAt,
    messageCount: messages.filter((message) => message.role !== "tool").length,
    toolCallCount,
    nativeResumeCommand: buildResumeCommand(sessionId),
    messages
  };
}

export function loadAntigravitySessionFromPath(filePath) {
  const normalized = path.normalize(filePath);
  const looksLikeTranscript = normalized.endsWith(`${path.sep}transcript.jsonl`) || normalized.endsWith(`${path.sep}transcript_full.jsonl`);
  if (looksLikeTranscript) {
    return parseAntigravitySession(inferBrainPathFromTranscriptPath(normalized));
  }
  return parseAntigravitySession(normalized);
}

export function scanAntigravitySessions(providerHomes) {
  if (!fileExists(providerHomes.antigravityBrain)) {
    return [];
  }

  const sessions = [];
  for (const entry of fs.readdirSync(providerHomes.antigravityBrain, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }

    const brainPath = path.join(providerHomes.antigravityBrain, entry.name);
    const transcriptPath = pickTranscriptFile(brainPath);
    if (!transcriptPath) {
      continue;
    }
    sessions.push(parseAntigravitySession(brainPath));
  }

  return sortSessionsByUpdatedAt(sessions);
}
