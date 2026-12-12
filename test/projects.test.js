import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {appendFile, writeFile, mkdtemp, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {portfolio} from '../src/projects.js';
import {EventStore} from '../src/store.js';
import {projectEvent} from '../src/events.js';

const event = {event_type:'orchestration_started', event_id:'first', project_id:'c'.repeat(32),
  engineering_phase:'10', orchestration_id:'run'};
async function temp(t){
  const dir=await mkdtemp(join(tmpdir(),'room '));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}
test('stale or damaged projections never report live data',async t=>{
  const home=await temp(t);
  assert.equal((await portfolio(home)).issue,'missing');
  const dir=join(home,'adaptive-ai-orchestrator/projects');
  await mkdir(dir,{recursive:true});
  const file=join(dir,'portfolio.json');
  await writeFile(file,'{');
  assert.equal((await portfolio(home)).issue,'invalid');
  await writeFile(file,JSON.stringify({schema:1,projects:[{id:event.project_id}],generated:'2020-01-01'}));
  assert.equal((await portfolio(home)).stale,true);
});
test('concurrent duplicate ingestion has one durable session', async t=>{
  const path=join(await temp(t),'events');
  const store=new EventStore(path);
  await Promise.all(Array.from({length:8},()=>store.append(projectEvent(event))));
  const restored=new EventStore(path);
  await restored.load();
  assert.equal(restored.events.length,1);
  assert.equal(restored.operationalSessions()[0].project_id,event.project_id);
});
test('partial line and replacement of equal length recover automatically', {timeout:12000},async t=>{
  const home=await temp(t);
  const source=join(home,'events');
  const text=JSON.stringify(event);
  await writeFile(source,text.slice(0,-1));
  const portCheck=createServer().listen(0,'127.0.0.1');
  await once(portCheck,'listening');
  const port=portCheck.address().port;
  portCheck.close();
  await once(portCheck,'close');
  const proc=spawn(process.execPath,['src/server.js'],{env:{...process.env,PORT:String(port),XDG_STATE_HOME:home,
    ADAPTIVE_OBSERVABILITY_LOG:source,CONTROL_ROOM_EVENTS:join(home,'store')}});
  t.after(()=>proc.kill());
  await once(proc.stdout,'data');
  const get=path=>fetch('http://127.0.0.1:'+port+path);
  const count=async()=> (await (await get('/api/health')).json()).events;
  assert.equal(await count(),0);
  await appendFile(source,'}\n');
  for(let n=0;n<20 && await count()<1;n++) await wait(100);
  assert.equal(await count(),1);
  await writeFile(source,text.replace('first','other')+'\n');
  for(let n=0;n<20 && await count()<2;n++) await wait(100);
  assert.equal(await count(),2);
  for(const path of ['/projects','/projects.js','/projects.css','/api/projects']) assert.equal((await get(path)).status,200);
});
