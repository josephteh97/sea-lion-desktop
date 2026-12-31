# Design

## Context

All front ends share one core, so behaviour belongs there and each front end only adds controls.

## Goals / Non-Goals

**Goals:** the same controls everywhere; no silent loss of safety in Auto; names and memory that survive restarts and sync.

**Non-Goals:** a native phone app; a second model that judges commands; Docker.

## Decisions

**Effort.** The SEA-LION API documents only `enable_thinking`. Low and Medium also send `reasoning_effort` and `thinking_token_budget`, which vLLM servers understand, and ask for brief thinking in the system prompt. If a server rejects the extra fields the request is repeated without them, and they are left out from then on. High sends nothing, so the model's own default applies.

**Auto.** Commands run without asking only when they are actually contained by the sandbox. Commands that look like they delete, publish, use the network, change git state or touch `.git` and `.sealion` still ask. That check is a pattern list, so it prevents accidents rather than attacks; the sandbox is the boundary. Web pages open without asking only if their exact address came from the user or from an earlier web result, so an address cannot be made up to carry data out.

On Windows, `.git/hooks`, `.git/config` and `.sealion` now keep their normal integrity label, matching the read-only mounts on Linux.

**Names.** A small request after an answer, without thinking and without retries. A name the user typed is never replaced. Failures are ignored and tried again after the next answer.

**Memory.** The agent saves facts with a tool, so each one is visible in the conversation. After a conversation has read the web or used an MCP server, saving asks first, because such text could try to plant a false memory. Entries carry an ID, a time and a deletion mark, so devices merge them without conflicts. Earlier conversations are searched locally: chats see chats, and code sessions see sessions of the same project.

## Risks / Trade-offs

- The server may ignore the budget → the prompt guidance still applies, and the documentation says so.
- On Windows a contained command can still read files and use the network → stated in the app and in SECURITY.md.
- Memory is sent to the model provider with each conversation → it can be viewed, edited and turned off.
