const cards = new Map();
let runs = [];
let selectedRun;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const currentCards = () => [...cards.values()].filter(x => x.orchestration_id === selectedRun);
const legacyId = 'legacy';
const isLegacyWorkUnit = event => Boolean(event.work_unit_id) && !event.orchestration_id && ['work_unit_created','work_unit_ready','worker_dispatched','worker_started','work_unit_status_changed','worker_escalated','evaluation_finalized'].includes(event.event_type);
function usageReport() {
  const rows = currentCards();
  const total = rows.reduce((sum, row) => sum + (row.cost?.status === 'actual' || row.cost?.status === 'estimated' ? (row.cost.usd || 0) : 0), 0);
  document.querySelector('#usage').innerHTML = `<h2>Usage / cost</h2><p>Total USD: <strong>${esc(total.toFixed(6))}</strong> · unknown values are not estimated.</p><div class="usage-table"><div class="usage-row usage-head"><span>Work Unit / model</span><span>Tokens</span><span>Cost</span></div>${rows.map(row => `<div class="usage-row"><span>${esc(row.work_unit_id)} · ${esc(row.model || 'Unknown (legacy)')} · ${esc(row.provider || 'Unknown')}</span><span>${esc(row.usage?.total_tokens ?? 'Unknown')} (in ${esc(row.usage?.input_tokens ?? 'Unknown')} / out ${esc(row.usage?.output_tokens ?? 'Unknown')})</span><span>${esc(row.cost?.status || 'unknown')}${row.cost?.usd != null ? ` · $${esc(row.cost.usd)}` : ''}${row.cost?.pricing_source ? ` · ${esc(row.cost.pricing_source)}` : ''}</span></div>`).join('')}</div>`;
}
function renderRuns() {
  const select = document.querySelector('#orchestration');
  select.innerHTML = runs.map(run => `<option value="${esc(run.orchestration_id)}">${esc(run.orchestration_id === 'legacy' ? 'Unknown (legacy)' : run.orchestration_id.slice(0, 12))} · ${esc(run.status)} · ${run.work_unit_count} work units</option>`).join('');
  if (selectedRun) select.value = selectedRun;
  const run = runs.find(x => x.orchestration_id === selectedRun);
  document.querySelector('#run-meta').textContent = run ? `${run.first_timestamp || 'Unknown'} → ${run.last_timestamp || 'Unknown'}` : 'No orchestration selected';
}
function render() {
  const values = currentCards();
  document.querySelector('#workers').textContent = values.length;
  document.querySelector('#running').textContent = values.filter(x => ['RUNNING','DISPATCHED','EVALUATING'].includes(x.status)).length;
  document.querySelector('#completed').textContent = values.filter(x => ['COMPLETED','ACCEPTED','ACCEPTED_WITH_CONDITIONS'].includes(x.status)).length;
  document.querySelector('#cards').innerHTML = values.length ? values.map(x => `<article class="card"><div class="top"><h2>${esc(x.role || x.agent || x.work_unit_id || 'Worker')}</h2><span class="badge">${esc(x.status || x.event_type)}</span></div><p>Work Unit · ${esc(x.work_unit_id)}</p><dl><dt>Model</dt><dd>${esc(x.model || 'Unknown (legacy)')}${x.provider ? ` · ${esc(x.provider)}` : ''}</dd><dt>Attempt / Wave</dt><dd>${esc(x.attempt ?? 'Unknown (legacy)')} / ${esc(x.wave ?? 'Unknown (legacy)')}</dd><dt>Skills</dt><dd>${esc((x.skills || []).length ? x.skills.join(', ') : 'Unknown (legacy)')}</dd><dt>Verdict</dt><dd>${esc(x.verdict || 'Unknown')}</dd></dl></article>`).join('') : '<p class="empty">No Work Units in this orchestration.</p>';
  usageReport();
}
function accept(event) {
  const orchestrationId = event.orchestration_id || (isLegacyWorkUnit(event) ? legacyId : undefined);
  if (!orchestrationId || !event.work_unit_id) return;
  const key = `${orchestrationId}:${event.work_unit_id}`;
  cards.set(key, {...(cards.get(key) || {}), ...event, orchestration_id: orchestrationId, skills:[...new Set([...(cards.get(key)?.skills || []), ...(event.skills || [])])]});
  render();
}
document.querySelector('#orchestration').addEventListener('change', e => { selectedRun = e.target.value; renderRuns(); render(); });
fetch('/api/snapshot').then(r => r.json()).then(x => { runs = x.orchestrations || []; selectedRun = runs[0]?.orchestration_id; x.events.forEach(accept); renderRuns(); render(); const stream = new EventSource('/api/events/stream'); stream.onopen = () => document.querySelector('#connection').textContent = 'Live stream connected'; stream.onmessage = e => accept(JSON.parse(e.data)); stream.onerror = () => document.querySelector('#connection').textContent = 'Reconnecting…'; }).catch(() => document.querySelector('#connection').textContent = 'Disconnected');
