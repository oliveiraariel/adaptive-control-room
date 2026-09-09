const cards = new Map();
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function render() {
  const values = [...cards.values()]; document.querySelector('#workers').textContent = values.length;
  document.querySelector('#running').textContent = values.filter(x => ['RUNNING','DISPATCHED','EVALUATING'].includes(x.status)).length;
  document.querySelector('#completed').textContent = values.filter(x => ['COMPLETED','ACCEPTED','ACCEPTED_WITH_CONDITIONS'].includes(x.status)).length;
  document.querySelector('#cards').innerHTML = values.length ? values.map(x => `<article class="card"><div class="top"><h2>${esc(x.role || x.agent || x.work_unit_id || 'Worker')}</h2><span class="badge">${esc(x.status || x.event_type)}</span></div><p>Structured orchestration event</p><dl><dt>Work Unit</dt><dd>${esc(x.work_unit_id)}</dd><dt>Model</dt><dd>${esc(x.model)}${x.provider ? ` · ${esc(x.provider)}` : ''}</dd><dt>Attempt / Wave</dt><dd>${esc(x.attempt ?? '—')} / ${esc(x.wave ?? '—')}</dd><dt>Skills</dt><dd>${esc((x.skills || []).join(', ') || '—')}</dd></dl></article>`).join('') : '<p class="empty">No structured events received.</p>';
}
function accept(event) { if (event.orchestration_id && event.work_unit_id) { const key = `${event.orchestration_id}:${event.work_unit_id}`; cards.set(key, {...(cards.get(key) || {}), ...event, skills:[...new Set([...(cards.get(key)?.skills || []), ...(event.skills || [])])]}); render(); } }
fetch('/api/snapshot').then(r => r.json()).then(x => x.events.forEach(accept)).then(() => { const stream = new EventSource('/api/events/stream'); stream.onopen = () => document.querySelector('#connection').textContent = 'Live stream connected'; stream.onmessage = e => accept(JSON.parse(e.data)); stream.onerror = () => document.querySelector('#connection').textContent = 'Reconnecting…'; }).catch(() => document.querySelector('#connection').textContent = 'Disconnected');
