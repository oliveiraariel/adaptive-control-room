import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export class EventStore {
  constructor(path) {
    this.path = path;
    this.events = [];
    this.ids = new Set();
    this.current = new Map();

    // Operational sessions model one continuous "factory powered on" period.
    // Recovery, replanning, worker retries and controller replacement all stay
    // inside the same session. Only an explicit durable stop closes it.
    this.sessionSequence = new Map();
    this.openSessionByOrchestration = new Map();
    this.sessions = new Map();
    this.sessionCards = new Map();
    this.sessionExecutions = new Map();
  }

  async load() {
    try {
      const lines = (await readFile(this.path, 'utf8')).split('\n').filter(Boolean);
      for (const line of lines) {
        try {
          const event = JSON.parse(line);
          if (this.ids.has(event.event_id)) continue;
          this.ids.add(event.event_id);
          const normalized = this.#assignOperationalSession(event);
          this.events.push(normalized);
          this.#apply(normalized);
        } catch {
          // Historical malformed lines remain fail-closed.
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  snapshot(orchestrationId) {
    return [...this.current.values()].filter(
      card => !orchestrationId || card.orchestration_id === orchestrationId
    );
  }

  checkpointAdministrations(orchestrationId) {
    return this.events
      .filter(event => !orchestrationId || event.orchestration_id === orchestrationId)
      .filter(event => [
        'checkpoint_reconciliation_detected',
        'checkpoint_reconciliation_classified',
        'checkpoint_reconciliation_persisted',
      ].includes(event.event_type))
      .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
  }

  operationalSessionSnapshot(sessionId) {
    return [...this.sessionCards.values()].filter(
      card => !sessionId || card.operational_session_id === sessionId
    );
  }

  operationalSessionExecutions(sessionId) {
    return [...this.sessionExecutions.values()].filter(
      execution => !sessionId || execution.operational_session_id === sessionId
    );
  }

  operationalSessions() {
    const rows = [...this.sessions.values()].map(session => {
      const cards = this.operationalSessionSnapshot(session.operational_session_id);
      const executions = this.operationalSessionExecutions(session.operational_session_id);
      const liveness = deriveOperationalSessionLiveness(session);
      const final = deriveFinalStatus(session.status, cards, liveness);
      const counts = countWorkUnitStates(cards);
      return {
        ...session,
        liveness,
        final_status: session.state === 'CLOSED' ? final.status : (
          liveness === RUN_LIVENESS.STALE ? FINAL_STATUSES.STALE : FINAL_STATUSES.IN_PROGRESS
        ),
        final_status_source: session.state === 'CLOSED' ? final.source : 'operational-session',
        work_unit_count: cards.length,
        inherited_work_unit_count: cards.filter(
          card => card.inherited_from_previous_session === true
        ).length,
        execution_count: executions.length,
        active_work_unit_count: counts.running,
        completed_work_unit_count: counts.completed,
        review_work_unit_count: counts.review,
        ready_work_unit_count: counts.ready,
        waiting_work_unit_count: counts.waiting,
      };
    });

    // Genuine live controllers lead. A stale/unknown ACTIVE session must not
    // hide a newer COMPLETED/PARTIAL/PAUSED session from historical discovery.
    return rows.sort((a, b) => {
      const aLive = a.state === 'ACTIVE' && a.liveness === RUN_LIVENESS.LIVE;
      const bLive = b.state === 'ACTIVE' && b.liveness === RUN_LIVENESS.LIVE;
      if (aLive !== bLive) return aLive ? -1 : 1;
      const byTimestamp = (b.last_timestamp || '').localeCompare(a.last_timestamp || '');
      return byTimestamp || (b.sequence || 0) - (a.sequence || 0);
    });
  }

  orchestrations() {
    const runs = new Map();
    let eventOrder = 0;
    for (const event of this.events) {
      eventOrder += 1;
      const orchestrationId = orchestrationIdFor(event);
      if (!orchestrationId) continue;
      const run = runs.get(orchestrationId) || {
        orchestration_id: orchestrationId,
        first_timestamp: event.timestamp,
        last_timestamp: event.timestamp,
        status: 'UNKNOWN',
        status_updated_at: undefined,
        work_unit_count: 0,
        controller_state: undefined,
        last_heartbeat_at: undefined,
        heartbeat_sequence: undefined,
        heartbeat_terminal: false,
        supervisor_started_at: undefined,
        supervisor_mode: undefined,
        mode: undefined,
        kind: 'UNIT',
        _last_event_order: eventOrder,
      };
      if (event.timestamp && (!run.first_timestamp || event.timestamp < run.first_timestamp)) run.first_timestamp = event.timestamp;
      if (event.timestamp && (!run.last_timestamp || event.timestamp > run.last_timestamp)) run.last_timestamp = event.timestamp;
      run._last_event_order = eventOrder;
      applyOrchestrationMetadata(run, event);
      runs.set(orchestrationId, run);
    }

    for (const run of runs.values()) {
      const cards = this.snapshot(run.orchestration_id);
      run.work_unit_count = cards.length;
      run.liveness = deriveRunLiveness(run);
      const final = deriveFinalStatus(run.status, cards, run.liveness);
      run.final_status = final.status;
      run.final_status_source = final.source;
    }

    const ordered = [...runs.values()].sort((a, b) => {
      const byTimestamp = (b.last_timestamp || '').localeCompare(a.last_timestamp || '');
      return byTimestamp || b._last_event_order - a._last_event_order;
    });
    for (const run of ordered) delete run._last_event_order;
    return ordered;
  }

  agents(orchestrationId) {
    const agents = new Map();
    for (const card of this.snapshot(orchestrationId)) {
      const agentId = card.agent || card.role || `agent:${card.work_unit_id}`;
      const key = `${card.orchestration_id}:${agentId}`;
      const agent = agents.get(key) || {
        orchestration_id: card.orchestration_id,
        agent_id: agentId,
        name: agentId,
        work_units: [],
      };
      agent.work_units.push(card);
      agents.set(key, agent);
    }
    return [...agents.values()].map(agent => ({
      ...agent,
      work_unit_count: agent.work_units.length,
    }));
  }

  #queue = Promise.resolve();

  append(event) {
    const write = this.#queue.then(() => this.#persist(event));
    this.#queue = write.catch(() => {});
    return write;
  }

  async #persist(event) {
    if (this.ids.has(event.event_id)) return false;
    await mkdir(dirname(this.path), { recursive: true });
    const normalized = this.#assignOperationalSession(event);
    await appendFile(this.path, `${JSON.stringify(normalized)}\n`, 'utf8');
    this.ids.add(normalized.event_id);
    this.events.push(normalized);
    this.#apply(normalized);

    // Preserve the existing server contract: callers broadcast the same object
    // they supplied to append(). Expose the derived session identity there too.
    Object.assign(event, normalized);
    return true;
  }

  #assignOperationalSession(event) {
    const orchestrationId = orchestrationIdFor(event);
    if (!orchestrationId) return event;

    let sessionId = event.operational_session_id;
    let session = sessionId ? this.sessions.get(sessionId) : undefined;

    if (!session) {
      sessionId = this.openSessionByOrchestration.get(orchestrationId);
      session = sessionId ? this.sessions.get(sessionId) : undefined;
    }

    if (!session) {
      const previousSessions = [...this.sessions.values()]
        .filter(item => item.orchestration_id === orchestrationId)
        .sort((a, b) => b.sequence - a.sequence);
      const latestPrevious = previousSessions[0];

      if (!latestPrevious || isOperationalSessionStartEvidence(event)) {
        session = this.#openOperationalSession(orchestrationId, event);
      } else {
        // Late result/cleanup telemetry after an explicit stop belongs to the
        // session that just ended. It must not look like the factory powered on
        // again unless there is actual start/resume/supervisor/worker evidence.
        session = latestPrevious;
      }
      sessionId = session.operational_session_id;
    }

    const normalized = {
      ...event,
      orchestration_id: orchestrationId,
      operational_session_id: sessionId,
    };

    this.#applySessionMetadata(session, normalized);
    if (
      isOperationalSessionCloseEvent(normalized)
      && (
        session.state !== 'CLOSED'
        || isLaterOrSame(normalized.timestamp, session.status_updated_at)
      )
    ) {
      session.state = 'CLOSED';
      session.ended_at = normalized.timestamp || session.last_timestamp;
      session.close_reason = operationalSessionCloseReason(normalized);
      this.openSessionByOrchestration.delete(orchestrationId);
    }

    return normalized;
  }

  #openOperationalSession(orchestrationId, event) {
    const sequence = (this.sessionSequence.get(orchestrationId) || 0) + 1;
    this.sessionSequence.set(orchestrationId, sequence);
    const sessionId = `${orchestrationId}:run-session:${sequence}`;
    const session = {
      operational_session_id: sessionId,
      orchestration_id: orchestrationId,
      sequence,
      state: 'ACTIVE',
      started_at: event.timestamp,
      last_timestamp: event.timestamp,
      ended_at: undefined,
      close_reason: undefined,
      status: 'RUNNING',
      status_updated_at: event.timestamp,
      controller_state: undefined,
      last_heartbeat_at: undefined,
      heartbeat_sequence: undefined,
      supervisor_started_at: undefined,
      supervisor_mode: undefined,
      mode: event.mode,
      kind: event.mode === 'project' ? 'PROJECT' : 'UNIT',
    };
    this.sessions.set(sessionId, session);
    this.openSessionByOrchestration.set(orchestrationId, sessionId);

    // A new operational day resumes the same durable Work Graph. Carry the
    // latest logical Work Unit state forward as inherited session context,
    // while execution attempts remain scoped to the new RUN.
    if (sequence > 1) {
      for (const card of this.snapshot(orchestrationId)) {
        const inherited = {
          ...card,
          operational_session_id: sessionId,
          inherited_from_previous_session: true,
          origin_started_at: card.origin_started_at || card.started_at,
          started_at: event.timestamp,
          updated_at: event.timestamp,
        };
        this.sessionCards.set(
          `${sessionId}:${card.work_unit_id}`,
          inherited
        );
      }
    }

    return session;
  }

  #applySessionMetadata(session, event) {
    if (event.event_type === 'orchestration_started' && event.engineering_phase) {
      if (event.project_id) session.project_id = event.project_id;
      session.engineering_phase = event.engineering_phase;
      session.interview_total = event.interview_total;
      session.interview_resolved = event.interview_resolved;
    }

    if (event.timestamp && (!session.started_at || event.timestamp < session.started_at)) session.started_at = event.timestamp;
    if (event.timestamp && (!session.last_timestamp || event.timestamp > session.last_timestamp)) session.last_timestamp = event.timestamp;

    if (event.event_type === 'orchestration_admitted') {
      session.mode = event.mode || session.mode || 'project';
      session.kind = 'PROJECT';
      session.status = 'RUNNING';
      session.status_updated_at = event.timestamp || session.status_updated_at;
    }

    if (event.event_type === 'orchestration_started') {
      session.status = 'RUNNING';
      session.status_updated_at = event.timestamp || session.status_updated_at;
      session.mode = event.mode || session.mode;
      if (session.mode === 'project') session.kind = 'PROJECT';
    }

    if (event.event_type === 'orchestration_heartbeat') {
      const heartbeatAt = event.last_heartbeat_at ?? event.timestamp;
      if (isLaterHeartbeat(heartbeatAt, session.last_heartbeat_at)) {
        session.controller_state = event.controller_state || session.controller_state;
        session.last_heartbeat_at = heartbeatAt;
        session.heartbeat_sequence = event.heartbeat_sequence ?? session.heartbeat_sequence;
      }
    }

    if (event.event_type === 'orchestration_supervisor_started') {
      session.supervisor_started_at = event.timestamp || session.supervisor_started_at;
      session.supervisor_mode = event.mode || session.supervisor_mode;
      session.kind = 'PROJECT';
    }

    if (event.event_type === 'orchestration_paused' && isLaterOrSame(event.timestamp, session.status_updated_at)) {
      session.status = 'PAUSED';
      session.status_updated_at = event.timestamp || session.status_updated_at;
    }

    if (
      event.event_type === 'orchestration_terminalized'
      && isOperationalSessionCloseEvent(event)
      && isLaterOrSame(event.timestamp, session.status_updated_at)
    ) {
      session.status = event.status || 'BLOCKED';
      session.status_updated_at = event.timestamp || session.status_updated_at;
    }

    if (event.event_type === 'orchestration_completed' && isLaterOrSame(event.timestamp, session.status_updated_at)) {
      if (isOperationalSessionCloseEvent(event)) {
        session.status = event.status || 'COMPLETED';
        session.status_updated_at = event.timestamp || session.status_updated_at;
      } else if (event.status) {
        // RETURNED / REVISION_REQUIRED / RECOVERY_REQUIRED are internal
        // operating states, not "factory power off".
        session.status = 'RUNNING';
      }
    }
  }

  #apply(event) {
    const orchestrationId = orchestrationIdFor(event);
    if (!orchestrationId) return;

    if (event.work_unit_id) {
      const key = `${orchestrationId}:${event.work_unit_id}`;
      const previous = this.current.get(key) || {};
      this.current.set(key, mergeCard(previous, event, orchestrationId));

      const sessionKey = `${event.operational_session_id}:${event.work_unit_id}`;
      const previousSessionCard = this.sessionCards.get(sessionKey) || {};
      this.sessionCards.set(
        sessionKey,
        mergeCard(previousSessionCard, event, orchestrationId)
      );
    }

    if (event.execution_id && event.operational_session_id) {
      const executionKey = `${event.operational_session_id}:${event.execution_id}`;
      const previousExecution = this.sessionExecutions.get(executionKey) || {};
      this.sessionExecutions.set(executionKey, {
        ...previousExecution,
        ...event,
        orchestration_id: orchestrationId,
        operational_session_id: event.operational_session_id,
        execution_id: event.execution_id,
        work_unit_id: event.work_unit_id || previousExecution.work_unit_id,
        started_at: previousExecution.started_at || event.timestamp,
        updated_at: event.timestamp || previousExecution.updated_at,
        usage: {
          ...(previousExecution.usage || {}),
          ...(event.usage || {}),
        },
      });
    }
  }
}

