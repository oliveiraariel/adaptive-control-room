import test from 'node:test';
import assert from 'node:assert/strict';
import { projectEvent } from '../src/events.js';

test('projects only allowlisted safe fields', () => {
  const result = projectEvent({event_id:'e1',event_type:'WORKER_STARTED',work_unit_id:'wu-1',status:'RUNNING',skills:['architecture'],prompt:'secret',token:'secret'});
  assert.equal(result.event_id, 'e1'); assert.equal(result.prompt, undefined); assert.equal(result.token, undefined);
});

test('rejects unsupported and uncorrelated events', () => {
  assert.throws(() => projectEvent({event_type:'UNKNOWN',work_unit_id:'wu'}));
  assert.throws(() => projectEvent({event_type:'WORKER_STARTED'}));
});
