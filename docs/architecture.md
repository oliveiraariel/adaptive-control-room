# Architecture

The MVP is a dependency-free Node.js process using native HTTP APIs.

```text
structured producer -> POST /api/events -> allowlist validator
                                      -> append-only JSONL store
browser <- GET /api/snapshot + GET /api/events/stream (SSE)
```

The server is localhost-oriented and read-only with respect to orchestration.
The browser receives only projected DTOs. Runtime data is kept under `data/`,
which is ignored by Git. On restart, the JSONL event log is replayed.
