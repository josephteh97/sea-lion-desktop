# Tasks

## 1. Shared core

- [x] 1.1 Move settings, storage, agent and MCP setup into a core without Electron; verify existing unit and end-to-end tests pass
- [x] 1.2 Extend settings with secrets for search, voice and sync; verify a unit test shows none reach the settings view

## 2. Agent features

- [x] 2.1 Add the Windows helper and sandbox; verify tests that outside writes fail and project writes succeed
- [x] 2.2 Add the Linux sandbox; verify the same tests plus hidden credentials and blocked network
- [x] 2.3 Ask whenever a command would run uncontained; verify the permission table tests
- [x] 2.4 Add hooks and project trust; verify tests for blocking, context and changed files
- [x] 2.5 Add plugins and skills; verify tests for install, review, enable and removal
- [x] 2.6 Add web search; verify tests for each provider

## 3. Front ends

- [x] 3.1 Add the server with sign-in; verify tests for missing token, cross-site requests and previews
- [x] 3.2 Add the web bridge and phone layout; verify an end-to-end test at phone size
- [x] 3.3 Add the terminal client; verify tests for approval, scripted use, interruption and stripped control sequences
- [x] 3.4 Package the terminal client; verify it installs and runs from the package

## 4. Voice and sync

- [x] 4.1 Add dictation and reading aloud; verify a transcription test against a fake service
- [x] 4.2 Add encrypted sync; verify tests for two devices, conflicts, deletion and a wrong passphrase
- [x] 4.3 Add settings for all new features and document them; verify in the end-to-end test

## 5. Integration check

- [x] 5.1 Run all tests on Windows and Linux in CI; verify both pass
