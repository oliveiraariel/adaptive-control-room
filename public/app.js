import { chooseRunSelection, isLatestSelection, runIdentity } from './run-selection.js';

const cards = new Map();
const executions = new Map();
let checkpointAdministrations = [];
let runs = [];
let selectedRun;
let followLatest = true;
const SELECTION_STORAGE_KEY = 'adaptive-control-room:session-selection:v1';
const SESSION_START_EVENTS = new Set([
  'orchestration_admitted',
  'orchestration_started',
  'orchestration_supervisor_started',
  'worker_dispatched',
  'worker_started',
]);

function readSelectionPreference() {
  try {
    const preference = JSON.parse(localStorage.getItem(SELECTION_STORAGE_KEY) || 'null');
    if (!preference || typeof preference !== 'object') return null;
    return {
      selectedRun: typeof preference.selectedRun === 'string' ? preference.selectedRun : undefined,
      followLatest: preference.followLatest !== false,
    };
  } catch {
    return null;
  }
}

function saveSelectionPreference() {
  try {
    localStorage.setItem(SELECTION_STORAGE_KEY, JSON.stringify({ selectedRun, followLatest }));
  } catch {
    // Browser privacy settings may disable storage; in-memory selection still works.
  }
}

const STALE_AFTER_MS = 45_000;
const TRUE_TERMINAL_STATUSES = new Set(['COMPLETED','ACCEPTED','PARTIAL','BLOCKED','FAILED','CANCELLED']);
const ACTIVE_STATUSES = new Set(['RUNNING','DISPATCHED','EVALUATING']);
const REVIEW_STATUSES = new Set(['RETURNED','REVISION_REQUIRED','RECOVERY_REQUIRED','ACCEPTED_WITH_CONDITIONS']);

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[c]));

const formatTime = value => value
  ? new Intl.DateTimeFormat('pt-BR', { dateStyle:'short', timeStyle:'medium' }).format(new Date(value))
  : 'Horário desconhecido';

const duration = (start, end) => start && end
  ? `${Math.max(0, Math.round((new Date(end)-new Date(start))/1000))}s`
  : 'duração desconhecida';

const formatTokens = value => Number.isFinite(value)
  ? value.toLocaleString('pt-BR')
  : 'Desconhecido';

const heartbeatMillis = value => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1_000_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
};

const heartbeatAgeSeconds = value => {
  const millis = heartbeatMillis(value);
  return millis === undefined
    ? undefined
    : Math.max(0, Math.round((Date.now() - millis) / 1000));
};

const rank = status => ({
  WAITING:1, READY:2, DISPATCHED:3, RUNNING:4, EVALUATING:5,
  COMPLETED:6, ACCEPTED:7, ACCEPTED_WITH_CONDITIONS:7, RETURNED:7,
  REVISION_REQUIRED:7, RECOVERY_REQUIRED:7, BLOCKED:7, FAILED:7,
  CANCELLED:7, PARTIAL:7
}[status] || 0);

const sessionIdOf = value => value?.operational_session_id;
const currentSession = () => runs.find(run => runIdentity(run) === selectedRun);
const currentCards = () => [...cards.values()].filter(
  card => card.operational_session_id === selectedRun
);
const currentExecutions = () => [...executions.values()].filter(
  execution => execution.operational_session_id === selectedRun
);

const currentCheckpointAdministrations = () => checkpointAdministrations.filter(
  event => event.orchestration_id === currentSession()?.orchestration_id
);

function sortRuns() {
  // A genuinely live run leads; stale/unknown ACTIVE sessions cannot outrank
  // a newer terminal run merely because their close event was not observed.
  runs.sort((a, b) => {
    const aLive = a.state === 'ACTIVE' && deriveSessionLiveness(a) === 'LIVE';
    const bLive = b.state === 'ACTIVE' && deriveSessionLiveness(b) === 'LIVE';
    if (aLive !== bLive) return aLive ? -1 : 1;
    const byTime = (b.last_timestamp || '').localeCompare(a.last_timestamp || '');
    return byTime || (b.sequence || 0) - (a.sequence || 0);
  });
}

