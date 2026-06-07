import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { importSessionIntoCodexHistoryExperimental } from "../runtime/lib/import-codex-history.js";
import { readJsonLines } from "../runtime/lib/utils.js";

test("experimental Codex-history import writes rollout and registry", () => {
  const homeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "resume-any-chat-import-"));
  const sourceFile = path.join(homeRoot, "source-session.jsonl");
  fs.writeFileSync(sourceFile, '{"hello":"world"}\n', "utf8");

  const providerHomes = {
    codex: path.join(homeRoot, ".codex", "sessions"),
    codexExternalImports: path.join(homeRoot, ".codex", "external_agent_session_imports.json")
  };

  const result = importSessionIntoCodexHistoryExperimental(
    {
      provider: "claude",
      providerLabel: "Claude",
      id: "sess-1",
      title: "Read repo structure",
      cwd: "/workspace/sample-repo",
      path: sourceFile,
      startedAt: "2026-05-09T12:31:39.530Z",
      messages: [
        { role: "user", kind: "text", content: "Read repo structure only.", createdAt: "2026-05-09T12:31:39.530Z" },
        { role: "assistant", kind: "text", content: "The repo is codelion.", createdAt: "2026-05-09T12:32:00.000Z" },
        { role: "tool", kind: "call", content: "Bash\nfind .", createdAt: "2026-05-09T12:32:01.000Z", meta: { name: "Bash" } },
        { role: "tool", kind: "result", content: "./codelion", createdAt: "2026-05-09T12:32:02.000Z" }
      ]
    },
    providerHomes,
  );

  assert.equal(result.imported, true);
  assert.ok(fs.existsSync(result.rolloutPath));
  assert.ok(fs.existsSync(result.registryPath));

  const importedLines = readJsonLines(result.rolloutPath);
  assert.equal(importedLines[0].type, "session_meta");
  assert.match(JSON.stringify(importedLines), /external_agent_tool_call/);
  assert.match(JSON.stringify(importedLines), /external_agent_tool_result/);

  const registry = JSON.parse(fs.readFileSync(result.registryPath, "utf8"));
  assert.equal(registry.records.length, 1);
  assert.equal(registry.records[0].imported_thread_id, result.threadId);

  const secondResult = importSessionIntoCodexHistoryExperimental(
    {
      provider: "claude",
      providerLabel: "Claude",
      id: "sess-1",
      title: "Read repo structure",
      cwd: "/workspace/sample-repo",
      path: sourceFile,
      startedAt: "2026-05-09T12:31:39.530Z",
      messages: [
        { role: "user", kind: "text", content: "Read repo structure only.", createdAt: "2026-05-09T12:31:39.530Z" },
        { role: "assistant", kind: "text", content: "The repo is codelion.", createdAt: "2026-05-09T12:32:00.000Z" }
      ]
    },
    providerHomes,
  );

  assert.equal(secondResult.reused, true);
  assert.equal(secondResult.threadId, result.threadId);
});
