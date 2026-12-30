# Spec Delta

## Purpose

Defines how users connect Model Context Protocol servers so that the agent can use their tools.

## ADDED Requirements

### Requirement: Configure servers
The app SHALL let the user add, disable and remove MCP servers that run as a local command or at an HTTP URL, and SHALL show each one's status.

#### Scenario: Server fails to start
- **WHEN** a configured command does not exist
- **THEN** that server shows an error and the rest of the app works normally

### Requirement: Use server tools
The agent SHALL be offered the tools of connected servers, and each call SHALL follow the permission mode.

#### Scenario: Tool call in Ask mode
- **WHEN** the agent calls an MCP tool in Ask mode
- **THEN** the user sees the server, tool and arguments and must approve it
