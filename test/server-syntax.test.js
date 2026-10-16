import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const serverPath = fileURLToPath(new URL('../src/server.js', import.meta.url));

test('server entrypoint parses before runtime startup', () => {
  const result = spawnSync(process.execPath, ['--check', serverPath], {
    encoding: 'utf8',
  });

  assert.equal(
    result.status,
    0,
    `src/server.js failed node --check:\n${result.stderr || result.stdout}`,
  );
});

test('server routes versioned assets by pathname and disables stale asset caching', async () => {
  const source = await readFile(serverPath, 'utf8');
  assert.match(source, /const requestUrl = new URL\(req\.url, 'http:\/\/127\.0\.0\.1'\)/);
  assert.match(source, /pathname === '\/app\.js'/);
  assert.match(source, /'cache-control':'no-cache'/);
});

test('UI snapshot excludes raw event replay and SSE sends only live events', async () => {
  const source = await readFile(serverPath, 'utf8');
  const snapshotRoute = source.slice(source.indexOf("pathname === '/api/snapshot'"), source.indexOf("pathname === '/api/events/stream'"));
  assert.doesNotMatch(snapshotRoute, /events:store\.snapshot\(\)/);
  const streamRoute = source.slice(source.indexOf("pathname === '/api/events/stream'"), source.indexOf("pathname === '/api/events'"));
  assert.doesNotMatch(streamRoute, /for \(const event of store\.events\)/);
  assert.match(streamRoute, /store\.events\.slice\(since\)/);
  assert.match(streamRoute, /The snapshot is authoritative for history/);
  assert.match(streamRoute, /event: stream_ready/);
});