function deriveSessionLiveness(run) {
  if (!run) return 'UNKNOWN';
  if (run.state === 'CLOSED') return 'TERMINAL';
  if (run.controller_state !== 'ACTIVE' || run.last_heartbeat_at == null) return 'UNKNOWN';
  const millis = heartbeatMillis(run.last_heartbeat_at);
  if (millis === undefined) return 'UNKNOWN';
  return Date.now() - millis <= STALE_AFTER_MS ? 'LIVE' : 'STALE';
}

function isSessionCloseEvent(event) {
  if (event.event_type === 'orchestration_paused') return true;
  if (event.event_type === 'orchestration_terminalized' || event.event_type === 'orchestration_completed') {
    return event.terminal === true || TRUE_TERMINAL_STATUSES.has(event.status);
  }
  return false;
}

function workUnitOutcome(work, liveness, sessionState) {
  if (['COMPLETED','ACCEPTED'].includes(work.status) && (!work.verdict || work.verdict === 'ACCEPTED')) {
    return 'Finalizado com êxito';
  }
  if (REVIEW_STATUSES.has(work.status) || ['RETURNED','ACCEPTED_WITH_CONDITIONS'].includes(work.verdict)) {
    return 'Em revisão / recuperação';
  }
  if (work.status === 'BLOCKED' || work.verdict === 'BLOCKED') return 'Suspenso / bloqueado';
  if (work.status === 'FAILED') return 'Finalizado sem êxito — falha';
  if (work.status === 'CANCELLED') return 'Finalizado sem êxito — cancelado';
  if (work.status === 'WAITING') return 'Aguardando dependência / elegibilidade';
  if (work.status === 'READY') return 'Pronto para despacho';
  if (ACTIVE_STATUSES.has(work.status)) {
    if (sessionState === 'CLOSED') return 'Sessão encerrada antes da conclusão desta Work Unit';
    if (liveness === 'STALE') return 'Sem prova de vida recente do Adaptive';
    return 'Em execução';
  }
  return 'Estado indeterminado';
}

function mergeCard(previous, event) {
  const newExecution = Boolean(
    previous.execution_id
    && event.execution_id
    && previous.execution_id !== event.execution_id
  ) || (
    Number.isInteger(previous.attempt)
    && Number.isInteger(event.attempt)
    && event.attempt > previous.attempt
  );

  const incomingCost = event.cost?.status === 'unknown'
    ? {status:'unknown'}
    : event.cost;

  const next = {
    ...previous,
    ...event,
    operational_session_id: event.operational_session_id || previous.operational_session_id,
    started_at: previous.started_at || event.timestamp,
    updated_at: event.timestamp || previous.updated_at,
    usage: {
      ...(previous.usage || {}),
      ...(event.usage || {}),
    },
    cost: incomingCost
      ? {
          ...(incomingCost.status === 'unknown' ? {} : (previous.cost || {})),
          ...incomingCost,
        }
      : previous.cost,
    skills: [...new Set([...(previous.skills || []), ...(event.skills || [])])],
  };

  if (!next.cost || !Object.keys(next.cost).length) delete next.cost;

  if (
    !newExecution
    && previous.status
    && event.status
    && rank(event.status) < rank(previous.status)
  ) {
    next.status = previous.status;
  }

  return next;
}

function acceptExecution(event) {
  const sessionId = sessionIdOf(event);
  if (!sessionId || !event.execution_id) return;
  const key = `${sessionId}:${event.execution_id}`;
  const previous = executions.get(key) || {};
  const next = {
    ...previous,
    ...event,
    operational_session_id: sessionId,
    execution_id: event.execution_id,
    work_unit_id: event.work_unit_id || previous.work_unit_id,
    started_at: previous.started_at || event.timestamp,
    updated_at: event.timestamp || previous.updated_at,
    usage: {
      ...(previous.usage || {}),
      ...(event.usage || {}),
    },
  };
  if (!Object.keys(next.usage || {}).length) delete next.usage;
  executions.set(key, next);
}

