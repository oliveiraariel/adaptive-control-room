# Adaptive Control Room

Private Phase 1 observability MVP for Adaptive AI Orchestrator executions.

## Status

The MVP provides a local, allowlisted structured-event ingestion seam,
append-only persistence, snapshot retrieval, SSE updates and liveness-aware final
status projection.

The default paths are stable across repository checkouts and worktrees:

```text
Adaptive producer:
~/.local/state/adaptive-ai-orchestrator/observability.jsonl

Control Room event store:
~/.local/state/adaptive-control-room/events.jsonl
```

When `XDG_STATE_HOME` is set, both paths are rooted there instead of
`~/.local/state`. `ADAPTIVE_OBSERVABILITY_LOG` and `CONTROL_ROOM_EVENTS` remain
explicit overrides for tests or isolated runs.

The browser's SSE connection only proves that the browser is connected to the
Control Room server. `/api/health` also reports the Adaptive source path and
`source_status`, so a live UI connection is not mistaken for proof that the
Adaptive producer is being observed.

## Daily OpenClaw workspace

For the normal Linux desktop workflow, install the user-level integration once:

```bash
bash scripts/install-openclaw-workspace.sh
```

The installer creates an `adaptive-control-room.service` user service and installs
`openclaw-workspace` under `~/.local/bin`. It deliberately does **not** enable the
service at login.

After installation, use this as the normal entrypoint:

```bash
openclaw-workspace
```

That command:

1. reuses an already healthy Control Room instance if one is running;
2. otherwise starts `adaptive-control-room.service` in the background;
3. waits for the Control Room to become available;
4. opens `http://127.0.0.1:8787`;
5. runs `openclaw dashboard`, which opens the official OpenClaw Dashboard.

The managed Control Room restarts automatically on process failure while the
user service is running. Useful lifecycle commands are:

```bash
openclaw-workspace status
openclaw-workspace restart
openclaw-workspace stop
```

To remove only this integration:

```bash
bash scripts/uninstall-openclaw-workspace.sh
```

## Manual run

The Control Room can still be run directly for development:

```bash
npm start
# open http://127.0.0.1:8787
```

Normally no telemetry-path environment variable is needed because the Adaptive
and the Control Room now share the same canonical XDG-state convention. For an
isolated test, override both sides explicitly:

```bash
ADAPTIVE_OBSERVABILITY_LOG=/tmp/adaptive-events.jsonl npm start
ADAPTIVE_OBSERVABILITY_LOG=/tmp/adaptive-events.jsonl adaptive-orchestrator orchestrate --objective "..."
```

Use `CONTROL_ROOM_EVENTS=/tmp/control-room.jsonl` when the Control Room's own
persistent projection must also be isolated.

Events can also be posted to `POST /api/events` as JSON. Only documented
operational fields are retained; unknown fields and sensitive content are
discarded. Objective prose, transcripts, reasoning, prompts, raw results,
credentials and secret values are excluded.

### Cost-display policy

The Control Room currently does **not** display monetary cost totals or USD values.
There is not yet a sufficiently authoritative accounting source to present those
figures as operational truth. Provider telemetry may carry backward-compatible
usage/cost metadata internally, but it is not rendered as a user-facing cost
report. Reintroducing monetary reporting requires a separately validated pricing
and accounting contract.

## Verify

```bash
npm test
bash -n scripts/*.sh
```

## Phase 1 validation status

The merged Adaptive integration emits the allowlisted lifecycle/model projection
to its canonical observability log. The Control Room tails that same canonical
source, persists accepted projections in its own stable state directory, rebuilds
snapshots on restart and publishes the same cards through SSE.

Validated behavior includes health and snapshot endpoints, SSE delivery,
fail-closed payload projection, parallel Work Units, explicit final-work status,
heartbeat liveness and stale-run detection. The cross-process contract excludes
objective prose, prompts, transcripts, reasoning, credentials, token contents and
raw results.
