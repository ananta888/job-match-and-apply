import { readdir, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../config/defaults.js';
import type { AppConfig } from '../domain/models.js';
import { parseJobSearchMcpLaunch } from '../services/job-search-mcp-launch.mjs';
import { assertTrustedHostMcpLaunch, buildTrustedHostMcpEnvironment, inspectTrustedHostMcpRuntime, normalizeMcpJob, searchTerms, browserPortalTimeoutMs, searchPlaces } from './mcp-job-source.js';

const native: AppConfig['mcp'] = {
  mode: 'stdio', executionIsolation: 'trusted-host',
  command: 'C:\\workspace\\.venv\\Scripts\\job-search-mcp.exe', args: [],
  env: { ALLOW_EXTERNAL_PORTALS: '0', JOB_MCP_STATE_DIR: 'C:\\workspace\\mcp-state' }
};

describe('job-search MCP process boundary', () => {
  it('uses only portal ids in the default search profile that the upstream service knows', async () => {
    expect(defaultConfig.searchProfile.sourceIds).not.toContain('stepstone');
    const catalog = await readFile(new URL('../../../integrations/job-search-mcp/src/job_search_mcp/infrastructure/portal_config.py', import.meta.url), 'utf8');
    const profiles = new URL('../../../integrations/job-search-mcp/src/job_search_mcp/resources/profiles/portals/', import.meta.url);
    const known = (await Promise.all((await readdir(profiles)).map((name) => readFile(new URL(name, profiles), 'utf8')))).join('\n');
    for (const id of defaultConfig.searchProfile.sourceIds.filter((item) => item !== 'linkedin-profile')) {
      expect(catalog.includes(`"${id}"`) || known.includes(`portal_id: ${id}`), id).toBe(true);
    }
  });

  it('preserves the published nested source reference instead of inventing provenance', () => {
    const job = normalizeMcpJob({
      id: 'synthetic-1', titel: 'Synthetic Engineer', unternehmen: 'Example Invalid GmbH',
      url: 'https://example.invalid/jobs/offline-1', fetched_at: '2026-01-01T00:00:00Z',
      source_reference: {
        source_id: 'synthetic-feed', external_id: 'offline-1',
        url: 'https://example.invalid/jobs/offline-1', fetched_at: '2026-01-01T00:00:00Z'
      },
      normalization_warnings: []
    }, 0);
    expect(job).toMatchObject({
      id: 'synthetic-1', sourceId: 'synthetic-feed', company: 'Example Invalid GmbH',
      url: 'https://example.invalid/jobs/offline-1',
      sourceReferences: [{
        sourceId: 'synthetic-feed', externalId: 'offline-1',
        url: 'https://example.invalid/jobs/offline-1', fetchedAt: '2026-01-01T00:00:00Z'
      }]
    });
  });

  it('passes only host basics and explicit upstream settings, never unrelated server secrets', () => {
    const environment = buildTrustedHostMcpEnvironment(
      { ALLOW_EXTERNAL_PORTALS: '1', JOB_MCP_STATE_DIR: '/safe/state' },
      { PATH: '/usr/bin', TEMP: '/tmp', ROOT_APP_SECRET: 'must-not-cross-boundary' }
    );
    expect(environment).toEqual({ PATH: '/usr/bin', TEMP: '/tmp', ALLOW_EXTERNAL_PORTALS: '1', JOB_MCP_STATE_DIR: '/safe/state' });
    expect(environment).not.toHaveProperty('ROOT_APP_SECRET');
  });

  it('passes the graphical session for a visible login without inheriting provider secrets', () => {
    const display = { DISPLAY: ':1', WAYLAND_DISPLAY: 'wayland-0', XDG_RUNTIME_DIR: '/run/user/1000', XAUTHORITY: '/tmp/xauth' };
    expect(buildTrustedHostMcpEnvironment({}, { ...display, PROVIDER_KEY: 'secret' })).toEqual(display);
  });

  it('accepts direct native and direct WSL trusted-host launches', () => {
    expect(() => assertTrustedHostMcpLaunch(native)).not.toThrow();
    expect(() => assertTrustedHostMcpLaunch({
      ...native, command: 'C:\\Windows\\System32\\wsl.exe',
      args: ['-d', 'Ubuntu', '--', '/mnt/c/repo/.venv-wsl/bin/job-search-mcp'],
      env: {
        ALLOW_EXTERNAL_PORTALS: '0', JOB_MCP_STATE_DIR: '/mnt/c/state',
        WSLENV: 'ALLOW_EXTERNAL_PORTALS:JOB_MCP_STATE_DIR'
      }
    })).not.toThrow();
  });

  it.each(['bwrap', 'unshare', 'docker', 'podman', 'firejail'])('rejects the %s sandbox wrapper', (wrapper) => {
    expect(() => assertTrustedHostMcpLaunch({ ...native, command: `C:\\tools\\${wrapper}.exe` }))
      .toThrow('sandbox_wrapper_forbidden');
    expect(() => assertTrustedHostMcpLaunch({
      ...native, command: 'C:\\Windows\\System32\\wsl.exe',
      args: ['-d', 'Ubuntu', '--', wrapper, '/mnt/c/repo/.venv-wsl/bin/job-search-mcp']
    })).toThrow('sandbox_wrapper_forbidden');
  });

  it('rejects a shell-mediated or non-trusted launch contract', () => {
    expect(() => assertTrustedHostMcpLaunch({ ...native, command: 'C:\\Windows\\System32\\wsl.exe', args: ['-d', 'Ubuntu', '--', 'bash', '-lc', 'job-search-mcp'] }))
      .toThrow('wsl_launch_invalid');
    expect(() => assertTrustedHostMcpLaunch({ ...native, executionIsolation: 'sandbox' as never }))
      .toThrow('requires_trusted_host');
  });

  it('allows only the two MCP runtime variables plus the fixed WSL bridge declaration', () => {
    expect(() => assertTrustedHostMcpLaunch({
      ...native, env: { ...native.env, ROOT_APP_SECRET: 'must-not-cross' }
    })).toThrow('environment_key_forbidden');
    expect(() => assertTrustedHostMcpLaunch({
      ...native, runtimeTarget: 'wsl', distribution: 'Ubuntu', command: 'C:\\Windows\\System32\\wsl.exe',
      args: ['-d', 'Ubuntu', '--', '/mnt/c/repo/.venv-wsl/bin/job-search-mcp'],
      env: {
        ALLOW_EXTERNAL_PORTALS: '0', JOB_MCP_STATE_DIR: '/mnt/c/repo/.local-data/mcp-state',
        WSLENV: 'ALLOW_EXTERNAL_PORTALS:JOB_MCP_STATE_DIR:ROOT_APP_SECRET'
      }
    })).toThrow('wsl_environment_invalid');
  });

  it('binds runtimeTarget and distribution to the direct argv', () => {
    expect(() => assertTrustedHostMcpLaunch({ ...native, runtimeTarget: 'wsl' }))
      .toThrow('wsl_launch_invalid');
    expect(() => assertTrustedHostMcpLaunch({
      ...native, runtimeTarget: 'wsl', distribution: 'Debian', command: 'C:\\Windows\\System32\\wsl.exe',
      args: ['-d', 'Ubuntu', '--', '/mnt/c/repo/.venv-wsl/bin/job-search-mcp']
    })).toThrow('wsl_launch_invalid');
  });

  it('accepts only the canonical native executable below the integration venv', async () => {
    const projectRoot = 'C:\\repo';
    const expected = 'C:\\repo\\integrations\\job-search-mcp\\.venv\\Scripts\\job-search-mcp.exe';
    const settings = { ...native, runtimeTarget: 'windows' as const, command: expected };
    settings.env = { ...settings.env, JOB_MCP_STATE_DIR: 'C:\\repo\\.local-data\\mcp-state' };
    const ready = await inspectTrustedHostMcpRuntime(settings, projectRoot, {
      projectRoot, realpath: async (path) => path, access: async () => undefined
    });
    expect(ready).toMatchObject({ state: 'ready_to_connect', launchValidated: true, connected: false, runtimeTarget: 'windows' });

    const escaped = await inspectTrustedHostMcpRuntime(settings, projectRoot, {
      projectRoot,
      realpath: async (path) => path === expected ? 'C:\\outside\\job-search-mcp.exe' : path,
      access: async () => undefined
    });
    expect(escaped).toMatchObject({ state: 'invalid', launchValidated: false, connected: false });
    expect(escaped.note).toContain('outside_allowed_venv');
  });

  it('pins WSL.exe and rejects a WSL target whose realpath escapes the integration venv', async () => {
    const projectRoot = 'C:\\repo';
    const command = 'C:\\Windows\\System32\\wsl.exe';
    const target = '/mnt/c/repo/integrations/job-search-mcp/.venv-wsl/bin/job-search-mcp';
    const settings: AppConfig['mcp'] = {
      ...native, runtimeTarget: 'wsl', distribution: 'Ubuntu', command,
      args: ['-d', 'Ubuntu', '--', target],
      env: {
        ALLOW_EXTERNAL_PORTALS: '0', JOB_MCP_STATE_DIR: '/mnt/c/repo/.local-data/mcp-state',
        WSLENV: 'ALLOW_EXTERNAL_PORTALS:JOB_MCP_STATE_DIR'
      }
    };
    const runWsl = async (_command: string, _distribution: string, args: string[]): Promise<string> => {
      if (args[0] === 'wslpath') return '/mnt/c/repo/integrations/job-search-mcp';
      if (args[0] === 'readlink' && args.at(-1)?.endsWith('.venv-wsl')) return '/mnt/c/repo/integrations/job-search-mcp/.venv-wsl';
      if (args[0] === 'readlink' && args.at(-1)?.endsWith('mcp-state')) return '/mnt/c/repo/.local-data/mcp-state';
      if (args[0] === 'readlink') return target;
      return '';
    };
    const ready = await inspectTrustedHostMcpRuntime(settings, projectRoot, {
      projectRoot, allowedWslCommand: command, realpath: async (path) => path,
      access: async () => undefined, runWsl
    });
    expect(ready).toMatchObject({ state: 'ready_to_connect', runtimeTarget: 'wsl', distribution: 'Ubuntu' });

    const escaped = await inspectTrustedHostMcpRuntime(settings, projectRoot, {
      projectRoot, allowedWslCommand: command, realpath: async (path) => path,
      access: async () => undefined,
      runWsl: async (wsl, distribution, args) => args[0] === 'readlink' && args.at(-1) === target
        ? '/tmp/job-search-mcp' : runWsl(wsl, distribution, args)
    });
    expect(escaped.state).toBe('invalid');
    expect(escaped.note).toContain('outside_allowed_venv');
  });

  it('binds mutable MCP state to the ignored Root runtime instead of an arbitrary host path', async () => {
    const projectRoot = 'C:\\repo';
    const settings: AppConfig['mcp'] = {
      ...native, runtimeTarget: 'wsl', distribution: 'Ubuntu', command: 'C:\\Windows\\System32\\wsl.exe',
      args: ['-d', 'Ubuntu', '--', '/mnt/c/repo/integrations/job-search-mcp/.venv-wsl/bin/job-search-mcp'],
      env: {
        ALLOW_EXTERNAL_PORTALS: '0', JOB_MCP_STATE_DIR: '/tmp/escaped-state',
        WSLENV: 'ALLOW_EXTERNAL_PORTALS:JOB_MCP_STATE_DIR'
      }
    };
    const status = await inspectTrustedHostMcpRuntime(settings, projectRoot, {
      projectRoot, allowedWslCommand: settings.command, realpath: async (path) => path,
      access: async () => undefined,
      runWsl: async (_command, _distribution, args) => args[0] === 'wslpath'
        ? '/mnt/c/repo/integrations/job-search-mcp' : String(args.at(-1) ?? '')
    });
    expect(status.state).toBe('invalid');
    expect(status.note).toContain('state_dir_outside_private_runtime');
  });

  describe('native Linux runtime', () => {
    const projectRoot = '/repo';
    const command = '/repo/integrations/job-search-mcp/.venv/bin/job-search-mcp';
    const linux: AppConfig['mcp'] = {
      mode: 'stdio', executionIsolation: 'trusted-host', runtimeTarget: 'linux', command, args: [],
      env: { ALLOW_EXTERNAL_PORTALS: '0', JOB_MCP_STATE_DIR: '/repo/.local-data/mcp-state' }
    };
    const inspect = (settings: AppConfig['mcp'], realpaths: Record<string, string> = {}) =>
      inspectTrustedHostMcpRuntime(settings, projectRoot, {
        projectRoot, platform: 'linux', realpath: async (path) => realpaths[path] ?? path, access: async () => undefined
      });

    it('accepts the integration-owned executable', async () => {
      expect(await inspect(linux)).toMatchObject({ state: 'ready_to_connect', runtimeTarget: 'linux', launchValidated: true });
    });

    it('accepts a project that is itself reached through a link', async () => {
      const moved = Object.fromEntries(['', '/integrations/job-search-mcp', '/integrations/job-search-mcp/.venv',
        '/integrations/job-search-mcp/.venv/bin/job-search-mcp', '/.local-data/mcp-state']
        .map((path) => [`/repo${path}`, `/data/repo${path}`]));
      expect(await inspect(linux, moved)).toMatchObject({ state: 'ready_to_connect' });
    });

    it.each([
      ['executable', command, 'outside_allowed_venv'],
      ['venv', '/repo/integrations/job-search-mcp/.venv', 'linux_venv_realpath_invalid'],
      ['state directory', '/repo/.local-data/mcp-state', 'state_dir_realpath_invalid']
    ])('rejects a %s linked to another place', async (_name, path, code) => {
      const status = await inspect(linux, { [path]: '/outside/job-search-mcp' });
      expect(status.state).toBe('invalid');
      expect(status.note).toContain(code);
    });

    it('rejects a foreign state directory, arguments, wrappers and extra variables', async () => {
      expect((await inspect({ ...linux, env: { ...linux.env, JOB_MCP_STATE_DIR: '/home/other' } })).note).toContain('outside_private_runtime');
      expect(() => assertTrustedHostMcpLaunch({ ...linux, args: ['--extra'] })).toThrow('linux_launch_invalid');
      expect(() => assertTrustedHostMcpLaunch({ ...linux, command: '/bin/bash' })).toThrow('linux_launch_invalid');
      expect(() => assertTrustedHostMcpLaunch({ ...linux, command: '/usr/bin/bwrap' })).toThrow('sandbox_wrapper_forbidden');
      expect(() => parseJobSearchMcpLaunch({
        contractVersion: '1.0', executionIsolation: 'trusted-host', runtimeTarget: 'linux', distribution: 'Ubuntu',
        command, args: [], env: linux.env
      })).toThrow('linux_launch_invalid');
      expect(() => assertTrustedHostMcpLaunch({ ...linux, env: { ...linux.env, ROOT_APP_SECRET: 'x' } })).toThrow('environment_key_forbidden');
    });
  });
});


describe('search terms', () => {
  it('splits comma- or semicolon-separated terms and keeps a single term unchanged', () => {
    expect(searchTerms('IT, KI, Digitalisierung')).toEqual(['IT', 'KI', 'Digitalisierung']);
    expect(searchTerms('Software Engineer')).toEqual(['Software Engineer']);
    expect(searchTerms('KI; KI ; Data')).toEqual(['KI', 'Data']);
    expect(searchTerms('a,b,c,d,e,f,g')).toHaveLength(5);
  });
});

describe('browser portal timeout', () => {
  it('defaults to two minutes and accepts only a bounded override', () => {
    expect(browserPortalTimeoutMs({})).toBe(120_000);
    expect(browserPortalTimeoutMs({ JOB_MCP_BROWSER_TIMEOUT_MS: '90000' })).toBe(90_000);
    expect(browserPortalTimeoutMs({ JOB_MCP_BROWSER_TIMEOUT_MS: '1000' })).toBe(120_000);
  });
});

describe('search places', () => {
  it('searches every real place and treats Remote as a work model, not a location', () => {
    expect(searchPlaces(['München', 'Remote', 'Unterschleißheim'])).toEqual(['München', 'Unterschleißheim']);
    expect(searchPlaces(['Remote'])).toEqual([null]);
    expect(searchPlaces([])).toEqual([null]);
  });
});