export const LEGACY_ID = 'legacy';

export const FINAL_STATUSES = Object.freeze({
  IN_PROGRESS: 'IN_PROGRESS',
  SUCCEEDED: 'SUCCEEDED',
  PARTIAL: 'PARTIAL',
  REVISION_REQUIRED: 'REVISION_REQUIRED',
  STALE: 'STALE',
  BLOCKED: 'BLOCKED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
  PAUSED: 'PAUSED',
  UNKNOWN: 'UNKNOWN',
});

export const RUN_LIVENESS = Object.freeze({
  LIVE: 'LIVE',
  STALE: 'STALE',
  TERMINAL: 'TERMINAL',
  UNKNOWN: 'UNKNOWN',
});

const DEFAULT_STALE_AFTER_MS = 45_000;
const LEGACY_WORK_EVENTS = new Set([
  'work_unit_created',
  'work_unit_ready',
  'worker_dispatched',
  'worker_started',
  'work_unit_status_changed',
  'worker_escalated',
  'evaluation_finalized',
]);
const TRUE_TERMINAL_STATUSES = new Set([
  'COMPLETED',
  'ACCEPTED',
  'PARTIAL',
  'BLOCKED',
  'FAILED',
  'CANCELLED',
]);
const ACTIVE_WORK_STATUSES = new Set(['RUNNING', 'DISPATCHED', 'EVALUATING']);
const REVIEW_WORK_STATUSES = new Set([
  'RETURNED',
  'REVISION_REQUIRED',
  'RECOVERY_REQUIRED',
  'ACCEPTED_WITH_CONDITIONS',
]);

