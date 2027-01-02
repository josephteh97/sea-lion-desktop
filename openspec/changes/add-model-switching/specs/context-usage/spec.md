# Spec Delta

## Purpose

Defines how the use of the context window is shown.

## ADDED Requirements

### Requirement: Share in use
Every conversation SHALL show how much of the context window is in use, for the model in use. The app SHALL show it as a ring filled in proportion.

#### Scenario: Exact share
- **WHEN** the user points at the ring
- **THEN** a bar filled from the left and the percentage appear

#### Scenario: Smaller model
- **WHEN** the user switches to a model that reports a smaller context window
- **THEN** the percentage rises accordingly

### Requirement: Tokens used
Each conversation SHALL keep the total input and output tokens reported by the server over all its requests, including automatic names, summaries and helpers. The app SHALL show the totals with the context details, and the terminal agent SHALL show them after each answer.

#### Scenario: Several requests
- **WHEN** an answer takes more than one request
- **THEN** the tokens of every request are added

#### Scenario: Server without figures
- **WHEN** the server does not report usage
- **THEN** no totals are shown
