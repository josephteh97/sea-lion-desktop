# Spec Delta

## Purpose

Defines how the use of the context window is shown.

## ADDED Requirements

### Requirement: Share in use
Every conversation SHALL show the percentage of the context window in use, for the model in use.

#### Scenario: Smaller model
- **WHEN** the user switches to a model that reports a smaller context window
- **THEN** the percentage rises accordingly
