import test from 'node:test';
import assert from 'node:assert/strict';

import { chooseRunSelection, isLatestSelection } from '../public/run-selection.js';

const runs = [
  { orchestration_id: 'newest' },
  { orchestration_id: 'older' },
  { orchestration_id: 'oldest' },
];

test('live view follows a genuinely new orchestration when automatic following is enabled', () => {
  assert.equal(chooseRunSelection(runs, 'older', true, 'newest'), 'newest');
});

test('automatic following does not replace the selected run when sorting changes', () => {
  const reordered = [runs[1], runs[0], runs[2]];
  assert.equal(chooseRunSelection(reordered, 'newest', true), 'newest');
});

test('SGFP 14-Work-Unit view does not disappear into an old revision session', () => {
  const sgfp = {
    operational_session_id: 'sgfp:run-session:1',
    state: 'CLOSED',
    status: 'COMPLETED',
    work_unit_count: 14,
    last_timestamp: '2026-10-14T21:41:33Z',
  };
  const oldRevision = {
    operational_session_id: 'old:run-session:1',
    state: 'ACTIVE',
    status: 'RUNNING',
    controller_state: 'ACTIVE',
    last_heartbeat_at: '2026-10-14T19:39:44Z',
    work_unit_count: 1,
    review_work_unit_count: 1,
    last_timestamp: '2026-10-14T19:39:44Z',
  };

  assert.equal(
    chooseRunSelection([oldRevision, sgfp], sgfp.operational_session_id, true),
    sgfp.operational_session_id,
  );
});

test('terminalized selected run remains selected while it still exists', () => {
  const terminal = [{ orchestration_id: 'older', state: 'CLOSED' }, runs[0]];
  assert.equal(chooseRunSelection(terminal, 'newest', true), 'newest');
});

test('explicit historical selection remains pinned while browsing history', () => {
  assert.equal(chooseRunSelection(runs, 'older', false), 'older');
  assert.equal(isLatestSelection(runs, 'older'), false);
});

test('selecting current orchestration resumes automatic following', () => {
  assert.equal(isLatestSelection(runs, 'newest'), true);
  assert.equal(chooseRunSelection(runs, 'newest', true), 'newest');
});

test('missing selected orchestration safely falls back to the newest run', () => {
  assert.equal(chooseRunSelection(runs, 'missing', false), 'newest');
});

test('empty history has no selection', () => {
  assert.equal(chooseRunSelection([], 'older', true), undefined);
  assert.equal(isLatestSelection([], 'older'), false);
});
