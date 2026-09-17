const cards = new Map();
let runs = [];
let selectedRun;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const currentCards = () => [...cards.values()].filter(x => x.orchestration_id === selectedRun);
const formatTime = value => value ? new Intl.DateTimeFormat('pt-BR', { dateStyle:'short', timeStyle:'medium' }).format(new Date(value)) : 'Horário desconhecido';
const duration = (start, end) => start && end ? `${Math.max(0, Math.round((new Date(end)-new Date(start))/1000))}s` : 'duração desconhecida';
const legacyId = 'legacy';
const isLegacyWorkUnit = event => Boolean(event.work_unit_id) && !event.orchestration_id && ['work_unit_created','work_unit_ready','worker_dispatched','worker_started','work_unit_status_changed','worker_escalated','evaluation_finalized'].includes(event.event_type);
const rank = status => ({WAITING:1,READY:2,DISPATCHED:3,RUNNING:4,EVALUATING:5,COMPLETED:6,ACCEPTED:7,ACCEPTED_WITH_CONDITIONS:7,RETURNED:7,REVISION_REQUIRED:7,BLOCKED:7,FAILED:7,CANCELLED:7}[status] || 0);
const isTerminal = status => ['COMPLETED','ACCEPTED','ACCEPTED_WITH_CONDITIONS','RETURNED','REVISION_REQUIRED','BLOCKED','FAILED','CANCELLED'].includes(status);
const isLaterOrSame = (incoming, current) => !current || !incoming || incoming >= current;

const finalStatusCopy = {
  SUCCEEDED: {
    title: 'FINALIZADO COM ÊXITO',
    detail: 'O trabalho foi concluído e aceito pelos critérios de término da orquestração.',
    short: 'ÊXITO'
  },
  REVISION_REQUIRED: {
    title: 'NÃO FINALIZADO — REVISÃO NECESSÁRIA',
    detail: 'O trabalho produziu resultado, mas não foi aceito como conclusão. RETURNED/REVISION_REQUIRED indica que os critérios de término ainda exigem revisão.',
    short: 'REVISÃO NECESSÁRIA'
  },
  BLOCKED: {
    title: 'NÃO FINALIZADO — BLOQUEADO',
    detail: 'A execução encontrou um bloqueio que impediu a conclusão do trabalho.',
    short: 'BLOQUEADO'
  },
  FAILED: {
    title: 'FINALIZADO SEM ÊXITO — FALHA',
    detail: 'A execução terminou em falha e o objetivo não foi concluído com êxito.',
    short: 'FALHA'
  },
  CANCELLED: {
    title: 'FINALIZADO SEM ÊXITO — CANCELADO',
    detail: 'A execução foi cancelada antes de atingir uma conclusão aceita.',
    short: 'CANCELADO'
  },
  IN_PROGRESS: {
    title: 'EM EXECUÇÃO',
    detail: 'Ainda existem etapas ativas ou prontas para execução; não há estado final.',
    short: 'EM EXECUÇÃO'
  },
  UNKNOWN: {
    title: 'ESTADO FINAL INDETERMINADO',
    detail: 'Ainda não há evidência suficiente para determinar se o trabalho terminou com êxito.',
    short: 'INDETERMINADO'
  }
};

function deriveFinalStatus(orchestrationStatus, values) {
  if (['COMPLETED','ACCEPTED'].includes(orchestrationStatus)) return 'SUCCEEDED';
  if (['ACCEPTED_WITH_CONDITIONS','RETURNED','REVISION_REQUIRED'].includes(orchestrationStatus)) return 'REVISION_REQUIRED';
  if (orchestrationStatus === 'BLOCKED') return 'BLOCKED';
  if (orchestrationStatus === 'FAILED') return 'FAILED';
  if (orchestrationStatus === 'CANCELLED') return 'CANCELLED';
  const statuses = values.map(x => x.status).filter(Boolean);
  if (statuses.some(status => ['RUNNING','DISPATCHED','EVALUATING','READY','WAITING'].includes(status))) return 'IN_PROGRESS';
  if (statuses.some(status => ['RETURNED','REVISION_REQUIRED','ACCEPTED_WITH_CONDITIONS'].includes(status))) return 'REVISION_REQUIRED';
  if (statuses.some(status => status === 'BLOCKED')) return 'BLOCKED';
  if (statuses.some(status => status === 'FAILED')) return 'FAILED';
  if (statuses.some(status => status === 'CANCELLED')) return 'CANCELLED';
  if (statuses.length > 0 && statuses.every(status => ['COMPLETED','ACCEPTED'].includes(status))) return 'SUCCEEDED';
  if (orchestrationStatus === 'RUNNING') return 'IN_PROGRESS';
  return 'UNKNOWN';
}

