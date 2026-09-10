# Adaptive Control Room

Private Phase 1 observability MVP for Adaptive AI Orchestrator executions.

## Status

The MVP provides a local, allowlisted structured-event ingestion seam,
append-only persistence, snapshot retrieval, and SSE updates. Adaptive now
publishes safe lifecycle/model events to JSONL when configured with
`ADAPTIVE_OBSERVABILITY_LOG`; the Control Room tails that file. The canonical
application store is `data/events.jsonl`, and the default Adaptive source is
`data/adaptive-events.jsonl`; both survive browser refresh, server restart, and
reopening the page. Temporary files are for isolated tests only.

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

For real Adaptive observation, use the same log path for both processes:

```bash
ADAPTIVE_OBSERVABILITY_LOG=data/adaptive-events.jsonl npm start
ADAPTIVE_OBSERVABILITY_LOG=data/adaptive-events.jsonl adaptive-orchestrator orchestrate --objective "..."
```

Use `CONTROL_ROOM_EVENTS=/tmp/control-room.jsonl` for an isolated validation
store without changing the default local history. The main panel is organized
by Agents; each Agent contains its Work Units.

Events can also be posted to `POST /api/events` as JSON. Only documented
operational fields are retained; unknown fields and sensitive content are
discarded. Objective prose, transcripts, reasoning, prompts, raw results,
credentials, and secret values are excluded. Explicit provider-reported token
counts and cost metadata are retained when available; otherwise the UI shows
`Unknown` rather than estimating.

## Verify

```bash
npm test
bash -n scripts/*.sh
```

## Phase 1 validation status

The merged Adaptive integration is on `main` and emits the allowlisted
lifecycle/model projection to `ADAPTIVE_OBSERVABILITY_LOG`. The Control Room
tails that JSONL source, persists accepted projections, rebuilds snapshots on
restart, and publishes the same cards through SSE.

Validated locally: health and snapshot endpoints, SSE delivery, fail-closed
payload projection, two real parallel Work Units, observed parallelism of 2,
and `ACCEPTED` verdicts. The cross-process contract deliberately excludes
objective prose, prompts, transcripts, reasoning, credentials, token contents,
and raw results, while preserving numeric usage counters and explicit cost
metadata.