const isLegacyWorkUnit = event => Boolean(event.work_unit_id)
  && !event.orchestration_id
  && LEGACY_WORK_EVENTS.has(event.event_type);

const orchestrationIdFor = event => event.orchestration_id
  || (isLegacyWorkUnit(event) ? LEGACY_ID : undefined);

const statusRank = status => ({
  WAITING: 1,
  READY: 2,
  DISPATCHED: 3,
  RUNNING: 4,
  EVALUATING: 5,
  COMPLETED: 6,
  ACCEPTED: 7,
  ACCEPTED_WITH_CONDITIONS: 7,
  RETURNED: 7,
  REVISION_REQUIRED: 7,
  RECOVERY_REQUIRED: 7,
  BLOCKED: 7,
  FAILED: 7,
  CANCELLED: 7,
  PARTIAL: 7,
}[status] || 0);

const isTerminal = status => [
  'COMPLETED',
  'ACCEPTED',
  'ACCEPTED_WITH_CONDITIONS',
  'RETURNED',
  'REVISION_REQUIRED',
  'RECOVERY_REQUIRED',
  'BLOCKED',
  'FAILED',
  'CANCELLED',
  'PARTIAL',
].includes(status);

const isLaterOrSame = (incoming, current) => !current || !incoming || incoming >= current;

