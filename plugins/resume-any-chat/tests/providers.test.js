import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { parseClaudeSession } from "../runtime/lib/providers/claude.js";
import { parseCodexSession } from "../runtime/lib/providers/codex.js";
import { parseAntigravitySession } from "../runtime/lib/providers/antigravity.js";

const fixturesDir = path.resolve("plugins/resume-any-chat/tests/fixtures");

test("parseClaudeSession extracts text, thinking, tool calls, and tool results", () => {
  const historyMap = new Map([
    ["sess-1", [{ display: "Read repo structure only", timestamp: 1778329972936 }]]
  ]);
  const session = parseClaudeSession(path.join(fixturesDir, "claude-session.jsonl"), historyMap);

  assert.equal(session.provider, "claude");
  assert.equal(session.title, "Read repo structure");
  assert.equal(session.nativeResumeCommand, "claude --resume sess-1");
  assert.equal(session.toolCallCount, 1);
  assert.equal(session.messages[0].content, "hello from claude");
  assert.equal(session.messages[1].kind, "thinking");
  assert.equal(session.messages[2].content, "Hi from Claude.");
  assert.equal(session.messages[4].kind, "result");
});

test("parseCodexSession extracts user, assistant, and tool events", () => {
  const session = parseCodexSession(path.join(fixturesDir, "codex-session.jsonl"));

  assert.equal(session.provider, "codex");
  assert.equal(session.id, "019e9e50-0d8a-70c3-adbb-a2fbefed26ef");
  assert.equal(session.cwd, "/workspace/resume-any-chat");
  assert.equal(session.nativeResumeCommand, "codex resume 019e9e50-0d8a-70c3-adbb-a2fbefed26ef");
  assert.equal(session.messages[0].content, "Build the viewer.");
  assert.equal(session.messages[1].content, "I am building it now.");
  assert.equal(session.toolCallCount, 1);
});

test("parseAntigravitySession extracts user request, cwd, and tool output", () => {
  const session = parseAntigravitySession(path.join(fixturesDir, "antigravity-brain", "brain-123"));

  assert.equal(session.provider, "antigravity");
  assert.equal(session.id, "brain-123");
  assert.equal(session.cwd, "/workspace/sample-repo");
  assert.equal(session.nativeResumeCommand, "agy --conversation brain-123");
  assert.equal(session.messages[0].content, "Verify the repo and tell me the last message.");
  assert.equal(session.messages[1].kind, "thinking");
  assert.equal(session.messages[3].kind, "call");
  assert.equal(session.messages[4].kind, "result");
});
