#!/usr/bin/env node
import { getExportPath, getHomeDir, getWorkspaceRoot } from "./lib/paths.js";
import { createViewerServer } from "./lib/server.js";
import {
  buildState,
  exportState,
  getSession,
  getSessionSummary,
  getWorkspaceRelationship,
  importSessionExperimental,
  runCodexHandoff
} from "./lib/state.js";
import { formatLocalDate } from "./lib/utils.js";

function parseArgs(argv) {
  const [command = "help", ...tokens] = argv;
  const flags = {};
  const positionals = [];

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    const key = token.slice(2);
    const value = tokens[index + 1];
    if (!value || value.startsWith("--")) {
      flags[key] = true;
      continue;
    }
    flags[key] = value;
    index += 1;
  }

  return { command, flags, positionals };
}

function printHelp() {
  process.stdout.write(
    [
      "Resume Any Chat",
      "",
      "Commands:",
      "  scan",
      "  latest [provider] [--limit 10]",
      "  session <provider> <session-id> [--verbose]",
      "  handoff <provider> <session-id> [--launch]",
      "  import-history <provider> <session-id>",
      "  export",
      "  serve [--port 3717]",
      ""
    ].join("\n"),
  );
}

function printActionOptions() {
  process.stdout.write(
    [
      "",
      "Next options:",
      "- Continue in Codex",
      "- Continue Native",
      "- Summarise",
      "- Import into Codex History (Experimental)",
      ""
    ].join("\n"),
  );
}

function printScan(state, providerFilter = null, limit = 10) {
  for (const provider of state.providers.filter((item) => !providerFilter || item.id === providerFilter)) {
    process.stdout.write(`\n${provider.label} (${provider.count})\n`);
    const sessions = state.sessionsByProvider[provider.id].slice(0, limit);
    for (const session of sessions) {
      process.stdout.write(
        [
          `- id: ${session.id}`,
          `  title: ${session.title}`,
          `  last message: ${session.preview || "(no preview)"}`,
          `  updated: ${formatLocalDate(session.updatedAt)}`
        ].join("\n") + "\n",
      );
    }
  }

  printActionOptions();
}

function getSessionMessagesForDisplay(session, verbose = false) {
  if (verbose) {
    return session.messages.slice(-12);
  }

  const preferredMessages = session.messages.filter(
    (message) => message.role === "user" || (message.role === "assistant" && message.kind === "text"),
  );
  const fallbackMessages = session.messages.filter((message) => message.kind !== "thinking");
  const messages = preferredMessages.length ? preferredMessages : fallbackMessages;
  return messages.slice(-8);
}

function formatSessionMessage(message) {
  const suffix = message.kind && message.kind !== "text" ? ` / ${message.kind}` : "";
  return `- ${message.role}${suffix}: ${message.content.slice(0, 320)}`;
}

function printSession(state, provider, sessionId, options = {}) {
  const session = getSession(state, provider, sessionId);
  if (!session) {
    process.stderr.write("Session not found.\n");
    process.exitCode = 1;
    return;
  }

  const displayMessages = getSessionMessagesForDisplay(session, options.verbose === true);
  const workspaceInfo = getWorkspaceRelationship(session, options.workspaceRoot);

  process.stdout.write(
    [
      `${session.providerLabel} | ${session.title}`,
      `Session ID: ${session.id}`,
      `Started: ${formatLocalDate(session.startedAt)}`,
      `Updated: ${formatLocalDate(session.updatedAt)}`,
      `CWD: ${session.cwd || "Unknown"}`,
      `Messages: ${session.messageCount}`,
      `Tool calls: ${session.toolCallCount}`,
      `Native resume: ${session.nativeResumeCommand}`,
      `Workspace check: ${workspaceInfo.message}`,
      "",
      options.verbose ? "Recent messages (verbose):" : "Recent messages:"
    ].join("\n"),
  );

  for (const message of displayMessages) {
    process.stdout.write(`\n${formatSessionMessage(message)}\n`);
  }

  printActionOptions();
}

async function main() {
  const { command, flags, positionals } = parseArgs(process.argv.slice(2));
  const homeDir = getHomeDir();
  const workspaceRoot = getWorkspaceRoot();

  if (command === "help" || command === "--help" || command === "-h") {
    printHelp();
    return;
  }

  if (command === "scan") {
    printScan(buildState(homeDir));
    return;
  }

  if (command === "latest") {
    const state = buildState(homeDir);
    printScan(state, positionals[0] || null, Number(flags.limit || 10));
    return;
  }

  if (command === "session") {
    const [provider, sessionId] = positionals;
    if (!provider || !sessionId) {
      printHelp();
      process.exitCode = 1;
      return;
    }
    printSession(buildState(homeDir), provider, sessionId, {
      verbose: flags.verbose === true,
      workspaceRoot
    });
    return;
  }

  if (command === "handoff") {
    const [provider, sessionId] = positionals;
    if (!provider || !sessionId) {
      printHelp();
      process.exitCode = 1;
      return;
    }
    const state = buildState(homeDir);
    const summary = getSessionSummary(state, provider, sessionId);
    if (!summary) {
      process.stderr.write("Session not found.\n");
      process.exitCode = 1;
      return;
    }

    const result = runCodexHandoff(state, provider, sessionId, workspaceRoot, { launch: flags.launch === true });
    if (flags.launch) {
      process.stdout.write(
        `Launched: ${result.launched ? "yes" : "no"}\n${result.command}\n${result.filePath}\n\n${summary.summary}\n`,
      );
      return;
    }

    process.stdout.write(
      `Handoff file: ${result.filePath}\nCodex command: ${result.command}\n\nContinue-here summary:\n${summary.summary}\n`,
    );
    return;
  }

  if (command === "import-history") {
    const [provider, sessionId] = positionals;
    if (!provider || !sessionId) {
      printHelp();
      process.exitCode = 1;
      return;
    }
    const result = importSessionExperimental(buildState(homeDir), provider, sessionId);
    if (result.error) {
      process.stderr.write(`${result.error}\n`);
      process.exitCode = 1;
      return;
    }
    process.stdout.write(
      `${result.reused ? "Experimental import already exists." : "Experimental import created."}\nThread ID: ${result.threadId}\nCommand: ${result.command}\nRollout: ${result.rolloutPath}\n`,
    );
    return;
  }

  if (command === "export") {
    const { outputPath, state } = exportState(getExportPath(workspaceRoot), homeDir);
    process.stdout.write(
      `Exported ${state.providers.map((provider) => `${provider.label}:${provider.count}`).join(" ")}\n${outputPath}\n`,
    );
    return;
  }

  if (command === "serve") {
    const port = Number(flags.port || 3717);
    const server = createViewerServer({ port, workspaceRoot, homeDir });
    const info = await server.listen();
    process.stdout.write(`Resume Any Chat running at ${info.url}\n`);
    return;
  }

  printHelp();
  process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error.message}\n`);
  process.exitCode = 1;
});
