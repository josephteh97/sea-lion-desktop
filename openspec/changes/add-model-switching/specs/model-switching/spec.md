# Spec Delta

## Purpose

Defines how the user switches models.

## ADDED Requirements

### Requirement: Model list
The app and the terminal agent SHALL list the chat models the key can use, and a choice SHALL apply from the next message.

#### Scenario: Switch during a conversation
- **WHEN** the user picks another model and sends a message
- **THEN** that model answers with the conversation so far

#### Scenario: Model without tools
- **WHEN** a chat uses a model that rejects tools
- **THEN** it still answers

#### Scenario: Choose with the keyboard
- **WHEN** the user enters `/model` in the app or an interactive terminal
- **THEN** a list of model names opens, the arrow keys move through it, Enter selects and Escape cancels

### Requirement: Version
The app and the interactive terminal agent SHALL show their version.

#### Scenario: Start
- **WHEN** either one opens
- **THEN** its version is visible
