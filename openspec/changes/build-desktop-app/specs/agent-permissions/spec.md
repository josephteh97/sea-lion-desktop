# Spec Delta

## Purpose

Defines which agent actions run automatically, which need the user's approval, and which are always refused.

## ADDED Requirements

### Requirement: Permission modes
The app SHALL offer four modes: Ask (default), Accept edits, Plan and Full access.

#### Scenario: Ask mode
- **WHEN** the agent wants to edit a file or run a command in Ask mode
- **THEN** nothing happens until the user approves it

#### Scenario: Accept edits mode
- **WHEN** the agent edits a project file in Accept edits mode
- **THEN** the edit is applied without asking, and commands still ask

#### Scenario: Plan mode
- **WHEN** the agent attempts an edit or a command in Plan mode
- **THEN** it is refused and the agent is told to present a plan instead

#### Scenario: Enabling Full access
- **WHEN** the user selects Full access
- **THEN** the app warns that commands will run without asking and requires confirmation

### Requirement: Informed approval
An approval request SHALL show the exact command or the diff, and SHALL offer allow once, allow for this session, and deny with optional feedback.

#### Scenario: Deny with feedback
- **WHEN** the user denies an action and types a reason
- **THEN** the action does not run and the agent receives the reason

#### Scenario: Session rule is narrow
- **WHEN** the user allows `npm test` for the session
- **THEN** `npm test && curl example.com` still asks

### Requirement: Project boundary
File access outside the project folder SHALL require approval in every mode except Full access, including access through symbolic links.

#### Scenario: Path escape
- **WHEN** the agent reads `../../secrets.txt` in Accept edits mode
- **THEN** the user is asked first

#### Scenario: Link escape
- **WHEN** a link inside the project points outside it and the agent writes through it
- **THEN** the user is asked first

### Requirement: Private network protection
The web fetch tool MUST refuse loopback, link-local and private network addresses, including after a redirect.

#### Scenario: Cloud metadata address
- **WHEN** the agent fetches `http://169.254.169.254/`
- **THEN** the request is refused
