import { chooseRunSelection, isLatestSelection } from './run-selection.js';

const cards = new Map();
const executions = new Map();
let runs = [];
let selectedRun;
let followLatest = true;
const STALE_AFTER_MS = 45_000;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const currentCards = () => [...cards.values()].filter(x => x.orchestration_id === selectedRun);
const currentExecutions = () => [...executions.values()].filter(x => x.orchestration_id === selectedRun);
const formatTime = value => value ? new Intl.DateTimeFormat('pt-BR', { dateStyle:'short', timeStyle:'medium' }).format(new Date(value)) : 'Horário desconhecido';
const duration = (start, end) => start && end ? `${Math.max(0, Math.round((new Date(end)-new Date(start))/1000))}s` : 'duração desconhecida';
const formatTokens = value => Number.isFinite(value) ? value.toLocaleString('pt-BR') : 'Desconhecido';
const legacyId = 'legacy';
const isLegacyWorkUnit = event => Boolean(event.work_unit_id) && !event.orchestration_id && ['work_unit_created','work_unit_ready','worker_dispatched','worker_started','work_unit_status_changed','worker_escalated','evaluation_finalized'].includes(event.event_type);
const rank = status => ({WAITING:1,READY:2,DISPATCHED:3,RUNNING:4,EVALUATING:5,COMPLETED:6,ACCEPTED:7,ACCEPTED_WITH_CONDITIONS:7,RETURNED:7,REVISION_REQUIRED:7,RECOVERY_REQUIRED:7,BLOCKED:7,FAILED:7,CANCELLED:7,PARTIAL:7}[status] || 0);
const isTerminal = status => ['COMPLETED','ACCEPTED','ACCEPTED_WITH_CONDITIONS','RETURNED','REVISION_REQUIRED','RECOVERY_REQUIRED','BLOCKED','FAILED','CANCELLED','PARTIAL'].includes(status);
const isLaterOrSame = (incoming, current) => !current || !incoming || incoming >= current;
const heartbeatMillis = value => {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1_000_000_000_000 ? value * 1000 : value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
};
const heartbeatAgeSeconds = value => {
  const millis = heartbeatMillis(value);
  return millis === undefined ? undefined : Math.max(0, Math.round((Date.now() - millis) / 1000));
};

const finalStatusCopy = {
  SUCCEEDED: {
    title: 'ORQUESTRAÇÃO ADAPTIVE FINALIZADA COM ÊXITO',
    detail: 'A orquestração observada pelo Adaptive foi concluída e aceita pelos critérios de término.',
    short: 'ÊXITO'
  },
  PARTIAL: {
    title: 'ORQUESTRAÇÃO ADAPTIVE FINALIZADA PARCIALMENTE',
    detail: 'Parte do trabalho da orquestração foi concluída, mas a recuperação automática esgotou seus limites e o restante foi encerrado como bloqueado.',
    short: 'PARCIAL'
  },
  REVISION_REQUIRED: {
    title: 'ORQUESTRAÇÃO ADAPTIVE NÃO FINALIZADA — REVISÃO NECESSÁRIA',
    detail: 'A orquestração produziu resultado, mas ele não foi aceito como conclusão. RETURNED/REVISION_REQUIRED indica que os critérios de término ainda exigem revisão.',
    short: 'REVISÃO NECESSÁRIA'
  },
  STALE: {
    title: 'ORQUESTRAÇÃO ADAPTIVE SEM PROVA DE VIDA',
    detail: 'Existe estado persistido não terminal, mas o controlador deixou de emitir heartbeat recente. O Control Room não possui prova de vida atual desta orquestração.',
    short: 'SEM VIDA'
  },
  BLOCKED: {
    title: 'ORQUESTRAÇÃO ADAPTIVE NÃO FINALIZADA — BLOQUEADA',
    detail: 'A orquestração esgotou as alternativas automáticas disponíveis ou encontrou um bloqueio que impediu a conclusão do trabalho.',
    short: 'BLOQUEADO'
  },
  FAILED: {
    title: 'ORQUESTRAÇÃO ADAPTIVE FINALIZADA SEM ÊXITO — FALHA',
    detail: 'A orquestração terminou em falha e o objetivo delegado ao Adaptive não foi concluído com êxito.',
    short: 'FALHA'
  },
  CANCELLED: {
    title: 'ORQUESTRAÇÃO ADAPTIVE FINALIZADA SEM ÊXITO — CANCELADA',
    detail: 'A orquestração foi cancelada antes de atingir uma conclusão aceita.',
    short: 'CANCELADO'
  },
  PAUSED: {
    title: 'ORQUESTRAÇÃO ADAPTIVE PAUSADA PELO DESENVOLVEDOR',
    detail: 'A execução está preservada para retomada. Nenhum novo worker deve ser despachado enquanto o estado desejado permanecer pausado.',
    short: 'PAUSADA'
  },
  IN_PROGRESS: {
    title: 'ORQUESTRAÇÃO ADAPTIVE EM EXECUÇÃO — HEARTBEAT ATIVO',
    detail: 'O controlador possui prova de vida recente e a orquestração Adaptive ainda está em andamento.',
    short: 'EM EXECUÇÃO'
  },
  UNKNOWN: {
    title: 'ESTADO DA ORQUESTRAÇÃO ADAPTIVE INDETERMINADO',
    detail: 'Ainda não há evidência suficiente para determinar se a orquestração terminou com êxito.',
    short: 'INDETERMINADO'
  }
};

