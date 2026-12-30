# Spec Delta

## Purpose

Defines bundles that extend the agent with commands, skills, hooks and MCP servers.

## ADDED Requirements

### Requirement: Install and manage plugins
The user SHALL be able to install plugins from a local folder or an HTTPS git repository, and to enable, disable and remove them.

#### Scenario: Review before use
- **WHEN** a plugin is installed
- **THEN** it stays disabled, and the app lists what it contains including every program it would run

#### Scenario: Disable
- **WHEN** the user disables a plugin
- **THEN** its commands, skills, hooks and servers are no longer available

### Requirement: Skills
The agent SHALL be told the name and description of each available skill and SHALL load a skill's full instructions only when it uses it.

#### Scenario: Use a skill
- **WHEN** the agent uses a skill from an enabled plugin or the project
- **THEN** that skill's instructions are returned to it
