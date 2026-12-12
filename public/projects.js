const $ = id => document.getElementById(id);
const esc = v => String(v ?? '—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date = v => v ? new Date(v).toLocaleString('pt-BR') : '—';
const num = n => n.toLocaleString('pt-BR',{maximumFractionDigits:2});
const percentage = (a,b) => a === b ? 100 : Math.min(99.9, Math.round(1000*a/b)/10);
const labels = {planned:'Prevista',active:'Em andamento',waiting:'Aguardando',review:'Em revisão',blocked:'Bloqueada',
  accepted:'Aprovada',reopened:'Reaberta',na:'Dispensada',proposed:'Proposta',open:'Aberta',answered:'Respondida',
  init:'Início',migrate:'Migração',scope:'Escopo',approve:'Aprovação',reopen:'Reabertura',activity:'Atividade',answer:'Decisão',ask:'Nova pergunta'};
const syncNames = {disabled:'Sincronização desativada',local:'Checkpoint local',busy:'Aguardando fim das gravações',
  offline:'Envio ou confirmação pendente',waiting:'Alterações aguardando checkpoint',confirmed:'Remoto confirmado',
  conflict:'Divergência remota',review:'Revisão necessária',suspended:'Envio suspenso'};
const sections = ['Fases','Documentação','Requisitos','Decisões','Implementação','Testes','Entregas','Histórico','Sincronização'];
let selected = 'Fases', range = 'all', from = '', to = '', project, stale, last = '';
const table = (heads, rows) => !rows.length ? '<p class="muted">Ainda sem registros verificados.</p>' :
  '<div class="scroll"><table><thead><tr>'+heads.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+
  rows.map(row=>'<tr>'+row.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
const state = s => labels[s] || s;
const summary = (k,v) => '<div><small>'+esc(k)+'</small><b>'+esc(v)+'</b></div>';

function chart(events) {
  const start = range==='all' ? -Infinity : range==='custom' ? Date.parse(from+'T00:00:00') || -Infinity : Date.now()-Number(range)*86400000;
  const end = range==='custom' ? Date.parse(to+'T23:59:59.999') || Infinity : Infinity;
  const points = events.filter(e=>Date.parse(e.at)>=start && Date.parse(e.at)<=end);
  if(!points.length) return '<p>Nenhuma alteração neste período.</p>';
  const first = Date.parse(points[0].at), final = Date.parse(points.at(-1).at);
  const max = points.reduce((n,p)=>Math.max(n,p.scope),1);
  const x = p=>50+546*(Date.parse(p.at)-first)/Math.max(1,final-first);
  const y = n=>216-188*n/max;
  const stamp = t=>new Date(t).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
  const lines = [0,.25,.5,.75,1].map(n=>'<path d="M48 '+y(n*max)+'h556" stroke="#35435e"/><text y="'+(y(n*max)+5)+'" x="1">'+num(max*n)+'</text>').join('');
  const plots = ['scope','earned'].map((field,i)=>{
    const color = i?'#69dfc1':'#9aafff';
    const path = points.map((p,j)=>(j?'H':'M')+x(p)+(j?'V':' ')+y(p[field])).join('');
    const markers = points.filter((p,j)=>j===0||j===points.length-1||p[field]!==points[j-1][field]);
    return '<path d="'+path+'" fill="none" stroke="'+color+'" stroke-width="3" '+(i?'':'stroke-dasharray="7 5"')+'/>'+
      markers.map(p=>'<circle r="4" fill="'+color+'" cx="'+x(p)+'" cy="'+y(p[field])+'"><title>'+esc(stamp(p.at)+' · '+state(p.action)+' · '+num(p[field]))+'</title></circle>').join('');
  }).join('');
  return '<svg viewBox="0 0 620 255" role="img" aria-label="Escopo e entregas aceitas ao longo do tempo">'+lines+plots+
    '<text x="46" y="245">'+stamp(first)+'</text><text text-anchor="end" x="602" y="245">'+stamp(final)+'</text></svg>'+
    '<small>'+points.length+' registros no período · '+num(points.at(-1).earned)+' de '+num(points.at(-1).scope)+' pontos no último registro</small>';
}

function detail(p){
  const units = p.runs.flatMap(r=>r.units.map(u=>[r.id,r.phase,u.id,u.state,u.activities.join(', '),u.criteria.join(', '),r.terminal?'Encerrada':'Sem encerramento']));
  const criteria = p.requirements;
  const s = p.sync;
  switch(selected){
    case 'Fases': return p.phases.map(f=>'<details class="phase" id="phase-'+esc(f.id)+'" '+(f.id===p.phase?'open':'')+'><summary><span>'+
        esc(f.id+' · '+f.title)+'</span><progress max="'+Number(f.points)+'" value="'+Number(f.earned)+'"></progress><span class="'+(f.approved?'good':'')+'">'+
        (f.approved?'Aprovada':num(percentage(f.earned,f.points))+'%')+'</span></summary><p class="muted">'+num(f.earned)+' de '+num(f.points)+' pontos · '+esc(f.docs.join(' · '))+'</p>'+
        table(['ID','Atividade','Peso relativo','Estado','Critério','Evidência'],f.tasks.map(t=>[t.id,t.title,t.share,state(t.state),t.criterion,t.evidence || (f.approved?'Ata da fase':null)]))+'</details>').join('');
    case 'Documentação':return table(['Fase','Artefatos previstos','Aceite da fase','Arquivos verificados'],p.phases.map(f=>{
      const d=p.documents.find(d=>d.phase===f.id);return [f.title,f.docs.join(', '),date(d?.at),d?.paths.join(', ')]}));
    case 'Decisões':return table(['Fase','Pergunta','Documentos','Estado'],p.phases.flatMap(f=>f.questions.map(q=>[f.title,q.id,q.docs.join(', '),state(q.state)])));
    case 'Requisitos':return table(['Requisito','Regra','Cenário','Critério','Unidades','Componente','Homologação'],criteria.map(c=>[c.requirement,c.rule,c.scenario,c.criterion,
        p.runs.flatMap(r=>r.units.filter(u=>u.criteria.includes(c.criterion)).map(u=>u.id)).join(', '),c.component,c.result]));
    case 'Implementação':return '<p>Últimos checkpoints de execução. Uma tarefa concluída ainda depende do aceite de engenharia.</p>'+table(['Execução','Fase','Unidade','Estado','Atividades','Critérios','Sessão'],units);
    case 'Testes':return table(['Critério','Teste','Veredito aprovado','Evidência','Versão'],criteria.map(c=>[c.criterion,c.test,c.result,c.evidence,c.version]));
    case 'Entregas':return table(['Versão','Pacote','Relatório','SHA-256'],p.release.version?[[p.release.version,p.release.artifact_path,p.release.report_path,p.release.sha256]]:[]);
    case 'Histórico':return table(['Revisão','Data','Evento','Referência','Decisão','Aceito','Escopo'],[...p.history].reverse().map(e=>[e.seq,date(e.at),state(e.action),e.subject||e.phase,state(e.decision),num(e.earned),num(e.scope)]));
    case 'Sincronização':return table(['Indicador','Último registro'],[
      ['Projeto',p.id],['Integridade',p.integrity_error?'Divergência detectada':date(p.verified_at)],['Branch de trabalho',s.branch],['Estado',stale?'Atualização necessária':syncNames[s.status]],
      ['Último checkpoint',date(s.checkpoint_at)],['Commit local',s.head],['Confirmação remota',date(s.confirmed_at)],['Commit confirmado',s.confirmed],
      ['Commits pendentes na última consulta',s.pending],['Backup',s.backup_error?'Falha na verificação':date(s.backup_at)],['Cópia verificada',s.bundle]])+
      '<h2>Commits de trabalho</h2>'+table(['Revisão','Data','Commit'],[...(s.commits||[])].reverse().map(c=>[c.seq,date(c.at),c.head]));
  }
}

function render(){
  const p=project, body=$('project');
  if(!p?.history?.length){body.textContent='Sem histórico disponível. Verifique o cadastro e a integridade do manifesto.';return;}
  const end=p.history.at(-1), pct=percentage(end.earned,end.scope);
  const phase=p.phases.find(f=>f.id===p.phase);
  const open = phase?.questions.filter(q=>!['answered','na'].includes(q.state)).length || 0;
  const approved=p.phases.filter(f=>f.approved).length;
  const status=stale?'Dados desatualizados':syncNames[p.sync.status];
  const focus=[...document.querySelectorAll('details.phase[open]')].map(d=>d.id);
  body.innerHTML='<div class="row"><h1>'+esc(p.name)+'</h1><span class="'+(!stale&&p.sync.status==='confirmed'?'good':'warn')+'">'+esc(status)+'</span></div>'+
    (p.integrity_error?'<p class="warn">Integridade em revisão. Exibindo a última leitura confiável. Envio suspenso.</p>':'')+
    (p.checkpoint_warning?'<p class="warn">Checkpoint operacional ilegível. Confira o Adaptive.</p>':'')+
    (p.sync.backup_error?'<p class="warn">Falha na cópia de segurança.</p>':'')+
    '<div class="metrics">'+summary('Fase atual',phase?p.phase+' · '+phase.title:'Concluído')+summary('Fases aprovadas',approved+' / '+p.phases.length)+
    summary('Decisões abertas na fase',open)+summary('Critérios homologados',p.requirements.filter(r=>r.result==='PASS').length+' / '+p.requirements.length)+'</div>'+
    '<div class="grid"><article><div class="row"><h2>Evolução acumulada</h2><select id="period" aria-label="Período"><option value="all">Desde o início</option><option value="7">7 dias</option><option value="30">30 dias</option><option value="90">90 dias</option><option value="custom">Personalizado</option></select></div>'+
    '<div class="labels"><span style="color:#9aafff">┄ Escopo planejado</span><span class="good">━ Trabalho aceito</span></div><div id="dates"></div><div id="chart"></div></article>'+
    '<article style="text-align:center"><h2>Progresso estimado</h2><div class="ring" style="--done:'+pct+'%"><b>'+num(pct)+'%</b></div><b>'+num(end.earned)+' de '+num(end.scope)+' pontos</b><p class="muted">O avanço acompanha os pesos, as mudanças de escopo e os aceites.</p></article></div>'+
    '<div class="menu">'+sections.map(s=>'<button class="'+(selected===s?'active':'')+'">'+s+'</button>').join('')+'</div><div id="detail">'+detail(p)+'</div>';
  for(const id of focus) if($(id)) $(id).open=true;
  $('period').value=range;
  $('period').onchange=e=>{range=e.target.value;render()};
  if(range==='custom'){
    $('dates').innerHTML='<label>De <input id="from" type="date"></label><label>Até <input id="to" type="date"></label>';
    $('from').value=from;$('to').value=to;
    $('dates').onchange=()=>{from=$('from').value;to=$('to').value;$('chart').innerHTML=chart(p.history)};
  }
  $('chart').innerHTML=chart(p.history);
  for(const b of document.querySelectorAll('.menu button')) b.onclick=()=>{selected=b.textContent;render()};
}

async function refresh(){
  try{
    const data=await (await fetch('/api/projects',{cache:'no-store'})).json();
    stale=data.stale;
    $('notice').className=stale?'warn':'';
    $('notice').textContent=data.issue?'Registro indisponível. Verifique o serviço adaptive-project.':
      (stale?'Leitura antiga · confira o serviço · ':'Última consulta · ')+date(data.generated);
    const id=location.hash.slice(1);
    project=data.projects.find(p=>p.id===id) || (!id?data.projects[0]:null);
    $('selector').innerHTML=data.projects.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join('');
    $('selector').value=project?.id || '';
    if (project && (!Number.isFinite(Date.parse(project.verified_at)) || Date.now()-Date.parse(project.verified_at)>180000)) stale=true;
    const key=JSON.stringify([project,stale]);
    if(key===last) return;
    if(!project) $('project').textContent=id?'Projeto ausente do portfólio. Selecione outro projeto.':'Cadastre o projeto com adaptive-project register na pasta do produto.';
    else render();
    last=key;
  }catch{
    $('notice').className='warn';$('notice').textContent='Sem conexão. A confirmação remota precisa ser verificada.';
    $('project').textContent='Aguardando nova consulta…';last='';
  }
}
$('selector').onchange=e=>{location.hash=e.target.value};
window.onhashchange=()=>{selected='Fases';refresh()};
refresh();setInterval(refresh,10000);
