import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const indexUrl = new URL('../public/index.html', import.meta.url);
const styleUrl = new URL('../public/style.css', import.meta.url);
const appUrl = new URL('../public/app.js', import.meta.url);

test('token telemetry is visible while monetary cost stays hidden', async () => {
  const html = await readFile(indexUrl, 'utf8');
  const app = await readFile(appUrl, 'utf8');
  assert.match(html, /id="usage"\s+class="usage-panel"/);
  assert.doesNotMatch(html, /id="usage"[^>]*\shidden/);
  assert.match(app, /Uso de tokens/);
  assert.match(app, /Tokens entrada/);
  assert.match(app, /Tokens saída/);
  assert.match(app, /Total de tokens reportados/);
  assert.doesNotMatch(app, /Total USD/i);
  assert.doesNotMatch(app, />Custo</i);
});

test('token telemetry styling is present', async () => {
  const css = await readFile(styleUrl, 'utf8');
  assert.match(css, /\.usage-panel/);
  assert.match(css, /\.usage-table/);
  assert.match(css, /\.usage-row/);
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


test('orchestration picker distinguishes durable projects from unit executions', async () => {
  const app = await readFile(appUrl, 'utf8');
  assert.match(app, /run\.kind === 'PROJECT' \? 'PROJETO' : 'UNITÁRIA'/);
  assert.match(app, /Projeto Adaptive durável/);
  assert.match(app, /Execução Adaptive unitária/);
});
