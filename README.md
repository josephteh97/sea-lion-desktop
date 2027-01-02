# SEA-LION Desktop

A desktop app for Windows and Linux, and a terminal agent for Linux, to chat and build software with **Qwen-SEA-LION-v5-397B-A17B**, through the [SEA-LION API](https://docs.sea-lion.ai/guides/inferencing/api).

This is an independent project. It is not made or endorsed by AI Singapore, Anthropic or OpenAI.

![The coding agent asking to approve an edit](docs/code.png)

## What it does

**Chat.** Streaming answers with visible reasoning, image and text attachments, Markdown and code highlighting, live previews of HTML and SVG, and searchable local history. Conversations are named by topic, and the name follows the topic as it changes.

**Code.** Open a folder and the agent reads, searches, edits and runs commands in it.
- A diff for every edit, a list of all changes, and rewind to before any message
- `@file` mentions, slash commands, project instructions in `SEALION.md` (or `AGENTS.md`, `CLAUDE.md`)
- Commands run in a sandbox
- Task lists, background commands, a read-only research helper, web search and fetching
- MCP servers, hooks, skills and plugins
- Automatic summaries when the context window fills up

**Modes.** Choose one next to the message box, in Chat and in Code, or press Shift+Tab.

| Mode | What the agent may do |
|---|---|
| Plan | Works out what to do and changes nothing. Then one click carries the plan out |
| Manual | Asks before each edit, command and web page |
| Auto | Edits project files and runs sandboxed commands. Asks before anything that deletes, publishes, uses the network or leaves the project |
| Accept edits (Code) | Edits project files, asks before commands |
| Full access (Code) | Everything, without asking |

**Effort.** Off, Low, Medium or High: how long the model thinks before it answers. The SEA-LION API documents only on and off. For Low and Medium the app also asks for a thinking limit, which the server may follow only loosely.

**Memory.** The agent remembers lasting facts and preferences, and can look up your earlier conversations. See, edit or turn it off in Settings.

**Models.** Switch between the models your SEA-LION key can use, next to the message box. The choice applies from the next message. Or type `/model`, move with the arrow keys and press Enter. The blue ring at the top of a conversation shows how much of the context window it uses; point at it for the numbers, including the input and output tokens the conversation has used.

**Everywhere else.** Dictation and reading aloud, encrypted sync between devices, and a browser and phone interface served from your own machine.

## Get started

1. Create a free trial key in the [SEA-LION Playground](https://playground.sea-lion.ai/).
2. Install the app from your repository's Releases page, or run it from source as below.
3. Open Settings, paste the key and choose **Save and test**.

The app looks for the 397B model in the list your key can use, because its published name varies (`-IT`, `-Plus`, `-Plus-NVFP4`). If your key does not include it, the app says so and lets you pick another model. Any OpenAI-compatible endpoint works too, including a local vLLM server.

## Terminal agent

For Linux, including machines without a desktop. It brings its own Node.js. Install `bubblewrap` for the sandbox.

```sh
sudo apt install bubblewrap pipx
pipx install ./sealion_agent-0.3.1-py3-none-any.whl
sealion login
cd my-project && sealion
```

The `.whl` file is on the Releases page, or build it with `npm run package:pip`. In a virtual environment, `pip install` works the same way; newer Linux versions do not allow plain `pip install` outside one.

**Do not run `pip install sealion`.** That name belongs to an unrelated machine learning library.

| Command | Purpose |
|---|---|
| `sealion` | Work on the project in this folder. `/help` lists commands |
| `sealion -c` | Continue the latest session here |
| `sealion -p "fix the failing test" --mode edits` | Run one prompt, for scripts. Anything needing approval is refused |
| `sealion --mode auto --effort low` | Choose a mode and effort. Inside, use `/plan`, `/manual`, `/auto`, `/effort`, `/memory` and `/model` |
| `sealion serve` | Serve the full interface to a browser |

## Optional features

All are off until you set them up in Settings.

| Feature | What it needs |
|---|---|
| Web search | A Tavily or Brave Search key, or your own SearXNG server |
| Dictation | An OpenAI-compatible transcription service, such as a Whisper server you run. SEA-LION has none |
| Sync | A folder shared between your devices by OneDrive, Dropbox, Syncthing or similar, and a passphrase |
| Phone and browser access | Turn on Remote access, or run `sealion serve`. On the phone, add the page to the home screen |
| Plugins | The address of a git repository, or a folder. Many Claude Code plugins work |
| Hooks | Commands in Settings, or in a project's `.sealion/hooks.json`, which runs only after you trust it |

Remote access speaks plain HTTP. From outside your computer, reach it through a VPN such as Tailscale, an SSH tunnel or an HTTPS proxy.

## Run from source

Needs Node.js 22.20 or newer and Git.

```sh
npm install
npm run dev
```

| Command | Purpose |
|---|---|
| `npm test` | Unit tests |
| `npm run test:e2e` | Builds the app and drives it against a fake API |
| `npm run test:pip` | Installs and tests the pip package of the terminal agent. Needs Python 3.9 or newer |
| `npm run typecheck` | Type checking |
| `npm run spec` | Validates the OpenSpec documents |
| `npm run package:win` | Windows installer and portable app, in `release/` |
| `npm run package:pip` | Pip package of the terminal agent, in `release/` |
| `npm run package:linux` | AppImage and deb, in `release/`. Run it on Linux |

Pushing a tag such as `v0.3.1` makes CI build all packages and attach them to a draft release. Packages are not code-signed, so Windows SmartScreen warns on first start.

## The sandbox

It is not Docker, and Docker is not needed. The app uses what the operating system provides, so commands start at once and work on your real project folder.

| System | Technology | Commands can change | Reading and network |
|---|---|---|---|
| Linux | [bubblewrap](https://github.com/containers/bubblewrap), using kernel namespaces as containers do | The project folder and temporary files | Common credential files are hidden. Network access can be turned off |
| Windows | A low-integrity process in a job object | The project folder and temporary files | **Commands can still read your files and use the network** |

## Safety and privacy

- Your prompts, attachments and whatever the agent reads are sent to the endpoint you configure. Everything else stays on your computer.
- The API key is encrypted by the operating system. On Linux without a keyring it is kept in memory only.
- The agent's commands run in a sandbox that lets them change only the project folder. On Linux it also hides common credential files and can block the network. **On Windows, commands can still read your files and use the network.**
- If the sandbox is unavailable, you are asked before every command, even in Auto and Full access.
- Saved memories are sent with every conversation. Naming a conversation sends parts of it once more. Both can be turned off in Settings.
- Rewind restores files changed by the agent's edit tools. It cannot undo the effects of commands.

See [SECURITY.md](SECURITY.md) for details.

## How it is planned

The project uses [OpenSpec](https://github.com/Fission-AI/OpenSpec). The proposal, design, requirements and task list are in [openspec/changes](openspec/changes).

## Not included

This project runs no servers, so there is no hosted cloud: sessions run on your computer or your own server. There are no App Store or Play Store apps, image generation or curated plugin marketplace.

## License

[MIT](LICENSE)
