import test from 'node:test';
import assert from 'node:assert/strict';
import { projectEvent } from '../src/events.js';
import { EventStore, FINAL_STATUSES, deriveFinalStatus } from '../src/store.js';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('projects only allowlisted safe fields', () => {
  const result = projectEvent({event_id:'e1',event_type:'WORKER_STARTED',work_unit_id:'wu-1',status:'RUNNING',skills:['architecture'],prompt:'secret',token:'secret'});
  assert.equal(result.event_id, 'e1'); assert.equal(result.prompt, undefined); assert.equal(result.token, undefined);
});

test('rejects unsupported and uncorrelated events', () => {
  assert.throws(() => projectEvent({event_type:'UNKNOWN',work_unit_id:'wu'}));
  assert.throws(() => projectEvent({event_type:'WORKER_STARTED'}));
});

test('accepts the producer work-unit-ready lifecycle event', () => {
  const result = projectEvent({ event_type: 'WORK_UNIT_READY', orchestration_id: 'orch', work_unit_id: 'wu', status: 'READY' });
  assert.equal(result.event_type, 'work_unit_ready');
  assert.equal(result.status, 'READY');
});

test('accepts sanitized checkpoint-administration lifecycle events', () => {
  const result = projectEvent({
    event_type: 'CHECKPOINT_RECONCILIATION_PERSISTED',
    orchestration_id: 'orch',
    classification: 'HUMAN_DECISION_REQUIRED',
    action: 'PAUSE',
    reason: 'workspace-dirty',
    report_id: 'report-1',
    checkpoint_digest: 'a'.repeat(64),
    prompt: 'must not persist',
  });
  assert.equal(result.event_type, 'checkpoint_reconciliation_persisted');
  assert.equal(result.classification, 'HUMAN_DECISION_REQUIRED');
  assert.equal(result.action, 'PAUSE');
  assert.equal(result.report_id, 'report-1');
  assert.equal(result.prompt, undefined);
});

test('projects checkpoint administration separately from Work Unit cards', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'control-room-checkpoint-admin-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  await store.append(projectEvent({
    event_id: 'checkpoint-hold',
    event_type: 'CHECKPOINT_RECONCILIATION_PERSISTED',
    orchestration_id: 'orch',
    classification: 'HUMAN_DECISION_REQUIRED',
    action: 'PAUSE',
    reason: 'workspace-dirty',
  }));
  assert.equal(store.snapshot('orch').length, 0);
  assert.equal(store.checkpointAdministrations('orch').length, 1);
  assert.equal(store.checkpointAdministrations('orch')[0].action, 'PAUSE');
});

test('aggregates out-of-order lifecycle events into one current card', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'control-room-'));
  const path = join(dir, 'events.jsonl');
  const store = new EventStore(path);
  const add = event => store.append(projectEvent({ orchestration_id: 'orch', work_unit_id: 'wu', ...event }));
  await add({ event_id: 'done', event_type: 'WORK_UNIT_STATUS_CHANGED', status: 'COMPLETED', verdict: 'ACCEPTED', attempt: 1, wave: 1 });
  await add({ event_id: 'created', event_type: 'WORK_UNIT_CREATED', status: 'WAITING', role: 'Worker', skills: ['engineering-lifecycle'] });
  await add({ event_id: 'model', event_type: 'MODEL_SELECTED', model: 'gpt', provider: 'openai', skills: ['testing'] });
  assert.equal(store.snapshot().length, 1);
  const card = store.snapshot()[0];
  assert.equal(card.status, 'COMPLETED');
  assert.equal(card.verdict, 'ACCEPTED');
  assert.equal(card.model, 'gpt');
  assert.deepEqual(card.skills, ['engineering-lifecycle', 'testing']);
  assert.equal((await readFile(path, 'utf8')).trim().split('\n').length, 3);
});

test('does not materialize uncorrelated planner events as work-unit cards', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'control-room-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  await store.append(projectEvent({ event_id: 'planner', event_type: 'MODEL_SELECTED', work_unit_id: 'planner-task', model: 'gpt' }));
  assert.equal(store.snapshot().length, 0);
});

test('groups legacy work-unit history under Unknown legacy orchestration', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'control-room-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  await store.append(projectEvent({ event_id:'legacy-created', event_type:'WORK_UNIT_CREATED', work_unit_id:'old-wu', status:'WAITING' }));
  assert.equal(store.snapshot()[0].orchestration_id, 'legacy');
  assert.equal(store.orchestrations()[0].orchestration_id, 'legacy');
  assert.equal(store.snapshot('legacy')[0].model, undefined);
});

