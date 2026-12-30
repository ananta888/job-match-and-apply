import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, open, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { promisify } from 'node:util';
import type { ExternalSandboxLaunchPlan, ExternalSandboxLaunchRequest } from './provider-sandbox.js';
import { buildMinimalLocalChildEnvironment } from '../services/process-environment.js';

const exec = promisify(execFile);
const SEATBELT = '/usr/bin/sandbox-exec';
export const MACOS_SEATBELT_ID = 'macos-seatbelt-v1' as const;

/** Explicitly selected native executable only. Personal aliases, shell wrappers and
 * arbitrary commands are not trusted as operating-system isolation. */
export async function resolveMacosNativeClaude(candidate: string | undefined): Promise<string | undefined> {
  if (!candidate || !isAbsolute(candidate) || /[\0\r\n]/.test(candidate)) return;
  try {
    const path = await realpath(candidate);
    if (!/^(?:claude|\d+\.\d+\.\d+(?:-[a-zA-Z0-9._-]+)?)$/.test(basename(path))) return;
    await access(path, constants.X_OK);
    const info = await stat(path);
    if (!info.isFile() || (info.mode & 0o022) !== 0 || (typeof process.getuid === 'function' && info.uid !== process.getuid() && info.uid !== 0)) return;
    const fd = await open(path, 'r');
    try {
      const magic = Buffer.alloc(4);
      const { bytesRead } = await fd.read(magic, 0, 4, 0);
      if (bytesRead !== 4 || !['feedface','cefaedfe','feedfacf','cffaedfe','cafebabe','bebafeca','cafebabf','bfbafeca'].includes(magic.toString('hex'))) return;
    } finally { await fd.close(); }
    return path;
  } catch { return; }
}

/** Seatbelt is a best-effort native macOS boundary, not a Linux container.
 * Existing fixed Claude tool policy controls model-callable network. The OS
 * profile below enforces scoped reads and scratch-only writes; it is deliberately
 * NOT an outbound-domain firewall. Real Darwin probes are mandatory. */
export const macosSeatbeltProfile = `(version 1)
(allow default)
(deny file-read-data
  (require-not
    (require-any
      (subpath (param "WORKSPACE"))
      (subpath (param "SCRATCH"))
      (literal (param "PROVIDER"))
      (literal "/")
      (subpath "/System")
      (subpath "/usr/bin")
      (subpath "/usr/lib")
      (subpath "/usr/libexec")
      (subpath "/usr/share")
      (subpath "/bin")
      (subpath "/sbin")
      (subpath "/Library/Apple")
      (subpath "/private/etc")
      (subpath "/private/var/db/dyld")
      (subpath "/dev"))))
(deny file-read-data
  (subpath (param "WORKSPACE_GIT"))
  (subpath (param "WORKSPACE_ENV"))
  (subpath (param "WORKSPACE_PRIVATE")))
(deny file-write* (require-not (require-any (subpath (param "SCRATCH")) (literal "/dev/null"))))
`;

export function macosSeatbeltArgs(workspace: string, scratch: string, provider: string, command: readonly string[]): string[] {
  for (const value of [workspace, scratch, provider]) {
    if (!isAbsolute(value) || /[\0\r\n]/.test(value)) throw new Error('macos_seatbelt_path_invalid');
  }
  return [
    '-D', `WORKSPACE=${workspace}`, '-D', `SCRATCH=${scratch}`, '-D', `PROVIDER=${provider}`,
    '-D', `WORKSPACE_GIT=${join(workspace, '.git')}`,
    '-D', `WORKSPACE_ENV=${join(workspace, '.oc-env')}`,
    '-D', `WORKSPACE_PRIVATE=${join(workspace, '.local-data')}`,
    '-p', macosSeatbeltProfile, ...command
  ];
}

function contains(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('../') && rel !== '..' && !isAbsolute(rel));
}

/** Read-only application jobs, no shell/extra MCP/bypass permissions. */
export function assertMacosSeatbeltRequest(request: ExternalSandboxLaunchRequest): void {
  if (request.provider !== 'claude-cli' || request.installation.runtimeTarget !== 'darwin'
      || request.sandbox !== 'read-only' || request.network !== 'disabled' || request.envDir || request.recoverableStateRoot) {
    throw new Error('macos_seatbelt_request_not_supported');
  }
  const args = request.providerArgs;
  const toolIndex = args.indexOf('--tools');
  const modeIndex = args.indexOf('--permission-mode');
  const mcpIndex = args.indexOf('--mcp-config');
  if (args.some(a => /bypassPermissions|dangerously-skip-permissions|allow-dangerously-skip-permissions|[\0\r\n]/.test(a))
      || args.filter(a => a === '--tools').length !== 1 || !['Read', ''].includes(args[toolIndex + 1] ?? 'unexpected')
      || args.filter(a => a === '--permission-mode').length !== 1 || args[modeIndex + 1] !== 'acceptEdits'
      || args.filter(a => a === '--mcp-config').length !== 1 || args[mcpIndex + 1] !== '{"mcpServers":{}}'
      || !args.includes('--safe-mode') || !args.includes('--strict-mcp-config') || !args.includes('--no-session-persistence')) {
    throw new Error('macos_seatbelt_provider_policy_invalid');
  }
}

