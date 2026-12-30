# Spec Delta

## Purpose

Defines speaking to the app and having answers read aloud.

## ADDED Requirements

### Requirement: Dictation
The user SHALL be able to record speech and have it transcribed into the message box by an OpenAI-compatible transcription service they configure.

#### Scenario: Dictate
- **WHEN** the user records speech and stops
- **THEN** the transcript is added to the message box and is not sent automatically

#### Scenario: No service
- **WHEN** no transcription service is configured
- **THEN** the app explains how to set one up and records nothing

### Requirement: Read aloud
The user SHALL be able to have an answer read aloud by the system's voices and to stop it.

#### Scenario: Stop
- **WHEN** the user presses the control again while an answer is being read
- **THEN** reading stops