function deriveRunLiveness(run) {
  if (!run) return 'UNKNOWN';
  if (isTerminal(run.status) || run.controller_state === 'TERMINAL' || run.heartbeat_terminal === true) return 'TERMINAL';
  if (run.controller_state !== 'ACTIVE' || run.last_heartbeat_at == null) return 'UNKNOWN';
  const millis = heartbeatMillis(run.last_heartbeat_at);
  if (millis === undefined) return 'UNKNOWN';
  return Date.now() - millis <= STALE_AFTER_MS ? 'LIVE' : 'STALE';
}

function deriveFinalStatus(orchestrationStatus, values, liveness) {
  if (['COMPLETED','ACCEPTED'].includes(orchestrationStatus)) return 'SUCCEEDED';
  if (orchestrationStatus === 'PARTIAL') return 'PARTIAL';
  if (['ACCEPTED_WITH_CONDITIONS','RETURNED','REVISION_REQUIRED','RECOVERY_REQUIRED'].includes(orchestrationStatus)) return 'REVISION_REQUIRED';
  if (orchestrationStatus === 'BLOCKED') return 'BLOCKED';
  if (orchestrationStatus === 'FAILED') return 'FAILED';
  if (orchestrationStatus === 'CANCELLED') return 'CANCELLED';
  if (orchestrationStatus === 'PAUSED') return 'PAUSED';
  if (liveness === 'STALE') return 'STALE';
  if (liveness === 'LIVE') return 'IN_PROGRESS';
  const statuses = values.map(x => x.status).filter(Boolean);
  if (statuses.some(status => ['RUNNING','DISPATCHED','EVALUATING','READY','WAITING'].includes(status))) return 'IN_PROGRESS';
  if (statuses.some(status => ['RETURNED','REVISION_REQUIRED','RECOVERY_REQUIRED','ACCEPTED_WITH_CONDITIONS'].includes(status))) return 'REVISION_REQUIRED';
  if (statuses.some(status => status === 'BLOCKED')) return 'BLOCKED';
  if (statuses.some(status => status === 'FAILED')) return 'FAILED';
  if (statuses.some(status => status === 'CANCELLED')) return 'CANCELLED';
  if (statuses.length > 0 && statuses.every(status => ['COMPLETED','ACCEPTED'].includes(status))) return 'SUCCEEDED';
  if (orchestrationStatus === 'RUNNING') return 'IN_PROGRESS';
  return 'UNKNOWN';
}

