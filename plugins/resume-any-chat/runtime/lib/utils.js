import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function fileExists(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export function safeStat(filePath) {
  try {
    return fs.statSync(filePath);
  } catch {
    return null;
  }
}

export function readText(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

export function writeText(filePath, value) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, value, "utf8");
}

export function writeJson(filePath, value) {
  writeText(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

export function readJson(filePath, fallback = null) {
  if (!fileExists(filePath)) {
    return fallback;
  }
  try {
    return JSON.parse(readText(filePath));
  } catch {
    return fallback;
  }
}

export function readJsonLines(filePath) {
  if (!fileExists(filePath)) {
    return [];
  }

  return readText(filePath)
    .split(/\r?\n/)
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.trim())
    .map(({ line, index }) => {
      try {
        return JSON.parse(line);
      } catch {
        return { __parseError: true, __lineNumber: index + 1, __raw: line };
      }
    });
}

export function walkFiles(rootDir, matcher) {
  const results = [];

  function visit(currentDir) {
    let entries = [];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        visit(fullPath);
        continue;
      }
      if (!matcher || matcher(fullPath, entry)) {
        results.push(fullPath);
      }
    }
  }

  if (fileExists(rootDir)) {
    visit(rootDir);
  }

  return results;
}

export function normalizeText(value) {
  return String(value ?? "")
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

export function stripAnsi(value) {
  return String(value ?? "").replace(
    // eslint-disable-next-line no-control-regex
    /\u001b\[[0-9;]*m/g,
    "",
  );
}

export function truncate(value, max = 160) {
  const text = normalizeText(value);
  if (text.length <= max) {
    return text;
  }
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

export function isoOrNull(value) {
  if (!value) {
    return null;
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString();
}

export function pickFirstNonEmpty(...values) {
  for (const value of values) {
    const normalized = normalizeText(value);
    if (normalized) {
      return normalized;
    }
  }
  return "";
}

export function slugify(value) {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
}

export function extractTaggedBlock(value, tagName) {
  const text = String(value ?? "");
  const regex = new RegExp(`<${tagName}>([\\s\\S]*?)</${tagName}>`, "i");
  const match = text.match(regex);
  return match ? normalizeText(match[1]) : "";
}

export function guessTitleFromText(value, fallback = "Untitled session") {
  const text = normalizeText(value);
  if (!text) {
    return fallback;
  }

  const lines = text
    .split("\n")
    .map((line) => line.replace(/^[-*>\s#`]+/, "").trim())
    .filter(Boolean);

  return truncate(lines[0] || fallback, 80);
}

export function sampleLines(value, count = 6) {
  return normalizeText(value)
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .slice(0, count)
    .join("\n");
}

export function uniqueBy(items, keyFn) {
  const seen = new Set();
  const results = [];

  for (const item of items) {
    const key = keyFn(item);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    results.push(item);
  }

  return results;
}

export function sortSessionsByUpdatedAt(sessions) {
  return [...sessions].sort((left, right) => {
    const leftValue = new Date(left.updatedAt || left.startedAt || 0).getTime();
    const rightValue = new Date(right.updatedAt || right.startedAt || 0).getTime();
    return rightValue - leftValue;
  });
}

export function formatLocalDate(value) {
  if (!value) {
    return "Unknown";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }

  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function summarizeJson(value, max = 240) {
  try {
    return truncate(JSON.stringify(value, null, 2), max);
  } catch {
    return truncate(String(value ?? ""), max);
  }
}

export function toKey(provider, id) {
  return `${provider}:${id}`;
}

export function psQuote(value) {
  return `'${String(value ?? "").replace(/'/g, "''")}'`;
}

export function escapeDoubleQuotes(value) {
  return String(value ?? "").replace(/(["\\])/g, "\\$1");
}

export function homeSubPath(homeDir, relativePath) {
  return path.join(homeDir, ...relativePath.split("/"));
}

export function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

export function toExtendedWindowsPath(filePath) {
  const normalized = path.resolve(filePath);
  if (process.platform !== "win32") {
    return normalized;
  }
  return normalized.startsWith("\\\\?\\") ? normalized : `\\\\?\\${normalized}`;
}

export function generateUuidV7Like() {
  const timestamp = BigInt(Date.now());
  const bytes = crypto.randomBytes(16);

  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = Number((timestamp >> BigInt((5 - index) * 8)) & 0xffn);
  }

  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function formatRolloutFileTimestamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}
