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
  snapshot() { return [...this.current.values()]; }
  async append(event) {
    if (this.ids.has(event.event_id)) return false;
    await mkdir(dirname(this.path), { recursive: true });
    await appendFile(this.path, `${JSON.stringify(event)}\n`, 'utf8');
    this.ids.add(event.event_id); this.events.push(event); this.#apply(event); return true;
  }
  #apply(event) {
    if (!event.orchestration_id || !event.work_unit_id) return;
    const key = `${event.orchestration_id}:${event.work_unit_id}`;
    const previous = this.current.get(key) || {};
    const next = { ...previous, ...event };
    if (previous.status && event.status && statusRank(event.status) < statusRank(previous.status)) next.status = previous.status;
    next.skills = [...new Set([...(previous.skills || []), ...(event.skills || [])])];
    this.current.set(key, next);
  }
}
const statusRank = status => ({WAITING:1, READY:2, DISPATCHED:3, RUNNING:4, EVALUATING:5, COMPLETED:6, ACCEPTED:7, ACCEPTED_WITH_CONDITIONS:7, RETURNED:7, REVISION_REQUIRED:7, BLOCKED:7, FAILED:7, CANCELLED:7}[status] || 0);
