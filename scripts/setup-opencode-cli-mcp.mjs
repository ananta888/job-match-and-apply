#!/usr/bin/env node
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Registers the narrow, read-only job-search MCP bridge in the *user-level*
 * OpenCode CLI configuration (XDG_CONFIG_HOME/opencode/opencode.json).
 *
 * Project-level `.opencode/opencode.json` is intentionally untouched: the
 * Agent Control Center blocks project-managed MCP declarations to keep the
 * trusted-host job-search-mcp from ever becoming an agent child process.
 */

const SERVER_NAME = 'job-match';
const BRIDGE = resolve(import.meta.dirname, '..', 'server', 'src', 'cli-job-mcp-bridge.mjs');
const BASE_URL = 'http://127.0.0.1:3000';

async function main() {
  const configRoot = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  const configDir = join(configRoot, 'opencode');
  const configPath = join(configDir, 'opencode.json');

  try {
    const stat = await lstat(configPath);
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('opencode_user_config_must_be_a_regular_file');
  } catch (error) {
    if ((error).code !== 'ENOENT') throw error;
  }

  let existing = {};
  try {
    existing = JSON.parse(await readFile(configPath, 'utf8'));
  } catch (error) {
    if ((error).code !== 'ENOENT') throw error;
  }
  if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
    throw new Error('opencode_user_config_invalid');
  }
  const mcp = existing.mcp && typeof existing.mcp === 'object' && !Array.isArray(existing.mcp) ? existing.mcp : {};
  const updated = {
    ...existing,
    $schema: existing.$schema ?? 'https://opencode.ai/config.json',
    mcp: {
      ...mcp,
      [SERVER_NAME]: {
        type: 'local',
        command: [process.execPath, BRIDGE],
        enabled: true,
        environment: { JOB_MATCH_API_BASE_URL: BASE_URL },
      },
    },
  };
  await mkdir(configDir, { recursive: true });
  await writeFile(configPath, `${JSON.stringify(updated, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  process.stdout.write(`OpenCode CLI MCP "${SERVER_NAME}" konfiguriert: ${configPath}\n`);
}

main().catch(() => {
  process.stderr.write('setup-opencode-cli-mcp: Konfiguration konnte nicht geschrieben werden.\n');
  process.exitCode = 1;
});
