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

test('final-state UI is explicitly scoped to the Adaptive operational session', async () => {
  const html = await readFile(indexUrl, 'utf8');
  const app = await readFile(appUrl, 'utf8');
  assert.match(html, /Estado da sessão operacional Adaptive/i);
  assert.doesNotMatch(app, /não há trabalho em segundo plano/i);
  assert.match(app, /O Control Room observa telemetria do Adaptive/i);
});

test('current operational session is visually distinguished from historical sessions', async () => {
  const app = await readFile(appUrl, 'utf8');
  const html = await readFile(indexUrl, 'utf8');
  assert.match(html, /Sessão operacional Adaptive atual \/ histórico/);
  assert.match(app, /Acompanhamento automático ativo · sessão acompanhada preservada até nova RUN/);
  assert.match(app, /Histórico selecionado · acompanhamento automático pausado/);
  assert.match(app, /run\.state === 'ACTIVE'/);
});

test('waiting work is not described as executing', async () => {
  const app = await readFile(appUrl, 'utf8');
  assert.match(app, /work\.status === 'WAITING'.*Aguardando dependência \/ elegibilidade/s);
  const outcomeBlock = app.slice(
    app.indexOf('function workUnitOutcome'),
    app.indexOf('function mergeCard')
  );
  assert.match(outcomeBlock, /work\.status === 'WAITING'.*Aguardando dependência \/ elegibilidade/s);
  assert.match(outcomeBlock, /work\.status === 'READY'.*Pronto para despacho/s);
  assert.match(outcomeBlock, /ACTIVE_STATUSES\.has\(work\.status\)/);
});

test('primary counter represents unique Work Units instead of attempts or agents', async () => {
  const app = await readFile(appUrl, 'utf8');
  const html = await readFile(indexUrl, 'utf8');
  assert.match(html, /id="workers">0<\/b><span>Work Units<\/span>/);
  assert.match(app, /document\.querySelector\('#workers'\)\.textContent = values\.length/);
  assert.doesNotMatch(app, /Agente \$\{agentIndex/);
});


test('session picker distinguishes current operational run from historical runs', async () => {
  const app = await readFile(appUrl, 'utf8');
  assert.match(app, /RUN #/);
  assert.match(app, /run\.state === 'ACTIVE'/);
  assert.match(app, /Work Units únicas/);
  assert.match(app, /execuções de Worker nesta RUN/);
});


test('recovery and zero-worker moments are not treated as operational session shutdown', async () => {
  const app = await readFile(appUrl, 'utf8');
  assert.match(app, /não transforma recovery, zero Workers momentâneo ou reinício de controller em uma nova RUN/i);
  assert.match(app, /orchestration_paused/);
  assert.match(app, /TRUE_TERMINAL_STATUSES/);
});

test('work cards represent logical Work Units and expose attempts as history metadata', async () => {
  const app = await readFile(appUrl, 'utf8');
  assert.match(app, /Work Unit \$\{index \+ 1\} de \$\{ordered\.length\}/);
  assert.match(app, /Execuções nesta RUN/);
  assert.match(app, /Tentativa \/ Wave atual/);
});

test('session picker identifies historical runs by timestamp and orchestration and restores manual choice', async () => {
  const app = await readFile(appUrl, 'utf8');
  assert.match(app, /SELECTION_STORAGE_KEY/);
  assert.match(app, /localStorage\.getItem/);
  assert.match(app, /localStorage\.setItem/);
  assert.match(app, /const preference = readSelectionPreference\(\)/);
  assert.match(app, /runDate = formatTime\(run\.started_at/);
  assert.match(app, /orchestrationShort = String\(run\.orchestration_id/);
  assert.match(app, /aLive !== bLive/);
  assert.match(app, /Mais recente/);
});

test('selection is sticky across terminal/liveness reorder and stale sessions are identified', async () => {
  const app = await readFile(appUrl, 'utf8');
  const selection = await readFile(new URL('../public/run-selection.js', import.meta.url), 'utf8');
  const html = await readFile(indexUrl, 'utf8');
  assert.match(selection, /newlyStartedRun/);
  assert.match(app, /SESSION_START_EVENTS/);
  assert.match(app, /sessão acompanhada preservada até nova RUN/);
  assert.match(app, /SEM PROVA DE VIDA/);
  assert.match(html, /app\.js\?v=20261016-session-details-v1/);
});

test('session picker uses an accessible details panel and preserves it during telemetry', async () => {
  const app = await readFile(appUrl, 'utf8');
  const html = await readFile(indexUrl, 'utf8');
  assert.match(html, /<details id="session-picker"/);
  assert.match(html, /<summary>Sessão operacional Adaptive atual \/ histórico<\/summary>/);
  assert.match(html, /role="listbox"/);
  assert.match(app, /picker\.insertBefore\(option/);
  assert.match(app, /option\.setAttribute\('aria-selected'/);
  assert.match(app, /event\.currentTarget\.open = false/);
  assert.doesNotMatch(app, /picker\.innerHTML/);
});

test('loaded snapshot reports connection progress before SSE opens', async () => {
  const app = await readFile(appUrl, 'utf8');
  assert.match(app, /Snapshot carregado · conectando ao stream ao vivo/);
  assert.match(app, /stream\.onmessage = message =>/);
  assert.match(app, /stream\.addEventListener\('stream_ready'/);
  assert.match(app, /snapshot\.event_cursor/);
  assert.match(app, /Stream ao vivo conectado/);
});

test('card grid does not stretch short cards to the tallest row', async () => {
  const css = await readFile(styleUrl, 'utf8');
  assert.match(css, /\.cards\{[^}]*align-items:start/);
});

test('session history has bounded internal scrolling', async () => {
  const css = await readFile(styleUrl, 'utf8');
  assert.match(css, /\.session-options\{[^}]*max-height:min\(60vh,32rem\)/);
  assert.match(css, /\.session-options\{[^}]*overflow-y:auto/);
});
