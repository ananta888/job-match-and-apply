import { describe, expect, it } from 'vitest';
import { assertMacosSeatbeltRequest, macosSeatbeltArgs, macosSeatbeltProfile, planMacosSeatbelt, resolveMacosNativeClaude } from './macos-seatbelt.js';
import type { ExternalSandboxLaunchRequest } from './provider-sandbox.js';
const request: ExternalSandboxLaunchRequest = {
  provider: 'claude-cli',
  installation: { provider: 'claude-cli', runtimeTarget: 'darwin', executable: '/opt/claude', version: '2.1.355 (Claude Code)', support: 'supported' },
  providerExecutable: '/opt/claude', workspaceRoot: '/Users/sample/work',
  sandbox: 'read-only', network: 'disabled',
  providerArgs: ['--safe-mode','-p','--tools','Read','--permission-mode','acceptEdits','--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--no-session-persistence']
};
describe('macOS Seatbelt experimental boundary', () => {
  it('uses fixed argv without interpolating paths into a profile or shell', () => {
    const args = macosSeatbeltArgs('/Users/test/space " name', '/tmp/probe', '/opt/claude', ['/bin/cat', '/fixture']);
    expect(args).toContain('WORKSPACE=/Users/test/space " name');
    expect(args[args.indexOf('-p')+1]).toBe(macosSeatbeltProfile);
    expect(args.slice(-2)).toEqual(['/bin/cat','/fixture']);
    expect(macosSeatbeltProfile).toContain('deny file-write*');
    expect(macosSeatbeltProfile).toContain('(literal "/")');
    expect(macosSeatbeltProfile).not.toContain('(subpath "/")');
    expect(() => macosSeatbeltArgs('relative', '/tmp', '/opt/claude', [])).toThrow();
  });
  it('keeps strict application policy and rejects YOLO, arbitrary extra tools, credentials and write requests', () => {
    expect(() => assertMacosSeatbeltRequest(request)).not.toThrow();
    expect(() => assertMacosSeatbeltRequest({...request, providerArgs: [...request.providerArgs, '--dangerously-skip-permissions']})).toThrow();
    expect(() => assertMacosSeatbeltRequest({...request, providerArgs: request.providerArgs.map(a => a === 'Read' ? 'Bash' : a)})).toThrow();
    expect(() => assertMacosSeatbeltRequest({...request, sandbox: 'workspace-write'})).toThrow();
    expect(() => assertMacosSeatbeltRequest({...request, envDir: '/secret'})).toThrow();
  });
  it('does not trust an ordinary shell wrapper or activate on this non-Darwin test system', async () => {
    expect(await resolveMacosNativeClaude('seatbelt-claude')).toBeUndefined();
    expect(await resolveMacosNativeClaude('/does-not-exist/seatbelt-claude')).toBeUndefined();
    if (process.platform !== 'darwin') await expect(planMacosSeatbelt(request)).rejects.toThrow('macos_seatbelt_not_enabled');
  });
});
