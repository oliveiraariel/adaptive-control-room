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
function updateRun(event, orchestrationId) { if (!orchestrationId) return; const existing = runs.find(run => run.orchestration_id === orchestrationId); const run = existing || {orchestration_id:orchestrationId, first_timestamp:event.timestamp, last_timestamp:event.timestamp, status:'UNKNOWN', work_unit_count:0}; if (event.timestamp && (!run.first_timestamp || event.timestamp < run.first_timestamp)) run.first_timestamp=event.timestamp; if (event.timestamp && (!run.last_timestamp || event.timestamp > run.last_timestamp)) run.last_timestamp=event.timestamp; if (event.event_type === 'orchestration_started' && !isTerminal(run.status)) run.status='RUNNING'; if (event.event_type === 'orchestration_completed' && (!isTerminal(run.status) || rank(event.status) > rank(run.status))) run.status=event.status || 'COMPLETED'; if (!existing) runs.push(run); run.work_unit_count=[...cards.values()].filter(card => card.orchestration_id === orchestrationId).length; runs.sort((a,b)=>(b.last_timestamp||'').localeCompare(a.last_timestamp||'')); }
function usageReport() {
  const rows = currentCards();
  const incomplete = rows.some(row => !row.cost || row.cost.status === 'unknown' || (['actual','estimated'].includes(row.cost.status) && row.cost.usd == null));
  const total = rows.reduce((sum, row) => sum + (row.cost?.status === 'actual' || row.cost?.status === 'estimated' ? (row.cost.usd || 0) : 0), 0);
  document.querySelector('#usage').innerHTML = `<h2>Usage / cost</h2><p>Total USD: <strong>${incomplete ? 'Incomplete' : esc(total.toFixed(6))}</strong> · unknown values are not estimated.</p><div class="usage-table"><div class="usage-row usage-head"><span>Work Unit / model</span><span>Tokens</span><span>Cost</span></div>${rows.map(row => `<div class="usage-row"><span>${esc(row.work_unit_id)} · ${esc(row.model || 'Unknown (legacy)')} · ${esc(row.provider || 'Unknown')}</span><span>${esc(row.usage?.total_tokens ?? 'Unknown')} (in ${esc(row.usage?.input_tokens ?? 'Unknown')} / out ${esc(row.usage?.output_tokens ?? 'Unknown')})</span><span>${esc(row.cost?.status || 'unknown')}${row.cost?.usd != null ? ` · $${esc(row.cost.usd)}` : ''}${row.cost?.pricing_source ? ` · ${esc(row.cost.pricing_source)}` : ''}</span></div>`).join('')}</div>`;
}
function renderRuns() {
  const select = document.querySelector('#orchestration');
  select.innerHTML = runs.map(run => `<option value="${esc(run.orchestration_id)}">${esc(run.orchestration_id === 'legacy' ? 'Unknown (legacy)' : run.orchestration_id.slice(0, 12))} · ${esc(run.status)} · ${run.work_unit_count} work units</option>`).join('');
  if (selectedRun) select.value = selectedRun;
  const run = runs.find(x => x.orchestration_id === selectedRun);
  document.querySelector('#run-meta').innerHTML = run ? `<strong>Execução selecionada</strong> · iniciou ${esc(formatTime(run.first_timestamp))} · terminou/atualizou ${esc(formatTime(run.last_timestamp))} · ${run.work_unit_count} Work Units` : 'Nenhuma execução selecionada';
}
function render() {
  const values = currentCards();
  const agents = new Map();
  values.forEach(work => { const id = work.agent || work.role || `agent:${work.work_unit_id}`; const agent = agents.get(id) || {id, work:[]}; agent.work.push(work); agents.set(id, agent); });
  const orderedAgents = [...agents.values()].sort((a,b) => (a.work[0]?.started_at || '').localeCompare(b.work[0]?.started_at || ''));
  document.querySelector('#workers').textContent = agents.size;
  document.querySelector('#running').textContent = values.filter(x => ['RUNNING','DISPATCHED','EVALUATING'].includes(x.status)).length;
  document.querySelector('#completed').textContent = values.filter(x => ['COMPLETED','ACCEPTED','ACCEPTED_WITH_CONDITIONS'].includes(x.status)).length;
  document.querySelector('#cards').innerHTML = agents.size ? orderedAgents.map((agent, agentIndex) => `<article class="card agent-card"><div class="top"><div><p class="section-kicker">Agent ${agentIndex + 1} de ${agents.size}</p><h2>${esc(agent.id)}</h2></div><span class="badge">${agent.work.length} Work Unit${agent.work.length === 1 ? '' : 's'}</span></div><p class="group-help">Agrupado pelo nome/role do Agent. A ordem abaixo é cronológica.</p>${agent.work.sort((a,b) => (a.started_at || '').localeCompare(b.started_at || '')).map((x, index) => `<section class="work-unit"><p><strong>#${index + 1} · Work Unit</strong> · ${esc(x.work_unit_id)} <span class="badge">${esc(x.status || x.event_type)}</span></p><p class="time-line">Início: ${esc(formatTime(x.started_at))} · Atualização: ${esc(formatTime(x.updated_at))} · ${esc(duration(x.started_at, x.updated_at))}</p><dl><dt>Modelo</dt><dd>${esc(x.model || 'Desconhecido')}${x.provider ? ` · ${esc(x.provider)}` : ''}</dd><dt>Tentativa / Wave</dt><dd>${esc(x.attempt ?? 'Desconhecida')} / ${esc(x.wave ?? 'Desconhecida')}</dd><dt>Skills</dt><dd>${esc((x.skills || []).length ? x.skills.join(', ') : 'Nenhuma informada')}</dd><dt>Verdict</dt><dd>${esc(x.verdict || 'Desconhecido')}</dd></dl></section>`).join('')}</article>`).join('') : '<p class="empty">Nenhum Agent nesta execução.</p>';
  usageReport();
}
function accept(event) {
  const orchestrationId = event.orchestration_id || (isLegacyWorkUnit(event) ? legacyId : undefined);
  if (orchestrationId) updateRun(event, orchestrationId);
  if (!selectedRun && orchestrationId) selectedRun = orchestrationId;
  if (!orchestrationId || !event.work_unit_id) { renderRuns(); render(); return; }
  const key = `${orchestrationId}:${event.work_unit_id}`;
  const previous = cards.get(key) || {};
  const incomingCost = event.cost?.status === 'unknown' ? {status:'unknown'} : event.cost;
  const next = {...previous, ...event, orchestration_id: orchestrationId, started_at: previous.started_at || event.timestamp, updated_at: event.timestamp || previous.updated_at, usage:{...(previous.usage || {}), ...(event.usage || {})}, cost: incomingCost ? {...(incomingCost.status === 'unknown' ? {} : (previous.cost || {})), ...incomingCost} : previous.cost, skills:[...new Set([...(previous.skills || []), ...(event.skills || [])])]};
  if (!next.cost || !Object.keys(next.cost).length) delete next.cost;
  if (previous.status && event.status && rank(event.status) < rank(previous.status)) next.status = previous.status;
  cards.set(key, next); updateRun(event, orchestrationId);
  renderRuns(); render();
}
document.querySelector('#orchestration').addEventListener('change', e => { selectedRun = e.target.value; renderRuns(); render(); });
fetch('/api/snapshot').then(r => r.json()).then(x => { runs = x.orchestrations || []; selectedRun = runs[0]?.orchestration_id; x.events.forEach(accept); renderRuns(); render(); const stream = new EventSource('/api/events/stream'); stream.onopen = () => document.querySelector('#connection').textContent = 'Live stream connected'; stream.onmessage = e => accept(JSON.parse(e.data)); stream.onerror = () => document.querySelector('#connection').textContent = 'Reconnecting…'; }).catch(() => document.querySelector('#connection').textContent = 'Disconnected');