const heartbeatMillis = value => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1_000_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
};

const isLaterHeartbeat = (incoming, current) => {
  const incomingMs = heartbeatMillis(incoming);
  const currentMs = heartbeatMillis(current);
  if (incomingMs === undefined) return current === undefined;
  return currentMs === undefined || incomingMs >= currentMs;
};

function applyOrchestrationMetadata(run, event) {
  if (event.event_type === 'orchestration_admitted') {
    run.mode = event.mode || run.mode || 'project';
    run.kind = 'PROJECT';
    if (!isTerminal(run.status)) {
      run.status = 'RUNNING';
      run.status_updated_at = event.timestamp || run.status_updated_at;
    }
  }

  if (event.event_type === 'orchestration_started' && !isTerminal(run.status)) {
    run.status = 'RUNNING';
    run.status_updated_at = event.timestamp || run.status_updated_at;
    run.mode = event.mode || run.mode;
    if (run.mode === 'project') run.kind = 'PROJECT';
  }

  if (event.event_type === 'orchestration_heartbeat') {
    const heartbeatAt = event.last_heartbeat_at ?? event.timestamp;
    if (isLaterHeartbeat(heartbeatAt, run.last_heartbeat_at)) {
      run.controller_state = event.controller_state || run.controller_state;
      run.last_heartbeat_at = heartbeatAt;
      run.heartbeat_sequence = event.heartbeat_sequence ?? run.heartbeat_sequence;
      run.heartbeat_terminal = event.terminal === true || run.controller_state === 'TERMINAL';
    }
  }

  if (event.event_type === 'orchestration_supervisor_started') {
    run.supervisor_started_at = event.timestamp || run.supervisor_started_at;
    run.supervisor_mode = event.mode || run.supervisor_mode;
    run.kind = 'PROJECT';
  }

  if (event.event_type === 'orchestration_paused' && isLaterOrSame(event.timestamp, run.status_updated_at)) {
    run.status = 'PAUSED';
    run.status_updated_at = event.timestamp || run.status_updated_at;
  }

  if (event.event_type === 'orchestration_terminalized' && isLaterOrSame(event.timestamp, run.status_updated_at)) {
    run.status = event.status || 'BLOCKED';
    run.status_updated_at = event.timestamp || run.status_updated_at;
  }

  if (event.event_type === 'orchestration_completed' && isLaterOrSame(event.timestamp, run.status_updated_at)) {
    run.status = event.status || 'COMPLETED';
    run.status_updated_at = event.timestamp || run.status_updated_at;
  }
}