function workUnitOutcome(work) {
  if (['COMPLETED','ACCEPTED'].includes(work.status) && (!work.verdict || work.verdict === 'ACCEPTED')) return 'Finalizado com êxito';
  if (['RETURNED','REVISION_REQUIRED','ACCEPTED_WITH_CONDITIONS'].includes(work.status) || ['RETURNED','ACCEPTED_WITH_CONDITIONS'].includes(work.verdict)) return 'Não finalizado — revisão necessária';
  if (work.status === 'BLOCKED' || work.verdict === 'BLOCKED') return 'Não finalizado — bloqueado';
  if (work.status === 'FAILED') return 'Finalizado sem êxito — falha';
  if (work.status === 'CANCELLED') return 'Finalizado sem êxito — cancelado';
  if (['RUNNING','DISPATCHED','EVALUATING','READY','WAITING'].includes(work.status)) return 'Em execução';
  return 'Estado indeterminado';
}

function refreshRunFinalStatus(run) {
  if (!run) return;
  const values = [...cards.values()].filter(card => card.orchestration_id === run.orchestration_id);
  run.work_unit_count = values.length;
  run.final_status = deriveFinalStatus(run.status, values);
}

function updateRun(event, orchestrationId) {
  if (!orchestrationId) return;
  const existing = runs.find(run => run.orchestration_id === orchestrationId);
  const run = existing || {orchestration_id:orchestrationId, first_timestamp:event.timestamp, last_timestamp:event.timestamp, status:'UNKNOWN', status_updated_at:undefined, work_unit_count:0, final_status:'UNKNOWN'};
  if (event.timestamp && (!run.first_timestamp || event.timestamp < run.first_timestamp)) run.first_timestamp=event.timestamp;
  if (event.timestamp && (!run.last_timestamp || event.timestamp > run.last_timestamp)) run.last_timestamp=event.timestamp;
  if (event.event_type === 'orchestration_started' && !isTerminal(run.status)) {
    run.status='RUNNING';
    run.status_updated_at=event.timestamp || run.status_updated_at;
  }
  if (event.event_type === 'orchestration_completed' && isLaterOrSame(event.timestamp, run.status_updated_at)) {
    run.status=event.status || 'COMPLETED';
    run.status_updated_at=event.timestamp || run.status_updated_at;
  }
  if (!existing) runs.push(run);
  refreshRunFinalStatus(run);
  runs.sort((a,b)=>(b.last_timestamp||'').localeCompare(a.last_timestamp||''));
}

function usageReport() {
  const rows = currentCards();
  const incomplete = rows.some(row => !row.cost || row.cost.status === 'unknown' || (['actual','estimated'].includes(row.cost.status) && row.cost.usd == null));
  const total = rows.reduce((sum, row) => sum + (row.cost?.status === 'actual' || row.cost?.status === 'estimated' ? (row.cost.usd || 0) : 0), 0);
  document.querySelector('#usage').innerHTML = `<h2>Uso / custo</h2><p>Total USD: <strong>${incomplete ? 'Incompleto' : esc(total.toFixed(6))}</strong> · valores desconhecidos não são estimados.</p><div class="usage-table"><div class="usage-row usage-head"><span>Work Unit / modelo</span><span>Tokens</span><span>Custo</span></div>${rows.map(row => `<div class="usage-row"><span>${esc(row.work_unit_id)} · ${esc(row.model || 'Desconhecido')} · ${esc(row.provider || 'Desconhecido')}</span><span>${esc(row.usage?.total_tokens ?? 'Desconhecido')} (in ${esc(row.usage?.input_tokens ?? 'Desconhecido')} / out ${esc(row.usage?.output_tokens ?? 'Desconhecido')})</span><span>${esc(row.cost?.status || 'unknown')}${row.cost?.usd != null ? ` · $${esc(row.cost.usd)}` : ''}${row.cost?.pricing_source ? ` · ${esc(row.cost.pricing_source)}` : ''}</span></div>`).join('')}</div>`;
}

