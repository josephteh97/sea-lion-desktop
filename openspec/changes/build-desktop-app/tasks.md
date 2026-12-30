# Tasks

## 1. Foundation

- [x] 1.1 Scaffold Electron, React and TypeScript with typecheck, build and test scripts; verify `npm run build` succeeds
- [x] 1.2 Create the isolated window and typed IPC bridge; verify in the end-to-end test that the renderer has no Node access
- [x] 1.3 Implement settings with encrypted key storage; verify unit tests show the key never appears in the settings file or renderer view
- [x] 1.4 Implement atomic session storage with search, rename, pin, delete and export; verify unit tests

## 2. Model client

- [x] 2.1 Implement SSE streaming with content, reasoning, tool-call assembly and usage; verify unit tests with split chunks
- [x] 2.2 Implement model listing and 397B resolution; verify unit tests for each naming variant and the missing case
- [x] 2.3 Implement retry, Retry-After and abort; verify unit tests

## 3. Agent

- [x] 3.1 Implement file, search, command, fetch, task-list and sub-agent tools; verify unit tests
- [x] 3.2 Implement the permission decision including path and link escapes; verify unit tests for every mode
- [x] 3.3 Implement the loop with approvals, stop and step limit; verify unit tests with a scripted model
- [x] 3.4 Implement project instructions, mentions, slash commands and compaction; verify unit tests
- [x] 3.5 Implement snapshots and rewind; verify unit tests restore edited and created files
- [x] 3.6 Implement MCP servers; verify a unit test against a real stdio server

## 4. Interface

- [x] 4.1 Build the shell, sidebar, history and settings; verify in the end-to-end test
- [x] 4.2 Build messages, reasoning, code blocks, attachments and artifact preview; verify in the end-to-end test
- [x] 4.3 Build the Code workspace: tool cards, approvals, modes, file tree, editor and changes view; verify an approved edit reaches disk in the end-to-end test
- [x] 4.4 Build terminal tabs and Add to prompt; verify a command's output appears in the end-to-end test

## 5. Distribution

- [x] 5.1 Configure Windows packages; verify the end-to-end test passes against the packaged app
- [x] 5.4 Build AppImage and deb on Linux; verify the CI run on Ubuntu passes its unit and end-to-end tests and produces both
- [x] 5.2 Add CI for tests on both systems and draft releases on tags; verify the workflow file parses
- [x] 5.3 Write README, security notes and contributing guide; verify the documented commands run

## 6. Integration check

- [ ] 6.1 Run the full flow against the live SEA-LION API with a real key; verify streaming, reasoning and a tool call on the 397B model
