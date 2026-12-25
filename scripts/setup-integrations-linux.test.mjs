import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { parseJobSearchMcpLaunch } from '../server/src/services/job-search-mcp-launch.mjs';
import { assertSha256, buildLinuxLaunchContract, isSupportedPython } from './setup-integrations-linux.mjs';

test('the generated launch contract is accepted by the server and keeps portals locked', () => {
  const launch = parseJobSearchMcpLaunch(buildLinuxLaunchContract('/repo'));
  assert.equal(launch.runtimeTarget, 'linux');
  assert.equal(launch.env.ALLOW_EXTERNAL_PORTALS, '0');
  assert.equal(launch.env.JOB_MCP_STATE_DIR, '/repo/.local-data/mcp-state');
});

test('only Python 3.12 and newer is supported', () => {
  for (const version of ['3.12', '3.14']) assert.equal(isSupportedPython(version), true);
  for (const version of ['', '2.7', '3.9', '3.11']) assert.equal(isSupportedPython(version), false);
});

test('a manipulated download is refused', () => {
  const expected = createHash('sha256').update('original').digest('hex');
  assert.doesNotThrow(() => assertSha256('original', expected));
  assert.throws(() => assertSha256('manipuliert', expected), /Prüfsumme/);
});
