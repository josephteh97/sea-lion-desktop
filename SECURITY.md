# Security

## Design

- The interface runs in a sandboxed process with no access to files, programs or the API key. It calls a fixed list of functions, and the main process validates every argument.
- Model output is rendered without raw HTML. Remote images are blocked, since they could be used to leak data.
- Previews of generated pages run on a separate origin with no network access.
- Permissions are enforced in code, not by the model. Paths are resolved through links before they are checked. "Allow for this session" matches one exact command.
- Editing `.git` and `.sealion` always asks unless Full access is on, because files there can make other programs run code.
- Auto mode runs a command without asking only when it is really in the sandbox and does not look like it deletes, publishes, uses the network or changes system settings. It opens a web page without asking only if you or an earlier web result gave that exact address.
- Once a conversation has read the web or used an MCP server, saving or removing a memory asks first, since such text could try to plant one.
- Commands cannot change existing `.git/hooks`, `.git/config` or `.sealion` from inside the sandbox.
- Web fetches refuse private and local addresses and check the address actually connected to.
- Agent commands run in a sandbox: bubblewrap on Linux, and a low-integrity token with a job object on Windows.
- Project hooks run only after you have seen and trusted them, and again after any change. Plugins are installed disabled, with a list of what they would run.
- Remote access is off by default, listens only on this computer unless you say otherwise, and needs a 256-bit code for everything. Requests from other sites are refused.
- Synced conversations are encrypted with AES-256-GCM under a key derived from your passphrase with scrypt.
- Git is run with repository-configured programs turned off.

## Known limits

- MCP servers, hooks, plugins and commands you allow without the sandbox have your full user rights.
- The check for risky commands in Auto mode compares text. It catches ordinary mistakes, not a command written to hide what it does, such as a script that uses the network. On Windows such a script could read and send your files. Use Manual mode for projects you do not trust.
- On Windows, a sandboxed command could still rename the whole `.git` folder and put another in its place.
- The Windows sandbox limits changes, not reading or network access. It marks project folders as writable for low-integrity programs, which applies to any such program. Turning the sandbox off resets the mark.
- On Linux, a sandboxed command with network access can still reach services on your computer that listen on the network.
- Remote access is plain HTTP. Anyone with the sign-in link controls the app and its agent, and can approve commands on your computer.
- The terminal agent stores the API key unencrypted in a file only you can read. Set `SEALION_API_KEY` to avoid storing it.
- Text in files, web pages or tool results may try to mislead the model. Review what it asks to do.
- Values in the MCP configuration, your conversations and memories, are stored unencrypted in the app's data folder.

## When Linux blocks the sandbox

Ubuntu 23.10 and later restrict the user namespaces that bubblewrap needs. An administrator can add an AppArmor profile that allows `/usr/bin/bwrap` to use them; Ubuntu's `apparmor-profiles` package includes one named `bwrap-userns-restrict`. Until then the app asks before every command.

## Reporting

Please report vulnerabilities privately through the repository's **Security** tab, not in a public issue.