test('keeps identical work-unit ids isolated across orchestrations', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'control-room-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  for (const orchestration_id of ['orch-a', 'orch-b']) {
    await store.append(projectEvent({ orchestration_id, work_unit_id: 'same-id', event_type: 'MODEL_SELECTED', model: orchestration_id, provider: 'openai', skills: [orchestration_id] }));
  }
  assert.equal(store.snapshot().length, 2);
  assert.deepEqual(store.snapshot().map(card => card.model).sort(), ['orch-a', 'orch-b']);
});

test('summarizes orchestration history and isolates work-unit counts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'control-room-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  const add = event => store.append(projectEvent(event));
  await add({ event_id:'old-start', event_type:'ORCHESTRATION_STARTED', orchestration_id:'old', timestamp:'2026-01-01T00:00:00Z' });
  await add({ event_id:'old-card', event_type:'WORK_UNIT_CREATED', orchestration_id:'old', work_unit_id:'old-wu', status:'WAITING' });
  await add({ event_id:'new-start', event_type:'ORCHESTRATION_STARTED', orchestration_id:'new', timestamp:'2026-02-01T00:00:00Z' });
  await add({ event_id:'new-a', event_type:'WORK_UNIT_CREATED', orchestration_id:'new', work_unit_id:'a', status:'WAITING' });
  await add({ event_id:'new-b', event_type:'WORK_UNIT_CREATED', orchestration_id:'new', work_unit_id:'b', status:'WAITING' });
  const runs = store.orchestrations();
  assert.equal(runs[0].orchestration_id, 'new');
  assert.equal(runs[0].work_unit_count, 2);
  assert.equal(runs[0].final_status, FINAL_STATUSES.IN_PROGRESS);
  assert.equal(store.snapshot('new').length, 2);
  assert.equal(store.snapshot('old').length, 1);
  assert.equal(store.snapshot('old')[0].model, undefined);
});

test('groups work units under agents and reconstructs them after reload', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'acr-agents-'));
  const path = join(dir, 'events.jsonl');
  const first = new EventStore(path);
  await first.append(projectEvent({ event_id:'agent-a', event_type:'WORK_UNIT_STATUS_CHANGED', orchestration_id:'orch', work_unit_id:'wu-a', agent:'planner', role:'Planner', status:'COMPLETED' }));
  await first.append(projectEvent({ event_id:'agent-b', event_type:'WORK_UNIT_STATUS_CHANGED', orchestration_id:'orch', work_unit_id:'wu-b', agent:'planner', role:'Planner', status:'ACCEPTED' }));
  const second = new EventStore(path);
  await second.load();
  const agents = second.agents('orch');
  assert.equal(agents.length, 1);
  assert.equal(agents[0].agent_id, 'planner');
  assert.equal(agents[0].work_unit_count, 2);
});

test('preserves explicit usage and cost without estimating missing values', () => {
  const result = projectEvent({ event_type:'WORK_UNIT_STATUS_CHANGED', orchestration_id:'orch', work_unit_id:'wu', usage:{input_tokens:10, output_tokens:5, total_tokens:15, secret:'drop'}, cost:{status:'actual', usd:0.0123, pricing_source:'provider-table'}, prompt:'drop' });
  assert.deepEqual(result.usage, {input_tokens:10, output_tokens:5, total_tokens:15});
  assert.deepEqual(result.cost, {status:'actual', usd:0.0123, pricing_source:'provider-table'});
  assert.equal(result.prompt, undefined);
  assert.equal(projectEvent({ event_type:'WORK_UNIT_STATUS_CHANGED', orchestration_id:'orch', work_unit_id:'legacy', usage:{}, cost:{status:'unknown'} }).cost.status, 'unknown');
  assert.equal(projectEvent({ event_type:'WORK_UNIT_STATUS_CHANGED', orchestration_id:'orch', work_unit_id:'legacy', cost:{status:'unknown', usd:1} }).cost?.usd, undefined);
  assert.equal(projectEvent({ event_type:'WORK_UNIT_STATUS_CHANGED', orchestration_id:'orch', work_unit_id:'legacy', cost:{usd:1} }).cost?.usd, undefined);
});

