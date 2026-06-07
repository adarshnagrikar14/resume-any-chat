const pageSize = 10;
const state = {
  activeProvider: "codex",
  apiState: null,
  currentPage: 1,
  searchText: "",
  selectedSessionId: null,
  sessionCache: new Map(),
  transcriptMode: "meaningful"
};

const elements = {
  actionOutput: document.querySelector("#actionOutput"),
  codexHandoffButton: document.querySelector("#codexHandoffButton"),
  detailsList: document.querySelector("#detailsList"),
  fullViewButton: document.querySelector("#fullViewButton"),
  generatedAt: document.querySelector("#generatedAt"),
  importExperimentalButton: document.querySelector("#importExperimentalButton"),
  meaningfulViewButton: document.querySelector("#meaningfulViewButton"),
  messageCountPill: document.querySelector("#messageCountPill"),
  nativeResumeButton: document.querySelector("#nativeResumeButton"),
  nextPageButton: document.querySelector("#nextPageButton"),
  outputMode: document.querySelector("#outputMode"),
  pageLabel: document.querySelector("#pageLabel"),
  prevPageButton: document.querySelector("#prevPageButton"),
  providerTabs: document.querySelector("#providerTabs"),
  refreshButton: document.querySelector("#refreshButton"),
  searchInput: document.querySelector("#searchInput"),
  sessionCount: document.querySelector("#sessionCount"),
  sessionList: document.querySelector("#sessionList"),
  sessionMeta: document.querySelector("#sessionMeta"),
  sessionTitle: document.querySelector("#sessionTitle"),
  summariseButton: document.querySelector("#summariseButton"),
  toast: document.querySelector("#toast"),
  toolCountPill: document.querySelector("#toolCountPill"),
  transcript: document.querySelector("#transcript"),
  workspaceRoot: document.querySelector("#workspaceRoot"),
  workspaceStatusBadge: document.querySelector("#workspaceStatusBadge")
};

function showToast(message) {
  elements.toast.hidden = false;
  elements.toast.textContent = message;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    elements.toast.hidden = true;
  }, 3200);
}