export async function probeMacosSeatbelt(base: string, provider: string): Promise<void> {
  const workspace = join(base, 'probe-workspace');
  const scratch = join(base, 'probe-scratch');
  const outside = join(base, 'probe-outside');
  await Promise.all([mkdir(workspace), mkdir(scratch), mkdir(outside)]);
  const inside = join(workspace, 'known.txt');
  const foreign = join(outside, 'known.txt');
  await Promise.all([writeFile(inside, 'portable-probe'), writeFile(foreign, 'outside-probe')]);
  const outsideLink = join(workspace, 'foreign-link');
  await symlink(foreign, outsideLink);
  const run = (command: string[]) => exec(SEATBELT, macosSeatbeltArgs(workspace, scratch, provider, command), {
    timeout: 5000, maxBuffer: 64 * 1024, env: { ...buildMinimalLocalChildEnvironment(), LC_ALL: 'C' }
  });
  let result: Awaited<ReturnType<typeof run>>;
  try { result = await run(['/bin/cat', inside]); } catch (error) {
    const e = error as { code?: unknown; signal?: string; killed?: boolean; stderr?: string };
    const detail = String(e.stderr ?? '').replaceAll(base, '<probe>').slice(0, 400);
    throw new Error('macos_seatbelt_positive_read_failed: code=' + String(e.code) + '; signal=' + String(e.signal) + '; killed=' + String(e.killed) + '; stderr=' + detail);
  }
  if (result.stdout !== 'portable-probe') throw new Error('macos_seatbelt_read_probe_failed');
  await run(['/usr/bin/touch', join(scratch, 'allowed')]);
  const denied = async (command: string[]) => {
    try { await run(command); } catch (error) {
      const failure = error as { code?: unknown; killed?: boolean; stderr?: string };
      if (typeof failure.code === 'number' && failure.code !== 0 && !failure.killed
          && /Operation not permitted|Permission denied/i.test(failure.stderr ?? '')) return;
      throw new Error('macos_seatbelt_negative_probe_indeterminate');
    }
    throw new Error('macos_seatbelt_negative_probe_failed');
  };
  await denied(['/bin/cat', foreign]);
  await denied(['/bin/cat', outsideLink]);
  await denied(['/usr/bin/touch', join(outside, 'denied')]);
  await denied(['/usr/bin/touch', join(workspace, 'denied')]);
  await access(join(scratch, 'allowed'));
  for (const path of [join(outside, 'denied'), join(workspace, 'denied')]) {
    try { await access(path); } catch { continue; }
    throw new Error('macos_seatbelt_write_probe_failed');
  }
}

/** Only an explicit opt-in to a verified native binary reaches this path.
 * Untested Darwin runs do not silently fall back to a plain Claude process. */
export async function planMacosSeatbelt(request: ExternalSandboxLaunchRequest): Promise<ExternalSandboxLaunchPlan> {
  if (process.platform !== 'darwin' || process.env.JMA_MACOS_SEATBELT_EXPERIMENTAL !== '1') throw new Error('macos_seatbelt_not_enabled');
  assertMacosSeatbeltRequest(request);
  const configured = await resolveMacosNativeClaude(process.env.JMA_MACOS_SEATBELT_CLAUDE);
  const executable = await resolveMacosNativeClaude(request.providerExecutable);
  if (!configured || executable !== configured) throw new Error('macos_seatbelt_native_binary_required');
  const workspace = await realpath(request.workspaceRoot);
  const home = await realpath(homedir());
  if (!isAbsolute(workspace) || contains(workspace, home) || !(await stat(workspace)).isDirectory()) throw new Error('macos_seatbelt_workspace_invalid');
  // Scratch and synthetic proof paths are newly created exclusively for this run.
  const safeTemp = await realpath(tmpdir());
  const base = await realpath(await mkdtemp(join(safeTemp, 'jma-seatbelt-')));
  if (dirname(base) !== safeTemp || !base.startsWith(join(safeTemp, 'jma-seatbelt-'))) throw new Error('macos_seatbelt_scratch_invalid');
  const cleanup = async () => { await rm(base, { recursive: true, force: true }); };
  try {
    await probeMacosSeatbelt(base, executable);
    const scratch = join(base, 'session');
    await mkdir(scratch, { mode: 0o700 });
    const isolatedConfig = join(scratch, 'claude');
    await mkdir(isolatedConfig, { mode: 0o700 });
    return {
      executable: SEATBELT,
      args: macosSeatbeltArgs(workspace, scratch, executable, [
        '/usr/bin/env', `CLAUDE_CONFIG_DIR=${isolatedConfig}`, `TMPDIR=${scratch}`, executable, ...request.providerArgs
      ]),
      enforcedBy: MACOS_SEATBELT_ID,
      workspaceAccess: 'read_only',
      networkEnforcement: 'provider-tool-capability-policy',
      networkMechanism: 'server-owned-read-only-tool-allowlist',
      networkAccessClaim: 'provider-control-plane-only',
      cleanup
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