function mergeCard(previous, event, orchestrationId) {
  const incomingCost = event.cost?.status === 'unknown' ? { status: 'unknown' } : event.cost;
  const newExecution = Boolean(
    previous.execution_id
    && event.execution_id
    && previous.execution_id !== event.execution_id
  ) || (
    Number.isInteger(previous.attempt)
    && Number.isInteger(event.attempt)
    && event.attempt > previous.attempt
  );

  const next = {
    ...previous,
    ...event,
    orchestration_id: orchestrationId,
    operational_session_id: event.operational_session_id || previous.operational_session_id,
    started_at: previous.started_at || event.timestamp,
    updated_at: event.timestamp || previous.updated_at,
    usage: {
      ...(previous.usage || {}),
      ...(event.usage || {}),
    },
    cost: incomingCost
      ? {
          ...(incomingCost.status === 'unknown' ? {} : (previous.cost || {})),
          ...incomingCost,
        }
      : previous.cost,
  };

  if (event.event_type?.startsWith('governed_takeover_')) {
    next.takeover_state = ({
      governed_takeover_requested: 'REQUESTED',
      governed_takeover_applied: 'APPLIED',
      governed_takeover_completed: 'COMPLETED',
    })[event.event_type];
    next.takeover_mode = event.mode || previous.takeover_mode;
    next.takeover_actor = event.actor || previous.takeover_actor;
  }

  if (!next.cost || !Object.keys(next.cost).length) delete next.cost;

  if (
    !newExecution
    && previous.status
    && event.status
    && statusRank(event.status) < statusRank(previous.status)
  ) {
    next.status = previous.status;
  }

  if (newExecution) {
    next.execution_started_at = event.timestamp;
  }

  next.skills = [...new Set([
    ...(previous.skills || []),
    ...(event.skills || []),
  ])];

  return next;
}

