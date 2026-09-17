import { homedir } from 'node:os';
import { join } from 'node:path';

const nonblank = value => typeof value === 'string' && value.trim() ? value.trim() : undefined;

export function stateHome(env = process.env, home = homedir()) {
  return nonblank(env.XDG_STATE_HOME) || join(home, '.local', 'state');
}

export function controlRoomStorePath(env = process.env, home = homedir()) {
  return nonblank(env.CONTROL_ROOM_EVENTS) || join(stateHome(env, home), 'adaptive-control-room', 'events.jsonl');
}

export function adaptiveObservabilityPath(env = process.env, home = homedir()) {
  return nonblank(env.ADAPTIVE_OBSERVABILITY_LOG) || join(stateHome(env, home), 'adaptive-ai-orchestrator', 'observability.jsonl');
}
