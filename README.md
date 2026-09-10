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

## Run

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
