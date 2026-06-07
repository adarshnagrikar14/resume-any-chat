# Resume Any Chat

Local Skill + Plugin for browsing and continuing chat history from:

- `Codex`
- `Claude`
- `Antigravity`

## What It Does

- lists recent sessions by provider
- shows session details and meaningful recent turns
- supports native resume in the original CLI
- supports safe continuation in Codex through a handoff file
- offers an opt-in `Import into Codex History (Experimental)` path

## Repo Layout

```text
.agents/
  plugins/marketplace.json
  skills/resume-any-chat/
plugins/
  resume-any-chat/
    .codex-plugin/plugin.json
    runtime/
    skills/resume-any-chat/
    tests/
```

## Commands

From the repo root:

```bash
npm run latest
npm run session -- claude <session-id>
npm run handoff -- antigravity <session-id>
npm run import-history -- claude <session-id>
npm run export
npm run serve
npm test
```

## Platform Notes

- history discovery uses the current user home directory on Windows, macOS, and Linux
- viewer export files are written under `.generated/resume-any-chat/`
- visible native resume launch supports:
  - Windows via PowerShell
  - macOS via Terminal + AppleScript
  - Linux via common terminal launchers such as `x-terminal-emulator`, `gnome-terminal`, `konsole`, `xterm`, `alacritty`, or `kitty`

## Packaging Notes

- the repo skill lives in `.agents/skills/resume-any-chat/`
- the installable plugin lives in `plugins/resume-any-chat/`
- plugin metadata avoids machine-local paths and placeholder publisher values
- `agents/openai.yaml` keeps only the recommended interface fields used here

## Experimental Import

`Import into Codex History (Experimental)` is explicit and optional.

- default flow remains:
  - list
  - user picks a session
  - user chooses the next action
- safer continuation paths remain preferred:
  - `Continue Native`
  - `Continue in Codex`