function formatDate(value) {
  if (!value) {
    return "Unknown";
  }

  const date = new Date(value);
  const diffMs = Date.now() - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHr  = Math.floor(diffMin / 60);

  const TWELVE_HOURS = 12 * 60 * 60 * 1000;

  if (diffMs < 0) {
    // future date — fall through to absolute
  } else if (diffSec < 60) {
    return "just now";
  } else if (diffMin < 60) {
    return `${diffMin}m ago`;
  } else if (diffMs < TWELVE_HOURS) {
    const mins = diffMin % 60;
    return mins > 0 ? `${diffHr}h ${mins}m ago` : `${diffHr}h ago`;
  }

  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function getVisibleSessions() {
  const sessions = state.apiState?.sessionsByProvider?.[state.activeProvider] || [];
  const query = state.searchText.trim().toLowerCase();
  if (!query) {
    return sessions;
  }
  return sessions.filter((session) =>
    `${session.title} ${session.preview} ${session.id}`.toLowerCase().includes(query),
  );
}

function getPageSessions() {
  const sessions = getVisibleSessions();
  const start = (state.currentPage - 1) * pageSize;
  return sessions.slice(start, start + pageSize);
}

function getCurrentSession() {
  if (!state.selectedSessionId) {
    return null;
  }
  return state.sessionCache.get(`${state.activeProvider}:${state.selectedSessionId}`) || null;
}

function computeWorkspaceStatus(session) {
  const workspaceRoot = normalizeComparablePath(state.apiState?.workspaceRoot);
  const sessionCwd = normalizeComparablePath(session?.cwd);

  if (!workspaceRoot || !sessionCwd) {
    return {
      className: "",
      label: "Workspace unknown",
      summary: "Workspace relationship is unknown."
    };
  }

  if (workspaceRoot === sessionCwd) {
    return {
      className: "same",
      label: "Same workspace",
      summary: "Session cwd matches the current workspace."
    };
  }

  if (isSameOrNestedPath(workspaceRoot, sessionCwd) || isSameOrNestedPath(sessionCwd, workspaceRoot)) {
    return {
      className: "related",
      label: "Related workspace",
      summary: "Session cwd is related to the current workspace."
    };
  }

  return {
    className: "different",
    label: "Different workspace",
    summary: "Session cwd differs from the current workspace."
  };
}

function normalizeComparablePath(value) {
  const text = String(value ?? "").trim().replace(/[\\/]+$/, "");
  if (!text) {
    return "";
  }
  return text.includes("\\") ? text.toLowerCase() : text;
}

function isSameOrNestedPath(basePath, candidatePath) {
  if (!basePath || !candidatePath) {
    return false;
  }

  return (
    candidatePath === basePath ||
    candidatePath.startsWith(`${basePath}\\`) ||
    candidatePath.startsWith(`${basePath}/`)
  );
}

function getMeaningfulMessages(session) {
  const meaningful = session.messages.filter(
    (message) => message.role === "user" || (message.role === "assistant" && message.kind === "text"),
  );
  return meaningful.length ? meaningful : session.messages.filter((message) => message.kind !== "thinking");
}

function buildSummary(session) {
  const workspaceStatus = computeWorkspaceStatus(session);
  const meaningful = getMeaningfulMessages(session).slice(-6);
  const lines = [
    `${session.providerLabel} | ${session.title}`,
    `Session ID: ${session.id}`,
    `Updated: ${formatDate(session.updatedAt)}`,
    `Workspace: ${workspaceStatus.summary}`,
    `Native resume: ${session.nativeResumeCommand}`,
    "",
    "Recent context:"
  ];

  for (const message of meaningful) {
    lines.push(`- ${message.role}: ${message.content.slice(0, 220)}`);
  }

  return lines.join("\n");
}

function renderProviderTabs() {
  const providers = state.apiState?.providers || [];
  elements.providerTabs.innerHTML = "";

  for (const provider of providers) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `provider-tab ${provider.id === state.activeProvider ? "active" : ""}`;
    button.innerHTML = `
      <span>${provider.label}</span>
      <span class="provider-count">${provider.count}</span>
    `;
    button.addEventListener("click", async () => {
      state.activeProvider = provider.id;
      state.currentPage = 1;
      state.selectedSessionId = null;
      renderProviderTabs();
      renderSessionList();
      await autoSelectFirstSession();
    });
    elements.providerTabs.appendChild(button);
  }
}

function renderSessionList() {
  const visibleSessions = getVisibleSessions();
  const pageSessions = getPageSessions();
  const pageCount = Math.max(1, Math.ceil(visibleSessions.length / pageSize));

  if (state.currentPage > pageCount) {
    state.currentPage = pageCount;
  }

  elements.sessionCount.textContent = `${visibleSessions.length} session${visibleSessions.length === 1 ? "" : "s"}`;
  elements.pageLabel.textContent = `Page ${state.currentPage} / ${pageCount}`;
  elements.prevPageButton.disabled = state.currentPage === 1;
  elements.nextPageButton.disabled = state.currentPage === pageCount;
  elements.sessionList.innerHTML = "";

  if (!pageSessions.length) {
    elements.sessionList.innerHTML = `<div class="session-item"><div class="session-preview">No sessions match this view.</div></div>`;
    return;
  }

  for (const session of pageSessions) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = `session-item ${session.id === state.selectedSessionId ? "active" : ""}`;
    item.setAttribute("role", "listitem");
    item.innerHTML = `
      <div class="session-row">
        <span class="session-id">${escapeHtml(session.id)}</span>
        <span class="session-msg-count">${session.messageCount} msgs</span>
      </div>
      <h3>${escapeHtml(session.title)}</h3>
      <div class="session-preview">${escapeHtml(session.preview || "No last message available.")}</div>
      <div class="session-meta-row">
        <span>${escapeHtml(formatDate(session.updatedAt))}</span>
        <span>${session.toolCallCount} tools</span>
      </div>
    `;
    item.addEventListener("click", async () => {
      state.selectedSessionId = session.id;
      renderSessionList();
      await loadSessionDetails();
    });
    elements.sessionList.appendChild(item);
  }
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || "Request failed.");
  }
  return payload;
}

