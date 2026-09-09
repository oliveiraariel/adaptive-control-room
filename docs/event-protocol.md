# Event protocol

`POST /api/events` accepts one JSON object with these allowlisted fields:

`event_id`, `event_type`, `timestamp`, `orchestration_id`, `work_unit_id`,
`execution_id`, `agent`, `role`, `skills`, `model`, `provider`,
`attempt`, `wave`, `status`, `verdict`.

Supported event types are `orchestration_started`, `work_unit_created`, `work_unit_ready`,
`worker_dispatched`, `worker_started`, `model_selected`, `work_unit_status_changed`,
`worker_escalated`, `evaluation_finalized`, and `orchestration_completed`.

Prompts, transcripts, reasoning, tool arguments/results, credentials, tokens,
headers, cookies, and unknown fields are never persisted or sent to the UI.
Task/objective prose is intentionally excluded from the cross-process event
contract; the UI identifies work by role, Work Unit ID, status, and metadata.
