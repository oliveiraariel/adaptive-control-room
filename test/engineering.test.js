import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {projectEvent} from '../src/events.js';
import {EventStore} from '../src/store.js';

const start = {event_type:'orchestration_started', orchestration_id:'pilot',
  engineering_phase:'03', interview_total:5, interview_resolved:2};

test('engineering counts survive reload without interview content', async t => {
  const root = await mkdtemp(join(tmpdir(),'phase-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const file = join(root,'events.jsonl');
  const store = new EventStore(file);
  await store.append(projectEvent({...start,answers:['private answer'],questions:['private question']}));
  const reload = new EventStore(file);
  await reload.load();
  assert.equal(JSON.stringify(reload.events).includes('private'),false);
  const [row] = reload.operationalSessions();
  assert.equal(row.engineering_phase,'03');
  assert.equal(row.interview_resolved,2);
  assert.equal(row.interview_total,5);
});

test('ignore invalid phase and inconsistent counts', () => {
  assert.equal(projectEvent({...start,engineering_phase:'bad'}).engineering_phase,undefined);
  assert.equal(projectEvent({...start,interview_resolved:6}).interview_total,undefined);
  assert.equal(projectEvent({...start,event_type:'orchestration_completed'}).engineering_phase,undefined);
});