async function loadSessionDetails() {
  if (!state.selectedSessionId) {
    return;
  }

  const cacheKey = `${state.activeProvider}:${state.selectedSessionId}`;
  let session = state.sessionCache.get(cacheKey);
  if (!session) {
    session = await fetchJson(`/api/session/${state.activeProvider}/${encodeURIComponent(state.selectedSessionId)}`);
    state.sessionCache.set(cacheKey, session);
  }
  renderSessionDetails(session);
}

function renderTranscript(session) {
  const messages = state.transcriptMode === "meaningful" ? getMeaningfulMessages(session) : session.messages;
  const inner = document.createElement("div");
  inner.className = "transcript";

  for (const message of messages) {
    const article = document.createElement("article");
    article.className = `message ${message.role}`;
    const kindLabel = message.kind && message.kind !== "text" ? ` / ${message.kind}` : "";
    article.innerHTML = `
      <div class="message-header">
        <span class="message-role">${escapeHtml(message.role + kindLabel)}</span>
        <span class="message-time">${escapeHtml(formatDate(message.createdAt))}</span>
      </div>
      <pre>${escapeHtml(message.content)}</pre>
    `;
    inner.appendChild(article);
  }

  elements.transcript.className = "transcript-scroll";
  elements.transcript.innerHTML = "";
  elements.transcript.appendChild(inner);
}

function renderSessionDetails(session) {
  const workspaceStatus = computeWorkspaceStatus(session);
  elements.sessionTitle.textContent = session.title;
  elements.sessionMeta.textContent = `${session.providerLabel} | ${formatDate(session.updatedAt)} | ${session.cwd || "No cwd detected"}`;
  elements.messageCountPill.textContent = `${session.messageCount} messages`;
  elements.toolCountPill.textContent = `${session.toolCallCount} tools`;
  elements.workspaceStatusBadge.textContent = workspaceStatus.label;
  elements.workspaceStatusBadge.className = `status-badge ${workspaceStatus.className}`;
  elements.actionOutput.textContent = buildSummary(session);
  elements.outputMode.textContent = "Summary";
  elements.nativeResumeButton.disabled = false;
  elements.codexHandoffButton.disabled = false;
  elements.summariseButton.disabled = false;
  elements.importExperimentalButton.disabled = session.provider === "codex";

  elements.detailsList.innerHTML = `
    <div><dt>Provider</dt><dd>${escapeHtml(session.providerLabel)}</dd></div>
    <div><dt>Session ID</dt><dd>${escapeHtml(session.id)}</dd></div>
    <div><dt>Path</dt><dd>${escapeHtml(session.path || "Unknown")}</dd></div>
    <div><dt>CWD</dt><dd>${escapeHtml(session.cwd || "Unknown")}</dd></div>
  `;

  renderTranscript(session);
}

async function autoSelectFirstSession() {
  const sessions = getPageSessions();
  if (!sessions.length) {
    elements.sessionTitle.textContent = "No session selected";
    elements.sessionMeta.textContent = "No session available for this filter.";
    elements.transcript.className = "transcript-empty";
    elements.transcript.innerHTML = "No sessions available.";
    elements.nativeResumeButton.disabled = true;
    elements.codexHandoffButton.disabled = true;
    elements.summariseButton.disabled = true;
    elements.importExperimentalButton.disabled = true;
    elements.workspaceStatusBadge.textContent = "No session";
    elements.workspaceStatusBadge.className = "status-badge";
    elements.actionOutput.textContent = "Pick a session, then choose an action.";
    elements.outputMode.textContent = "Idle";
    return;
  }

  if (!state.selectedSessionId || !sessions.some((session) => session.id === state.selectedSessionId)) {
    state.selectedSessionId = sessions[0].id;
  }

  renderSessionList();
  await loadSessionDetails();
}

