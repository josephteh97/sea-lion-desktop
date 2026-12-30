# Design

## Context

See proposal.md. The agent, API client and storage already avoid Electron imports, and the renderer reaches everything through one bridge (`call` and `onEvent`). Both make the core reusable.

## Goals / Non-Goals

**Goals:** one agent implementation behind three front ends; containment that needs no administrator rights; nothing new exposed until turned on.

**Non-Goals:** defending against another program already running as the same user; full read isolation on Windows.

## Decisions

**Linux sandbox: bubblewrap.** Read-only system, writable project, private `/tmp` and `/run`, separate PID and IPC namespaces, optional network namespace. It is packaged everywhere and needs no root. We probe it by running it, since some distributions restrict user namespaces.

**Windows sandbox: a low-integrity token and a job object.** Windows refuses writes from a low-integrity process to ordinary files and the registry. The helper is about 150 lines of C#, compiled with the compiler that ships with Windows. The project folder is labelled so that such processes may write to it, and the label is removed when the sandbox is turned off. AppContainer would also block reads and network, but common tools such as Node fail inside it because they inspect parent folders. The Windows sandbox therefore does not limit reading or network access, and the UI says so.

**Losing the sandbox asks, never downgrades.** The permission function gets an `unsandboxed` flag that forces a question, even in Full access.

**Hooks use Claude Code's shape** (event, matcher, command, exit code 2 blocks) so that existing scripts mostly carry over. They run outside the sandbox because the user wrote or trusted them. Trust in project hooks is tied to a hash of the file.

**Plugins are folders.** Both `plugin.json` and `.claude-plugin/plugin.json` are recognised. Install copies files and never runs any.

**Server over HTTP with server-sent events.** One POST endpoint mirrors the existing bridge, and an event stream mirrors `onEvent`. This needs no WebSocket dependency and passes through proxies. Sign-in trades the token for an HttpOnly, SameSite=Strict cookie; POSTs also check Origin.

**Sync is per-conversation files** under scrypt and AES-256-GCM, with the conversation ID authenticated. Deletions leave encrypted markers. Each device remembers the version it last synced, which is what makes conflicts detectable.

**The terminal client keeps its own data folder**, since two processes writing the same conversations would overwrite each other. Without a desktop keyring its API key is kept in a file only the user can read, or taken from `SEALION_API_KEY`.

## Risks / Trade-offs

- [The served interface amounts to remote control of the machine] → off by default, loopback by default, 256-bit token, and a warning that plain HTTP must go through a VPN, SSH tunnel or HTTPS proxy.
- [The Windows label lets other low-integrity programs write to the project] → explained in Settings and undone when turned off.
- [Package managers write caches outside the project] → caches are redirected to a private folder.
- [Sync folder providers create partial files] → files that fail authentication are skipped and retried.