function updateSession(event) {
  const sessionId = sessionIdOf(event);
  if (!sessionId) return;
  let run = runs.find(item => runIdentity(item) === sessionId);
  const created = !run;
  if (!run) {
    run = {
      operational_session_id: sessionId,
      orchestration_id: event.orchestration_id,
      sequence: Number(sessionId.split(':').pop()) || 1,
      state: 'ACTIVE',
      started_at: event.timestamp,
      last_timestamp: event.timestamp,
      status: 'RUNNING',
      kind: event.mode === 'project' ? 'PROJECT' : 'UNIT',
      mode: event.mode,
    };
    runs.push(run);
  }

  if (event.event_type === 'orchestration_started' && event.engineering_phase) {
    if (event.project_id) run.project_id = event.project_id;
    run.engineering_phase = event.engineering_phase;
    run.interview_total = event.interview_total;
    run.interview_resolved = event.interview_resolved;
  }
  if (event.timestamp && (!run.started_at || event.timestamp < run.started_at)) run.started_at = event.timestamp;
  if (event.timestamp && (!run.last_timestamp || event.timestamp > run.last_timestamp)) run.last_timestamp = event.timestamp;

  if (['orchestration_admitted','orchestration_started'].includes(event.event_type)) {
    run.status = 'RUNNING';
    run.mode = event.mode || run.mode;
    if (run.mode === 'project') run.kind = 'PROJECT';
  }

  if (event.event_type === 'orchestration_supervisor_started') {
    run.supervisor_started_at = event.timestamp || run.supervisor_started_at;
    run.supervisor_mode = event.mode || run.supervisor_mode;
    run.kind = 'PROJECT';
  }

  if (event.event_type === 'orchestration_heartbeat') {
    const incoming = heartbeatMillis(event.last_heartbeat_at ?? event.timestamp);
    const current = heartbeatMillis(run.last_heartbeat_at);
    if (incoming === undefined || current === undefined || incoming >= current) {
      run.controller_state = event.controller_state || run.controller_state;
      run.last_heartbeat_at = event.last_heartbeat_at ?? event.timestamp;
      run.heartbeat_sequence = event.heartbeat_sequence ?? run.heartbeat_sequence;
    }
  }

  if (
    isSessionCloseEvent(event)
    && (!run.status_updated_at || !event.timestamp || event.timestamp >= run.status_updated_at)
  ) {
    run.state = 'CLOSED';
    run.ended_at = event.timestamp || run.last_timestamp;
    run.close_reason = event.event_type === 'orchestration_paused'
      ? 'PAUSED'
      : (event.status || 'CLOSED');
    run.status = event.status || run.close_reason;
    run.status_updated_at = event.timestamp || run.status_updated_at;
  }

  sortRuns();
  return created && SESSION_START_EVENTS.has(event.event_type) ? sessionId : undefined;
}

function accept(event) {
  const sessionId = sessionIdOf(event);
  if (!sessionId) return;

  const newlyStartedRun = updateSession(event);
  acceptExecution(event);

  if (event.event_type?.startsWith('checkpoint_reconciliation_')) {
    const identity = event.event_id || `${event.orchestration_id}:${event.timestamp}:${event.event_type}`;
    if (!checkpointAdministrations.some(item => (item.event_id || `${item.orchestration_id}:${item.timestamp}:${item.event_type}`) === identity)) {
      checkpointAdministrations.push(event);
    }
  }

  if (event.work_unit_id) {
    const key = `${sessionId}:${event.work_unit_id}`;
    const previous = cards.get(key) || {};
    cards.set(key, mergeCard(previous, event));
  }

  syncSelectedRun(newlyStartedRun);
  renderRuns();
  render();
}

function syncSelectedRun(newlyStartedRun) {
  selectedRun = chooseRunSelection(runs, selectedRun, followLatest, newlyStartedRun);
}

function livenessDescription(run) {
  if (!run) return 'Liveness desconhecida';
  const liveness = deriveSessionLiveness(run);
  if (run.state === 'CLOSED') {
    return `Sessão operacional encerrada · motivo: ${run.close_reason || run.status || 'encerramento observado'}`;
  }
  if (liveness === 'LIVE') {
    const age = heartbeatAgeSeconds(run.last_heartbeat_at);
    return `Adaptive ligado · controller com heartbeat há ${age ?? '?'}s`;
  }
  if (liveness === 'STALE') {
    const age = heartbeatAgeSeconds(run.last_heartbeat_at);
    return `Sessão ainda aberta, mas sem prova de vida recente · último heartbeat há ${age ?? '?'}s`;
  }
  return 'Sessão operacional aberta · aguardando prova de vida atual do controller/supervisor';
}

