# Adaptive Control Room

Private Phase 1 observability MVP for Adaptive AI Orchestrator executions.

## Status

The MVP provides a local, allowlisted structured-event ingestion seam,
append-only persistence, snapshot retrieval, and SSE updates. Adaptive now
publishes safe lifecycle/model events to JSONL when configured with
`ADAPTIVE_OBSERVABILITY_LOG`; the Control Room tails that file.

## Run

```bash
npm start
# open http://127.0.0.1:8787
```

For real Adaptive observation, use the same log path for both processes:

```bash
ADAPTIVE_OBSERVABILITY_LOG=/tmp/adaptive-events.jsonl npm start
ADAPTIVE_OBSERVABILITY_LOG=/tmp/adaptive-events.jsonl adaptive-orchestrator orchestrate --objective "..."
```

Events can also be posted to `POST /api/events` as JSON. Only documented
operational fields are retained; unknown fields and sensitive content are
discarded. Objective prose, transcripts, reasoning, prompts, and results are
excluded from the cross-process contract.

## Verify

```bash
npm test
```
