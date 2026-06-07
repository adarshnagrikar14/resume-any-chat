import path from "node:path";
import {
  ensureDir,
  fileExists,
  formatRolloutFileTimestamp,
  generateUuidV7Like,
  normalizeText,
  readJson,
  sha256File,
  toExtendedWindowsPath,
  walkFiles,
  writeJson,
  writeText
} from "./utils.js";
import { getCodexImportedSessionPath } from "./paths.js";

function buildExternalToolCallMessage(message) {
  const name = message.meta?.name || "tool";
  const lines = [
    `[external_agent_tool_call: ${name}]`,
    message.content,
    `[/external_agent_tool_call]`
  ];
  return lines.join("\n");
}

function buildExternalToolResultMessage(message) {
  return [
    "[external_agent_tool_result]",
    message.content,
    "[/external_agent_tool_result]"
  ].join("\n");
}

function toImportedMessageText(message) {
  if (message.role === "tool" && message.kind === "call") {
    return buildExternalToolCallMessage(message);
  }
  if (message.role === "tool" && message.kind === "result") {
    return buildExternalToolResultMessage(message);
  }
  return normalizeText(message.content);
}

function serializeUserMessage(message) {
  const text = toImportedMessageText(message);
  return [
    {
      type: "response_item",
      payload: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text }]
      }
    },
    {
      type: "event_msg",
      payload: {
        type: "user_message",
        message: text,
        local_images: [],
        text_elements: []
      }
    }
  ];
}

function serializeAssistantLikeMessage(message) {
  const text = toImportedMessageText(message);
  return [
    {
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text }]
      }
    },
    {
      type: "event_msg",
      payload: {
        type: "agent_message",
        message: text,
        phase: null,
        memory_citation: null
      }
    }
  ];
}

function buildImportedTranscript(session, threadId) {
  const now = new Date();
  const lines = [
    {
      timestamp: now.toISOString(),
      type: "session_meta",
      payload: {
        id: threadId,
        timestamp: session.startedAt || now.toISOString(),
        cwd: session.cwd || "",
        originator: "codex-tui",
        cli_version: "resume-any-chat.experimental-import",
        source: "cli",
        model_provider: "openai"
      }
    }
  ];

  let turnIndex = 1;
  for (const message of session.messages) {
    if (message.kind === "thinking" || message.role === "system") {
      continue;
    }

    const createdAt = message.createdAt || now.toISOString();
    if (message.role === "user") {
      lines.push({
        timestamp: createdAt,
        type: "event_msg",
        payload: {
          type: "task_started",
          turn_id: `external-import-turn-${turnIndex}`,
          started_at: Math.floor(new Date(createdAt).getTime() / 1000),
          model_context_window: null,
          collaboration_mode_kind: "default"
        }
      });
      lines.push(...serializeUserMessage(message).map((entry) => ({ ...entry, timestamp: createdAt })));
      turnIndex += 1;
      continue;
    }

    lines.push(...serializeAssistantLikeMessage(message).map((entry) => ({ ...entry, timestamp: createdAt })));
  }

  lines.push({
    timestamp: now.toISOString(),
    type: "event_msg",
    payload: {
      type: "task_complete",
      turn_id: `external-import-turn-${Math.max(1, turnIndex - 1)}`,
      last_agent_message: null
    }
  });

  return lines.map((line) => JSON.stringify(line)).join("\n");
}

function upsertImportRecord(registryPath, nextRecord) {
  const registry = readJson(registryPath, { records: [] }) || { records: [] };
  const existingIndex = registry.records.findIndex((record) => record.source_path === nextRecord.source_path);
  if (existingIndex >= 0) {
    registry.records[existingIndex] = nextRecord;
  } else {
    registry.records.push(nextRecord);
  }
  writeJson(registryPath, registry);
}

function findExistingRolloutPath(codexSessionsRoot, threadId) {
  const matches = walkFiles(
    codexSessionsRoot,
    (filePath) => path.basename(filePath).startsWith("rollout-") && filePath.endsWith(`${threadId}.jsonl`),
  );
  return matches[0] || null;
}

export function importSessionIntoCodexHistoryExperimental(session, providerHomes) {
  if (!session?.path || !fileExists(session.path)) {
    return {
      error: "Source session path is missing or unreadable."
    };
  }

  const sourcePath = toExtendedWindowsPath(session.path);
  const sourceHash = sha256File(session.path);
  const registry = readJson(providerHomes.codexExternalImports, { records: [] }) || { records: [] };
  const existing = registry.records.find(
    (record) => record.source_path === sourcePath && record.content_sha256 === sourceHash,
  );

  const existingRolloutPath = existing?.imported_thread_id
    ? findExistingRolloutPath(providerHomes.codex, existing.imported_thread_id)
    : null;
  if (existing && existingRolloutPath) {
    return {
      imported: true,
      experimental: true,
      reused: true,
      threadId: existing.imported_thread_id,
      rolloutPath: existingRolloutPath,
      registryPath: providerHomes.codexExternalImports,
      command: `codex resume ${existing.imported_thread_id}`
    };
  }

  const threadId = existing?.imported_thread_id || generateUuidV7Like();
  const importDate = new Date();
  const { dirPath } = getCodexImportedSessionPath(providerHomes, threadId, importDate);
  ensureDir(dirPath);
  const rolloutPath = path.join(dirPath, `rollout-${formatRolloutFileTimestamp(importDate)}-${threadId}.jsonl`);
  writeText(rolloutPath, `${buildImportedTranscript(session, threadId)}\n`);

  upsertImportRecord(providerHomes.codexExternalImports, {
    source_path: sourcePath,
    content_sha256: sourceHash,
    imported_thread_id: threadId,
    imported_at: Math.floor(Date.now() / 1000)
  });

  return {
    imported: true,
    experimental: true,
    threadId,
    rolloutPath,
    registryPath: providerHomes.codexExternalImports,
    command: `codex resume ${threadId}`
  };
}
