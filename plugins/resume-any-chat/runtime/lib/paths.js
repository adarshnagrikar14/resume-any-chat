import path from "node:path";
import { ensureDir, homeSubPath } from "./utils.js";

export function getHomeDir() {
  return process.env.USERPROFILE || process.env.HOME || process.cwd();
}

export function getWorkspaceRoot() {
  return process.cwd();
}

export function getGeneratedRoot(workspaceRoot = getWorkspaceRoot()) {
  const dirPath = path.join(workspaceRoot, ".generated", "resume-any-chat");
  ensureDir(dirPath);
  return dirPath;
}

export function getExportPath(workspaceRoot = getWorkspaceRoot()) {
  return path.join(getGeneratedRoot(workspaceRoot), "state.json");
}

export function getHandoffsRoot(workspaceRoot = getWorkspaceRoot()) {
  const dirPath = path.join(getGeneratedRoot(workspaceRoot), "handoffs");
  ensureDir(dirPath);
  return dirPath;
}

export function getProviderHomes(homeDir = getHomeDir()) {
  return {
    codexHome: homeSubPath(homeDir, ".codex"),
    codex: homeSubPath(homeDir, ".codex/sessions"),
    claudeProjects: homeSubPath(homeDir, ".claude/projects"),
    claudeHistory: homeSubPath(homeDir, ".claude/history.jsonl"),
    antigravityBrain: homeSubPath(homeDir, ".gemini/antigravity-cli/brain"),
    codexExternalImports: homeSubPath(homeDir, ".codex/external_agent_session_imports.json")
  };
}

export function getCodexImportedSessionPath(providerHomes, threadId, date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  const year = String(date.getFullYear());
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const dirPath = path.join(providerHomes.codex, year, month, day);
  ensureDir(dirPath);
  return { dirPath, year, month, day };
}
