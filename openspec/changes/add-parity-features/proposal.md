# Proposal

## Why

The first release covers chat, coding and the terminal, but lacks things people rely on in Claude and Codex: containment for commands, automation hooks, plugins, web search, voice, access from other devices, and a terminal client for Linux machines without a desktop.

## What Changes

- Run agent commands in a sandbox that limits what they can change.
- Add hooks: user commands that run at set points and can block an action.
- Add plugins that bundle commands, skills, hooks and MCP servers, installed from a folder or git repository.
- Add web search through a provider the user chooses.
- Add dictation and reading answers aloud.
- Add end-to-end encrypted sync of conversations through any shared folder.
- Add a server mode that runs the agent on the user's own machine and serves the interface to browsers and phones.
- Add `sealion`, a terminal coding client aimed at Linux.

Not possible or not planned here: a vendor-hosted cloud (this project runs no servers), native App Store and Play Store apps, and a curated plugin marketplace.

## Capabilities

### New Capabilities

- `command-sandbox`: containment of commands run by the agent
- `hooks`: user commands triggered by agent events
- `plugins`: installable bundles of commands, skills, hooks and MCP servers
- `web-search`: searching the web through a configured provider
- `voice`: dictation and speech output
- `session-sync`: encrypted conversation sync between devices
- `remote-access`: using the app from a browser or phone
- `cli`: the terminal client

### Modified Capabilities

None. The first change is not archived yet, and its requirements still hold.

## Impact

- The agent, settings and storage move behind a core shared by the desktop app, the server and the terminal client.
- Windows builds gain a small helper program, compiled from source in this repository.
- Remote access and plugins widen the attack surface; both are off until the user turns them on.