function renderRuns() {
  sortRuns();
  syncSelectedRun();
  const picker = document.querySelector('#orchestration');
  const options = runs.map((run, index) => {
    const identity = runIdentity(run);
    const active = run.state === 'ACTIVE';
    const position = index === 0 ? 'Mais recente' : 'Histórico';
    const liveness = deriveSessionLiveness(run);
    const status = active
      ? (liveness === 'LIVE' ? 'LIGADA' : 'SEM PROVA DE VIDA')
      : esc(run.status || run.close_reason || 'ENCERRADA');
    const cardsForRun = [...cards.values()].filter(card => card.operational_session_id === identity);
    const runDate = formatTime(run.started_at || run.last_timestamp);
    const orchestrationShort = String(run.orchestration_id || '?').slice(0, 12);
    return {
      value: identity,
      label: `${position} · ${runDate} · ${orchestrationShort} · RUN #${run.sequence || '?'} · ${status} · ${cardsForRun.length} Work Units`,
    };
  });

  // Reconcile buttons in place. Telemetry must not replace the open picker.
  for (let index = 0; index < options.length; index += 1) {
    const desired = options[index];
    let option = picker.children[index];
    if (!option || option.dataset.runId !== desired.value) {
      option = [...picker.children].find(item => item.dataset.runId === desired.value);
      if (option) {
        picker.insertBefore(option, picker.children[index] || null);
      } else {
        option = document.createElement('button');
        option.type = 'button';
        option.className = 'session-option';
        option.setAttribute('role', 'option');
        option.dataset.runId = desired.value;
        picker.insertBefore(option, picker.children[index] || null);
      }
    }
    option.setAttribute('aria-selected', String(selectedRun === desired.value));
    option.tabIndex = selectedRun === desired.value ? 0 : -1;
    if (option.textContent !== desired.label) option.textContent = desired.label;
  }
  while (picker.children.length > options.length) {
    picker.lastElementChild.remove();
  }
  const run = currentSession();
  if (!run) {
    document.querySelector('#run-meta').textContent = 'Nenhuma sessão operacional selecionada';
    return;
  }

  const values = currentCards();
  const executionCount = currentExecutions().length;
  const selectionMode = followLatest
    ? 'Acompanhamento automático ativo · sessão acompanhada preservada até nova RUN'
    : 'Histórico selecionado · acompanhamento automático pausado';
  const end = run.state === 'CLOSED'
    ? ` · encerrou ${esc(formatTime(run.ended_at || run.last_timestamp))}`
    : '';
  document.querySelector('#run-meta').innerHTML =
    `<strong>${esc(selectionMode)}</strong> · Orquestração ${esc(run.orchestration_id)} · RUN #${esc(run.sequence || '?')} · ligou ${esc(formatTime(run.started_at))}${end} · ${values.length} Work Units únicas · ${executionCount} execuções de Worker nesta RUN · <strong>${esc(livenessDescription(run))}</strong>`;
}

function renderSessionStatus() {
  const run = currentSession();
  if (!run) return;
  const liveness = deriveSessionLiveness(run);
  const panel = document.querySelector('#final-status');

  let status = 'UNKNOWN';
  let title = 'SESSÃO OPERACIONAL ADAPTIVE — ESTADO INDETERMINADO';
  let detail = 'Ainda não há evidência suficiente para determinar o estado desta sessão operacional.';

  if (run.state === 'CLOSED') {
    status = 'TERMINAL';
    title = 'SESSÃO OPERACIONAL ADAPTIVE ENCERRADA';
    detail = `A energia operacional desta RUN foi desligada por um evento durável: ${run.close_reason || run.status || 'encerramento observado'}.`;
  } else if (liveness === 'LIVE') {
    status = 'IN_PROGRESS';
    title = 'SESSÃO OPERACIONAL ADAPTIVE ATIVA';
    detail = 'A fábrica está ligada: o Adaptive mantém continuidade operacional. Recovery, replanning, troca de controller e troca de Worker permanecem dentro desta mesma RUN.';
  } else if (liveness === 'STALE') {
    status = 'STALE';
    title = 'SESSÃO OPERACIONAL ABERTA — SEM PROVA DE VIDA RECENTE';
    detail = 'A RUN ainda não recebeu um evento durável de desligamento, mas o Control Room não observa heartbeat recente. Ela permanece na sessão atual até que o Adaptive registre pausa ou término real.';
  } else {
    status = 'UNKNOWN';
    title = 'SESSÃO OPERACIONAL ADAPTIVE ABERTA';
    detail = 'A RUN permanece aberta, mas ainda não há prova de vida suficiente para classificá-la como ativa neste instante.';
  }

  panel.dataset.status = status;
  document.querySelector('#final-status-title').textContent = title;
  document.querySelector('#final-status-detail').textContent =
    `${detail} ${livenessDescription(run)}. O Control Room observa telemetria do Adaptive; não transforma recovery, zero Workers momentâneo ou reinício de controller em uma nova RUN.`;
}

