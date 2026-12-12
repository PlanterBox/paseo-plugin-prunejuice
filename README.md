# paseo-plugin-prunejuice

Paseo host plugin for [prunejuice](https://github.com/PlanterBox/prunejuice).

It runs `prj hook session-start` and appends the output (registered team, project and wiki context) to the system prompt of every new agent session. It fails open: if `prj` is missing or errors, the agent starts normally with no extra context.

## Install

```sh
paseo plugin install ~/PlanterBox/repos/paseo-plugin-prunejuice --id prunejuice
paseo plugin enable prunejuice
```

`prj` must be on the daemon's `PATH`.
