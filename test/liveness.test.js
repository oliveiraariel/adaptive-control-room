import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { projectEvent } from '../src/events.js';
import { EventStore, FINAL_STATUSES, RUN_LIVENESS, deriveRunLiveness } from '../src/store.js';


test('projects controller heartbeat without leaking arbitrary payload fields', () => {
  const heartbeat = projectEvent({
    event_type: 'ORCHESTRATION_HEARTBEAT',
    orchestration_id: 'orch-live',
    status: 'RUNNING',
    controller_state: 'ACTIVE',
    heartbeat_sequence: 7,
    last_heartbeat_at: 1_789_666_000.5,
    prompt: 'must not leak',
    token: 'must not leak',
  });

  assert.equal(heartbeat.event_type, 'orchestration_heartbeat');
  assert.equal(heartbeat.controller_state, 'ACTIVE');
  assert.equal(heartbeat.heartbeat_sequence, 7);
  assert.equal(heartbeat.last_heartbeat_at, 1_789_666_000.5);
  assert.equal(heartbeat.prompt, undefined);
  assert.equal(heartbeat.token, undefined);
});


test('worker heartbeat is liveness metadata and does not overwrite workflow status', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'acr-liveness-worker-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  await store.append(projectEvent({
    event_id: 'accepted',
    event_type: 'WORK_UNIT_STATUS_CHANGED',
    orchestration_id: 'orch',
    work_unit_id: 'wu',
    status: 'ACCEPTED',
    verdict: 'ACCEPTED',
  }));
  await store.append(projectEvent({
    event_id: 'heartbeat',
    event_type: 'WORKER_HEARTBEAT',
    orchestration_id: 'orch',
    work_unit_id: 'wu',
    status: 'RUNNING',
    heartbeat_sequence: 4,
    last_heartbeat_at: Date.now() / 1000,
  }));

  const card = store.snapshot('orch')[0];
  assert.equal(card.status, 'ACCEPTED');
  assert.equal(card.verdict, 'ACCEPTED');
  assert.equal(card.liveness_state, 'RUNNING');
  assert.equal(card.heartbeat_sequence, 4);
});


test('fresh controller heartbeat is explicit proof of a live orchestration', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'acr-liveness-live-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  const now = Date.now();
  await store.append(projectEvent({
    event_id: 'start',
    event_type: 'ORCHESTRATION_STARTED',
    orchestration_id: 'orch',
    timestamp: new Date(now - 5_000).toISOString(),
  }));
  await store.append(projectEvent({
    event_id: 'beat',
    event_type: 'ORCHESTRATION_HEARTBEAT',
    orchestration_id: 'orch',
    timestamp: new Date(now).toISOString(),
    status: 'RUNNING',
    controller_state: 'ACTIVE',
    heartbeat_sequence: 2,
    last_heartbeat_at: now / 1000,
  }));

  const run = store.orchestrations()[0];
  assert.equal(run.liveness, RUN_LIVENESS.LIVE);
  assert.equal(run.final_status, FINAL_STATUSES.IN_PROGRESS);
});


test('stale controller heartbeat is not reported as background work', () => {
  const now = Date.now();
  const run = {
    status: 'RUNNING',
    controller_state: 'ACTIVE',
    last_heartbeat_at: (now - 60_000) / 1000,
  };

  assert.equal(deriveRunLiveness(run, now, 45_000), RUN_LIVENESS.STALE);
});


test('later terminalization wins over an earlier active heartbeat', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'acr-liveness-terminal-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  const now = Date.now();
  await store.append(projectEvent({
    event_id: 'start',
    event_type: 'ORCHESTRATION_STARTED',
    orchestration_id: 'orch',
    timestamp: new Date(now - 10_000).toISOString(),
  }));
  await store.append(projectEvent({
    event_id: 'beat',
    event_type: 'ORCHESTRATION_HEARTBEAT',
    orchestration_id: 'orch',
    timestamp: new Date(now - 5_000).toISOString(),
    status: 'RUNNING',
    controller_state: 'ACTIVE',
    heartbeat_sequence: 3,
    last_heartbeat_at: (now - 5_000) / 1000,
  }));
  await store.append(projectEvent({
    event_id: 'terminal',
    event_type: 'ORCHESTRATION_TERMINALIZED',
    orchestration_id: 'orch',
    timestamp: new Date(now).toISOString(),
    status: 'PARTIAL',
    terminal: true,
    reason: 'bounded-recovery-exhausted',
  }));

  const run = store.orchestrations()[0];
  assert.equal(run.status, 'PARTIAL');
  assert.equal(run.liveness, RUN_LIVENESS.TERMINAL);
  assert.equal(run.final_status, FINAL_STATUSES.PARTIAL);
});

test('recovery and learning lifecycle events are accepted without becoming workflow regressions', () => {
  const recovered = projectEvent({
    event_type: 'WORKER_RECOVERED',
    orchestration_id: 'orch',
    work_unit_id: 'wu',
    execution_id: 'exec-1',
    external_id: 'run-1',
    status: 'RECOVERED',
    last_heartbeat_at: Date.now() / 1000,
  });
  const reconciled = projectEvent({
    event_type: 'WORK_UNIT_RECONCILED',
    orchestration_id: 'orch',
    work_unit_id: 'original',
    reconciled_by_work_unit_id: 'fix',
    status: 'COMPLETED',
    verdict: 'ACCEPTED',
  });
  const learning = projectEvent({
    event_type: 'AUTOMATIC_LEARNING_TRIGGERED',
    orchestration_id: 'orch',
    work_unit_id: 'original',
    incident_id: 'INC-1',
    scope: 'ARCHITECTURAL',
    targets: ['adaptive:problem-solving', 'skills:debugging'],
    runtime_candidate_recorded: true,
  });

  assert.equal(recovered.liveness_state, 'RECOVERED');
  assert.equal(recovered.status, undefined);
  assert.equal(reconciled.reconciled_by_work_unit_id, 'fix');
  assert.equal(learning.incident_id, 'INC-1');
  assert.deepEqual(learning.targets, ['adaptive:problem-solving', 'skills:debugging']);
});

test('developer pause is represented as resumable paused state', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'acr-pause-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  await store.append(projectEvent({
    event_id: 'start-pause',
    event_type: 'ORCHESTRATION_STARTED',
    orchestration_id: 'orch-pause',
  }));
  await store.append(projectEvent({
    event_id: 'pause',
    event_type: 'ORCHESTRATION_PAUSED',
    orchestration_id: 'orch-pause',
    status: 'PAUSED',
    terminal: false,
    reason: 'developer-requested-pause',
  }));

  const run = store.orchestrations()[0];
  assert.equal(run.status, 'PAUSED');
  assert.equal(run.final_status, FINAL_STATUSES.PAUSED);
});