const phaseNames = {
  V: 'Visão', P: 'Plano e governança', '02': 'Levantamento', '03': 'Especificação',
  '04': 'Casos de uso', '05': 'Mapa de domínio', '06': 'MER conceitual',
  '07': 'DER lógico', '08': 'Modelo físico', '09': 'Arquitetura', '10': 'Backend e API',
  '11': 'Interface e integração', '12': 'Homologação', '13': 'Entrega e implantação',
  '14': 'Operação e evolução', DONE: 'Ciclo encerrado',
};

function renderEngineering(run, units) {
  const panel = document.querySelector('#engineering');
  const phase = run?.engineering_phase;
  if (!panel) return;
  panel.hidden = !Object.hasOwn(phaseNames, phase);
  if (panel.hidden) return;
  const link = document.querySelector('#project-link');
  if (link) {
    link.hidden = !run.project_id;
    link.href = '/projects#' + encodeURIComponent(run.project_id || '');
  }
  const total = run.interview_total;
  const resolved = run.interview_resolved;
  const blocked = units.filter(u => u.status === 'BLOCKED' && u.reason?.startsWith('engineering-gate:'));
  document.querySelector('#phase-label').textContent = phase === 'DONE'
    ? phaseNames.DONE : [phase, phaseNames[phase]].join(' · ');
  document.querySelector('#phase-coverage').hidden = !total;
  if (total) {
    document.querySelector('#phase-count').textContent = resolved + ' de ' + total + ' decisões resolvidas';
    const bar = document.querySelector('#phase-progress');
    bar.max = total;
    bar.value = resolved;
  }
  const note = !total ? 'Sem entrevista ativa.' : resolved === total
    ? 'Entrevista concluída. O aceite da fase é registrado separadamente.'
    : 'Pendências da entrevista: ' + (total - resolved) + '. Consulte adaptive-engineering interview.';
  document.querySelector('#phase-note').textContent = note +
    (blocked.length ? ' Tarefas bloqueadas pela governança: ' + blocked.map(u => u.work_unit_id).join(', ') + '.' : '');
}

