import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
