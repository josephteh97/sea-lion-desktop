# Spec Delta

## Purpose

Defines running the agent on one machine and using it from a browser or phone.

## ADDED Requirements

### Requirement: Self-hosted access
The desktop app and the terminal client SHALL be able to serve the full interface to browsers, with a layout that works on a phone.

#### Scenario: Continue on a phone
- **WHEN** the user opens the address on a phone and signs in
- **THEN** they can read conversations, send messages and answer approvals from the same machine

### Requirement: Authenticated by default
Remote access SHALL be off by default, SHALL listen only on the local machine unless told otherwise, and MUST require a secret token for all content and actions.

#### Scenario: No token
- **WHEN** a request has no valid sign-in
- **THEN** no conversation, file or action is available

#### Scenario: Cross-site request
- **WHEN** another website sends a request to the server from the user's browser
- **THEN** the request is refused
