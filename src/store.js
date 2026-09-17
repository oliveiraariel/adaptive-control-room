import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export class EventStore {
  constructor(path) { this.path = path; this.events = []; this.ids = new Set(); this.current = new Map(); }
  async load() {
    try {
      const lines = (await readFile(this.path, 'utf8')).split('\n').filter(Boolean);
      for (const line of lines) { try { const event = JSON.parse(line); if (!this.ids.has(event.event_id)) { this.ids.add(event.event_id); this.events.push(event); this.#apply(event); } } catch {} }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  snapshot(orchestrationId) { return [...this.current.values()].filter(card => !orchestrationId || card.orchestration_id === orchestrationId); }
  orchestrations() {
    const runs = new Map();
    for (const event of this.events) {
      const orchestrationId = event.orchestration_id || (isLegacyWorkUnit(event) ? LEGACY_ID : undefined);
      if (!orchestrationId) continue;
      const run = runs.get(orchestrationId) || { orchestration_id: orchestrationId, first_timestamp: event.timestamp, last_timestamp: event.timestamp, status: 'UNKNOWN', status_updated_at: undefined, work_unit_count: 0 };
      if (event.timestamp && (!run.first_timestamp || event.timestamp < run.first_timestamp)) run.first_timestamp = event.timestamp;
      if (event.timestamp && (!run.last_timestamp || event.timestamp > run.last_timestamp)) run.last_timestamp = event.timestamp;
      if (event.event_type === 'orchestration_started' && !isTerminal(run.status)) {
        run.status = 'RUNNING';
        run.status_updated_at = event.timestamp || run.status_updated_at;
      }
      if (event.event_type === 'orchestration_completed' && isLaterOrSame(event.timestamp, run.status_updated_at)) {
        run.status = event.status || 'COMPLETED';
        run.status_updated_at = event.timestamp || run.status_updated_at;
      }
      runs.set(orchestrationId, run);
    }
    for (const run of runs.values()) {
      const cards = this.snapshot(run.orchestration_id);
      run.work_unit_count = cards.length;
      const final = deriveFinalStatus(run.status, cards);
      run.final_status = final.status;
      run.final_status_source = final.source;
    }
    return [...runs.values()].sort((a, b) => (b.last_timestamp || '').localeCompare(a.last_timestamp || ''));
  }
  agents(orchestrationId) {
    const agents = new Map();
    for (const card of this.snapshot(orchestrationId)) {
      const agentId = card.agent || card.role || `agent:${card.work_unit_id}`;
      const key = `${card.orchestration_id}:${agentId}`;
      const agent = agents.get(key) || { orchestration_id: card.orchestration_id, agent_id: agentId, name: agentId, work_units: [] };
      agent.work_units.push(card);
      agents.set(key, agent);
    }
    return [...agents.values()].map(agent => ({...agent, work_unit_count: agent.work_units.length}));
  }
  async append(event) {
    if (this.ids.has(event.event_id)) return false;
    await mkdir(dirname(this.path), { recursive: true });
    await appendFile(this.path, `${JSON.stringify(event)}\n`, 'utf8');
    this.ids.add(event.event_id); this.events.push(event); this.#apply(event); return true;
  }
  #apply(event) {
    const orchestrationId = event.orchestration_id || (isLegacyWorkUnit(event) ? LEGACY_ID : undefined);
    if (!orchestrationId || !event.work_unit_id) return;
    const key = `${orchestrationId}:${event.work_unit_id}`;
    const previous = this.current.get(key) || {};
    const incomingCost = event.cost?.status === 'unknown' ? { status: 'unknown' } : event.cost;
    const next = { ...previous, ...event, orchestration_id: orchestrationId, started_at: previous.started_at || event.timestamp, updated_at: event.timestamp || previous.updated_at, usage: { ...(previous.usage || {}), ...(event.usage || {}) }, cost: incomingCost ? { ...(incomingCost.status === 'unknown' ? {} : (previous.cost || {})), ...incomingCost } : previous.cost };
    if (!next.cost || !Object.keys(next.cost).length) delete next.cost;
    if (previous.status && event.status && statusRank(event.status) < statusRank(previous.status)) next.status = previous.status;
    next.skills = [...new Set([...(previous.skills || []), ...(event.skills || [])])];
    this.current.set(key, next);
  }
}

export const LEGACY_ID = 'legacy';
export const FINAL_STATUSES = Object.freeze({
  IN_PROGRESS: 'IN_PROGRESS',
  SUCCEEDED: 'SUCCEEDED',
  REVISION_REQUIRED: 'REVISION_REQUIRED',
  BLOCKED: 'BLOCKED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
  UNKNOWN: 'UNKNOWN'
});

const isLegacyWorkUnit = event => Boolean(event.work_unit_id) && !event.orchestration_id && ['work_unit_created','work_unit_ready','worker_dispatched','worker_started','work_unit_status_changed','worker_escalated','evaluation_finalized'].includes(event.event_type);
const statusRank = status => ({WAITING:1, READY:2, DISPATCHED:3, RUNNING:4, EVALUATING:5, COMPLETED:6, ACCEPTED:7, ACCEPTED_WITH_CONDITIONS:7, RETURNED:7, REVISION_REQUIRED:7, BLOCKED:7, FAILED:7, CANCELLED:7}[status] || 0);
const isTerminal = status => ['COMPLETED','ACCEPTED','ACCEPTED_WITH_CONDITIONS','RETURNED','REVISION_REQUIRED','BLOCKED','FAILED','CANCELLED'].includes(status);
const isLaterOrSame = (incoming, current) => !current || !incoming || incoming >= current;

export function deriveFinalStatus(orchestrationStatus, cards = []) {
  if (['COMPLETED', 'ACCEPTED'].includes(orchestrationStatus)) return { status: FINAL_STATUSES.SUCCEEDED, source: 'orchestration' };
  if (['ACCEPTED_WITH_CONDITIONS', 'RETURNED', 'REVISION_REQUIRED'].includes(orchestrationStatus)) return { status: FINAL_STATUSES.REVISION_REQUIRED, source: 'orchestration' };
  if (orchestrationStatus === 'BLOCKED') return { status: FINAL_STATUSES.BLOCKED, source: 'orchestration' };
  if (orchestrationStatus === 'FAILED') return { status: FINAL_STATUSES.FAILED, source: 'orchestration' };
  if (orchestrationStatus === 'CANCELLED') return { status: FINAL_STATUSES.CANCELLED, source: 'orchestration' };

  const statuses = cards.map(card => card.status).filter(Boolean);
  if (statuses.some(status => ['RUNNING', 'DISPATCHED', 'EVALUATING', 'READY', 'WAITING'].includes(status))) return { status: FINAL_STATUSES.IN_PROGRESS, source: 'work-units' };
  if (statuses.some(status => ['RETURNED', 'REVISION_REQUIRED', 'ACCEPTED_WITH_CONDITIONS'].includes(status))) return { status: FINAL_STATUSES.REVISION_REQUIRED, source: 'work-units' };
  if (statuses.some(status => status === 'BLOCKED')) return { status: FINAL_STATUSES.BLOCKED, source: 'work-units' };
  if (statuses.some(status => status === 'FAILED')) return { status: FINAL_STATUSES.FAILED, source: 'work-units' };
  if (statuses.some(status => status === 'CANCELLED')) return { status: FINAL_STATUSES.CANCELLED, source: 'work-units' };
  if (statuses.length > 0 && statuses.every(status => ['COMPLETED', 'ACCEPTED'].includes(status))) return { status: FINAL_STATUSES.SUCCEEDED, source: 'work-units' };
  if (orchestrationStatus === 'RUNNING') return { status: FINAL_STATUSES.IN_PROGRESS, source: 'orchestration' };
  return { status: FINAL_STATUSES.UNKNOWN, source: 'insufficient-evidence' };
}
