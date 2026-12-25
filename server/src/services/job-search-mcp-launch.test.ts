import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseJobSearchMcpLaunch, validateJobSearchMcpRuntime } from './job-search-mcp-launch.mjs';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

async function project(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'job-mcp-launch-'));
  roots.push(root);
  const bin = join(root, 'integrations', 'job-search-mcp', '.venv', 'bin');
  await mkdir(bin, { recursive: true });
  await mkdir(join(root, '.local-data', 'mcp-state'), { recursive: true });
  await writeFile(join(bin, 'job-search-mcp'), '#!/bin/sh\n');
  await chmod(join(bin, 'job-search-mcp'), 0o755);
  return root;
}

function launch(root: string, overrides: Record<string, unknown> = {}) {
  return {
    contractVersion: '1.0', executionIsolation: 'trusted-host', runtimeTarget: 'darwin',
    command: posix.join(root, 'integrations', 'job-search-mcp', '.venv', 'bin', 'job-search-mcp'), args: [],
    env: { ALLOW_EXTERNAL_PORTALS: '0', JOB_MCP_STATE_DIR: posix.join(root, '.local-data', 'mcp-state') },
    ...overrides,
  };
}

describe('native POSIX job-search-mcp launch (macOS/Linux)', () => {
  it.runIf(process.platform !== 'win32')('accepts the integration venv executable on the matching host', async () => {
    const root = await project();
    const result = await validateJobSearchMcpRuntime(launch(root), { projectRoot: root, platform: 'darwin' });
    expect(result).toMatchObject({ runtimeTarget: 'darwin', ready: true, args: [] });
  });

  it('refuses a macOS contract on a Linux host and vice versa', async () => {
    const root = '/project';
    await expect(validateJobSearchMcpRuntime(launch(root), { projectRoot: root, platform: 'linux' }))
      .rejects.toThrow('job_search_mcp_runtime_target_host_mismatch');
  });

  it('rejects wrappers, extra args, foreign env keys and a WSL bridge', () => {
    const root = '/p';
    expect(() => parseJobSearchMcpLaunch(launch(root, { command: '/usr/bin/docker' }))).toThrow();
    expect(() => parseJobSearchMcpLaunch(launch(root, { args: ['--x'] }))).toThrow('job_search_mcp_native_launch_invalid');
    expect(() => parseJobSearchMcpLaunch(launch(root, { distribution: 'Ubuntu' }))).toThrow('job_search_mcp_native_launch_invalid');
    expect(() => parseJobSearchMcpLaunch(launch(root, {
      env: { ALLOW_EXTERNAL_PORTALS: '0', JOB_MCP_STATE_DIR: '/p/.local-data/mcp-state', SECRET: 'x' },
    }))).toThrow('job_search_mcp_environment_key_forbidden');
    expect(() => parseJobSearchMcpLaunch(launch(root, {
      env: { ALLOW_EXTERNAL_PORTALS: '0', JOB_MCP_STATE_DIR: '/p/.local-data/mcp-state', WSLENV: 'x' },
    }))).toThrow('job_search_mcp_native_environment_invalid');
  });

  it.runIf(process.platform !== 'win32')('rejects an executable that resolves outside the integration venv', async () => {
    const root = await project();
    const outside = join(root, 'outside');
    await mkdir(outside);
    await writeFile(join(outside, 'job-search-mcp'), '#!/bin/sh\n');
    const link = join(root, 'integrations', 'job-search-mcp', '.venv', 'bin', 'job-search-mcp');
    await rm(link);
    await symlink(join(outside, 'job-search-mcp'), link);
    await expect(validateJobSearchMcpRuntime(launch(root), { projectRoot: root, platform: 'darwin' }))
      .rejects.toThrow('job_search_mcp_executable_outside_allowed_venv');
  });

  it.runIf(process.platform !== 'win32')('rejects a state directory outside the private runtime', async () => {
    const root = await project();
    await expect(validateJobSearchMcpRuntime(
      launch(root, { env: { ALLOW_EXTERNAL_PORTALS: '0', JOB_MCP_STATE_DIR: '/tmp' } }), { projectRoot: root, platform: 'darwin' },
    )).rejects.toThrow('job_search_mcp_state_dir_outside_private_runtime');
  });
});

describe('native POSIX launch path spelling', () => {
  it.runIf(process.platform !== 'win32')('accepts a contract written through a symlinked project path', async () => {
    const real = await project();
    const linkParent = await mkdtemp(join(tmpdir(), 'job-mcp-link-'));
    roots.push(linkParent);
    const linked = join(linkParent, 'job-match');
    await symlink(real, linked);
    // Contract spelled via the link, server resolves the project via the real path (and vice versa).
    await expect(validateJobSearchMcpRuntime(launch(linked), { projectRoot: real, platform: 'darwin' })).resolves.toMatchObject({ ready: true });
    await expect(validateJobSearchMcpRuntime(launch(real), { projectRoot: linked, platform: 'darwin' })).resolves.toMatchObject({ ready: true });
  });
});
