const EVENT_TYPES = new Set([
  'orchestration_admitted', 'orchestration_started',
  'work_unit_created', 'work_unit_ready', 'worker_dispatched',
  'worker_started', 'model_selected', 'work_unit_status_changed', 'worker_escalated',
  'evaluation_finalized', 'worker_heartbeat', 'worker_observer_pulse',
  'worker_liveness_timeout', 'worker_soft_stall_observed',
  'worker_recovered', 'work_unit_reconciled',
  'recovery_strategy_analyzed', 'recovery_strategy_failed',
  'work_unit_recovery_retry', 'work_unit_recovery_suspended',
  'automatic_learning_triggered', 'automatic_learning_failed',
  'orchestration_paused', 'orchestration_supervisor_started',
  'recovery_plan_rejected', 'model_failover',
  'orchestration_concurrency_adjusted', 'orchestration_recovery_yielded',
  'orchestration_heartbeat', 'orchestration_terminalized',
  'orchestration_completed',
  'governed_takeover_requested', 'governed_takeover_applied',
  'governed_takeover_completed',
  'checkpoint_reconciliation_detected', 'checkpoint_reconciliation_classified',
  'checkpoint_reconciliation_persisted'
]);
const STATUSES = new Set([
  'WAITING','READY','DISPATCHED','RUNNING','EVALUATING','ACCEPTED',
  'ACCEPTED_WITH_CONDITIONS','RETURNED','REVISION_REQUIRED','RECOVERY_REQUIRED',
  'BLOCKED','FAILED','CANCELLED','COMPLETED','PARTIAL','PAUSED'
]);
const LIVENESS_STATES = new Set([
  'SUBMITTED','RUNNING','SUSPECT','COMPLETED','FAILED','CANCELLED',
  'OBSERVATION_UNAVAILABLE','RECOVERED'
]);
const CONTROLLER_STATES = new Set(['ACTIVE','TERMINAL']);
const WORKER_LIVENESS_EVENTS = new Set([
  'worker_heartbeat','worker_observer_pulse','worker_liveness_timeout',
  'worker_soft_stall_observed','worker_recovered'
]);
const TYPES = { string: 300, short: 120, list: 12 };
const text = (v, max) => typeof v === 'string' ? v.slice(0, max) : undefined;
const finiteNumber = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;

