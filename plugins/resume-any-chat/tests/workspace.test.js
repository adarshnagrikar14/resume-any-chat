import test from "node:test";
import assert from "node:assert/strict";
import { getWorkspaceRelationship } from "../runtime/lib/state.js";

test("getWorkspaceRelationship detects identical workspaces", () => {
  const result = getWorkspaceRelationship({ cwd: "/workspace/repo" }, "/workspace/repo");
  assert.equal(result.status, "same");
});

test("getWorkspaceRelationship detects nested workspaces without false prefix matches", () => {
  const related = getWorkspaceRelationship({ cwd: "/workspace/repo/packages/app" }, "/workspace/repo");
  assert.equal(related.status, "related");

  const different = getWorkspaceRelationship({ cwd: "/workspace/repo-two" }, "/workspace/repo");
  assert.equal(different.status, "different");
});

test("getWorkspaceRelationship handles Windows-style paths without prefix collisions", () => {
  const related = getWorkspaceRelationship(
    { cwd: "C:\\Work\\Repo\\packages\\viewer" },
    "C:\\Work\\Repo",
  );
  assert.equal(related.status, "related");

  const different = getWorkspaceRelationship(
    { cwd: "C:\\Work\\Repo-archive" },
    "C:\\Work\\Repo",
  );
  assert.equal(different.status, "different");
});