function render() {
  const values = currentCards();
  const run = currentSession();
  const liveness = deriveSessionLiveness(run);

  renderEngineering(run, values);
  const checkpointReview = document.querySelector("#checkpoint-review");
  if (checkpointReview && checkpointReview.dataset.selected !== selectedRun) {
    checkpointReview.dataset.selected = selectedRun;
    reconcile();
  }
  const ordered = [...values].sort((a, b) => {
    const byStart = (a.started_at || '').localeCompare(b.started_at || '');
    return byStart || String(a.work_unit_id).localeCompare(String(b.work_unit_id));
  });

  const running = run?.state === 'ACTIVE' && liveness !== 'STALE'
    ? values.filter(item => ACTIVE_STATUSES.has(item.status)).length
    : 0;
  const completed = values.filter(item =>
    ['COMPLETED','ACCEPTED'].includes(item.status)
    && (!item.verdict || item.verdict === 'ACCEPTED')
  ).length;
  const review = values.filter(item =>
    REVIEW_STATUSES.has(item.status)
    || ['RETURNED','ACCEPTED_WITH_CONDITIONS'].includes(item.verdict)
  ).length;

  document.querySelector('#workers').textContent = values.length;
  document.querySelector('#running').textContent = running;
  document.querySelector('#completed').textContent = completed;
  document.querySelector('#review').textContent = review;

  document.querySelector('#cards').innerHTML = ordered.length
    ? ordered.map((work, index) => {
        const workerAge = heartbeatAgeSeconds(work.last_heartbeat_at);
        const workerLife = work.liveness_state
          ? `${work.liveness_state}${workerAge !== undefined ? ` · heartbeat há ${workerAge}s` : ''}`
          : 'Não informado';
        const executionCount = currentExecutions().filter(
          execution => execution.work_unit_id === work.work_unit_id
        ).length;
        return `<article class="card work-card">
          <div class="top">
            <div>
              <p class="section-kicker">Work Unit ${index + 1} de ${ordered.length}</p>
              <h2>${esc(work.work_unit_id)}</h2>
            </div>
            <span class="badge">${esc(work.status || work.event_type || 'UNKNOWN')}</span>
          </div>
          <p class="work-outcome"><strong>Resultado:</strong> ${esc(workUnitOutcome(work, liveness, run?.state))}</p>
          <p class="time-line">Primeira atividade nesta RUN: ${esc(formatTime(work.started_at))} · Última atualização: ${esc(formatTime(work.updated_at))}</p>
          <dl>
            <dt>Papel / Worker</dt><dd>${esc(work.role || work.agent || 'Não informado')}</dd>
            <dt>Modelo</dt><dd>${esc(work.model || 'Desconhecido')}${work.provider ? ` · ${esc(work.provider)}` : ''}</dd>
            <dt>Tentativa / Wave atual</dt><dd>${esc(work.attempt ?? 'Desconhecida')} / ${esc(work.wave ?? 'Desconhecida')}</dd>
            <dt>Execuções nesta RUN</dt><dd>${executionCount}</dd>
            <dt>Skills</dt><dd>${esc((work.skills || []).length ? work.skills.join(', ') : 'Nenhuma informada')}</dd>
            <dt>Vida do Worker</dt><dd>${esc(workerLife)}</dd>
            <dt>Verdict técnico</dt><dd>${esc(work.verdict || 'Desconhecido')}</dd>
            <dt>Retomada governada</dt><dd>${work.takeover_state ? esc(
              `${work.takeover_state} · ${work.takeover_mode || 'estratégia'} · ${work.takeover_actor || 'Adaptive'}`
            ) : 'Nenhuma intervenção registrada'}</dd>
          </dl>
        </article>`;
      }).join('')
    : '<p class="empty">Nenhuma Work Unit observada nesta sessão operacional.</p>';

  renderSessionStatus();
  renderCheckpointAdministration();
  tokenUsageReport();
}

function renderCheckpointAdministration() {
  const rows = currentCheckpointAdministrations();
  const content = rows.length
    ? `<div class="administration-list">${rows.map(row => `<article class="administration-row">
        <div><strong>${esc(row.action || row.event_type)}</strong><span>${esc(row.classification || 'Sem classificação')}</span></div>
        <p>${esc(row.reason || 'Sem justificativa estruturada')} · ${esc(formatTime(row.timestamp))}</p>
        <p class="administration-meta">Relatório: ${esc(row.report_id || 'ainda não persistido')} · Checkpoint: ${esc(row.checkpoint_digest || 'não informado')}</p>
      </article>`).join('')}</div>`
    : '<p class="usage-summary">Nenhuma reconciliação de checkpoint registrada para esta orquestração.</p>';
  document.querySelector('#administration').innerHTML =
    `<h2>Administração de checkpoints</h2><p class="usage-summary">Eventos auditáveis de detecção, classificação e persistência — separados das Work Units.</p>${content}`;
}

function tokenUsageReport() {
  const rows = currentCards();
  const rowsWithTotal = rows.filter(row => Number.isFinite(row.usage?.total_tokens));
  const totalReported = rowsWithTotal.reduce(
    (sum, row) => sum + row.usage.total_tokens,
    0
  );
  const pendingCount = rows.length - rowsWithTotal.length;
  const summary = rows.length
    ? `Total de tokens reportados: <strong>${esc(formatTokens(totalReported))}</strong> · ${rowsWithTotal.length} de ${rows.length} Work Units com total informado${pendingCount ? ` · ${pendingCount} ainda sem total de tokens` : ''}.`
    : 'Nenhuma Work Unit disponível nesta sessão operacional.';

  document.querySelector('#usage').innerHTML =
    `<h2>Uso de tokens</h2><p class="usage-summary">${summary}</p><div class="usage-table"><div class="usage-row usage-head"><span>Work Unit / modelo</span><span>Tokens entrada</span><span>Tokens saída</span><span>Total</span></div>${rows.map(row => `<div class="usage-row"><span>${esc(row.work_unit_id)} · ${esc(row.model || 'Desconhecido')}</span><span>${esc(formatTokens(row.usage?.input_tokens))}</span><span>${esc(formatTokens(row.usage?.output_tokens))}</span><span>${esc(formatTokens(row.usage?.total_tokens))}</span></div>`).join('')}</div>`;
}

