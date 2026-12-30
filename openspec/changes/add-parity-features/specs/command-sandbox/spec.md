# Spec Delta

## Purpose

Defines how commands run by the agent are contained, and what happens when containment is unavailable.

## ADDED Requirements

### Requirement: Contained commands
Agent commands SHALL run in a sandbox by default, and the sandbox SHALL prevent changes outside the project folder and private temporary folders.

#### Scenario: Write outside the project
- **WHEN** a sandboxed command writes to a file in the user's home folder
- **THEN** the write fails and the file is unchanged

#### Scenario: Write inside the project
- **WHEN** a sandboxed command writes to a project file
- **THEN** the write succeeds

### Requirement: Stronger containment on Linux
On Linux the sandbox SHALL also hide common credential folders and system service sockets, SHALL protect git hooks and `.sealion` from changes, and SHALL be able to block network access.

#### Scenario: Read an SSH key
- **WHEN** a sandboxed command on Linux lists `~/.ssh`
- **THEN** it finds nothing

#### Scenario: Network turned off
- **WHEN** the user has turned off network access for commands on Linux
- **THEN** a sandboxed command cannot open a connection

### Requirement: No silent loss of containment
When the sandbox is on but cannot be used, or the agent asks to run without it, the user SHALL be asked for that command in every mode.

#### Scenario: Sandbox missing in Full access
- **WHEN** no sandbox is available and the agent runs a command in Full access
- **THEN** the user is asked and told that the command will not be contained
