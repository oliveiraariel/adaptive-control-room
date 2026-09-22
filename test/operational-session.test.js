import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { projectEvent } from '../src/events.js';
import {
  EventStore,
  RUN_LIVENESS,
  deriveOperationalSessionLiveness,
} from '../src/store.js';

async function makeStore(name) {
  const dir = await mkdtemp(join(tmpdir(), `acr-session-${name}-`));
  return new EventStore(join(dir, 'events.jsonl'));
}

test('recovery and controller replacement remain inside one operational session', async () => {
  const store = await makeStore('recovery');
  await store.append(projectEvent({
    event_id: 'start',
    event_type: 'ORCHESTRATION_STARTED',
    orchestration_id: 'orch',
    mode: 'project',
    timestamp: '2026-09-21T18:00:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'worker-a',
    event_type: 'WORKER_STARTED',
    orchestration_id: 'orch',
    work_unit_id: 'wu-a',
    execution_id: 'exec-a',
    status: 'RUNNING',
    timestamp: '2026-09-21T18:01:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'recovery',
    event_type: 'WORK_UNIT_STATUS_CHANGED',
    orchestration_id: 'orch',
    work_unit_id: 'wu-a',
    status: 'RECOVERY_REQUIRED',
    timestamp: '2026-09-21T18:02:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'controller-old-ended',
    event_type: 'ORCHESTRATION_HEARTBEAT',
    orchestration_id: 'orch',
    controller_state: 'TERMINAL',
    terminal: false,
    heartbeat_sequence: 5,
    last_heartbeat_at: Date.parse('2026-09-21T18:03:00Z') / 1000,
    timestamp: '2026-09-21T18:03:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'guardian',
    event_type: 'ORCHESTRATION_SUPERVISOR_STARTED',
    orchestration_id: 'orch',
    mode: 'detached-per-orchestration',
    timestamp: '2026-09-21T18:03:10Z',
  }));
  await store.append(projectEvent({
    event_id: 'controller-new',
    event_type: 'ORCHESTRATION_HEARTBEAT',
    orchestration_id: 'orch',
    controller_state: 'ACTIVE',
    terminal: false,
    heartbeat_sequence: 1,
    last_heartbeat_at: Date.parse('2026-09-21T18:03:20Z') / 1000,
    timestamp: '2026-09-21T18:03:20Z',
  }));

  const sessions = store.operationalSessions();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].state, 'ACTIVE');
  assert.equal(sessions[0].sequence, 1);
  assert.equal(sessions[0].work_unit_count, 1);
  assert.equal(store.operationalSessionSnapshot(sessions[0].operational_session_id)[0].status, 'RECOVERY_REQUIRED');
});

test('explicit pause closes the run and later resume opens a new run for same orchestration', async () => {
  const store = await makeStore('pause-resume');
  await store.append(projectEvent({
    event_id: 'start-1',
    event_type: 'ORCHESTRATION_STARTED',
    orchestration_id: 'orch',
    mode: 'project',
    timestamp: '2026-09-21T10:00:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'pause',
    event_type: 'ORCHESTRATION_PAUSED',
    orchestration_id: 'orch',
    status: 'PAUSED',
    terminal: false,
    timestamp: '2026-09-21T12:00:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'start-2',
    event_type: 'ORCHESTRATION_STARTED',
    orchestration_id: 'orch',
    mode: 'project',
    timestamp: '2026-09-21T14:00:00Z',
  }));

  const sessions = store.operationalSessions();
  assert.equal(sessions.length, 2);
  const current = sessions.find(item => item.state === 'ACTIVE');
  const history = sessions.find(item => item.state === 'CLOSED');
  assert.equal(current.sequence, 2);
  assert.equal(history.sequence, 1);
  assert.equal(history.close_reason, 'PAUSED');
  assert.equal(history.ended_at, '2026-09-21T12:00:00Z');
});

test('worker retries remain one Work Unit but preserve separate execution count', async () => {
  const store = await makeStore('retry');
  await store.append(projectEvent({
    event_id: 'start',
    event_type: 'ORCHESTRATION_STARTED',
    orchestration_id: 'orch',
    mode: 'project',
  }));
  await store.append(projectEvent({
    event_id: 'attempt-1-start',
    event_type: 'WORKER_STARTED',
    orchestration_id: 'orch',
    work_unit_id: 'wu',
    execution_id: 'exec-1',
    attempt: 1,
    wave: 1,
    status: 'RUNNING',
  }));
  await store.append(projectEvent({
    event_id: 'attempt-1-return',
    event_type: 'WORK_UNIT_STATUS_CHANGED',
    orchestration_id: 'orch',
    work_unit_id: 'wu',
    execution_id: 'exec-1',
    attempt: 1,
    wave: 1,
    status: 'REVISION_REQUIRED',
    verdict: 'RETURNED',
  }));
  await store.append(projectEvent({
    event_id: 'attempt-2-start',
    event_type: 'WORKER_STARTED',
    orchestration_id: 'orch',
    work_unit_id: 'wu',
    execution_id: 'exec-2',
    attempt: 2,
    wave: 2,
    status: 'RUNNING',
  }));

  const session = store.operationalSessions()[0];
  assert.equal(session.work_unit_count, 1);
  assert.equal(session.execution_count, 2);
  const cards = store.operationalSessionSnapshot(session.operational_session_id);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].status, 'RUNNING');
  assert.equal(cards[0].attempt, 2);
  assert.equal(cards[0].execution_id, 'exec-2');
});

