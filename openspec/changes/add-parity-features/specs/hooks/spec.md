# Spec Delta

## Purpose

Defines user commands that run automatically at set points in the agent's work.

## ADDED Requirements

### Requirement: Event hooks
The app SHALL run configured commands on session start, prompt submission, before and after each tool, and when the agent finishes, passing event details as JSON on standard input.

#### Scenario: Block a tool
- **WHEN** a before-tool hook exits with code 2
- **THEN** the tool does not run, in any mode, and the hook's error output is given to the agent

#### Scenario: Add context
- **WHEN** a prompt hook prints text and succeeds
- **THEN** that text accompanies the prompt

### Requirement: Trust before project hooks
Hooks found in a project MUST NOT run until the user has seen their commands and trusted them, and any change to them SHALL require trust again.

#### Scenario: Newly opened project
- **WHEN** the user opens a project that defines hooks
- **THEN** none run until the user trusts them
