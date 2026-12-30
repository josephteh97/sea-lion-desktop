# Spec Delta

## Purpose

Defines the coding agent that works inside a user-chosen project folder, the tools it has, and how its changes are reviewed.

## ADDED Requirements

### Requirement: Agentic work loop
In a project session the app SHALL let the model call tools repeatedly until it answers without a tool call, the user stops it, or a step limit is reached.

#### Scenario: Multi-step task
- **WHEN** the model reads a file, edits it, then replies
- **THEN** each tool call and its result is shown in order, followed by the reply

#### Scenario: Malformed tool call
- **WHEN** the model sends arguments that do not match the tool's schema
- **THEN** the error is returned to the model and the session continues

#### Scenario: Stop during a command
- **WHEN** the user presses Stop while a command is running
- **THEN** the command and its child processes are terminated and the loop ends

### Requirement: Project tools
The agent SHALL be able to read, write, edit, list and search files, run shell commands, fetch a web page, keep a task list and delegate a read-only research task to a sub-agent.

#### Scenario: Edit target is ambiguous
- **WHEN** the text to replace occurs more than once and replace-all was not requested
- **THEN** the file is unchanged and the agent is told how many matches exist

#### Scenario: File changed since it was read
- **WHEN** a file was modified outside the agent after the agent read it
- **THEN** the edit is refused until the agent reads the file again

### Requirement: Project instructions
The agent SHALL load `SEALION.md`, or else `AGENTS.md` or `CLAUDE.md`, from the project root as standing instructions.

#### Scenario: Instructions present
- **WHEN** a project contains `SEALION.md`
- **THEN** its contents are included in every request for that project

### Requirement: File mentions
The prompt box SHALL suggest project files after `@` and include mentioned files with the prompt.

#### Scenario: Mention a file
- **WHEN** the user sends a prompt containing `@src/app.ts`
- **THEN** the contents of that file accompany the prompt

### Requirement: Slash commands
The prompt box SHALL offer built-in slash commands and commands defined as Markdown files in `.sealion/commands`.

#### Scenario: Custom command
- **WHEN** `.sealion/commands/review.md` exists and the user sends `/review auth`
- **THEN** the file's text is sent as the prompt with `$ARGUMENTS` replaced by `auth`

### Requirement: Context compaction
The app SHALL show how much of the context window is used and SHALL summarise older messages before the window is exceeded.

#### Scenario: Window nearly full
- **WHEN** usage passes the compaction threshold
- **THEN** older messages are replaced by a summary for the model while the visible history stays intact

### Requirement: Change review and rewind
The app SHALL show a diff for each file edit, list all files changed in a session, and restore files to their state before a chosen prompt.

#### Scenario: Rewind
- **WHEN** the user rewinds to an earlier prompt
- **THEN** files changed by the agent's file tools since then return to their earlier contents, and files it created are removed

#### Scenario: Changes made by commands
- **WHEN** a shell command modified files
- **THEN** the rewind dialog states that command effects are not reverted
