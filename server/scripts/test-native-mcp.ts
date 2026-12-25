import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { McpJobSourceAdapter } from '../src/adapters/mcp-job-source.js';
import { pythonExecutable } from '../src/services/python-executable.js';
import { runOfflineJobSearchMcpSmoke } from '../src/services/job-search-mcp-smoke.mjs';

const mode = process.argv[2];
assert.ok(mode === 'base' || mode === 'stepstone', 'Choose base or stepstone');
const target = process.platform === 'win32' ? 'windows' : process.platform;
const launch = JSON.parse(await readFile('../.local-data/job-search-mcp-launch.json', 'utf8'));
assert.equal(launch.runtimeTarget, target);
assert.equal(launch.env.ALLOW_EXTERNAL_PORTALS, '0');
const smoke = await runOfflineJobSearchMcpSmoke();
assert.equal(smoke.launch.runtimeTarget, target);
assert.equal(smoke.portalNetwork, 'disabled');

const python = join(dirname(smoke.launch.targetExecutableRealpath), process.platform === 'win32' ? 'python.exe' : 'python');
assert.equal(pythonExecutable({}), python);
const modules = execFileSync(python, ['-c',
  'import json, yaml; from importlib.util import find_spec; print(json.dumps([bool(find_spec(m)) for m in ("camoufox", "playwright")]))'
], { encoding: 'utf8' }).trim();
assert.deepEqual(JSON.parse(modules), mode === 'base' ? [false, false] : [true, true]);

const adapter = new McpJobSourceAdapter({ ...launch, mode: 'stdio' });
const statuses = await adapter.statuses();
for (const id of ['arbeitnow', 'remotive', 'arbeitsagentur']) {
  assert.equal(statuses.find(source => source.id === id)?.connected, true, id);
}
const stepstone = statuses.find(source => source.id === 'stepstone');
assert.equal(stepstone?.browserAvailable, mode === 'stepstone');
console.log(`${target} ${mode} passed with portal networking disabled.`);
