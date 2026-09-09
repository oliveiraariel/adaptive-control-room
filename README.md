# Adaptive Control Room

Private Phase 1 observability MVP for Adaptive AI Orchestrator executions.

## Status

This first tracer bullet provides a local, allowlisted structured-event
ingestion seam, append-only persistence, snapshot retrieval, and SSE updates.
Direct Adaptive Gateway subscription is not yet available: the current
Adaptive Gateway client discards unsolicited events and has no persistent
event stream. The limitation and integration boundary are documented rather
than hidden.

## Run

```bash
npm start
# open http://127.0.0.1:8787
```

Events can be posted to `POST /api/events` as JSON. Only the documented fields
are retained; unknown fields and sensitive content are discarded.

## Verify

```bash
npm test
```
