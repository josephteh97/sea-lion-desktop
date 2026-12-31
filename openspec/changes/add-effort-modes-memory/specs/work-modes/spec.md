# Spec Delta

## Purpose

Extends the permission modes with Auto and brings Plan, Manual and Auto to Chat.

## ADDED Requirements

### Requirement: Auto mode
In Auto mode the agent SHALL edit project files and run sandboxed commands without asking, and SHALL still ask for anything outside the project, without a sandbox, or recognised as risky.

#### Scenario: Contained command
- **WHEN** the agent runs the project's tests in the sandbox
- **THEN** they run without asking

#### Scenario: No sandbox
- **WHEN** the sandbox is turned off or unavailable
- **THEN** every command asks

#### Scenario: Risky command
- **WHEN** the agent runs `git push` or deletes files with a command
- **THEN** the user is asked first

#### Scenario: Invented address
- **WHEN** the agent fetches an address that appears in no user message or web result
- **THEN** the user is asked first

### Requirement: Modes in Chat and Code
Plan, Manual and Auto SHALL be selectable in both Chat and Code, before and during a conversation.

#### Scenario: Chosen before the first message
- **WHEN** the user picks Plan and then starts a chat
- **THEN** the first answer is a plan

### Requirement: From plan to work
After an answer in Plan mode the app SHALL offer to carry out the plan in Auto or Manual mode.

#### Scenario: Start in Auto
- **WHEN** the user chooses to start in Auto
- **THEN** the mode changes and the agent begins
