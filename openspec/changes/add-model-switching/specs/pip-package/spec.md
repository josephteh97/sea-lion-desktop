# Spec Delta

## Purpose

Defines how the terminal agent is installed.

## ADDED Requirements

### Requirement: Installable with pip
The terminal agent SHALL install with pip on Linux without a separate Node.js, and SHALL provide the command `sealion`.

#### Scenario: Clean machine
- **WHEN** the package is installed where Node.js is missing
- **THEN** `sealion --version` works

### Requirement: No terminal in the app
The app MUST NOT offer shells, in its window or through remote access.

#### Scenario: Remote visitor
- **WHEN** a signed-in browser asks for a shell
- **THEN** the request is refused as unknown
