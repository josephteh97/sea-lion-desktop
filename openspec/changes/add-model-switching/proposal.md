# Proposal

## Why

Changing the model means opening Settings and typing its name. The context in use is a small label that is missing at first. The Terminal in the app adds little beside a real one, while people who work in a Linux terminal want the agent there, installed with pip.

## What Changes

- Add a model list next to the message box, and `/model` in the terminal agent.
- Always show the share of the context window in use, measured against the model in use.
- Remove the Terminal tab and drawer from the app. **BREAKING**: the `terminal` capability of `build-desktop-app` no longer applies.
- Replace the npm package of the terminal agent with a pip package, `sealion-agent`, whose command stays `sealion`.

## Capabilities

### New Capabilities

- `model-switching`: choosing among the models the key can use
- `context-usage`: showing how full the context window is
- `pip-package`: installing the terminal agent with pip

### Modified Capabilities

None that are archived.

## Impact

- The app loses its only native module.
- The pip names `sealion` and `sealion-cli` belong to other projects, so the package needs another name.
- Publishing to PyPI needs the owner's account and is not part of this change.
