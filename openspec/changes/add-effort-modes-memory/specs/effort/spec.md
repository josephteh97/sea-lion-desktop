# Spec Delta

## Purpose

Defines how the user controls the amount of reasoning.

## ADDED Requirements

### Requirement: Effort levels
The app SHALL offer Off, Low, Medium and High, and SHALL apply a change from the next request.

#### Scenario: Off
- **WHEN** effort is Off
- **THEN** requests turn the model's thinking off

#### Scenario: Low
- **WHEN** effort is Low
- **THEN** requests carry a small thinking budget and ask for brief thinking

#### Scenario: Server without support
- **WHEN** the server rejects the budget fields
- **THEN** the request is repeated without them and the user sees no error

### Requirement: Earlier setting is kept
The app SHALL carry over the earlier thinking switch.

#### Scenario: Thinking was off
- **WHEN** settings saved by an earlier version had thinking off
- **THEN** effort is Off
