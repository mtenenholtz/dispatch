# dispatch

`dispatch` is a control plane for parallel coding agents.

This repository contains the first working prototype:

- persistent host registry backed by SQLite
- persistent session tracking with append-only session events
- project identity based on host-qualified folder paths
- detached local process launching with log capture
- local crash recovery by reconciling tracked PIDs
- JSON output for every management command
- placeholder adapters for `claude`, `codex`, and a testable `shell` adapter

## Status

This is an early scaffold, not a finished product.

Implemented now:

- `dispatch hosts list`
- `dispatch hosts add <id> --ssh <user@host>`
- `dispatch adapters`
- `dispatch run <agent> -- <prompt>`
- `dispatch ps`
- `dispatch inspect <session-id>`
- `dispatch logs <session-id>`
- `dispatch stop <session-id>`

Not implemented yet:

- daemon / socket API
- interactive follow-up prompts to running Claude/Codex sessions
- SSH execution backend
- richer adapter capability negotiation
- project-focused views and filtering

## Install

```bash
bun install
```

## Run

```bash
bun run src/index.ts help
```

## Example

```bash
bun run src/index.ts run shell --cwd . -- "echo hello from dispatch && sleep 2"
bun run src/index.ts ps
```

## Development

```bash
bun test
bun run check
```

## Notes on adapters

Current adapter defaults are intentionally thin:

- `claude` -> `claude --print "{prompt}"`
- `codex` -> `codex exec "{prompt}"`
- `shell` -> `bash -lc "{prompt}"`

The `shell` adapter exists mainly so the session/control-plane pieces can be built and tested before the Claude/Codex protocol work is finished.
