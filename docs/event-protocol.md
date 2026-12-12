# Event protocol

`POST /api/events` accepts one JSON object with these allowlisted fields:

`event_id`, `event_type`, `timestamp`, `orchestration_id`, `work_unit_id`,
`execution_id`, `agent`, `role`, `skills`, `model`, `provider`,
`attempt`, `wave`, `status`, `verdict`.
Usage may include non-negative aggregate token counts (`input_tokens`,
`output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `total_tokens`).
Cost may include `status` (`actual`, `estimated`, or `unknown`), a non-negative
`usd` amount, and a bounded `pricing_source`; amounts are accepted only with
`actual` or `estimated` status; unknown or absent amounts remain unknown and
are never included as zero in aggregate totals.

Supported event types are `orchestration_started`, `work_unit_created`, `work_unit_ready`,
`worker_dispatched`, `worker_started`, `model_selected`, `work_unit_status_changed`,
`worker_escalated`, `evaluation_finalized`, and `orchestration_completed`.

Prompts, transcripts, reasoning, tool arguments/results, credentials, auth
tokens,
headers, cookies, and unknown fields are never persisted or sent to the UI.
Task/objective prose is intentionally excluded from the cross-process event
contract; the UI identifies work by role, Work Unit ID, status, and metadata.

## Engineering snapshot

On orchestration_started the optional engineering_phase is V, P, 02 through 14, or DONE.
interview_total and interview_resolved are non-negative integers with resolved at most total.
The summary belongs to the selected operational session at its start, including on reload.
No interview text, reviewer identities or answers are needed. A completed interview does not imply human approval.
Older events without a phase have no engineering panel.

An orchestration_started event with an engineering phase may carry project_id (32 lowercase hex digits). This links the session to a separately refreshed local portfolio. No event can authorize a project approval. Source truncation, incomplete trailing lines and same-size replacements are reconciled using the processed prefix. Stream reconnects reload the authoritative snapshot.
