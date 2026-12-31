# Contributing

Changes to behaviour start as an OpenSpec change:

```sh
npx openspec new change my-change
npm run spec
```

Write the proposal, requirements and tasks, then the code. Bug fixes that restore specified behaviour do not need one.

## Layout

| Path | Contents |
|---|---|
| `src/shared` | Types shared by both processes, including the full interface between them |
| `src/main` | API client, storage, settings, MCP and Electron setup |
| `src/main/agent` | Agent loop, tools, permissions and prompts. No Electron imports, so it can be unit-tested |
| `src/main/core.ts` | Joins the parts shared by the app, the server and the terminal agent |
| `src/main/remote.ts` | Serves the interface to browsers |
| `src/cli` | Terminal agent |
| `src/pip` | Its pip package: a small launcher for the compiled agent |
| `src/sandbox-windows` | Windows sandbox helper, in C# |
| `src/preload` | The bridge |
| `src/renderer` | React interface |
| `tests` | Unit tests, the fake API and the end-to-end test |

Before opening a pull request, run `npm run typecheck`, `npm test` and `npm run test:e2e`. Everything must work on both Windows and Linux.
