import test from 'node:test';
import assert from 'node:assert/strict';

import { chooseRunSelection, isLatestSelection } from '../public/run-selection.js';

const runs = [
  { orchestration_id: 'newest' },
  { orchestration_id: 'older' },
  { orchestration_id: 'oldest' },
];

test('live view automatically follows a newly newest orchestration', () => {
  assert.equal(chooseRunSelection(runs, 'older', true), 'newest');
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
