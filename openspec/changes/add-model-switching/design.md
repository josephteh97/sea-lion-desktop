# Design

## Context

The endpoint lists its models without saying which can chat, use tools or read images. Some servers report a context size.

## Goals / Non-Goals

**Goals:** switching in one step on every front end; honest percentages.

**Non-Goals:** a model per conversation; publishing to PyPI.

## Decisions

- The list is fetched once per key and endpoint, because requests are rate limited. Guard and embedding models are left out by name.
- The context size is the smaller of the user's setting and what the server reports. Output is limited to half of a reported size.
- If a model rejects tools, chats continue without them. Code sessions show the error, since they cannot work without tools.
- The pip package is a wheel of the compiled agent plus a small launcher. Node.js comes from `nodejs-wheel-binaries`, so nothing else has to be installed.

## Risks / Trade-offs

- A server that reports no size leaves the percentage based on the setting → the setting can be changed.
- `nodejs-wheel-binaries` is maintained by a third party → it is limited to one major version.
