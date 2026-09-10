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
      const run = runs.get(orchestrationId) || { orchestration_id: orchestrationId, first_timestamp: event.timestamp, last_timestamp: event.timestamp, status: 'UNKNOWN', work_unit_count: 0 };
      if (event.timestamp && event.timestamp < run.first_timestamp) run.first_timestamp = event.timestamp;
      if (event.timestamp && event.timestamp > run.last_timestamp) run.last_timestamp = event.timestamp;
      if (event.event_type === 'orchestration_started' && !isTerminal(run.status)) run.status = 'RUNNING';
      if (event.event_type === 'orchestration_completed' && (!isTerminal(run.status) || statusRank(event.status) > statusRank(run.status))) run.status = event.status || 'COMPLETED';
      runs.set(orchestrationId, run);
    }
    for (const card of this.current.values()) { const run = runs.get(card.orchestration_id); if (run) run.work_unit_count += 1; }
    return [...runs.values()].sort((a, b) => b.last_timestamp.localeCompare(a.last_timestamp));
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
const isLegacyWorkUnit = event => Boolean(event.work_unit_id) && !event.orchestration_id && ['work_unit_created','work_unit_ready','worker_dispatched','worker_started','work_unit_status_changed','worker_escalated','evaluation_finalized'].includes(event.event_type);
const statusRank = status => ({WAITING:1, READY:2, DISPATCHED:3, RUNNING:4, EVALUATING:5, COMPLETED:6, ACCEPTED:7, ACCEPTED_WITH_CONDITIONS:7, RETURNED:7, REVISION_REQUIRED:7, BLOCKED:7, FAILED:7, CANCELLED:7}[status] || 0);
const isTerminal = status => ['COMPLETED','ACCEPTED','ACCEPTED_WITH_CONDITIONS','RETURNED','REVISION_REQUIRED','BLOCKED','FAILED','CANCELLED'].includes(status);