export function projectEvent(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('event must be an object');
  const eventType = typeof input.event_type === 'string' ? input.event_type.toLowerCase() : '';
  if (!EVENT_TYPES.has(eventType)) throw new Error('unsupported event_type');
  const workerLivenessEvent = WORKER_LIVENESS_EVENTS.has(eventType);
  const event = {
    event_id: text(input.event_id, TYPES.short) || crypto.randomUUID(),
    event_type: eventType,
    timestamp: text(input.timestamp, TYPES.short) || new Date().toISOString(),
    orchestration_id: text(input.orchestration_id, TYPES.short),
    work_unit_id: text(input.work_unit_id, TYPES.short),
    execution_id: text(input.execution_id, TYPES.short),
    external_id: text(input.external_id, TYPES.short),
    agent: text(input.agent, TYPES.short), role: text(input.role, TYPES.short),
    model: text(input.model, TYPES.short),
    provider: text(input.provider, TYPES.short), attempt: Number.isInteger(input.attempt) ? input.attempt : undefined,
    wave: Number.isInteger(input.wave) ? input.wave : undefined,
    status: !workerLivenessEvent && STATUSES.has(input.status) ? input.status : undefined,
    runtime_status: text(input.runtime_status, TYPES.short),
    verdict: text(input.verdict, TYPES.short),
    skills: Array.isArray(input.skills) ? input.skills.filter(x => typeof x === 'string').slice(0, TYPES.list).map(x => x.slice(0, TYPES.short)) : [],
    liveness_state: workerLivenessEvent && LIVENESS_STATES.has(input.status) ? input.status : undefined,
    controller_state: CONTROLLER_STATES.has(input.controller_state) ? input.controller_state : undefined,
    heartbeat_sequence: Number.isInteger(input.heartbeat_sequence) && input.heartbeat_sequence >= 0 ? input.heartbeat_sequence : undefined,
    last_heartbeat_at: finiteNumber(input.last_heartbeat_at) ?? text(input.last_heartbeat_at, TYPES.short),
    last_progress_at: finiteNumber(input.last_progress_at) ?? text(input.last_progress_at, TYPES.short),
    silence_seconds: finiteNumber(input.silence_seconds),
    action: text(input.action, TYPES.short),
    reason: text(input.reason, TYPES.string),
    actor: text(input.actor, TYPES.short),
    classification: text(input.classification, TYPES.short),
    report_id: text(input.report_id, TYPES.short),
    checkpoint_digest: text(input.checkpoint_digest, TYPES.short),
    mode: text(input.mode, TYPES.short),
    work_unit_count: Number.isInteger(input.work_unit_count) && input.work_unit_count >= 0 ? input.work_unit_count : undefined,
    recovered: typeof input.recovered === 'boolean' ? input.recovered : undefined,
    replan_count: Number.isInteger(input.replan_count) && input.replan_count >= 0 ? input.replan_count : undefined,
    from_model: text(input.from_model, TYPES.short),
    to_model: text(input.to_model, TYPES.short),
    runtime_attempt: Number.isInteger(input.runtime_attempt) && input.runtime_attempt >= 0 ? input.runtime_attempt : undefined,
    circuit_state: text(input.circuit_state, TYPES.short),
    incident_id: text(input.incident_id, TYPES.short),
    recovery_epoch: Number.isInteger(input.recovery_epoch) && input.recovery_epoch >= 0 ? input.recovery_epoch : undefined,
    recommended_path_id: text(input.recommended_path_id, TYPES.short),
    disposition: text(input.disposition, TYPES.short),
    confidence: finiteNumber(input.confidence),
    scope: text(input.scope, TYPES.short),
    targets: Array.isArray(input.targets) ? input.targets.filter(x => typeof x === 'string').slice(0, TYPES.list).map(x => x.slice(0, TYPES.short)) : [],
    reconciled_by_work_unit_id: text(input.reconciled_by_work_unit_id, TYPES.short),
    runtime_candidate_recorded: typeof input.runtime_candidate_recorded === 'boolean' ? input.runtime_candidate_recorded : undefined,
    failure_category: text(input.failure_category, TYPES.short),
    terminal: typeof input.terminal === 'boolean' ? input.terminal : undefined,
    elapsed_seconds: finiteNumber(input.elapsed_seconds),
    concurrency_mode: text(input.concurrency_mode, TYPES.short),
    configured_max_concurrency: Number.isInteger(input.configured_max_concurrency) && input.configured_max_concurrency >= 0 ? input.configured_max_concurrency : undefined,
    effective_concurrency_limit: Number.isInteger(input.effective_concurrency_limit) && input.effective_concurrency_limit >= 0 ? input.effective_concurrency_limit : undefined,
    ready_work_unit_count: Number.isInteger(input.ready_work_unit_count) && input.ready_work_unit_count >= 0 ? input.ready_work_unit_count : undefined,
    active_execution_count: Number.isInteger(input.active_execution_count) && input.active_execution_count >= 0 ? input.active_execution_count : undefined,
    soft_stalled_worker_count: Number.isInteger(input.soft_stalled_worker_count) && input.soft_stalled_worker_count >= 0 ? input.soft_stalled_worker_count : undefined,
    stalled_recovery_cycles: Number.isInteger(input.stalled_recovery_cycles) && input.stalled_recovery_cycles >= 0 ? input.stalled_recovery_cycles : undefined,
    result_ref: text(input.result_ref, TYPES.string),
    usage: usage(input.usage), cost: cost(input.cost)
  };
  // Only phase IDs and counts may leave the interview boundary.
  if (eventType === 'orchestration_started' && typeof input.engineering_phase === 'string'
      && /^(V|P|0[2-9]|1[0-4]|DONE)$/.test(input.engineering_phase)) {
    if (/^[0-9a-f]{32}$/.test(input.project_id)) event.project_id = input.project_id;
    event.engineering_phase = input.engineering_phase;
    const {interview_total: total, interview_resolved: resolved} = input;
    if (Number.isSafeInteger(total) && total > 0 &&
        Number.isSafeInteger(resolved) && resolved >= 0 && resolved <= total) {
      event.interview_total = total;
      event.interview_resolved = resolved;
    }
  }
  if (!event.orchestration_id && !event.work_unit_id) throw new Error('correlation identifier required');
  return Object.fromEntries(Object.entries(event).filter(([, v]) => v !== undefined));
}
function usage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const fields = ['input_tokens','output_tokens','cache_read_tokens','cache_write_tokens','total_tokens'];
  const result = Object.fromEntries(fields.filter(key => Number.isFinite(value[key]) && value[key] >= 0).map(key => [key, value[key]]));
  return Object.keys(result).length ? result : undefined;
}
function cost(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const result = {};
  if (['actual','estimated','unknown'].includes(value.status)) result.status = value.status;
  if (typeof value.usd === 'number' && Number.isFinite(value.usd) && value.usd >= 0) result.usd = value.usd;
  if (typeof value.pricing_source === 'string') result.pricing_source = value.pricing_source.slice(0, TYPES.string);
  if ((result.status === 'actual' || result.status === 'estimated') && result.usd === undefined) return undefined;
  if (result.usd !== undefined && !result.status) return undefined;
  if (result.usd !== undefined && result.status === 'unknown') return undefined;
  return Object.keys(result).length ? result : undefined;
}

export { EVENT_TYPES, STATUSES, LIVENESS_STATES };
