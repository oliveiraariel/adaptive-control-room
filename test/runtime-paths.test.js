import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adaptiveObservabilityPath,
  controlRoomStorePath,
  stateHome,
} from '../src/runtime-paths.js';

test('uses stable XDG-style state paths by default', () => {
  const env = {};
  const home = '/home/tester';
  assert.equal(stateHome(env, home), '/home/tester/.local/state');
  assert.equal(
    adaptiveObservabilityPath(env, home),
    '/home/tester/.local/state/adaptive-ai-orchestrator/observability.jsonl',
  );
  assert.equal(
    controlRoomStorePath(env, home),
    '/home/tester/.local/state/adaptive-control-room/events.jsonl',
  );
});

test('respects XDG_STATE_HOME for both persistent paths', () => {
  const env = { XDG_STATE_HOME: '/state' };
  assert.equal(adaptiveObservabilityPath(env, '/ignored'), '/state/adaptive-ai-orchestrator/observability.jsonl');
  assert.equal(controlRoomStorePath(env, '/ignored'), '/state/adaptive-control-room/events.jsonl');
});

test('explicit path overrides remain authoritative', () => {
  const env = {
    XDG_STATE_HOME: '/state',
    ADAPTIVE_OBSERVABILITY_LOG: '/tmp/adaptive.jsonl',
    CONTROL_ROOM_EVENTS: '/tmp/control-room.jsonl',
  };
  assert.equal(adaptiveObservabilityPath(env, '/ignored'), '/tmp/adaptive.jsonl');
  assert.equal(controlRoomStorePath(env, '/ignored'), '/tmp/control-room.jsonl');
});

test('blank overrides do not replace canonical paths', () => {
  const env = {
    XDG_STATE_HOME: '   ',
    ADAPTIVE_OBSERVABILITY_LOG: '',
    CONTROL_ROOM_EVENTS: ' ',
  };
  assert.equal(adaptiveObservabilityPath(env, '/home/tester'), '/home/tester/.local/state/adaptive-ai-orchestrator/observability.jsonl');
  assert.equal(controlRoomStorePath(env, '/home/tester'), '/home/tester/.local/state/adaptive-control-room/events.jsonl');
});
