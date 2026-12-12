import {portfolio} from './projects.js';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { EventStore } from './store.js';
import { projectEvent } from './events.js';
import { adaptiveObservabilityPath, controlRoomStorePath } from './runtime-paths.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const canonicalStorePath = controlRoomStorePath();
const store = new EventStore(canonicalStorePath);
const clients = new Set();
const sourcePath = adaptiveObservabilityPath();
let sourceOffset = 0;
let sourceStatus = 'waiting';
let lastSourceReadAt;
let lastSourceEventAt;
let sourceError;
const send = (res, event) => res.write(`data: ${JSON.stringify(event)}\n\n`);
const json = (res, code, body) => { res.writeHead(code, {'content-type':'application/json'}); res.end(JSON.stringify(body)); };
function body(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => {
      data += c;
      if (data.length > 100_000) reject(new Error('payload too large'));
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const server = createServer(async (req, res) => {
  try {
    const requestUrl = new URL(req.url, 'http://127.0.0.1');
    const pathname = requestUrl.pathname;
    if (req.method === 'GET' && pathname === '/api/projects') {
      res.setHeader('Cache-Control','no-store');
      return json(res,200,await portfolio());
    }
    if (req.method === 'GET' && ['/projects','/projects.js','/projects.css'].includes(pathname)) {
      const ext = pathname === '/projects' ? 'html' : pathname.slice(10);
      res.writeHead(200, {'content-type':ext === 'js' ? 'text/javascript' : 'text/'+ext, 'cache-control':'no-cache'});
      return res.end(await readFile(join(root,'public','projects.'+ext)));
    }
    if (req.method === 'GET' && (pathname === '/api/health' || pathname === '/health')) return json(res, 200, {
      ok:true,
      events:store.events.length,
      store:canonicalStorePath,
      source:sourcePath,
      source_status:sourceStatus,
      last_source_read_at:lastSourceReadAt,
      last_source_event_at:lastSourceEventAt,
      source_error:sourceError,
    });
    if (req.method === 'GET' && pathname === '/api/snapshot') return json(res, 200, {
      event_cursor:store.events.length,
      operational_sessions:store.operationalSessions(),
      session_cards:store.operationalSessionSnapshot(),
      session_executions:store.operationalSessionExecutions(),
      checkpoint_administrations:store.checkpointAdministrations(),
    });
    if (req.method === 'GET' && pathname === '/api/events/stream') {
      res.writeHead(200, {'content-type':'text/event-stream','cache-control':'no-cache','connection':'keep-alive'});
      // The snapshot is authoritative for history. Reconcile only events written
      // after its cursor; replaying the whole store blocks interaction.
      const since = Number(requestUrl.searchParams.get('since'));
      if (Number.isInteger(since) && since >= 0) {
        for (const event of store.events.slice(since)) send(res, event);
      }
      res.write(': connected\n\nevent: stream_ready\ndata: {}\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
    }
    if (req.method === 'POST' && pathname === '/api/events') {
      const event = projectEvent(await body(req));
      if (await store.append(event)) for (const client of clients) send(client, event);
      return json(res, 202, {accepted:true, event});
    }
    if (req.method === 'GET' && pathname === '/') { res.writeHead(200, {'content-type':'text/html','cache-control':'no-cache'}); return res.end(await readFile(join(root,'public/index.html'))); }
    if (req.method === 'GET' && pathname === '/app.js') { res.writeHead(200, {'content-type':'text/javascript','cache-control':'no-cache'}); return res.end(await readFile(join(root,'public/app.js'))); }
    if (req.method === 'GET' && pathname === '/run-selection.js') { res.writeHead(200, {'content-type':'text/javascript','cache-control':'no-cache'}); return res.end(await readFile(join(root,'public/run-selection.js'))); }
    if (req.method === 'GET' && pathname === '/style.css') { res.writeHead(200, {'content-type':'text/css','cache-control':'no-cache'}); return res.end(await readFile(join(root,'public/style.css'))); }
    json(res, 404, {error:'not found'});
  } catch (error) { json(res, error.message === 'payload too large' ? 413 : 400, {error:error.message}); }
});

await store.load();
let prefix = '';
let reading = false;
async function ingestAdaptiveEvents() {
  if (reading) return;
  reading = true;
  try {
    const raw = await readFile(sourcePath, 'utf8');
    const lines = raw.split('\n');
    const tail = lines.at(-1);
    if (tail) {
      try { JSON.parse(tail); } catch { lines.pop(); }
    }
    if (!lines.at(-1)) lines.pop();
    const signature = n => createHash('sha256').update(lines.slice(0,n).join('\n')).digest('hex');
    if (lines.length < sourceOffset || signature(sourceOffset) !== prefix) sourceOffset = 0;
    sourceStatus = 'connected';
    sourceError = undefined;
    lastSourceReadAt = new Date().toISOString();
    for (const line of lines.slice(sourceOffset)) {
      let event;
      try {
        const parsed = JSON.parse(line);
        if (!parsed.event_id) parsed.event_id = createHash('sha256').update(line).digest('hex');
        event = projectEvent(parsed);
      } catch { continue; }
      lastSourceEventAt = event.timestamp;
      if (await store.append(event)) for (const client of clients) send(client, event);
    }
    sourceOffset = lines.length;
    prefix = signature(sourceOffset);
  } catch (error) {
    if (error.code === 'ENOENT') {
      sourceStatus = 'waiting';
      sourceError = undefined;
    } else {
      sourceStatus = 'error';
      sourceError = error.message;
      console.error('Adaptive event source error:', error.message);
    }
  } finally { reading = false; }
}
await ingestAdaptiveEvents();
setInterval(ingestAdaptiveEvents, 500);
server.listen(Number(process.env.PORT || 8787), '127.0.0.1', () => console.log('Adaptive Control Room listening on http://127.0.0.1:8787'));
