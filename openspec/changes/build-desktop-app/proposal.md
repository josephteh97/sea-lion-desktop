# Proposal

## Why

SEA-LION v5's 397B flagship is a strong tool-calling model for Southeast Asian languages, but it is reachable only through a web playground or raw API calls. People who want the Claude or Codex desktop experience (chat, a coding agent that edits a real project, and a terminal) have no equivalent for it on Windows or Linux.

## What Changes

- Add a desktop app for Windows and Linux with three workspaces: Chat, Code and Terminal.
- Talk to the SEA-LION API with streaming, visible reasoning, tool calls and image input, defaulting to the 397B model.
- Add a coding agent that reads, searches, edits and runs commands in a chosen folder, under user-controlled permission modes.
- Add change review: per-edit diffs, a project-wide changes view, and rewind to before any prompt.
- Add real terminal tabs, and let the user hand terminal output to the agent.
- Add MCP servers, project instruction files and custom slash commands for extension.
- Ship installers for Windows (NSIS, portable) and Linux (AppImage, deb), with CI.

Out of scope for this change: account sync, mobile and web clients, voice, image generation, cloud-hosted sessions, web search (needs a third-party search key), plugin marketplace, and OS-level command sandboxing.

## Capabilities

### New Capabilities

- `model-client`: connecting to the SEA-LION API, choosing a model, streaming, and handling failures
- `chat`: conversations, messages, attachments, history and artifact previews
- `coding-agent`: the agent loop, its tools, project context, slash commands and change review
- `agent-permissions`: what the agent may do without asking, and how approval works
- `mcp-servers`: connecting external tool servers to the agent
- `terminal`: interactive shell tabs inside the app
- `app-settings`: configuration, credential storage and appearance
- `desktop-distribution`: platform support, installers and process isolation

### Modified Capabilities

None. This is the first change in the project.

## Impact

- New repository: Electron main, preload and renderer code in TypeScript and React.
- External service: `https://api.sea-lion.ai/v1` (or any OpenAI-compatible endpoint the user configures). Prompts and any file contents the agent reads are sent there.
- The agent can change files and run programs on the user's machine, so permissions are a first-class capability.