async function refreshState() {
  state.apiState = await fetchJson("/api/state");
  elements.generatedAt.textContent = formatDate(state.apiState.generatedAt);
  elements.workspaceRoot.textContent = state.apiState.workspaceRoot || "Unknown";
  renderProviderTabs();
  renderSessionList();
  await autoSelectFirstSession();
}

elements.searchInput.addEventListener("input", async (event) => {
  state.searchText = event.target.value;
  state.currentPage = 1;
  renderSessionList();
  await autoSelectFirstSession();
});

elements.prevPageButton.addEventListener("click", async () => {
  state.currentPage = Math.max(1, state.currentPage - 1);
  renderSessionList();
  await autoSelectFirstSession();
});

elements.nextPageButton.addEventListener("click", async () => {
  state.currentPage += 1;
  renderSessionList();
  await autoSelectFirstSession();
});

elements.refreshButton.addEventListener("click", async () => {
  await fetchJson("/api/refresh", { method: "POST" });
  state.sessionCache.clear();
  await refreshState();
  showToast("History index refreshed.");
});

elements.meaningfulViewButton.addEventListener("click", () => {
  state.transcriptMode = "meaningful";
  elements.meaningfulViewButton.classList.add("active");
  elements.fullViewButton.classList.remove("active");
  const session = getCurrentSession();
  if (session) {
    renderTranscript(session);
  }
});

elements.fullViewButton.addEventListener("click", () => {
  state.transcriptMode = "full";
  elements.fullViewButton.classList.add("active");
  elements.meaningfulViewButton.classList.remove("active");
  const session = getCurrentSession();
  if (session) {
    renderTranscript(session);
  }
});

elements.nativeResumeButton.addEventListener("click", async () => {
  if (!state.selectedSessionId) {
    return;
  }
  const result = await fetchJson("/api/actions/native-resume", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: state.activeProvider,
      sessionId: state.selectedSessionId
    })
  });
  elements.actionOutput.textContent = result.command || "Native resume prepared.";
  elements.outputMode.textContent = "Continue Native";
  showToast(result.warning || (result.launched ? "Native CLI launched." : "Native resume prepared."));
});

elements.codexHandoffButton.addEventListener("click", async () => {
  if (!state.selectedSessionId) {
    return;
  }
  const result = await fetchJson("/api/actions/codex-handoff", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: state.activeProvider,
      sessionId: state.selectedSessionId
    })
  });
  elements.actionOutput.textContent = `${result.command}\n\nHandoff file:\n${result.filePath}`;
  elements.outputMode.textContent = "Continue in Codex";
  showToast(result.launched ? "Codex handoff launched." : "Codex handoff prepared.");
});

elements.summariseButton.addEventListener("click", () => {
  const session = getCurrentSession();
  if (!session) {
    return;
  }
  elements.actionOutput.textContent = buildSummary(session);
  elements.outputMode.textContent = "Summarise";
  showToast("Summary prepared.");
});

elements.importExperimentalButton.addEventListener("click", async () => {
  if (!state.selectedSessionId) {
    return;
  }
  const result = await fetchJson("/api/actions/import-codex-history-experimental", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: state.activeProvider,
      sessionId: state.selectedSessionId
    })
  });
  elements.actionOutput.textContent = `${result.command}\n\nImported thread id:\n${result.threadId}\n\nRollout file:\n${result.rolloutPath}`;
  elements.outputMode.textContent = "Experimental Import";
  showToast(result.reused ? "Experimental Codex-history import already exists." : "Experimental Codex-history import created.");
});

refreshState().catch((error) => {
  elements.transcript.className = "transcript-empty";
  elements.transcript.innerHTML = escapeHtml(error.message);
});
