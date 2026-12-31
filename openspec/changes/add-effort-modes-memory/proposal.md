# Proposal

## Why

Thinking is only on or off, the permission modes are missing from Chat, conversations are named after their first line, and nothing learned in one conversation carries over to the next.

## What Changes

- Replace the Thinking switch with an effort level: Off, Low, Medium or High.
- Add an Auto mode, rename Ask first to Manual, and offer Plan, Manual and Auto in Chat as well as Code. Accept edits and Full access stay in Code.
- Name conversations by topic, and update the name as the topic moves on.
- Add a memory the user can see and edit, and let the agent look up earlier conversations.
- Offer all of it in the desktop app, the phone and browser interface, and the terminal client.

## Capabilities

### New Capabilities

- `effort`: how much the model reasons before answering
- `work-modes`: Auto mode, and Plan, Manual and Auto across Chat and Code
- `conversation-titles`: automatic names for conversations
- `memory`: facts and earlier conversations available to later ones

### Modified Capabilities

None. The earlier changes are not archived yet. `work-modes` extends their permission modes, which otherwise still hold.

## Impact

- Automatic names cost one extra request after the first answer, then one for every five messages. The API allows 10 a minute.
- Saved settings with thinking off become effort Off; all others become High, which behaves as before.
