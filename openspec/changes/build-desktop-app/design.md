# Design

## Context

New project; see proposal.md for motivation. Facts that shape the approach, checked 2026-12-30 against docs.sea-lion.ai:

- The API at `https://api.sea-lion.ai/v1` is OpenAI-compatible: `chat/completions`, SSE streaming, `tools`.
- Reasoning arrives as `reasoning` or `reasoning_content`, on by default, toggled by `chat_template_kwargs.enable_thinking`. It counts toward output tokens.
- The context window is 262,144 tokens. Input can be text and images.
- The docs overview calls the flagship `Qwen-SEA-LION-v5-397B-A17B-IT`; the published weights are `...-397B-A17B-Plus`, with quantised variants. The docs say `/v1/models` is authoritative.
- Third-party pages report a trial limit of about 10 requests per minute. An agent loop can exceed this.

## Goals / Non-Goals

**Goals:** one codebase for Windows and Linux; a small trusted core that can be unit-tested without Electron; safe defaults for an agent with shell access.

**Non-Goals:** macOS builds (nothing prevents them later), OS-level sandboxing of commands, and compatibility with Claude Code plugins or hooks.

## Decisions

**Electron, React and TypeScript.** One engine renders the same on both systems, and terminal support is proven there. Tauri would give smaller downloads, but Linux WebKitGTK differences and a Rust toolchain add cost.

**Agent in the main process, renderer as a view.** The renderer runs with `sandbox`, `contextIsolation` and a strict CSP, and sees a narrow typed bridge. Main validates every IPC sender. Running the agent in the renderer would put model-controlled text next to file access.

**Own thin API client over `fetch`.** We need `reasoning` fields, partial tool-call assembly, `Retry-After` handling and abort. About 200 lines covers this without an SDK.

**Model resolution.** Preference is stored as `auto`. On connect, match IDs containing `sea-lion-v5-397b`, preferring `-IT`, then `-Plus`, then quantised variants. If there is no match, stop and ask. Silent fallback to 27B would mislead users.

**One session type for Chat and Code.** Both are a message list driven by the same loop. Chat has no project and no local tools; Code adds a folder, tools and permissions.

**Permission decision is a pure function** of mode, tool, arguments, session rules and real paths. Session rules for commands match the exact command string, so no shell parsing is trusted. Paths are resolved with `realpath` on the nearest existing ancestor.

**Shell per platform.** Commands use PowerShell on Windows and bash (or sh) on Linux, and the system prompt states which. Processes run in their own group and are killed as a tree.

**Rewind by file snapshots.** Before the first write to a file in each turn we save its earlier contents. This works without git and never touches the user's repository. Effects of shell commands are not covered, and the UI says so.

**Compaction** at 75% of the window, measured from the API's `usage`, falling back to an estimate. The full transcript stays on disk; only the model's view is replaced.

**Storage is one JSON file per session**, written atomically under the app data folder. SQLite would add a native module for little gain at this scale.

**`@lydell/node-pty`** ships prebuilt binaries for Windows and Linux, so users and CI need no compiler.

**Artifact preview** uses an iframe with `sandbox="allow-scripts"` (opaque origin) and a CSP of `default-src 'none'` with inline script and style only.

## Risks / Trade-offs

- [Approved commands can do anything the user can] → Ask mode is default, exact commands are shown, session rules are exact-match, Full access needs confirmation.
- [Prompt injection from files, pages or MCP servers] → tool results are labelled as untrusted in the system prompt; permissions are enforced in code and do not rely on the model.
- [Rate limits slow the agent] → visible waiting state, backoff, and several tool calls per model turn.
- [397B may not be served to trial keys] → clear message and explicit model choice; any OpenAI-compatible endpoint can be set.
- [DNS rebinding in web fetch] → resolve once, check every address, and connect to the checked address.
- [Linux without a keyring] → the key is kept in memory only.
