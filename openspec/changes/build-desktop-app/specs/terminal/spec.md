# Spec Delta

## Purpose

Defines the interactive terminal available inside the app on Windows and Linux.

## ADDED Requirements

### Requirement: Interactive shell tabs
The app SHALL provide multiple terminal tabs running real interactive shells, with resizing, colour, copy and paste.

#### Scenario: Run a command
- **WHEN** the user types a command and presses Enter
- **THEN** it runs in their shell and its output is displayed

#### Scenario: Close a running tab
- **WHEN** the user closes a tab
- **THEN** its shell is terminated

### Requirement: Shell choice
The app SHALL detect installed shells and let the user pick one for a new tab.

#### Scenario: Windows shells
- **WHEN** the app runs on Windows with Git Bash installed
- **THEN** PowerShell, Command Prompt and Git Bash are offered

### Requirement: Share output with the agent
The app SHALL add terminal output to the prompt box only when the user asks it to.

#### Scenario: Send selection
- **WHEN** the user selects output and chooses Add to prompt
- **THEN** the selected text is added to the prompt box and is not sent until the user submits it
