# Spec Delta

## Purpose

Defines general conversation with the model, including message actions, attachments, saved history and artifact previews.

## ADDED Requirements

### Requirement: Persistent conversations
The app SHALL save conversations locally and SHALL let the user search, rename, pin, export and delete them.

#### Scenario: Reopen after restart
- **WHEN** the user restarts the app and opens an earlier conversation
- **THEN** its messages are shown and the conversation can continue

#### Scenario: Search
- **WHEN** the user types text in the history search
- **THEN** only conversations whose title or messages contain that text are listed

### Requirement: Message actions
The app SHALL let the user copy any message, edit an earlier prompt and regenerate the latest answer.

#### Scenario: Edit an earlier prompt
- **WHEN** the user edits and resends an earlier prompt
- **THEN** later messages are replaced by the new answer

### Requirement: Attachments
The app SHALL accept images and text files by picker, paste or drag and drop.

#### Scenario: Attach an image
- **WHEN** the user attaches a PNG and sends a prompt
- **THEN** the image is sent to the model with the prompt

#### Scenario: Unsupported file
- **WHEN** the user attaches a binary file that is not a supported image
- **THEN** the app rejects it with an explanation

### Requirement: Rich answers
The app SHALL render Markdown, tables and highlighted code, with a copy control on each code block.

#### Scenario: Code block
- **WHEN** an answer contains a fenced code block
- **THEN** it is highlighted and can be copied in one click

### Requirement: Artifact preview
The app SHALL preview HTML and SVG code blocks in an isolated panel that cannot reach app data, local files or the network.

#### Scenario: Preview a page
- **WHEN** the user opens the preview of an HTML code block
- **THEN** the page and its scripts run in the isolated panel

#### Scenario: Preview attempts a network call
- **WHEN** previewed code tries to fetch a remote URL
- **THEN** the request is blocked
