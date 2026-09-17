import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const indexUrl = new URL('../public/index.html', import.meta.url);
const styleUrl = new URL('../public/style.css', import.meta.url);
const appUrl = new URL('../public/app.js', import.meta.url);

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

test('final-state UI is explicitly scoped to the Adaptive orchestration', async () => {
  const html = await readFile(indexUrl, 'utf8');
  const app = await readFile(appUrl, 'utf8');
  assert.match(html, /Estado da orquestração Adaptive/i);
  assert.doesNotMatch(app, /não há trabalho em segundo plano/i);
  assert.match(app, /atividade externa do OpenClaw não é inferida/i);
});

test('current run is visually distinguished from historical executions', async () => {
  const app = await readFile(appUrl, 'utf8');
  assert.match(app, /index === 0 \? 'Atual'/);
  assert.match(app, /Histórico selecionado · acompanhamento automático pausado/);
});