function renderRuns() {
  const select = document.querySelector('#orchestration');
  runs.forEach(refreshRunFinalStatus);
  select.innerHTML = runs.map((run, index) => {
    const copy = finalStatusCopy[run.final_status] || finalStatusCopy.UNKNOWN;
    return `<option value="${esc(run.orchestration_id)}">Execução ${index + 1} · ${esc(copy.short)} · ${run.work_unit_count} Work Units</option>`;
  }).join('');
  if (selectedRun) select.value = selectedRun;
  const run = runs.find(x => x.orchestration_id === selectedRun);
  document.querySelector('#run-meta').innerHTML = run ? `<strong>Execução selecionada</strong> · iniciou ${esc(formatTime(run.first_timestamp))} · terminou/atualizou ${esc(formatTime(run.last_timestamp))} · ${run.work_unit_count} Work Units · status técnico: ${esc(run.status)}` : 'Nenhuma execução selecionada';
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
  document.querySelector('#final-status-detail').textContent = `${copy.detail} Status técnico da orquestração: ${run.status || 'UNKNOWN'}.`;
}

function render() {
  const values = currentCards();
  const agents = new Map();
  values.forEach(work => { const id = work.agent || work.role || `agent:${work.work_unit_id}`; const agent = agents.get(id) || {id, work:[]}; agent.work.push(work); agents.set(id, agent); });
  const orderedAgents = [...agents.values()].sort((a,b) => (a.work[0]?.started_at || '').localeCompare(b.work[0]?.started_at || ''));
  document.querySelector('#workers').textContent = agents.size;
  document.querySelector('#running').textContent = values.filter(x => ['RUNNING','DISPATCHED','EVALUATING','READY'].includes(x.status)).length;
  document.querySelector('#completed').textContent = values.filter(x => ['COMPLETED','ACCEPTED'].includes(x.status) && (!x.verdict || x.verdict === 'ACCEPTED')).length;
  document.querySelector('#review').textContent = values.filter(x => ['RETURNED','REVISION_REQUIRED','ACCEPTED_WITH_CONDITIONS'].includes(x.status) || ['RETURNED','ACCEPTED_WITH_CONDITIONS'].includes(x.verdict)).length;
  document.querySelector('#cards').innerHTML = agents.size ? orderedAgents.map((agent, agentIndex) => `<article class="card agent-card"><div class="top"><div><p class="section-kicker">Agente ${agentIndex + 1} de ${agents.size}</p><h2>${esc(agent.id)}</h2></div><span class="badge">${agent.work.length} Work Unit${agent.work.length === 1 ? '' : 's'}</span></div><p class="group-help">Agrupado por modelo e papel do agente. Em ordem cronológica.</p>${agent.work.sort((a,b) => (a.started_at || '').localeCompare(b.started_at || '')).map((x, index) => `<section class="work-unit"><p><strong>#${index + 1} · Work Unit</strong> · ${esc(x.work_unit_id)} <span class="badge">${esc(x.status || x.event_type)}</span></p><p class="work-outcome"><strong>Resultado:</strong> ${esc(workUnitOutcome(x))}</p><p class="time-line">Início: ${esc(formatTime(x.started_at))} · Última atualização: ${esc(formatTime(x.updated_at))} · ${esc(duration(x.started_at, x.updated_at))}</p><dl><dt>Modelo</dt><dd>${esc(x.model || 'Desconhecido')}${x.provider ? ` · ${esc(x.provider)}` : ''}</dd><dt>Tentativa / Wave</dt><dd>${esc(x.attempt ?? 'Desconhecida')} / ${esc(x.wave ?? 'Desconhecida')}</dd><dt>Skills</dt><dd>${esc((x.skills || []).length ? x.skills.join(', ') : 'Nenhuma informada')}</dd><dt>Verdict técnico</dt><dd>${esc(x.verdict || 'Desconhecido')}</dd></dl></section>`).join('')}</article>`).join('') : '<p class="empty">Nenhum agente nesta execução.</p>';
  renderFinalStatus();
  usageReport();
}

function accept(event) {
  const orchestrationId = event.orchestration_id || (isLegacyWorkUnit(event) ? legacyId : undefined);
  if (!selectedRun && orchestrationId) selectedRun = orchestrationId;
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

document.querySelector('#orchestration').addEventListener('change', e => { selectedRun = e.target.value; renderRuns(); render(); });
fetch('/api/snapshot').then(r => r.json()).then(x => { runs = x.orchestrations || []; selectedRun = runs[0]?.orchestration_id; x.events.forEach(accept); renderRuns(); render(); const stream = new EventSource('/api/events/stream'); stream.onopen = () => document.querySelector('#connection').textContent = 'Stream ao vivo conectado'; stream.onmessage = e => accept(JSON.parse(e.data)); stream.onerror = () => document.querySelector('#connection').textContent = 'Reconectando…'; }).catch(() => document.querySelector('#connection').textContent = 'Desconectado');
