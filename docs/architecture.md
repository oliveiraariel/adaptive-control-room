# Architecture

The MVP is a dependency-free Node.js process using native HTTP APIs.

```text
Adaptive JSONL -> file tail -> allowlist validator
structured producer -> POST /api/events -> allowlist validator
                                      -> append-only JSONL store
browser <- GET /api/snapshot + GET /api/events/stream (SSE)
```

The server is localhost-oriented and read-only with respect to orchestration.
Adaptive remains the authority for planning, dispatch, routing, retries, and
verdicts; the Control Room only observes its safe event projection.
The browser receives only projected DTOs. Runtime data is kept under `data/`,
which is ignored by Git. On restart, the JSONL event log is replayed.


## Operational session model

The Control Room distinguishes the durable orchestration from one continuous
period in which Adaptive is operational. That period is exposed as an
**operational session** (RUN).

A RUN starts when there is evidence that Adaptive has powered on for an
orchestration: admission/start, supervisor start, active controller heartbeat,
or worker dispatch/start. Once open, the RUN remains the same while Adaptive
continues operating.

The following do **not** create a new RUN:

- recovery;
- replanning;
- Work Unit retry;
- model failover;
- temporary zero-worker periods;
- controller replacement while supervision continues;
- a Work Unit moving between RUNNING, REVISION_REQUIRED and RECOVERY_REQUIRED.

A RUN closes only on a durable power-off boundary currently observable by the
Control Room:

- explicit `orchestration_paused`;
- terminal `orchestration_terminalized`;
- terminal `orchestration_completed`.

A stale heartbeat does not silently move the RUN to history. It remains the
current open RUN and is shown as "sem prova de vida" until Adaptive emits an
explicit durable stop or later resumes activity.

Within one RUN:

- one logical `work_unit_id` is one Work Unit card;
- retries/waves/execution IDs remain execution history of that same Work Unit;
- execution count is separate from Work Unit count;
- role/agent labels never inflate the Work Unit total.

This intentionally models the "factory power" concept: workers and departments
may change throughout the day, but the RUN ends only when Adaptive itself is
observed as durably switched off.