function workUnitOutcome(work, runLiveness) {
  if (['COMPLETED','ACCEPTED'].includes(work.status) && (!work.verdict || work.verdict === 'ACCEPTED')) return 'Finalizado com êxito';
  if (['RETURNED','REVISION_REQUIRED','RECOVERY_REQUIRED','ACCEPTED_WITH_CONDITIONS'].includes(work.status) || ['RETURNED','ACCEPTED_WITH_CONDITIONS'].includes(work.verdict)) return 'Não finalizado — revisão/recuperação necessária';
  if (work.status === 'BLOCKED' || work.verdict === 'BLOCKED') return 'Não finalizado — bloqueado';
  if (work.status === 'FAILED') return 'Finalizado sem êxito — falha';
  if (work.status === 'CANCELLED') return 'Finalizado sem êxito — cancelado';
  if (work.status === 'WAITING') return 'Aguardando dependência / elegibilidade';
  if (work.status === 'READY') return 'Pronto para despacho';
  if (['RUNNING','DISPATCHED','EVALUATING'].includes(work.status)) {
    if (runLiveness === 'STALE') return 'Interrompido — sem prova de vida do controlador Adaptive';
    if (runLiveness === 'TERMINAL') return 'Encerrado sem conclusão desta Work Unit';
    return 'Em execução';
  }
  return 'Estado indeterminado';
}

function refreshRunFinalStatus(run) {
  if (!run) return;
  const values = [...cards.values()].filter(card => card.orchestration_id === run.orchestration_id);
  run.work_unit_count = values.length;
  run.liveness = deriveRunLiveness(run);
  run.final_status = deriveFinalStatus(run.status, values, run.liveness);
}

function syncSelectedRun() {
  selectedRun = chooseRunSelection(runs, selectedRun, followLatest);
}

function updateRun(event, orchestrationId) {
  if (!orchestrationId) return;
  const existing = runs.find(run => run.orchestration_id === orchestrationId);
  const run = existing || {orchestration_id:orchestrationId, first_timestamp:event.timestamp, last_timestamp:event.timestamp, status:'UNKNOWN', status_updated_at:undefined, work_unit_count:0, final_status:'UNKNOWN', mode:undefined, kind:'UNIT'};
  if (event.timestamp && (!run.first_timestamp || event.timestamp < run.first_timestamp)) run.first_timestamp=event.timestamp;
  if (event.timestamp && (!run.last_timestamp || event.timestamp > run.last_timestamp)) run.last_timestamp=event.timestamp;
  if (event.event_type === 'orchestration_admitted') {
    run.mode = event.mode || run.mode || 'project';
    run.kind = 'PROJECT';
    if (!isTerminal(run.status)) {
      run.status='RUNNING';
      run.status_updated_at=event.timestamp || run.status_updated_at;
    }
  }
  if (event.event_type === 'orchestration_started' && !isTerminal(run.status)) {
    run.status='RUNNING';
    run.status_updated_at=event.timestamp || run.status_updated_at;
    run.mode = event.mode || run.mode;
    if (run.mode === 'project') run.kind = 'PROJECT';
  }
  if (event.event_type === 'orchestration_heartbeat') {
    const incoming = heartbeatMillis(event.last_heartbeat_at ?? event.timestamp);
    const current = heartbeatMillis(run.last_heartbeat_at);
    if (incoming === undefined || current === undefined || incoming >= current) {
      run.controller_state = event.controller_state || run.controller_state;
      run.last_heartbeat_at = event.last_heartbeat_at ?? event.timestamp;
      run.heartbeat_sequence = event.heartbeat_sequence ?? run.heartbeat_sequence;
      run.heartbeat_terminal = event.terminal === true || run.controller_state === 'TERMINAL';
    }
  }
  if (event.event_type === 'orchestration_supervisor_started') {
    run.supervisor_started_at = event.timestamp || run.supervisor_started_at;
    run.supervisor_mode = event.mode || run.supervisor_mode;
    run.kind = 'PROJECT';
  }
  if (event.event_type === 'orchestration_paused' && isLaterOrSame(event.timestamp, run.status_updated_at)) {
    run.status='PAUSED';
    run.status_updated_at=event.timestamp || run.status_updated_at;
  }
  if (event.event_type === 'orchestration_terminalized' && isLaterOrSame(event.timestamp, run.status_updated_at)) {
    run.status=event.status || 'BLOCKED';
    run.status_updated_at=event.timestamp || run.status_updated_at;
  }
  if (event.event_type === 'orchestration_completed' && isLaterOrSame(event.timestamp, run.status_updated_at)) {
    run.status=event.status || 'COMPLETED';
    run.status_updated_at=event.timestamp || run.status_updated_at;
  }
  if (!existing) runs.push(run);
  refreshRunFinalStatus(run);
  runs.sort((a,b)=>(b.last_timestamp||'').localeCompare(a.last_timestamp||''));
  syncSelectedRun();
}

