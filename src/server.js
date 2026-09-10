import { createServer } from 'node:http';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { EventStore } from './store.js';
import { projectEvent } from './events.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const canonicalStorePath = process.env.CONTROL_ROOM_EVENTS || join(root, 'data/events.jsonl');
const store = new EventStore(canonicalStorePath);
const clients = new Set();
const sourcePath = process.env.ADAPTIVE_OBSERVABILITY_LOG || join(root, 'data/adaptive-events.jsonl');
let sourceOffset = 0;
const send = (res, event) => res.write(`data: ${JSON.stringify(event)}\n\n`);
const json = (res, code, body) => { res.writeHead(code, {'content-type':'application/json'}); res.end(JSON.stringify(body)); };
function body(req) { return new Promise((resolve, reject) => { let data=''; req.on('data', c => { data += c; if (data.length > 100_000) reject(new Error('payload too large')); }); req.on('end', () => { try { resolve(JSON.parse(data)); } catch { reject(new Error('invalid JSON')); } }); req.on('error', reject); }); }

const server = createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && (req.url === '/api/health' || req.url === '/health')) return json(res, 200, {ok:true, events:store.events.length, store:canonicalStorePath, source:sourcePath});
    if (req.method === 'GET' && req.url === '/api/snapshot') return json(res, 200, {events:store.snapshot(), orchestrations:store.orchestrations(), agents:store.agents()});
    if (req.method === 'GET' && req.url === '/api/events/stream') {
      res.writeHead(200, {'content-type':'text/event-stream','cache-control':'no-cache','connection':'keep-alive'});
      res.write(': connected\n\n'); for (const event of store.events) send(res, event); clients.add(res); req.on('close', () => clients.delete(res)); return;
    }
    if (req.method === 'POST' && req.url === '/api/events') {
      const event = projectEvent(await body(req));
      if (await store.append(event)) for (const client of clients) send(client, event);
      return json(res, 202, {accepted:true, event});
    }
    if (req.method === 'GET' && req.url === '/') { res.writeHead(200, {'content-type':'text/html'}); return res.end(await readFile(join(root,'public/index.html'))); }
    if (req.method === 'GET' && req.url === '/app.js') { res.writeHead(200, {'content-type':'text/javascript'}); return res.end(await readFile(join(root,'public/app.js'))); }
    if (req.method === 'GET' && req.url === '/style.css') { res.writeHead(200, {'content-type':'text/css'}); return res.end(await readFile(join(root,'public/style.css'))); }
    json(res, 404, {error:'not found'});
  } catch (error) { json(res, error.message === 'payload too large' ? 413 : 400, {error:error.message}); }
});

await store.load();
async function ingestAdaptiveEvents() {
  if (!sourcePath) return;
  try {
    const raw = await readFile(sourcePath, 'utf8');
    const lines = raw.split('\n').filter(Boolean);
    for (const line of lines.slice(sourceOffset)) {
      try {
        const event = projectEvent(JSON.parse(line));
        if (await store.append(event)) for (const client of clients) send(client, event);
      } catch { /* malformed external lines fail closed */ }
    }
    sourceOffset = lines.length;
  } catch (error) { if (error.code !== 'ENOENT') console.error('Adaptive event source error:', error.message); }
}
await ingestAdaptiveEvents();
if (sourcePath) setInterval(ingestAdaptiveEvents, 500);
server.listen(Number(process.env.PORT || 8787), '127.0.0.1', () => console.log('Adaptive Control Room listening on http://127.0.0.1:8787'));