test('merges partial cost updates without erasing known fields', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'control-room-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  await store.append(projectEvent({ event_id:'cost-a', event_type:'WORK_UNIT_STATUS_CHANGED', orchestration_id:'orch', work_unit_id:'wu', cost:{status:'actual', usd:1} }));
  await store.append(projectEvent({ event_id:'cost-b', event_type:'WORK_UNIT_STATUS_CHANGED', orchestration_id:'orch', work_unit_id:'wu', cost:{pricing_source:'revised-table'} }));
  assert.deepEqual(store.snapshot()[0].cost, {status:'actual', usd:1, pricing_source:'revised-table'});
});

test('maps returned work to an explicit non-final revision status', () => {
  assert.deepEqual(
    deriveFinalStatus('RETURNED', [{ status: 'REVISION_REQUIRED', verdict: 'RETURNED' }]),
    { status: FINAL_STATUSES.REVISION_REQUIRED, source: 'orchestration' }
  );
});

test('maps accepted terminal work to explicit success', () => {
  assert.deepEqual(
    deriveFinalStatus('ACCEPTED', [{ status: 'COMPLETED', verdict: 'ACCEPTED' }]),
    { status: FINAL_STATUSES.SUCCEEDED, source: 'orchestration' }
  );
});

test('latest orchestration completion replaces an earlier returned terminal status', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'control-room-final-status-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  await store.append(projectEvent({ event_id:'start', event_type:'ORCHESTRATION_STARTED', orchestration_id:'orch', timestamp:'2026-09-17T10:00:00Z' }));
  await store.append(projectEvent({ event_id:'returned', event_type:'ORCHESTRATION_COMPLETED', orchestration_id:'orch', timestamp:'2026-09-17T10:05:00Z', status:'RETURNED', verdict:'RETURNED' }));
  await store.append(projectEvent({ event_id:'accepted', event_type:'ORCHESTRATION_COMPLETED', orchestration_id:'orch', timestamp:'2026-09-17T10:10:00Z', status:'ACCEPTED', verdict:'ACCEPTED' }));
  const run = store.orchestrations()[0];
  assert.equal(run.status, 'ACCEPTED');
  assert.equal(run.final_status, FINAL_STATUSES.SUCCEEDED);
  assert.equal(run.status_updated_at, '2026-09-17T10:10:00Z');
});

test('older terminal events cannot overwrite a newer final decision', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'control-room-final-order-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  await store.append(projectEvent({ event_id:'accepted', event_type:'ORCHESTRATION_COMPLETED', orchestration_id:'orch', timestamp:'2026-09-17T10:10:00Z', status:'ACCEPTED' }));
  await store.append(projectEvent({ event_id:'stale-returned', event_type:'ORCHESTRATION_COMPLETED', orchestration_id:'orch', timestamp:'2026-09-17T10:05:00Z', status:'RETURNED' }));
  const run = store.orchestrations()[0];
  assert.equal(run.status, 'ACCEPTED');
  assert.equal(run.final_status, FINAL_STATUSES.SUCCEEDED);
});

test('terminal project projection preserves all Work Units and exposes review divergence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'control-room-sgfp-projection-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  await store.append(projectEvent({
    event_id: 'sgfp-start',
    event_type: 'ORCHESTRATION_STARTED',
    orchestration_id: 'sgfp',
    mode: 'project',
    timestamp: '2026-10-14T21:08:05Z',
  }));

  for (let index = 1; index <= 14; index += 1) {
    const review = index >= 13;
    await store.append(projectEvent({
      event_id: `sgfp-wu-${index}`,
      event_type: 'WORK_UNIT_STATUS_CHANGED',
      orchestration_id: 'sgfp',
      work_unit_id: `W${String(index).padStart(2, '0')}`,
      status: review ? 'REVISION_REQUIRED' : 'COMPLETED',
      verdict: 'ACCEPTED',
      execution_id: `sgfp-exec-${index}`,
      attempt: 1,
      timestamp: `2026-10-14T21:${String(10 + index).padStart(2, '0')}:00Z`,
    }));
  }

  await store.append(projectEvent({
    event_id: 'sgfp-completed',
    event_type: 'ORCHESTRATION_COMPLETED',
    orchestration_id: 'sgfp',
    status: 'COMPLETED',
    terminal: true,
    timestamp: '2026-10-14T21:41:33Z',
  }));
  await store.append(projectEvent({
    event_id: 'sgfp-terminal-heartbeat',
    event_type: 'ORCHESTRATION_HEARTBEAT',
    orchestration_id: 'sgfp',
    status: 'COMPLETED',
    controller_state: 'TERMINAL',
    terminal: true,
    last_heartbeat_at: Date.parse('2026-10-14T21:41:33Z') / 1000,
    timestamp: '2026-10-14T21:41:33Z',
  }));

  const session = store.operationalSessions()[0];
  const cards = store.operationalSessionSnapshot(session.operational_session_id);
  assert.equal(session.state, 'CLOSED');
  assert.equal(session.status, 'COMPLETED');
  assert.equal(session.work_unit_count, 14);
  assert.equal(session.execution_count, 14);
  assert.equal(session.completed_work_unit_count, 12);
  assert.equal(session.review_work_unit_count, 2);
  assert.equal(cards.filter(card => card.status === 'REVISION_REQUIRED').length, 2);
  assert.equal(cards.filter(card => card.status === 'REVISION_REQUIRED' && card.verdict === 'ACCEPTED').length, 2);
  assert.equal(store.orchestrations()[0].final_status, FINAL_STATUSES.SUCCEEDED);
});

