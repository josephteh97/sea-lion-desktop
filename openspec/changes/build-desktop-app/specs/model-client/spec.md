# Spec Delta

## Purpose

Defines how the app connects to the SEA-LION API, selects a model, streams responses and reports failures.

## ADDED Requirements

### Requirement: Flagship model by default
The app SHALL default to the Qwen-SEA-LION-v5-397B-A17B model and SHALL resolve its exact ID from the model list the endpoint returns.

#### Scenario: Published ID has a different suffix
- **WHEN** the endpoint lists `aisingapore/Qwen-SEA-LION-v5-397B-A17B-Plus-NVFP4` but not an `-IT` variant
- **THEN** the app uses the listed 397B ID for requests

#### Scenario: Flagship is not available to the key
- **WHEN** the endpoint's list contains no 397B model
- **THEN** the app tells the user it is unavailable and lists the models they can choose, and does not silently switch model

### Requirement: Streaming responses
The app SHALL display answer text and reasoning as they arrive, keeping reasoning separate from the answer.

#### Scenario: Reasoning then answer
- **WHEN** the endpoint streams reasoning followed by content
- **THEN** reasoning appears in a collapsible block and content appears as the answer

#### Scenario: User stops a response
- **WHEN** the user presses Stop while a response is streaming
- **THEN** the request is aborted and the partial answer is kept

### Requirement: Transient failure handling
The app SHALL retry rate-limited and temporarily unavailable requests with increasing delays, honouring the server's requested delay.

#### Scenario: Rate limited
- **WHEN** the endpoint answers 429 with `Retry-After: 6`
- **THEN** the app shows that it is waiting and retries after 6 seconds

#### Scenario: Invalid key
- **WHEN** the endpoint answers 401
- **THEN** the app does not retry and directs the user to the API key setting
