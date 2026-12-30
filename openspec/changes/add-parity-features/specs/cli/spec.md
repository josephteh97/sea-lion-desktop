# Spec Delta

## Purpose

Defines the terminal client for coding without a desktop.

## ADDED Requirements

### Requirement: Interactive terminal session
`sealion` SHALL run the coding agent in the current folder with streamed answers, diffs, approvals, permission modes and slash commands.

#### Scenario: Approve an edit
- **WHEN** the agent wants to edit a file in Ask mode
- **THEN** the diff is printed and nothing changes until the user answers yes

#### Scenario: Interrupt
- **WHEN** the user presses Ctrl+C while the agent works
- **THEN** the agent stops and the prompt returns

### Requirement: Scripted use
`sealion -p` SHALL run one prompt without interaction, print the answer and set the exit code.

#### Scenario: Approval needed
- **WHEN** an action needs approval in scripted use
- **THEN** it is refused and the run continues

### Requirement: Safe output
Text from the model, files and commands MUST NOT be able to send control sequences to the user's terminal.

#### Scenario: Escape sequence in a file
- **WHEN** the agent prints a file containing terminal escape sequences
- **THEN** they are removed before display
