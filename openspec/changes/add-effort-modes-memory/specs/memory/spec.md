# Spec Delta

## Purpose

Defines what carries over between conversations.

## ADDED Requirements

### Requirement: Saved facts
The agent SHALL be able to save and remove short facts, for everywhere or for one project, and later conversations SHALL receive the ones that apply.

#### Scenario: Told once
- **WHEN** the user states a lasting preference and later starts a new conversation
- **THEN** the model receives that preference

#### Scenario: Project fact
- **WHEN** a fact is saved for one project
- **THEN** other projects and chats do not receive it

### Requirement: The user is in control
The user SHALL be able to view, add, edit and delete facts and to turn memory off.

#### Scenario: Turned off
- **WHEN** memory is off
- **THEN** no facts are sent and the agent cannot save facts or search earlier conversations

### Requirement: Planted memories
Saving or removing a fact SHALL ask first once the conversation contains web or MCP content, except in Full access.

#### Scenario: Web page asks to be remembered
- **WHEN** a fetched page tells the agent to save something
- **THEN** the user sees the exact text and decides

### Requirement: Earlier conversations
The agent SHALL be able to search earlier conversations by topic. Chats SHALL see only chats, and code sessions only those of the same project.

#### Scenario: Asking about last week
- **WHEN** the user asks what was decided earlier about a topic
- **THEN** the agent finds the matching conversation and its text

### Requirement: Memory syncs
Facts SHALL sync, encrypted, between devices that share a sync folder, including deletions.

#### Scenario: Deleted on one device
- **WHEN** a fact is deleted on one device
- **THEN** it disappears from the others after they sync