export function isOperationalSessionStartEvidence(event) {
  if (!event) return false;
  if ([
    'orchestration_admitted',
    'orchestration_started',
    'orchestration_supervisor_started',
    'worker_dispatched',
    'worker_started',
  ].includes(event.event_type)) return true;
  return event.event_type === 'orchestration_heartbeat'
    && event.controller_state === 'ACTIVE'
    && event.terminal !== true;
}

export function isOperationalSessionCloseEvent(event) {
  if (!event) return false;
  if (event.event_type === 'orchestration_paused') return true;
  if (event.event_type === 'orchestration_terminalized') {
    return event.terminal === true || TRUE_TERMINAL_STATUSES.has(event.status);
  }
  if (event.event_type === 'orchestration_completed') {
    return event.terminal === true || TRUE_TERMINAL_STATUSES.has(event.status);
  }
  return false;
}

function operationalSessionCloseReason(event) {
  if (event.event_type === 'orchestration_paused') return 'PAUSED';
  if (event.event_type === 'orchestration_terminalized') return event.status || 'TERMINALIZED';
  if (event.event_type === 'orchestration_completed') return event.status || 'COMPLETED';
  return 'CLOSED';
}

function countWorkUnitStates(cards) {
  return cards.reduce((acc, card) => {
    if (ACTIVE_WORK_STATUSES.has(card.status)) acc.running += 1;
    else if (card.status === 'READY') acc.ready += 1;
    else if (card.status === 'WAITING') acc.waiting += 1;
    else if (
      ['COMPLETED', 'ACCEPTED'].includes(card.status)
      && (!card.verdict || card.verdict === 'ACCEPTED')
    ) acc.completed += 1;
    else if (REVIEW_WORK_STATUSES.has(card.status) || ['RETURNED', 'ACCEPTED_WITH_CONDITIONS'].includes(card.verdict)) acc.review += 1;
    return acc;
  }, { running: 0, ready: 0, waiting: 0, completed: 0, review: 0 });
}

export function deriveOperationalSessionLiveness(
  session,
  nowMs = Date.now(),
  staleAfterMs = DEFAULT_STALE_AFTER_MS
) {
  if (!session) return RUN_LIVENESS.UNKNOWN;
  if (session.state === 'CLOSED') return RUN_LIVENESS.TERMINAL;
  if (session.controller_state !== 'ACTIVE' || session.last_heartbeat_at == null) {
    return RUN_LIVENESS.UNKNOWN;
  }
  const heartbeatMs = heartbeatMillis(session.last_heartbeat_at);
  if (heartbeatMs === undefined) return RUN_LIVENESS.UNKNOWN;
  return nowMs - heartbeatMs <= staleAfterMs
    ? RUN_LIVENESS.LIVE
    : RUN_LIVENESS.STALE;
}