document.querySelector('#orchestration').addEventListener('click', event => {
  const button = event.target.closest('[data-run-id]');
  if (!button) return;
  selectedRun = button.dataset.runId;
  followLatest = isLatestSelection(runs, selectedRun);
  saveSelectionPreference();
  renderRuns();
  render();
});

document.querySelector('#session-picker').addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  event.currentTarget.open = false;
  event.currentTarget.querySelector('summary').focus();
});

fetch('/api/snapshot')
  .then(response => response.json())
  .then(snapshot => {
    runs = snapshot.operational_sessions || [];
    for (const card of snapshot.session_cards || []) {
      cards.set(
        `${card.operational_session_id}:${card.work_unit_id}`,
        card
      );
    }
    for (const execution of snapshot.session_executions || []) {
      executions.set(
        `${execution.operational_session_id}:${execution.execution_id}`,
        execution
      );
    }

    checkpointAdministrations = snapshot.checkpoint_administrations || [];

    sortRuns();
    const preference = readSelectionPreference();
    followLatest = preference?.followLatest ?? true;
    selectedRun = chooseRunSelection(runs, preference?.selectedRun, followLatest);
    if (preference?.selectedRun && preference.selectedRun !== selectedRun) {
      followLatest = true;
      saveSelectionPreference();
    }
    renderRuns();
    render();

    document.querySelector('#connection').textContent = 'Snapshot carregado · conectando ao stream ao vivo…';
    const stream = new EventSource(
      `/api/events/stream?since=${encodeURIComponent(snapshot.event_cursor || 0)}`
    );
    stream.onopen = () => {
      document.querySelector('#connection').textContent = 'Stream ao vivo conectado';
    };
    stream.addEventListener('stream_ready', () => {
      document.querySelector('#connection').textContent = 'Stream ao vivo conectado';
    });
    stream.onmessage = message => {
      document.querySelector('#connection').textContent = 'Stream ao vivo conectado';
      accept(JSON.parse(message.data));
    };
    stream.onerror = () => {
      stream.close();
      setTimeout(() => location.reload(), 5000);
      document.querySelector('#connection').textContent = 'Reconectando…';
    };

    setInterval(() => {
      renderRuns();
      render();
    }, 5000);
  })
  .catch(() => {
    document.querySelector('#connection').textContent = 'Desconectado';
    setTimeout(() => location.reload(), 10000);
  });

// Compare the latest persisted worker states without mutating the observed session.
async function reconcile() {
  const run = currentSession();
  const box = document.querySelector('#checkpoint-review');
  if (!box) return;
  box.textContent = '';
  if (!run?.project_id || run.state !== 'ACTIVE') return;
  try {
    const data = await (await fetch('/api/projects', {cache:'no-store'})).json();
    if (run !== currentSession()) return;
    const project = data.projects.find(p=>p.id === run.project_id);
    const saved = project?.runs?.find(r=>r.id === run.orchestration_id);
    if (data.stale || !saved || project.integrity_error || project.checkpoint_warning) {
      box.textContent = 'Checkpoint indisponível ou antigo. Confira o estado no Adaptive.';
      return;
    }
    if (!saved.current) {
      box.textContent = 'O manifesto mudou desde esta execução. Consulte o projeto atualizado.';
      return;
    }
    const live = currentCards();
    const diffs = saved.units.filter(u=>!live.some(c=>c.work_unit_id===u.id && c.status===u.state));
    const missing = live.filter(c=>!saved.units.some(u=>u.id===c.work_unit_id));
    box.textContent = [
      saved.terminal ? 'O checkpoint informa encerramento. Confira o evento final.' : '',
      ...diffs.map(u=>u.id+' · checkpoint '+u.state),
      ...missing.map(c=>c.work_unit_id+' · sem registro no checkpoint'),
      ...saved.units.filter(u=>u.activities.length || u.criteria.length)
        .map(u=>u.id+' → '+[...u.activities,...u.criteria].join(', '))
    ].filter(Boolean).join(' | ');
  } catch { box.textContent = 'Não foi possível conferir o checkpoint.'; }
}
setInterval(reconcile, 10000);
