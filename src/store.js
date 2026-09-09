import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export class EventStore {
  constructor(path) { this.path = path; this.events = []; this.ids = new Set(); }
  async load() {
    try {
      const lines = (await readFile(this.path, 'utf8')).split('\n').filter(Boolean);
      for (const line of lines) { try { const event = JSON.parse(line); if (!this.ids.has(event.event_id)) { this.ids.add(event.event_id); this.events.push(event); } } catch {} }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  snapshot() { return this.events.slice(); }
  async append(event) {
    if (this.ids.has(event.event_id)) return false;
    await mkdir(dirname(this.path), { recursive: true });
    await appendFile(this.path, `${JSON.stringify(event)}\n`, 'utf8');
    this.ids.add(event.event_id); this.events.push(event); return true;
  }
}
