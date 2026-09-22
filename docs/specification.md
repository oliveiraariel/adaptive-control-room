# Phase 1 MVP specification

The Control Room is a read-only local observability surface. It represents
structured orchestration events as a current snapshot plus live browser
updates. It does not control workers, select models, or reproduce Adaptive
orchestration policy.

## Current boundary

The MVP accepts safe structured events through a local ingestion seam. Direct
Adaptive event streaming remains a documented integration blocker because the
current Gateway client discards unsolicited frames and opens short-lived RPC
connections. No claim of real Adaptive connectivity is made until that seam is
implemented and proven.

## Acceptance scenarios

- valid events create/update worker cards;
- multiple workers remain visible concurrently;
- retries are represented by attempt and execution identifiers;
- refresh reconstructs state from append-only events;
- SSE updates arrive without manual refresh;
- malformed, unknown, oversized, and sensitive fields fail closed;
- duplicate event IDs do not advance state twice.


## Operational session acceptance scenarios

The current surface is organized around one continuous Adaptive operational RUN
plus closed RUN history.

Acceptance requires that:

- recovery does not create a new RUN;
- controller replacement under the same ongoing Adaptive operation does not
  create a new RUN;
- zero active workers alone does not close a RUN;
- stale heartbeat marks the open RUN as lacking proof of life but does not move
  it into history;
- explicit pause or terminal project completion closes the RUN;
- a later resume creates a new RUN for the same durable orchestration;
- one Work Unit remains one Work Unit across retries and waves;
- execution attempts are counted separately from Work Units;
- the current RUN and historical closed RUNs are selectable independently;
- historical session state reconstructs after Control Room restart from the
  append-only event log.

Automatic termination of an Adaptive RUN that remains alive forever with zero
useful work is an Adaptive Orchestrator policy concern, not a Control Room
inference. The Control Room reports that state faithfully rather than inventing
a shutdown.
