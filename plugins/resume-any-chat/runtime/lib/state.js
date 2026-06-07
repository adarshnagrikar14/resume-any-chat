import path from "node:path";
import { buildChatContinuationSummary, createCodexHandoff } from "./handoff.js";
import { importSessionIntoCodexHistoryExperimental } from "./import-codex-history.js";
import { launchVisibleTerminal } from "./launcher.js";
import { getHomeDir, getProviderHomes } from "./paths.js";
import { loadAntigravitySessionFromPath, scanAntigravitySessions } from "./providers/antigravity.js";
import { loadClaudeSessionFromPath, scanClaudeSessions } from "./providers/claude.js";
import { loadCodexSessionFromPath, scanCodexSessions } from "./providers/codex.js";
import { toKey, truncate, writeJson } from "./utils.js";

function summarizeSession(session) {
  return {
    provider: session.provider,
    providerLabel: session.providerLabel,
    id: session.id,
    title: session.title,
    preview: session.preview,
    cwd: session.cwd,
    path: session.path,
    startedAt: session.startedAt,
    updatedAt: session.updatedAt,
    messageCount: session.messageCount,
    toolCallCount: session.toolCallCount
  };
}

function mapSession(state, provider, sessionId) {
  return state.sessionMap?.[toKey(provider, sessionId)] || state.sessionsByProvider?.[provider]?.find((session) => session.id === sessionId) || null;
}

export function buildState(homeDir = getHomeDir()) {
  const providerHomes = getProviderHomes(homeDir);
  const sessionsByProvider = {
    codex: scanCodexSessions(providerHomes),
    claude: scanClaudeSessions(providerHomes),
    antigravity: scanAntigravitySessions(providerHomes)
  };

  const providers = [
    { id: "codex", label: "Codex", count: sessionsByProvider.codex.length },
    { id: "claude", label: "Claude", count: sessionsByProvider.claude.length },
    { id: "antigravity", label: "Antigravity", count: sessionsByProvider.antigravity.length }
  ];

  const sessionMap = {};
  for (const providerId of Object.keys(sessionsByProvider)) {
    for (const session of sessionsByProvider[providerId]) {
      sessionMap[toKey(providerId, session.id)] = session;
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    providers,
    sessionsByProvider: Object.fromEntries(
      Object.entries(sessionsByProvider).map(([providerId, sessions]) => [
        providerId,
        sessions.map((session) => summarizeSession(session))
      ]),
    ),
    sessionMap
  };
}

export function exportState(outputPath, homeDir) {
  const state = buildState(homeDir);
  const exportPayload = {
    generatedAt: state.generatedAt,
    providers: state.providers,
    sessionsByProvider: state.sessionsByProvider
  };
  writeJson(outputPath, exportPayload);
  return {
    outputPath,
    state
  };
}

function normalizeComparablePath(value) {
  const text = String(value ?? "").trim();
  if (!text) {
    return "";
  }

  const normalized = path.resolve(text);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function isSameOrNestedPath(basePath, candidatePath) {
  const relative = path.relative(basePath, candidatePath);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function getSession(state, provider, sessionId, providerHomes = getProviderHomes(getHomeDir())) {
  const mappedSession = mapSession(state, provider, sessionId);
  if (!mappedSession) {
    return null;
  }

  if (mappedSession.messages) {
    return mappedSession;
  }

  if (provider === "claude") {
    return loadClaudeSessionFromPath(mappedSession.path, providerHomes);
  }
  if (provider === "codex") {
    return loadCodexSessionFromPath(mappedSession.path);
  }
  if (provider === "antigravity") {
    return loadAntigravitySessionFromPath(mappedSession.path);
  }
  return null;
}

export function runNativeResume(state, provider, sessionId, providerHomes = getProviderHomes(getHomeDir())) {
  const session = getSession(state, provider, sessionId, providerHomes);
  if (!session) {
    return {
      launched: false,
      error: "Session not found."
    };
  }

  if (!session.cwd) {
    return {
      launched: false,
      command: session.nativeResumeCommand,
      warning: "This session has no detected working directory, so the command was not launched automatically."
    };
  }

  return {
    ...launchVisibleTerminal(session.nativeResumeCommand, session.cwd),
    session
  };
}

export function runCodexHandoff(state, provider, sessionId, workspaceRoot, options = {}, providerHomes = getProviderHomes(getHomeDir())) {
  const session = getSession(state, provider, sessionId, providerHomes);
  if (!session) {
    return {
      launched: false,
      error: "Session not found."
    };
  }

  const handoff = createCodexHandoff(session, workspaceRoot);
  const launchCwd = session.cwd || workspaceRoot;
  const shouldLaunch = options.launch === true;
  const launchResult = shouldLaunch
    ? launchVisibleTerminal(handoff.command, launchCwd)
    : {
        launched: false,
        command: handoff.command,
        cwd: launchCwd
      };
  return {
    ...launchResult,
    filePath: handoff.filePath,
    prompt: handoff.prompt,
    preview: truncate(session.preview || session.title, 180)
  };
}

export function getSessionSummary(state, provider, sessionId, providerHomes = getProviderHomes(getHomeDir())) {
  const session = getSession(state, provider, sessionId, providerHomes);
  if (!session) {
    return null;
  }

  return {
    session,
    summary: buildChatContinuationSummary(session)
  };
}

export function getWorkspaceRelationship(session, workspaceRoot) {
  const sessionCwd = normalizeComparablePath(session?.cwd);
  const currentWorkspace = normalizeComparablePath(workspaceRoot);

  if (!sessionCwd || !currentWorkspace) {
    return {
      status: "unknown",
      message: "Workspace match unknown."
    };
  }

  if (sessionCwd === currentWorkspace) {
    return {
      status: "same",
      message: "Session cwd matches the current workspace."
    };
  }

  if (isSameOrNestedPath(currentWorkspace, sessionCwd) || isSameOrNestedPath(sessionCwd, currentWorkspace)) {
    return {
      status: "related",
      message: "Session cwd is related to the current workspace, but not identical."
    };
  }

  return {
    status: "different",
    message: "Session cwd differs from the current workspace."
  };
}

export function importSessionExperimental(state, provider, sessionId, providerHomes = getProviderHomes(getHomeDir())) {
  const session = getSession(state, provider, sessionId, providerHomes);
  if (!session) {
    return {
      imported: false,
      error: "Session not found."
    };
  }

  if (provider === "codex") {
    return {
      imported: false,
      error: "Codex sessions are already in Codex history."
    };
  }

  return importSessionIntoCodexHistoryExperimental(session, providerHomes);
}