function tokenUsageReport() {
  const rows = currentCards();
  const rowsWithTotal = rows.filter(row => Number.isFinite(row.usage?.total_tokens));
  const totalReported = rowsWithTotal.reduce((sum, row) => sum + row.usage.total_tokens, 0);
  const pendingCount = rows.length - rowsWithTotal.length;
  const summary = rows.length
    ? `Total de tokens reportados: <strong>${esc(formatTokens(totalReported))}</strong> · ${rowsWithTotal.length} de ${rows.length} Work Units com total informado${pendingCount ? ` · ${pendingCount} ainda sem total de tokens` : ''}.`
    : 'Nenhuma Work Unit disponível para esta execução.';
  document.querySelector('#usage').innerHTML = `<h2>Uso de tokens</h2><p class="usage-summary">${summary}</p><div class="usage-table"><div class="usage-row usage-head"><span>Worker / Work Unit / modelo</span><span>Tokens entrada</span><span>Tokens saída</span><span>Total</span></div>${rows.map(row => `<div class="usage-row"><span>${esc(row.agent || row.role || 'Worker')} · ${esc(row.work_unit_id)} · ${esc(row.model || 'Desconhecido')}</span><span>${esc(formatTokens(row.usage?.input_tokens))}</span><span>${esc(formatTokens(row.usage?.output_tokens))}</span><span>${esc(formatTokens(row.usage?.total_tokens))}</span></div>`).join('')}</div>`;
}


