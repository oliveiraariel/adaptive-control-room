import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const indexUrl = new URL('../public/index.html', import.meta.url);
const styleUrl = new URL('../public/style.css', import.meta.url);

test('monetary cost report is not exposed in the Control Room UI', async () => {
  const html = await readFile(indexUrl, 'utf8');
  assert.doesNotMatch(html, /Relatório de uso e custo/i);
  assert.doesNotMatch(html, /Total USD/i);
  assert.match(html, /id="usage"\s+hidden/);
});

test('obsolete visible usage-cost styling is removed', async () => {
  const css = await readFile(styleUrl, 'utf8');
  assert.doesNotMatch(css, /\.usage(?:-|\{|\s)/);
});
