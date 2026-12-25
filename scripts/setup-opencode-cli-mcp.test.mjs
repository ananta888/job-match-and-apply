import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const script = resolve(import.meta.dirname, 'setup-opencode-cli-mcp.mjs');

test('setup writes loopback-only OpenCode CLI MCP config and preserves existing settings', () => {
  const root = mkdtempSync(join(tmpdir(), 'opencode-cli-mcp-'));
  try {
    const configDir = join(root, 'opencode');
    const configFile = join(configDir, 'opencode.json');
    mkdirSync(configDir, { recursive: true });
    writeFileSync(configFile, JSON.stringify({ theme: 'dark', mcp: { existing: { type: 'local', command: ['/bin/true'] } } }));

    const result = spawnSync(process.execPath, [script], {
      env: { ...process.env, XDG_CONFIG_HOME: root, HOME: root },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const written = JSON.parse(readFileSync(configFile, 'utf8'));
    assert.equal(written.theme, 'dark');
    assert.deepEqual(written.mcp.existing, { type: 'local', command: ['/bin/true'] });
    assert.equal(written.mcp['job-match'].type, 'local');
    assert.equal(written.mcp['job-match'].enabled, true);
    assert.equal(written.mcp['job-match'].environment.JOB_MATCH_API_BASE_URL, 'http://127.0.0.1:3000');
    assert.equal(written.mcp['job-match'].command[0], process.execPath);
    assert.ok(written.mcp['job-match'].command[1].endsWith('cli-job-mcp-bridge.mjs'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