function acceptExecution(event, orchestrationId) {
  if (!orchestrationId || !event.execution_id) return;
  const key = `${orchestrationId}:${event.execution_id}`;
  const previous = executions.get(key) || {};
  const next = {
    ...previous,
    ...event,
    orchestration_id: orchestrationId,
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

function livenessDescription(run) {
  if (!run) return 'Liveness desconhecida';
  if (run.liveness === 'LIVE') {
    const age = heartbeatAgeSeconds(run.last_heartbeat_at);
    return `Controlador Adaptive ativo · heartbeat há ${age ?? '?'}s`;
  }
  if (run.liveness === 'STALE') {
    const age = heartbeatAgeSeconds(run.last_heartbeat_at);
    return `SEM PROVA DE VIDA DO ADAPTIVE · último heartbeat há ${age ?? '?'}s`;
  }
  if (run.liveness === 'TERMINAL') return 'Controlador da orquestração Adaptive encerrado';
  return 'Liveness da orquestração Adaptive não disponível · execução legada ou ainda sem heartbeat';
}

function renderRuns() {
  const select = document.querySelector('#orchestration');
  runs.forEach(refreshRunFinalStatus);
  syncSelectedRun();
  select.innerHTML = runs.map((run, index) => {
    const copy = finalStatusCopy[run.final_status] || finalStatusCopy.UNKNOWN;
    const position = index === 0 ? 'Atual' : `Histórico ${index}`;
    const kind = run.kind === 'PROJECT' ? 'PROJETO' : 'UNITÁRIA';
    return `<option value="${esc(run.orchestration_id)}">${position} · ${kind} · ${esc(copy.short)} · ${run.work_unit_count} Work Units</option>`;
  }).join('');
  if (selectedRun) select.value = selectedRun;
  const run = runs.find(x => x.orchestration_id === selectedRun);
  const selectionMode = followLatest ? 'Acompanhando automaticamente a execução mais recente' : 'Histórico selecionado · acompanhamento automático pausado';
  const supervisor = run?.supervisor_started_at ? ` · Recovery guardian registrado em ${esc(formatTime(run.supervisor_started_at))}` : '';
  const kind = run?.kind === 'PROJECT' ? 'Projeto Adaptive durável' : 'Execução Adaptive unitária';
  document.querySelector('#run-meta').innerHTML = run ? `<strong>${esc(selectionMode)}</strong> · ${esc(kind)} · iniciou ${esc(formatTime(run.first_timestamp))} · terminou/atualizou ${esc(formatTime(run.last_timestamp))} · ${run.work_unit_count} Work Units · status técnico: ${esc(run.status)} · <strong>${esc(livenessDescription(run))}</strong>${supervisor}` : 'Nenhuma execução selecionada';
}

function renderFinalStatus() {
  const run = runs.find(x => x.orchestration_id === selectedRun);
  if (!run) return;
  refreshRunFinalStatus(run);
  const status = run.final_status || 'UNKNOWN';
  const copy = finalStatusCopy[status] || finalStatusCopy.UNKNOWN;
  const panel = document.querySelector('#final-status');
  panel.dataset.status = status;
  document.querySelector('#final-status-title').textContent = copy.title;
  const liveness = livenessDescription(run);
  document.querySelector('#final-status-detail').textContent = `${copy.detail} ${liveness}. Status técnico da orquestração: ${run.status || 'UNKNOWN'}. Este painel representa somente atividade observada dentro do Adaptive; atividade externa do OpenClaw não é inferida.`;
}

function render() {
  const values = currentCards();
  const run = runs.find(x => x.orchestration_id === selectedRun);
  if (run) refreshRunFinalStatus(run);
  const runLiveness = run?.liveness || 'UNKNOWN';
  const agents = new Map();
  values.forEach(work => { const id = work.agent || work.role || `agent:${work.work_unit_id}`; const agent = agents.get(id) || {id, work:[]}; agent.work.push(work); agents.set(id, agent); });
  const orderedAgents = [...agents.values()].sort((a,b) => (a.work[0]?.started_at || '').localeCompare(b.work[0]?.started_at || ''));
  const workerExecutions = currentExecutions();
  document.querySelector('#workers').textContent = workerExecutions.length;
  const canBeActivelyRunning = !['STALE','TERMINAL'].includes(runLiveness);
  document.querySelector('#running').textContent = canBeActivelyRunning ? values.filter(x => ['RUNNING','DISPATCHED','EVALUATING'].includes(x.status)).length : 0;
  document.querySelector('#completed').textContent = values.filter(x => ['COMPLETED','ACCEPTED'].includes(x.status) && (!x.verdict || x.verdict === 'ACCEPTED')).length;
  document.querySelector('#review').textContent = values.filter(x => ['RETURNED','REVISION_REQUIRED','RECOVERY_REQUIRED','ACCEPTED_WITH_CONDITIONS'].includes(x.status) || ['RETURNED','ACCEPTED_WITH_CONDITIONS'].includes(x.verdict)).length;
  document.querySelector('#cards').innerHTML = agents.size ? orderedAgents.map((agent, agentIndex) => `<article class="card agent-card"><div class="top"><div><p class="section-kicker">Agente ${agentIndex + 1} de ${agents.size}</p><h2>${esc(agent.id)}</h2></div><span class="badge">${agent.work.length} Work Unit${agent.work.length === 1 ? '' : 's'}</span></div><p class="group-help">Agrupado por modelo e papel do agente. Em ordem cronológica.</p>${agent.work.sort((a,b) => (a.started_at || '').localeCompare(b.started_at || '')).map((x, index) => { const workerAge = heartbeatAgeSeconds(x.last_heartbeat_at); const workerLife = x.liveness_state ? `${x.liveness_state}${workerAge !== undefined ? ` · heartbeat há ${workerAge}s` : ''}` : 'Não informado'; return `<section class="work-unit"><p><strong>#${index + 1} · Work Unit</strong> · ${esc(x.work_unit_id)} <span class="badge">${esc(x.status || x.event_type)}</span></p><p class="work-outcome"><strong>Resultado:</strong> ${esc(workUnitOutcome(x, runLiveness))}</p><p class="time-line">Início: ${esc(formatTime(x.started_at))} · Última atualização: ${esc(formatTime(x.updated_at))} · ${esc(duration(x.started_at, x.updated_at))}</p><dl><dt>Modelo</dt><dd>${esc(x.model || 'Desconhecido')}${x.provider ? ` · ${esc(x.provider)}` : ''}</dd><dt>Tentativa / Wave</dt><dd>${esc(x.attempt ?? 'Desconhecida')} / ${esc(x.wave ?? 'Desconhecida')}</dd><dt>Skills</dt><dd>${esc((x.skills || []).length ? x.skills.join(', ') : 'Nenhuma informada')}</dd><dt>Vida do worker</dt><dd>${esc(workerLife)}</dd><dt>Verdict técnico</dt><dd>${esc(x.verdict || 'Desconhecido')}</dd></dl></section>`; }).join('')}</article>`).join('') : '<p class="empty">Nenhum agente nesta execução.</p>';
  renderFinalStatus();
  tokenUsageReport();
}

function accept(event) {
  const orchestrationId = event.orchestration_id || (isLegacyWorkUnit(event) ? legacyId : undefined);
  if (!selectedRun && orchestrationId) selectedRun = orchestrationId;
  acceptExecution(event, orchestrationId);
  if (!orchestrationId || !event.work_unit_id) {
    if (orchestrationId) updateRun(event, orchestrationId);
    renderRuns(); render(); return;
  }
  const key = `${orchestrationId}:${event.work_unit_id}`;
  const previous = cards.get(key) || {};
  const incomingCost = event.cost?.status === 'unknown' ? {status:'unknown'} : event.cost;
  const next = {...previous, ...event, orchestration_id: orchestrationId, started_at: previous.started_at || event.timestamp, updated_at: event.timestamp || previous.updated_at, usage:{...(previous.usage || {}), ...(event.usage || {})}, cost: incomingCost ? {...(incomingCost.status === 'unknown' ? {} : (previous.cost || {})), ...incomingCost} : previous.cost, skills:[...new Set([...(previous.skills || []), ...(event.skills || [])])]};
  if (!next.cost || !Object.keys(next.cost).length) delete next.cost;
  if (previous.status && event.status && rank(event.status) < rank(previous.status)) next.status = previous.status;
  cards.set(key, next);
  updateRun(event, orchestrationId);
  renderRuns(); render();
}

document.querySelector('#orchestration').addEventListener('change', e => {
  selectedRun = e.target.value;
  followLatest = isLatestSelection(runs, selectedRun);
  renderRuns();
  render();
});

fetch('/api/snapshot').then(r => r.json()).then(x => {
  runs = x.orchestrations || [];
  followLatest = true;
  selectedRun = chooseRunSelection(runs, undefined, followLatest);
  x.events.forEach(accept);
  renderRuns();
  render();
  const stream = new EventSource('/api/events/stream');
  stream.onopen = () => document.querySelector('#connection').textContent = 'Stream ao vivo conectado';
  stream.onmessage = e => accept(JSON.parse(e.data));
  stream.onerror = () => document.querySelector('#connection').textContent = 'Reconectando…';
  setInterval(() => { renderRuns(); render(); }, 5000);
}).catch(() => document.querySelector('#connection').textContent = 'Desconectado');
