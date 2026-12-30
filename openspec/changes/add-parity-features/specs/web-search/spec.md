# Spec Delta

## Purpose

Defines searching the web on behalf of the model.

## ADDED Requirements

### Requirement: Configurable search
The model SHALL be able to search the web in chat and code once the user has configured Tavily, Brave Search or a SearXNG server.

#### Scenario: Search
- **WHEN** the model searches with a configured provider
- **THEN** it receives titles, addresses and extracts

#### Scenario: Not configured
- **WHEN** no provider is configured
- **THEN** the search tool is not offered to the model
