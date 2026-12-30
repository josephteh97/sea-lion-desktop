# Spec Delta

## Purpose

Defines user configuration, how credentials are stored, and the app's appearance.

## ADDED Requirements

### Requirement: Protected API key
The app SHALL encrypt the API key with the operating system's credential protection and MUST NOT expose it to the user interface after it is saved.

#### Scenario: Saved key
- **WHEN** the user saves a key and reopens Settings
- **THEN** Settings shows only that a key is saved

#### Scenario: No secure storage
- **WHEN** the system offers no credential encryption
- **THEN** the key is kept only until the app closes and the user is told so

### Requirement: Connection check
Settings SHALL let the user test the endpoint and key and SHALL list the models available to them.

#### Scenario: Successful test
- **WHEN** the user tests a valid key
- **THEN** the available models are listed and one can be chosen

### Requirement: Generation and appearance options
The user SHALL be able to set the endpoint, model, thinking mode, output limit, custom instructions and light, dark or system theme.

#### Scenario: Turn thinking off
- **WHEN** the user turns thinking off
- **THEN** following requests ask the model to answer without reasoning