test('older terminal event and heartbeat cannot regress a closed session', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'control-room-terminal-order-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  await store.append(projectEvent({
    event_id: 'order-start', event_type: 'ORCHESTRATION_STARTED', orchestration_id: 'ordered',
    timestamp: '2026-10-14T10:00:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'order-completed', event_type: 'ORCHESTRATION_COMPLETED', orchestration_id: 'ordered',
    status: 'COMPLETED', terminal: true, timestamp: '2026-10-14T10:03:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'order-old-terminal', event_type: 'ORCHESTRATION_TERMINALIZED', orchestration_id: 'ordered',
    status: 'BLOCKED', terminal: true, timestamp: '2026-10-14T10:01:00Z',
  }));
  await store.append(projectEvent({
    event_id: 'order-old-heartbeat', event_type: 'ORCHESTRATION_HEARTBEAT', orchestration_id: 'ordered',
    status: 'RUNNING', controller_state: 'ACTIVE', heartbeat_sequence: 1,
    last_heartbeat_at: Date.parse('2026-10-14T10:01:00Z') / 1000,
    timestamp: '2026-10-14T10:01:00Z',
  }));

  const session = store.operationalSessions()[0];
  assert.equal(session.state, 'CLOSED');
  assert.equal(session.status, 'COMPLETED');
  assert.equal(session.close_reason, 'COMPLETED');
  assert.equal(session.liveness, 'TERMINAL');
});


test('accepts and preserves recovery guardian lifecycle metadata', async () => {
  const event = projectEvent({
    event_id: 'guardian-start',
    event_type: 'ORCHESTRATION_SUPERVISOR_STARTED',
    orchestration_id: 'orch-guardian',
    status: 'WATCHING',
    mode: 'detached-per-orchestration'
  });
  assert.equal(event.event_type, 'orchestration_supervisor_started');
  assert.equal(event.mode, 'detached-per-orchestration');

  const dir = await mkdtemp(join(tmpdir(), 'control-room-guardian-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  await store.append(event);
  const run = store.orchestrations()[0];
  assert.equal(run.orchestration_id, 'orch-guardian');
  assert.equal(run.supervisor_mode, 'detached-per-orchestration');
  assert.equal(run.supervisor_started_at, event.timestamp);
  assert.equal(run.final_status, FINAL_STATUSES.UNKNOWN);
});


test('durable admission classifies one orchestration as a project', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'acr-project-kind-'));
  const store = new EventStore(join(dir, 'events.jsonl'));

  await store.append(projectEvent({
    event_id: 'admit',
    event_type: 'ORCHESTRATION_ADMITTED',
    orchestration_id: 'project-1',
    phase: 'ADMITTED',
    mode: 'project',
  }));
  await store.append(projectEvent({
    event_id: 'start',
    event_type: 'ORCHESTRATION_STARTED',
    orchestration_id: 'project-1',
    phase: 'EXECUTION',
    mode: 'project',
  }));
  await store.append(projectEvent({
    event_id: 'wu',
    event_type: 'WORK_UNIT_CREATED',
    orchestration_id: 'project-1',
    work_unit_id: 'fix',
    status: 'WAITING',
  }));

  const run = store.orchestrations()[0];
  assert.equal(run.kind, 'PROJECT');
  assert.equal(run.mode, 'project');
  assert.equal(run.work_unit_count, 1);
});


