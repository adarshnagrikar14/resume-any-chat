import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { createCodexHandoff } from "../runtime/lib/handoff.js";

test("createCodexHandoff writes a markdown packet and command", () => {
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "resume-any-chat-"));
  const result = createCodexHandoff(
    {
      provider: "claude",
      providerLabel: "Claude",
      id: "sess-1",
      title: "Read repo structure",
      preview: "Need to continue the repo audit.",
      cwd: "/workspace/sample-repo",
      startedAt: "2026-06-06T16:18:22.000Z",
      updatedAt: "2026-06-06T16:20:00.000Z",
      toolCallCount: 2,
      messages: [
        { role: "user", kind: "text", content: "Read the repo only.", createdAt: "2026-06-06T16:18:22.000Z" },
        { role: "assistant", kind: "text", content: "I checked the repo.", createdAt: "2026-06-06T16:18:40.000Z" }
      ]
    },
    workspaceRoot,
  );

  assert.ok(fs.existsSync(result.filePath));
  assert.match(result.command, /^codex "/);
  assert.match(fs.readFileSync(result.filePath, "utf8"), /Resume Any Chat Handoff/);
  assert.doesNotMatch(result.command, /Read the handoff file at '/);
});
