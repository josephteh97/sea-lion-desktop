# Spec Delta

## Purpose

Defines how conversations get their names.

## ADDED Requirements

### Requirement: Automatic names
The app SHALL name a conversation by its topic after the first answer, SHALL reconsider the name as the conversation grows, and SHALL save it.

#### Scenario: First answer
- **WHEN** the first answer finishes
- **THEN** the list shows a short topic in the user's language

#### Scenario: The topic changes
- **WHEN** five more messages have been sent
- **THEN** the name is reconsidered

#### Scenario: Naming fails
- **WHEN** the naming request fails
- **THEN** the conversation is unaffected and keeps its name

### Requirement: The user's name wins
The app MUST NOT replace a name typed by the user.

#### Scenario: Renamed conversation
- **WHEN** the user has renamed a conversation
- **THEN** later answers do not change the name