test('accepts recovery-plan rejection and model failover telemetry', () => {
  const recovery = projectEvent({
    event_type: 'RECOVERY_PLAN_REJECTED',
    orchestration_id: 'project-1',
    replan_count: 2,
    reason: 'invalid dependency direction',
  });
  const failover = projectEvent({
    event_type: 'MODEL_FAILOVER',
    orchestration_id: 'project-1',
    work_unit_id: 'fix',
    from_model: 'model-a',
    to_model: 'model-b',
    runtime_attempt: 2,
    circuit_state: 'open',
  });

  assert.equal(recovery.event_type, 'recovery_plan_rejected');
  assert.equal(recovery.replan_count, 2);
  assert.equal(failover.event_type, 'model_failover');
  assert.equal(failover.from_model, 'model-a');
  assert.equal(failover.to_model, 'model-b');
  assert.equal(failover.runtime_attempt, 2);
});


test('accepts current progressive recovery and throughput telemetry', () => {
  const retry = projectEvent({
    event_type: 'WORK_UNIT_RECOVERY_RETRY',
    orchestration_id: 'orch',
    work_unit_id: 'wu',
    status: 'REVISION_REQUIRED',
    stalled_recovery_cycles: 2,
    result_ref: '.adaptive/runs/orch/wu/result',
  });
  const concurrency = projectEvent({
    event_type: 'ORCHESTRATION_CONCURRENCY_ADJUSTED',
    orchestration_id: 'orch',
    concurrency_mode: 'AUTO',
    configured_max_concurrency: 4,
    effective_concurrency_limit: 5,
    ready_work_unit_count: 8,
    active_execution_count: 4,
    soft_stalled_worker_count: 1,
  });
  const stalled = projectEvent({
    event_type: 'WORKER_SOFT_STALL_OBSERVED',
    orchestration_id: 'orch',
    work_unit_id: 'wu',
    execution_id: 'exec',
    status: 'RUNNING',
    elapsed_seconds: 92.5,
  });

  assert.equal(retry.event_type, 'work_unit_recovery_retry');
  assert.equal(retry.stalled_recovery_cycles, 2);
  assert.equal(retry.result_ref, '.adaptive/runs/orch/wu/result');
  assert.equal(concurrency.concurrency_mode, 'AUTO');
  assert.equal(concurrency.effective_concurrency_limit, 5);
  assert.equal(stalled.event_type, 'worker_soft_stall_observed');
  assert.equal(stalled.elapsed_seconds, 92.5);
});


test('projects governed takeover state without terminalizing run or exposing prompts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'control-room-takeover-'));
  const store = new EventStore(join(dir, 'events.jsonl'));
  for (const entry of [
    { event_id: 'start', event_type: 'ORCHESTRATION_STARTED',
      orchestration_id: 'orch', status: 'RUNNING' },
    { event_id: 'worker', event_type: 'WORKER_STARTED', orchestration_id: 'orch',
      work_unit_id: 'wu', execution_id: 'exec-old', status: 'RUNNING' },
    { event_id: 'takeover-requested', event_type: 'GOVERNED_TAKEOVER_REQUESTED',
      orchestration_id: 'orch', work_unit_id: 'wu', mode: 'direct',
      actor: 'operator', prompt: 'secret', token: 'secret' },
    { event_id: 'takeover-applied', event_type: 'GOVERNED_TAKEOVER_APPLIED',
      orchestration_id: 'orch', work_unit_id: 'wu', mode: 'direct',
      actor: 'operator', status: 'REVISION_REQUIRED' },
    { event_id: 'new-executor', event_type: 'WORKER_DISPATCHED',
      orchestration_id: 'orch', work_unit_id: 'wu', execution_id: 'exec-owner',
      status: 'DISPATCHED' },
    { event_id: 'takeover-completed', event_type: 'GOVERNED_TAKEOVER_COMPLETED',
      orchestration_id: 'orch', work_unit_id: 'wu', mode: 'direct',
      actor: 'operator', status: 'COMPLETED' },
  ]) await store.append(projectEvent(entry));
  assert.equal(store.snapshot('orch').length, 1);
  const card = store.snapshot('orch')[0];
  assert.equal(card.takeover_state, 'COMPLETED');
  assert.equal(card.takeover_mode, 'direct');
  assert.equal(card.takeover_actor, 'operator');
  assert.equal(card.prompt, undefined);
  assert.equal(card.token, undefined);
  assert.equal(store.operationalSessions().length, 1);
});
