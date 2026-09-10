const EVENT_TYPES = new Set([
  'orchestration_started', 'work_unit_created', 'work_unit_ready', 'worker_dispatched',
  'worker_started', 'model_selected', 'work_unit_status_changed', 'worker_escalated',
  'evaluation_finalized', 'orchestration_completed'
]);
const STATUSES = new Set(['WAITING','READY','DISPATCHED','RUNNING','EVALUATING','ACCEPTED','ACCEPTED_WITH_CONDITIONS','RETURNED','REVISION_REQUIRED','BLOCKED','FAILED','CANCELLED','COMPLETED']);
const TYPES = { string: 300, short: 120, list: 12 };
const text = (v, max) => typeof v === 'string' ? v.slice(0, max) : undefined;

export function projectEvent(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('event must be an object');
  const eventType = typeof input.event_type === 'string' ? input.event_type.toLowerCase() : '';
  if (!EVENT_TYPES.has(eventType)) throw new Error('unsupported event_type');
  const event = {
    event_id: text(input.event_id, TYPES.short) || crypto.randomUUID(),
    event_type: eventType,
    timestamp: text(input.timestamp, TYPES.short) || new Date().toISOString(),
    orchestration_id: text(input.orchestration_id, TYPES.short),
    work_unit_id: text(input.work_unit_id, TYPES.short),
    execution_id: text(input.execution_id, TYPES.short),
    agent: text(input.agent, TYPES.short), role: text(input.role, TYPES.short),
    model: text(input.model, TYPES.short),
    provider: text(input.provider, TYPES.short), attempt: Number.isInteger(input.attempt) ? input.attempt : undefined,
    wave: Number.isInteger(input.wave) ? input.wave : undefined,
    status: STATUSES.has(input.status) ? input.status : undefined,
    verdict: text(input.verdict, TYPES.short),
    skills: Array.isArray(input.skills) ? input.skills.filter(x => typeof x === 'string').slice(0, TYPES.list).map(x => x.slice(0, TYPES.short)) : [],
    usage: usage(input.usage), cost: cost(input.cost)
  };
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

export { EVENT_TYPES, STATUSES };