export function deriveRunLiveness(run, nowMs = Date.now(), staleAfterMs = DEFAULT_STALE_AFTER_MS) {
  if (isTerminal(run.status) || run.controller_state === 'TERMINAL' || run.heartbeat_terminal === true) {
    return RUN_LIVENESS.TERMINAL;
  }
  if (run.controller_state !== 'ACTIVE' || run.last_heartbeat_at == null) {
    return RUN_LIVENESS.UNKNOWN;
  }
  const heartbeatMs = heartbeatMillis(run.last_heartbeat_at);
  if (heartbeatMs === undefined) return RUN_LIVENESS.UNKNOWN;
  return nowMs - heartbeatMs <= staleAfterMs ? RUN_LIVENESS.LIVE : RUN_LIVENESS.STALE;
}

export function deriveFinalStatus(
  orchestrationStatus,
  cards = [],
  liveness = RUN_LIVENESS.UNKNOWN
) {
  if (['COMPLETED', 'ACCEPTED'].includes(orchestrationStatus)) {
    return { status: FINAL_STATUSES.SUCCEEDED, source: 'orchestration' };
  }
  if (orchestrationStatus === 'PARTIAL') {
    return { status: FINAL_STATUSES.PARTIAL, source: 'orchestration' };
  }
  if ([
    'ACCEPTED_WITH_CONDITIONS',
    'RETURNED',
    'REVISION_REQUIRED',
    'RECOVERY_REQUIRED',
  ].includes(orchestrationStatus)) {
    return { status: FINAL_STATUSES.REVISION_REQUIRED, source: 'orchestration' };
  }
  if (orchestrationStatus === 'BLOCKED') {
    return { status: FINAL_STATUSES.BLOCKED, source: 'orchestration' };
  }
  if (orchestrationStatus === 'FAILED') {
    return { status: FINAL_STATUSES.FAILED, source: 'orchestration' };
  }
  if (orchestrationStatus === 'CANCELLED') {
    return { status: FINAL_STATUSES.CANCELLED, source: 'orchestration' };
  }
  if (orchestrationStatus === 'PAUSED') {
    return { status: FINAL_STATUSES.PAUSED, source: 'orchestration' };
  }
  if (liveness === RUN_LIVENESS.STALE) {
    return { status: FINAL_STATUSES.STALE, source: 'controller-heartbeat' };
  }
  if (liveness === RUN_LIVENESS.LIVE) {
    return { status: FINAL_STATUSES.IN_PROGRESS, source: 'controller-heartbeat' };
  }

  const statuses = cards.map(card => card.status).filter(Boolean);
  if (statuses.some(status => ['RUNNING', 'DISPATCHED', 'EVALUATING', 'READY', 'WAITING'].includes(status))) {
    return { status: FINAL_STATUSES.IN_PROGRESS, source: 'work-units' };
  }
  if (statuses.some(status => REVIEW_WORK_STATUSES.has(status))) {
    return { status: FINAL_STATUSES.REVISION_REQUIRED, source: 'work-units' };
  }
  if (statuses.some(status => status === 'BLOCKED')) {
    return { status: FINAL_STATUSES.BLOCKED, source: 'work-units' };
  }
  if (statuses.some(status => status === 'FAILED')) {
    return { status: FINAL_STATUSES.FAILED, source: 'work-units' };
  }
  if (statuses.some(status => status === 'CANCELLED')) {
    return { status: FINAL_STATUSES.CANCELLED, source: 'work-units' };
  }
  if (
    statuses.length > 0
    && statuses.every(status => ['COMPLETED', 'ACCEPTED'].includes(status))
  ) {
    return { status: FINAL_STATUSES.SUCCEEDED, source: 'work-units' };
  }
  if (orchestrationStatus === 'RUNNING') {
    return { status: FINAL_STATUSES.IN_PROGRESS, source: 'orchestration' };
  }
  return { status: FINAL_STATUSES.UNKNOWN, source: 'insufficient-evidence' };
}
