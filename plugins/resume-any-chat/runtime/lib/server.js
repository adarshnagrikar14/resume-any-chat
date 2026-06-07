import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getExportPath, getWorkspaceRoot } from "./paths.js";
import {
  buildState,
  exportState,
  getSession,
  importSessionExperimental,
  runCodexHandoff,
  runNativeResume
} from "./state.js";
import { fileExists } from "./utils.js";

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch (error) {
        reject(error);
      }
    });
    request.on("error", reject);
  });
}

function writeJsonResponse(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8"
  });
  response.end(`${JSON.stringify(payload, null, 2)}\n`);
}

function writeTextResponse(response, statusCode, payload, contentType = "text/plain; charset=utf-8") {
  response.writeHead(statusCode, {
    "Cache-Control": "no-store",
    "Content-Type": contentType
  });
  response.end(payload);
}

function isUnderRoot(rootPath, candidatePath) {
  const relative = path.relative(rootPath, candidatePath);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function createViewerServer({ port = 3717, workspaceRoot = getWorkspaceRoot(), homeDir } = {}) {
  const runtimeDir = path.dirname(fileURLToPath(import.meta.url));
  const publicRoot = path.join(runtimeDir, "..", "public");
  let cachedState = buildState(homeDir);
  exportState(getExportPath(workspaceRoot), homeDir);

  function refreshState() {
    cachedState = buildState(homeDir);
    exportState(getExportPath(workspaceRoot), homeDir);
    return cachedState;
  }

  const server = http.createServer(async (request, response) => {
    const requestUrl = new URL(request.url || "/", `http://${request.headers.host || "127.0.0.1"}`);

    if (request.method === "GET" && requestUrl.pathname === "/api/state") {
      return writeJsonResponse(response, 200, {
        generatedAt: cachedState.generatedAt,
        providers: cachedState.providers,
        sessionsByProvider: cachedState.sessionsByProvider,
        workspaceRoot
      });
    }

    if (request.method === "POST" && requestUrl.pathname === "/api/refresh") {
      return writeJsonResponse(response, 200, refreshState());
    }

    if (request.method === "GET" && requestUrl.pathname.startsWith("/api/session/")) {
      const [, , , provider, sessionId] = requestUrl.pathname.split("/");
      const session = getSession(cachedState, provider, sessionId);
      if (!session) {
        return writeJsonResponse(response, 404, { error: "Session not found." });
      }
      return writeJsonResponse(response, 200, session);
    }

    if (request.method === "POST" && requestUrl.pathname === "/api/actions/native-resume") {
      try {
        const body = await readBody(request);
        const result = runNativeResume(cachedState, body.provider, body.sessionId);
        return writeJsonResponse(response, result.error ? 404 : 200, result);
      } catch (error) {
        return writeJsonResponse(response, 400, { error: error.message });
      }
    }

    if (request.method === "POST" && requestUrl.pathname === "/api/actions/codex-handoff") {
      try {
        const body = await readBody(request);
        const result = runCodexHandoff(cachedState, body.provider, body.sessionId, workspaceRoot, { launch: true });
        return writeJsonResponse(response, result.error ? 404 : 200, result);
      } catch (error) {
        return writeJsonResponse(response, 400, { error: error.message });
      }
    }

    if (request.method === "POST" && requestUrl.pathname === "/api/actions/import-codex-history-experimental") {
      try {
        const body = await readBody(request);
        const result = importSessionExperimental(cachedState, body.provider, body.sessionId);
        if (!result.error) {
          refreshState();
        }
        return writeJsonResponse(response, result.error ? 400 : 200, result);
      } catch (error) {
        return writeJsonResponse(response, 400, { error: error.message });
      }
    }

    const staticPath = requestUrl.pathname === "/" ? "/index.html" : requestUrl.pathname;
    const resolvedPath = path.resolve(publicRoot, staticPath.replace(/^\/+/, ""));

    if (!isUnderRoot(publicRoot, resolvedPath) || !fileExists(resolvedPath)) {
      return writeTextResponse(response, 404, "Not found.");
    }

    const extname = path.extname(resolvedPath);
    response.writeHead(200, {
      "Content-Type": MIME_TYPES[extname] || "application/octet-stream"
    });
    fs.createReadStream(resolvedPath).pipe(response);
    return undefined;
  });

  return {
    async listen() {
      await new Promise((resolve) => server.listen(port, resolve));
      return {
        port,
        url: `http://127.0.0.1:${port}`,
        workspaceRoot
      };
    },
    async close() {
      await new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    }
  };
}
