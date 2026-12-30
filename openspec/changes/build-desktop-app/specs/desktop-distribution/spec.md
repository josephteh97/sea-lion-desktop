# Spec Delta

## Purpose

Defines supported platforms, installable packages and the isolation between displayed content and the user's machine.

## ADDED Requirements

### Requirement: Windows and Linux packages
The project SHALL produce an installer and a portable build for Windows x64, and AppImage and deb packages for Linux x64.

#### Scenario: Tagged release
- **WHEN** a version tag is pushed
- **THEN** CI tests and builds the packages on Windows and Linux and attaches them to a draft release

### Requirement: Isolated interface
Content displayed by the app MUST NOT gain direct access to files, processes or credentials.

#### Scenario: Malicious model output
- **WHEN** an answer contains HTML with a script
- **THEN** the script does not execute in the app interface

#### Scenario: External link
- **WHEN** the user clicks a web link in an answer
- **THEN** it opens in the system browser and the app window does not navigate
