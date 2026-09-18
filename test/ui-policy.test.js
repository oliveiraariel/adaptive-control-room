import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const indexUrl = new URL('../public/index.html', import.meta.url);
const styleUrl = new URL('../public/style.css', import.meta.url);
const appUrl = new URL('../public/app.js', import.meta.url);

test('monetary cost is hidden while worker token usage stays visible', async () => {
  const html = await readFile(indexUrl, 'utf8');
  const app = await readFile(appUrl, 'utf8');
  assert.doesNotMatch(html, /Total USD/i);
  assert.doesNotMatch(app, /Total USD/i);
  assert.doesNotMatch(app, /\$\$\{esc\(row\.cost/i);
  assert.match(html, /id="usage" class="usage"/);
  assert.match(html, /Workers \/ tokens/i);
  assert.match(app, /total_tokens/);
  assert.match(app, /input_tokens/);
  assert.match(app, /output_tokens/);
});

test('worker token ledger has visible responsive styling', async () => {
  const css = await readFile(styleUrl, 'utf8');
  assert.match(css, /\.usage\{/);
  assert.match(css, /\.usage-table\{/);
  assert.match(css, /\.usage-row\{/);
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

test('waiting work is not described as executing', async () => {
  const app = await readFile(appUrl, 'utf8');
  assert.match(app, /work\.status === 'WAITING'.*Aguardando dependência \/ elegibilidade/s);
  const outcomeBlock = app.slice(
    app.indexOf('function workUnitOutcome'),
    app.indexOf('function refreshRunFinalStatus')
  );
  assert.doesNotMatch(outcomeBlock, /\['RUNNING','DISPATCHED','EVALUATING','READY','WAITING'\]/);
  assert.match(outcomeBlock, /\['RUNNING','DISPATCHED','EVALUATING'\]/);
});

test('worker counter is based on execution identity instead of logical agent grouping', async () => {
  const app = await readFile(appUrl, 'utf8');
  assert.match(app, /currentExecutions\(\)/);
  assert.match(app, /#workers'\)\.textContent = workerExecutions\.length/);
});