test('late result after explicit stop stays in closed session and does not power on a new run', async () => {
  const store = await makeStore('late-result');
  await store.append(projectEvent({
    event_id: 'start',
    event_type: 'ORCHESTRATION_STARTED',
    orchestration_id: 'orch',
    mode: 'project',
    timestamp: '2026-09-21T10:00:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'worker',
    event_type: 'WORKER_STARTED',
    orchestration_id: 'orch',
    work_unit_id: 'wu',
    execution_id: 'exec',
    status: 'RUNNING',
    timestamp: '2026-09-21T10:01:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'pause',
    event_type: 'ORCHESTRATION_PAUSED',
    orchestration_id: 'orch',
    status: 'PAUSED',
    terminal: false,
    timestamp: '2026-09-21T10:02:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'late-result',
    event_type: 'WORK_UNIT_STATUS_CHANGED',
    orchestration_id: 'orch',
    work_unit_id: 'wu',
    execution_id: 'exec',
    status: 'COMPLETED',
    verdict: 'ACCEPTED',
    timestamp: '2026-09-21T10:02:05Z',
  }));

  const sessions = store.operationalSessions();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].state, 'CLOSED');
  assert.equal(sessions[0].work_unit_count, 1);
  assert.equal(
    store.operationalSessionSnapshot(sessions[0].operational_session_id)[0].status,
    'COMPLETED'
  );
});

test('stale heartbeat keeps the run open instead of moving it to history', async () => {
  const store = await makeStore('stale');
  const now = Date.now();
  await store.append(projectEvent({
    event_id: 'start',
    event_type: 'ORCHESTRATION_STARTED',
    orchestration_id: 'orch',
    mode: 'project',
    timestamp: new Date(now - 120_000).toISOString(),
  }));
  await store.append(projectEvent({
    event_id: 'heartbeat',
    event_type: 'ORCHESTRATION_HEARTBEAT',
    orchestration_id: 'orch',
    controller_state: 'ACTIVE',
    terminal: false,
    heartbeat_sequence: 3,
    last_heartbeat_at: (now - 90_000) / 1000,
    timestamp: new Date(now - 90_000).toISOString(),
  }));

  const session = store.operationalSessions()[0];
  assert.equal(session.state, 'ACTIVE');
  assert.equal(
    deriveOperationalSessionLiveness(session, now, 45_000),
    RUN_LIVENESS.STALE
  );
});

test('operational sessions reconstruct identically after store reload', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'acr-session-reload-'));
  const path = join(dir, 'events.jsonl');
  const first = new EventStore(path);
  await first.append(projectEvent({
    event_id: 'start',
    event_type: 'ORCHESTRATION_STARTED',
    orchestration_id: 'orch',
    mode: 'project',
  }));
  await first.append(projectEvent({
    event_id: 'wu',
    event_type: 'WORK_UNIT_CREATED',
    orchestration_id: 'orch',
    work_unit_id: 'wu',
    status: 'READY',
  }));

  const before = first.operationalSessions()[0];
  const second = new EventStore(path);
  await second.load();
  const after = second.operationalSessions()[0];

  assert.equal(after.operational_session_id, before.operational_session_id);
  assert.equal(after.work_unit_count, 1);
  assert.equal(second.operationalSessionSnapshot(after.operational_session_id).length, 1);
});


test('resumed session inherits durable Work Units without inheriting old executions', async () => {
  const store = await makeStore('inherit');
  await store.append(projectEvent({
    event_id: 'start-1',
    event_type: 'ORCHESTRATION_STARTED',
    orchestration_id: 'orch',
    mode: 'project',
    timestamp: '2026-09-21T08:00:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'wu-created',
    event_type: 'WORK_UNIT_CREATED',
    orchestration_id: 'orch',
    work_unit_id: 'wu',
    status: 'READY',
    timestamp: '2026-09-21T08:01:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'worker-1',
    event_type: 'WORKER_STARTED',
    orchestration_id: 'orch',
    work_unit_id: 'wu',
    execution_id: 'exec-1',
    attempt: 1,
    status: 'RUNNING',
    timestamp: '2026-09-21T08:02:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'pause',
    event_type: 'ORCHESTRATION_PAUSED',
    orchestration_id: 'orch',
    status: 'PAUSED',
    terminal: false,
    timestamp: '2026-09-21T09:00:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'start-2',
    event_type: 'ORCHESTRATION_STARTED',
    orchestration_id: 'orch',
    mode: 'project',
    timestamp: '2026-09-21T13:00:00Z',
  }));

  const current = store.operationalSessions().find(item => item.state === 'ACTIVE');
  assert.equal(current.sequence, 2);
  assert.equal(current.work_unit_count, 1);
  assert.equal(current.inherited_work_unit_count, 1);
  assert.equal(current.execution_count, 0);

  const inherited = store.operationalSessionSnapshot(current.operational_session_id)[0];
  assert.equal(inherited.work_unit_id, 'wu');
  assert.equal(inherited.inherited_from_previous_session, true);
  assert.equal(inherited.origin_started_at, '2026-09-21T08:01:00Z');
  assert.equal(inherited.started_at, '2026-09-21T13:00:00Z');
});
