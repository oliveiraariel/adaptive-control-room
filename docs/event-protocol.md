# Event protocol

`POST /api/events` accepts one JSON object with these allowlisted fields:

`event_id`, `event_type`, `timestamp`, `orchestration_id`, `work_unit_id`,
`execution_id`, `agent`, `role`, `objective`, `skills`, `model`, `provider`,
`attempt`, `wave`, `status`, `verdict`, `summary`.

Supported event types are `ORCHESTRATION_STARTED`, `WORK_UNIT_CREATED`,
`WORKER_DISPATCHED`, `WORKER_STARTED`, `WORK_UNIT_STATUS_CHANGED`,
`WORKER_ESCALATED`, `EVALUATION_FINALIZED`, and `ORCHESTRATION_COMPLETED`.

Prompts, transcripts, reasoning, tool arguments/results, credentials, tokens,
headers, cookies, and unknown fields are never persisted or sent to the UI.
