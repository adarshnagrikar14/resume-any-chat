import { spawn, spawnSync } from "node:child_process";
import { psQuote } from "./utils.js";

function shellSingleQuote(value) {
  return `'${String(value ?? "").replace(/'/g, `'\"'\"'`)}'`;
}

function appleScriptQuote(value) {
  return `"${String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')}"`;
}

function commandExists(command) {
  const checker = process.platform === "win32" ? "where" : "which";
  const result = spawnSync(checker, [command], { stdio: "ignore" });
  return result.status === 0;
}

function launchDetached(command, args) {
  const child = spawn(command, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: false
  });
  child.unref();
}

function launchMacTerminal(command, cwd) {
  const scriptCommand = `cd ${shellSingleQuote(cwd)} && ${command}`;
  launchDetached("osascript", [
    "-e",
    `tell application "Terminal" to do script ${appleScriptQuote(scriptCommand)}`,
    "-e",
    'tell application "Terminal" to activate'
  ]);
}

function launchLinuxTerminal(command, cwd) {
  const scriptCommand = `cd ${shellSingleQuote(cwd)} && ${command}`;
  const candidates = [
    { command: "x-terminal-emulator", args: ["-e", "bash", "-lc", scriptCommand] },
    { command: "gnome-terminal", args: ["--", "bash", "-lc", scriptCommand] },
    { command: "konsole", args: ["-e", "bash", "-lc", scriptCommand] },
    { command: "xterm", args: ["-e", "bash", "-lc", scriptCommand] },
    { command: "alacritty", args: ["-e", "bash", "-lc", scriptCommand] },
    { command: "kitty", args: ["bash", "-lc", scriptCommand] }
  ];

  for (const candidate of candidates) {
    if (!commandExists(candidate.command)) {
      continue;
    }
    launchDetached(candidate.command, candidate.args);
    return candidate.command;
  }

  return null;
}

export function launchVisibleTerminal(command, cwd) {
  try {
    if (process.platform === "win32") {
      const script = `Start-Process -FilePath powershell.exe -WorkingDirectory ${psQuote(
        cwd,
      )} -ArgumentList @('-NoExit','-Command',${psQuote(command)})`;
      launchDetached("powershell.exe", ["-NoProfile", "-Command", script]);
      return {
        launched: true,
        command,
        cwd
      };
    }

    if (process.platform === "darwin") {
      launchMacTerminal(command, cwd);
      return {
        launched: true,
        command,
        cwd
      };
    }

    const launcher = launchLinuxTerminal(command, cwd);
    if (launcher) {
      return {
        launched: true,
        command,
        cwd
      };
    }

    return {
      launched: false,
      warning: "No supported visible terminal launcher was found on this system.",
      command,
      cwd
    };
  } catch (error) {
    return {
      launched: false,
      warning: error.message || "Failed to launch a visible terminal.",
      command,
      cwd
    };
  }
}
