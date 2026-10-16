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
  assert.match(source, /new URL\(req\.url, 'http:\/\/127\.0\.0\.1'\)\.pathname/);
  assert.match(source, /pathname === '\/app\.js'/);
  assert.match(source, /'cache-control':'no-cache'/);
});
