# paseo-plugin-prunejuice

Paseo host plugin for [prunejuice](https://github.com/PlanterBox/prunejuice) (`prj`). It does two things, and both fail open: an error or timeout never blocks or alters the agent or workspace.

## What it does

**Session context.** On `agent.session_open` it runs `prj hook session-start --cwd <cwd>` (2 s timeout) and appends the output (registered team, project and wiki context) to the new agent's system prompt. History sessions are left alone. `prj` is `PRJ_BIN`, else `~/.local/bin/prj`.

**Paper mapping (ADR-024).** On `workspace.create.after` and `worktree.create.after` it runs `prj paper map --cwd <dir>`, which maps the new workspace or worktree of a registered project or team home in `paper` (`paper use <key> --any-branch`). It never creates a workstream and never replaces an existing mapping; an unregistered path maps nothing. Details:

- The child runs detached in its own process group with a 5 s deadline. The hook resolves at the deadline whatever the child does, and the group is SIGKILLed then, on plugin cleanup and when prj exits.
- Both hooks may fire for one directory; `prj paper map` is idempotent.
- Untrusted worktrees are skipped.
- Each run appends a line to `paper-map.log` in prj's state dir.

## Install

```sh
paseo plugin install ~/PlanterBox/repos/paseo-plugin-prunejuice --id prunejuice
paseo plugin enable prunejuice
```

`prj` must be reachable by the daemon. After updating the plugin, reload it (`paseo plugin reload prunejuice`) so new hooks register.

## Tests

Needs `node` and `uv`:

```sh
mise run test      # or: uvx pytest tests
```
