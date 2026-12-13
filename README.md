# paseo-plugin-prunejuice

Paseo host plugin for [prunejuice](https://github.com/PlanterBox/prunejuice) (`prj`). It does two things, and both fail open: if a call fails, the agent or workspace starts as usual.

## What it does

**Session context.** On `agent.session_open` it runs `prj hook session-start --cwd <cwd>` (the plugin sends SIGTERM after 2 s; this is not a hard deadline, as a child that ignores SIGTERM can hold the hook longer) and appends the output (registered team, project and wiki context) to the new agent's system prompt. If the call fails or times out, the request stays unchanged. History sessions are left alone. `prj` is `PRJ_BIN`, else `~/.local/bin/prj`.

**Paper mapping (ADR-024).** On `workspace.create.after` and `worktree.create.after` it runs `prj paper map --cwd <dir>`, which maps the new workspace or worktree of a registered project or team home in `paper` (`paper journal map <key> <folder>`). It never creates a journal and never replaces an existing mapping; an unregistered path maps nothing. Details:

- The child runs detached in its own process group with a 5 s deadline. The hook resolves at the deadline whatever the child does, and the group is SIGKILLed then, on plugin cleanup and when prj exits.
- Both hooks may fire for one directory; `prj paper map` is idempotent.
- Untrusted worktrees are skipped.
- `prj paper map` appends a line to `paper-map.log` in prj's state dir on a best-effort basis; a run that times out or fails to write the log may leave no line.

## Install

```sh
git clone git@github.com:PlanterBox/paseo-plugin-prunejuice.git ~/PlanterBox/repos/paseo-plugin-prunejuice
paseo plugin install ~/PlanterBox/repos/paseo-plugin-prunejuice --id prunejuice
paseo plugin enable prunejuice
```

`prj` must be reachable by the daemon. After pulling plugin updates, reload it (`paseo plugin reload prunejuice`) so new hooks register.

## Tests

Needs `node` and `uv`:

```sh
mise run test      # or: uvx pytest tests
```
