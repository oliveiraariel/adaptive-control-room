import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {stateHome} from './runtime-paths.js';

// Fixed projection written by the operator's service. Never read product paths from HTTP.
export async function portfolio(home = stateHome()) {
  const file = join(home, 'adaptive-ai-orchestrator','projects','portfolio.json');
  try {
    const data = JSON.parse(await readFile(file, 'utf8'));
    if (data.schema !== 1 || !Array.isArray(data.projects) ||
        data.projects.some(p=> !/^[0-9a-f]{32}$/.test(p.id))) throw Error('schema');
    const age = Date.now() - Date.parse(data.generated);
    return {...data, stale: !Number.isFinite(age) || age > 180000 || age < -30000};
  } catch (e) {
    return {projects:[], stale:true, issue:e.code === 'ENOENT' ? 'missing' : 'invalid'};
  }
}
