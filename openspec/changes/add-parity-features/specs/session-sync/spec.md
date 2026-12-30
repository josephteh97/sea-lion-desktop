# Spec Delta

## Purpose

Defines keeping conversations in step across devices without a vendor service.

## ADDED Requirements

### Requirement: Encrypted folder sync
The app SHALL sync conversations through a folder the user chooses, encrypted with a passphrase before anything is written there.

#### Scenario: Second device
- **WHEN** another device uses the same folder and passphrase
- **THEN** conversations, renames and deletions from the first appear there

#### Scenario: Wrong passphrase
- **WHEN** the passphrase does not match the folder
- **THEN** nothing is read or written and the user is told

### Requirement: No lost changes
When a conversation changed on two devices since they last synced, the app SHALL keep both versions.

#### Scenario: Conflict
- **WHEN** both devices added messages while apart
- **THEN** one version keeps its place and the other is kept as a separate copy
