import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  AgentCapabilities, AgentEventDraft, AgentProviderInstallation, AgentRunnerPort, AgentRunHandle,
  ApprovalDecision, ProviderRunContext
} from '../ports/agent-runner.js';
import {
  CODEX_APP_SERVER_MANIFEST,
  CodexAppServerAgentAdapter,
  PreferredCodexAgentAdapter,
  mapCodexAppServerNotification
} from './codex-app-server-adapter.js';
import { PROVIDER_RESOURCE_CEILINGS } from './generic-jsonl-adapter.js';
import type { ProcessCallbacks, ProcessLaunchSpec, ProcessResult, SupervisedProcess } from './process-supervisor.js';

const installation: AgentProviderInstallation = {
  provider: 'codex-exec', runtimeTarget: 'windows', executable: process.execPath,
  version: 'codex-cli 0.147.0', support: 'supported', authStatus: 'authenticated'
};

function context(events: AgentEventDraft[], approvalMode: 'deny' | 'explicit' = 'deny'): ProviderRunContext {
  return {
    runId: 'run-app-server', installation,
    request: {
      provider: 'codex-exec', task: 'synthetic private task', workspaceRoot: process.cwd(), runtimeTarget: 'windows',
      sandbox: 'read-only', network: 'disabled', approvalMode
    },
    async emit(event) { events.push(event); }
  };
}

function result(termination: ProcessResult['termination'] = 'cancelled'): ProcessResult {
  return {
    termination, exitCode: termination === 'exit' ? 0 : null, signal: null, stdout: '', stderr: '',
    stdoutTruncated: false, stderrTruncated: false, startedAt: '2026-08-13T00:00:00Z', finishedAt: '2026-08-13T00:00:01Z'
  };
}

class SyntheticAppServerSupervisor {
  spec?: ProcessLaunchSpec;
  callbacks?: ProcessCallbacks;
  writes: Record<string, unknown>[] = [];
  private complete!: (value: ProcessResult) => void;
  readonly completion = new Promise<ProcessResult>((resolve) => { this.complete = resolve; });
  autoComplete = true;

  start(spec: ProcessLaunchSpec, callbacks: ProcessCallbacks): SupervisedProcess {
    this.spec = spec; this.callbacks = callbacks;
    queueMicrotask(() => callbacks.onStart?.(1234));
    return {
      pid: 1234, completion: this.completion,
      writeInput: async (input) => {
        const message = JSON.parse(input.trim()) as Record<string, unknown>;
        this.writes.push(message);
        const method = message.method;
        if (method === 'initialize') this.send({ id: message.id, result: { userAgent: 'synthetic', platformFamily: 'windows' } });
        if (method === 'thread/start' || method === 'thread/resume') {
          this.send({ id: message.id, result: { thread: { id: 'thr_synthetic' } } });
          this.send({ method: 'thread/started', params: { thread: { id: 'thr_synthetic' } } });
        }
        if (method === 'turn/start') {
          this.send({ id: message.id, result: { turn: { id: 'turn_synthetic', status: 'inProgress', items: [] } } });
          this.send({ method: 'turn/started', params: { turn: { id: 'turn_synthetic', status: 'inProgress', items: [] } } });
          if (this.autoComplete) {
            this.send({ method: 'item/agentMessage/delta', params: { threadId: 'thr_synthetic', turnId: 'turn_synthetic', itemId: 'msg_1', delta: 'synthetic ' } });
            this.send({ method: 'item/completed', params: { item: { type: 'agentMessage', id: 'msg_1', text: 'synthetic result' } } });
            this.send({ method: 'turn/completed', params: { turn: { id: 'turn_synthetic', status: 'completed', items: [] } } });
          }
        }
        if (method === 'turn/steer') this.send({ id: message.id, result: { turnId: 'turn_synthetic' } });
        if (method === 'turn/interrupt') this.send({ id: message.id, result: {} });
      },
      cancel: async () => { this.complete(result()); }
    };
  }

  send(message: unknown): void { queueMicrotask(() => this.callbacks?.onStdout?.(`${JSON.stringify(message)}\n`)); }
  finishTurn(): void { this.send({ method: 'turn/completed', params: { turn: { id: 'turn_synthetic', status: 'completed', items: [] } } }); }
}

class FallbackStub implements AgentRunnerPort {
  readonly provider = 'codex-exec'; starts = 0;
  async discover() { return [installation]; }
  async capabilities(): Promise<AgentCapabilities> {
    return { schemaVersion: '1.0', provider: this.provider, adapterVersion: 'fallback', streaming: true, resume: false, interactiveInput: false, approvals: false, tools: true, images: false, structuredOutput: true, sandboxPolicies: ['read-only'], usage: true, supportedRuntimeTargets: ['windows'] };
  }
  async start(run: ProviderRunContext): Promise<AgentRunHandle> { this.starts++; return { runId: run.runId, completion: Promise.resolve({ state: 'succeeded' }) }; }
  async sendInput() { throw new Error('unsupported'); }
  async resolveApproval(_runId: string, _approvalId: string, _decision: ApprovalDecision) { throw new Error('unsupported'); }
  async cancel() {}
  async resume(): Promise<AgentRunHandle> { throw new Error('unsupported'); }
  async dispose() {}
}

describe('Codex App Server experimental adapter', () => {
  it('has a versioned, stdio-only manifest that names its fallback and no feature flag', () => {
    expect(CODEX_APP_SERVER_MANIFEST).toMatchObject({
      schemaVersion: '1.0', protocol: 'codex-app-server-jsonrpc-v2', transport: 'stdio-jsonl',
      fallbackProviderId: 'codex-exec'
    });
    // Selection follows what a run needs, so a flag in the manifest would only
    // describe a gate that no longer exists.
    expect(CODEX_APP_SERVER_MANIFEST).not.toHaveProperty('featureFlag');
    expect(CODEX_APP_SERVER_MANIFEST.commandArgs).toEqual([
      'app-server', '--strict-config',
      '-c', 'sandbox_workspace_write.network_access=false',
      '-c', 'web_search="disabled"',
      '--listen', 'stdio://'
    ]);
    expect(CODEX_APP_SERVER_MANIFEST.testedVersionPatterns).toEqual(['^(?:codex-cli|codex)\\s+0\\.147\\.0$']);
    expect(CODEX_APP_SERVER_MANIFEST.commandArgs.join(' ')).not.toMatch(/ws:|wss:|0\.0\.0\.0/);
  });

  it('reports pause as unsupported instead of simulating process suspension', async () => {
    const adapter = new CodexAppServerAgentAdapter(new SyntheticAppServerSupervisor(), undefined, { userConfigIsolationVerified: true });
    await expect(adapter.capabilities(installation)).resolves.toEqual(expect.objectContaining({
      resume: true,
      extensions: expect.objectContaining({
        pause: false,
        pauseSemantics: 'unsupported_cancel_only',
        networkControl: true,
        networkEnforcement: 'codex-cli-0.147.0-fixed-offline-config-v1',
        networkAccessClaim: 'provider-control-plane-only',
        webSearch: 'disabled',
        sandboxNetworkAccess: false,
      }),
    }));
  });

  it('survives a notification it does not map and names it once', async () => {
    const supervisor = new SyntheticAppServerSupervisor(); const events: AgentEventDraft[] = [];
    supervisor.autoComplete = false;
    const adapter = new CodexAppServerAgentAdapter(supervisor, undefined, { requestTimeoutMs: 1_000, userConfigIsolationVerified: true });
    const handle = await adapter.start(context(events));
    // Codex 0.147.0 emits this; the protocol defines ~70 notifications against
    // the dozen mapped here, so failing closed killed the run.
    supervisor.send({ method: 'remoteControl/status/changed', params: { status: 'connected' } });
    supervisor.send({ method: 'remoteControl/status/changed', params: { status: 'disconnected' } });
    supervisor.send({ method: 'thread/goal/updated', params: { goal: 'synthetic' } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    supervisor.finishTurn();

    expect((await handle.completion).state).toBe('succeeded');
    const unmapped = events.filter((event) => event.kind === 'warning'
      && (event.data as { code?: string }).code === 'codex_notification_unmapped');
    // Reported once per distinct method, not once per notification.
    expect(unmapped.map((event) => (event.data as { message?: string }).message))
      .toEqual(['remoteControl/status/changed', 'thread/goal/updated']);
  });

  it('replays the versioned App Server fixture corpus', async () => {
    const fixture = JSON.parse(await readFile(resolve(process.cwd(), '..', 'contracts', 'fixtures', 'v1', 'codex-app-server-events.json'), 'utf8')) as {
      notifications: Array<{ method: string; params: unknown }>;
    };
    const mapped = fixture.notifications.flatMap((notification) => mapCodexAppServerNotification(notification.method, notification.params));
    expect(mapped.map((event) => event.kind)).toEqual(expect.arrayContaining(['agent_message_delta', 'agent_message_completed', 'usage_updated']));
  });

  it('performs initialize/thread/turn healthchecks over stdio and maps a complete turn', async () => {
    const supervisor = new SyntheticAppServerSupervisor(); const events: AgentEventDraft[] = [];
    const adapter = new CodexAppServerAgentAdapter(supervisor, undefined, { requestTimeoutMs: 1_000, userConfigIsolationVerified: true });
    const handle = await adapter.start(context(events));
    expect((await handle.completion).state).toBe('succeeded');
    expect(supervisor.spec?.args).toEqual([
      'app-server', '--strict-config',
      '-c', 'sandbox_workspace_write.network_access=false',
      '-c', 'web_search="disabled"',
      '--listen', 'stdio://'
    ]);
    expect(supervisor.spec?.stdin).toBeUndefined();
    expect(supervisor.spec?.limits).toEqual(expect.objectContaining(PROVIDER_RESOURCE_CEILINGS));
    expect(supervisor.writes.map((entry) => entry.method)).toEqual(['initialize', 'initialized', 'thread/start', 'turn/start']);
    // The protocol mixes casing on purpose and rejects the wrong shape outright
    // (`unknown variant \`onRequest\``), so both are pinned to the values from
    // `codex app-server generate-json-schema`:
    //   AskForApproval -> untrusted | on-request | never   (kebab)
    //   SandboxMode    -> read-only | workspace-write      (kebab)
    //   SandboxPolicy  -> readOnly  | workspaceWrite       (camel)
    expect(supervisor.writes.find((entry) => entry.method === 'thread/start')).toMatchObject({
      params: { approvalPolicy: 'never', sandbox: 'read-only' },
    });
    expect(supervisor.writes.find((entry) => entry.method === 'turn/start')).toMatchObject({
      params: { approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false } },
    });
    expect(JSON.stringify(supervisor.writes)).not.toContain('onRequest');
    expect(JSON.stringify(supervisor.writes)).not.toContain('"sandbox":"readOnly"');
    expect(JSON.stringify(supervisor.writes)).toContain('synthetic private task');
    expect(events.map((event) => event.kind)).toContain('agent_message_delta');
    expect(events.map((event) => event.kind)).toContain('agent_message_completed');
    expect(events).toContainEqual(expect.objectContaining({
      kind: 'process_started',
      data: expect.objectContaining({
        networkEnforcement: 'codex-cli-0.147.0-fixed-offline-config-v1',
        networkMechanism: 'server-owned-config-plus-codex-sandbox-policy',
        networkAccessClaim: 'provider-control-plane-only',
        webSearch: 'disabled',
        sandboxNetworkAccess: false
      })
    }));
    expect(events.at(-1)).toMatchObject({ kind: 'run_completed', data: { state: 'succeeded', transport: 'codex-app-server' } });
  });

  it('propagates a verified refresh-token rotation out of the isolated run home', async () => {
    const sourceHome = await mkdtemp(resolve(tmpdir(), 'codex-auth-source-'));
    const auth = (lastRefresh: string, refreshToken: string) => ({
      OPENAI_API_KEY: null, auth_mode: 'chatgpt', last_refresh: lastRefresh,
      tokens: { account_id: 'account-1', access_token: 'access', id_token: 'identity', refresh_token: refreshToken },
    });
    await writeFile(resolve(sourceHome, 'auth.json'), JSON.stringify(auth('2026-08-25T10:00:00Z', 'old')), { mode: 0o600 });
    try {
      const supervisor = new SyntheticAppServerSupervisor(); supervisor.autoComplete = false;
      const events: AgentEventDraft[] = [];
      const adapter = new CodexAppServerAgentAdapter(supervisor, undefined, {
        requestTimeoutMs: 1_000, userConfigIsolationVerified: true, authSourceHome: sourceHome,
      });
      const handle = await adapter.start(context(events));
      const isolatedHome = String(supervisor.spec?.env?.CODEX_HOME);
      await writeFile(resolve(isolatedHome, 'auth.json'), JSON.stringify(auth('2026-08-25T11:00:00Z', 'rotated')), { mode: 0o600 });
      supervisor.finishTurn();

      expect((await handle.completion).state).toBe('succeeded');
      const persisted = JSON.parse(await readFile(resolve(sourceHome, 'auth.json'), 'utf8')) as ReturnType<typeof auth>;
      expect(persisted.last_refresh).toBe('2026-08-25T11:00:00Z');
      expect(persisted.tokens.refresh_token).toBe('rotated');
    } finally {
      await rm(sourceHome, { recursive: true, force: true });
    }
  });

  it('maps turn steering and one-shot approval responses to the active thread and turn', async () => {
    const supervisor = new SyntheticAppServerSupervisor(); supervisor.autoComplete = false;
    const events: AgentEventDraft[] = [];
    const adapter = new CodexAppServerAgentAdapter(supervisor, undefined, { requestTimeoutMs: 1_000, userConfigIsolationVerified: true });
    const handle = await adapter.start(context(events, 'explicit'));
    supervisor.send({ id: 77, method: 'item/commandExecution/requestApproval', params: {
      threadId: 'thr_synthetic', turnId: 'turn_synthetic', itemId: 'cmd_1', reason: 'Run tests', command: ['npm', 'test'], cwd: process.cwd()
    } });
    await new Promise((resolve) => setImmediate(resolve));
    expect(events).toContainEqual(expect.objectContaining({ kind: 'approval_requested', data: expect.objectContaining({ id: 'codex-77', itemId: 'cmd_1' }) }));
    await adapter.sendInput('run-app-server', 'focus tests');
    await adapter.resolveApproval('run-app-server', 'codex-77', 'approved');
    expect(supervisor.writes).toContainEqual(expect.objectContaining({ method: 'turn/steer', params: expect.objectContaining({ expectedTurnId: 'turn_synthetic' }) }));
    expect(supervisor.writes).toContainEqual({ id: 77, result: { decision: 'accept' } });
    supervisor.finishTurn();
    expect((await handle.completion).state).toBe('succeeded');
  });

  it('cancels open approvals and the supervised process after a bounded interrupt grace period', async () => {
    const supervisor = new SyntheticAppServerSupervisor(); supervisor.autoComplete = false;
    const events: AgentEventDraft[] = [];
    const adapter = new CodexAppServerAgentAdapter(supervisor, undefined, {
      requestTimeoutMs: 1_000, cancelGraceMs: 25, userConfigIsolationVerified: true,
    });
    const handle = await adapter.start(context(events, 'explicit'));
    supervisor.send({ id: 88, method: 'item/commandExecution/requestApproval', params: {
      threadId: 'thr_synthetic', turnId: 'turn_synthetic', itemId: 'cmd_cancel',
      reason: 'synthetic pending command', command: ['node', '--version'], cwd: process.cwd(),
    } });
    await new Promise((resolve) => setImmediate(resolve));
    await adapter.cancel('run-app-server');
    expect(supervisor.writes).toContainEqual({ id: 88, result: { decision: 'cancel' } });
    expect(events).toContainEqual(expect.objectContaining({
      kind: 'approval_resolved', data: { id: 'codex-88', decision: 'cancelled' },
    }));
    expect((await handle.completion).state).toBe('cancelled');
  });

  it('resumes the recorded thread in a fresh local stdio process', async () => {
    const sessions: SyntheticAppServerSupervisor[] = [];
    const supervisor = { start(spec: ProcessLaunchSpec, callbacks: ProcessCallbacks): SupervisedProcess {
      const session = new SyntheticAppServerSupervisor(); sessions.push(session); return session.start(spec, callbacks);
    } };
    const adapter = new CodexAppServerAgentAdapter(supervisor, undefined, { requestTimeoutMs: 1_000, userConfigIsolationVerified: true });
    const first = await adapter.start(context([]));
    expect((await first.completion).state).toBe('succeeded');
    const resumed = await adapter.resume('run-app-server', 'continue synthetic work');
    expect((await resumed.completion).state).toBe('succeeded');
    expect(sessions).toHaveLength(2);
    expect(sessions[1]?.writes).toContainEqual(expect.objectContaining({
      method: 'thread/resume', params: expect.objectContaining({ threadId: 'thr_synthetic' })
    }));
  });

  it('fails closed for an unknown item type but not for an unknown notification', async () => {
    // An unmapped notification is skipped: it is one-way, the protocol defines
    // far more of them than are mapped, and a new one must not kill a run.
    const seen: string[] = [];
    expect(mapCodexAppServerNotification('future/event', {}, (method) => seen.push(method))).toEqual([]);
    expect(seen).toEqual(['future/event']);
    // An unknown item inside a mapped notification stays fatal: it carries the
    // turn's actual content, so guessing at it would fabricate a result.
    expect(() => mapCodexAppServerNotification('item/completed', { item: { id: 'x', type: 'futureItem' } })).toThrow('Unbekannter');

    const supervisor = new SyntheticAppServerSupervisor(); supervisor.autoComplete = false;
    const adapter = new CodexAppServerAgentAdapter(supervisor, undefined, { requestTimeoutMs: 1_000, userConfigIsolationVerified: true });
    const events: AgentEventDraft[] = [];
    const handle = await adapter.start(context(events));
    supervisor.send({ method: 'future/event', params: { secret: 'not-forwarded' } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    supervisor.send({ method: 'item/completed', params: { item: { id: 'x', type: 'futureItem' } } });
    expect(await handle.completion).toMatchObject({ state: 'failed', failure: { code: 'codex_app_server_protocol_error', retryable: false } });
    // The skipped notification's payload is never forwarded.
    expect(JSON.stringify(events)).not.toContain('not-forwarded');
  });

  it('falls back to codex exec for an unknown version before spawning app-server', async () => {
    const appSupervisor = { start(): SupervisedProcess { throw new Error('app-server must not spawn'); } };
    const app = new CodexAppServerAgentAdapter(appSupervisor);
    const fallback = new FallbackStub();
    const adapter = new PreferredCodexAgentAdapter(app, fallback);
    const events: AgentEventDraft[] = [];
    const unknown = { ...installation, version: 'codex-cli 9.99.0' };
    const handle = await adapter.start({ ...context(events), installation: unknown });
    expect((await handle.completion).state).toBe('succeeded');
    expect(fallback.starts).toBe(1);
    expect(events).toContainEqual(expect.objectContaining({ kind: 'warning', data: expect.objectContaining({ code: 'codex_app_server_fallback', reason: 'version_not_allowlisted' }) }));
  });

  it('routes a zero-tools run to codex exec although app-server is available, and says which and why', async () => {
    // The App Server offers dynamic tools and so cannot carry the server-owned
    // zero-tools contract. Preferring it unconditionally reported capabilities
    // that blocked the private CV workflow outright.
    const appSupervisor = { start(): SupervisedProcess { throw new Error('app-server must not spawn'); } };
    const app = new CodexAppServerAgentAdapter(appSupervisor, undefined, { userConfigIsolationVerified: true });
    const fallback = new FallbackStub();
    const adapter = new PreferredCodexAgentAdapter(app, fallback);
    const events: AgentEventDraft[] = [];
    const base = context(events);
    const handle = await adapter.start({
      ...base,
      request: { ...base.request, metadata: { ...base.request.metadata, workflowId: 'cv-ai-structuring', providerToolMode: 'none' } },
    });
    expect((await handle.completion).state).toBe('succeeded');
    expect(fallback.starts).toBe(1);
    expect(events).toContainEqual(expect.objectContaining({ kind: 'warning', data: expect.objectContaining({
      code: 'codex_app_server_fallback', reason: 'server_owned_no_tools_required',
    }) }));

    expect(adapter.selection(installation, { serverOwnedNoTools: true })).toEqual({
      transport: 'exec', appServerAvailable: true, reason: 'server_owned_no_tools_required',
    });
    expect(adapter.selection(installation)).toEqual({ transport: 'app-server', appServerAvailable: true });
    const capabilities = await adapter.capabilities(installation, { serverOwnedNoTools: true });
    expect(capabilities.extensions).toMatchObject({
      appServerAvailable: true, appServerSelected: false,
      appServerFallbackReason: 'server_owned_no_tools_required',
    });
  });

  it('fails closed before spawn when the selected offline app-server cannot isolate user config', async () => {
    const appSupervisor = { start(): SupervisedProcess { throw new Error('unisolated app-server must not spawn'); } };
    const fallback = new FallbackStub(); const events: AgentEventDraft[] = [];
    const adapter = new PreferredCodexAgentAdapter(new CodexAppServerAgentAdapter(appSupervisor), fallback);
    await expect(adapter.start(context(events))).rejects.toThrow('user_config_isolation_unverified');
    expect(fallback.starts).toBe(0);
  });

  it('does not advertise app-server network control without isolated config or for another patch version', async () => {
    const unisolated = new CodexAppServerAgentAdapter(new SyntheticAppServerSupervisor());
    await expect(unisolated.capabilities(installation)).rejects.toThrow('codex_offline_network_control_unverified');
    const isolated = new CodexAppServerAgentAdapter(new SyntheticAppServerSupervisor(), undefined, { userConfigIsolationVerified: true });
    await expect(isolated.capabilities({ ...installation, version: 'codex-cli 0.147.1' }))
      .rejects.toThrow('Codex-Version');
  });

  it('does not weaken an offline preflight claim when the app-server healthcheck fails', async () => {
    const failingSupervisor = { start(): SupervisedProcess {
      return { completion: Promise.resolve(result('exit')), async writeInput() { throw new Error('stdio unavailable'); }, async cancel() {} };
    } };
    const fallback = new FallbackStub(); const events: AgentEventDraft[] = [];
    const authSourceHome = await mkdtemp(resolve(tmpdir(), 'empty-codex-home-'));
    try {
      const adapter = new PreferredCodexAgentAdapter(new CodexAppServerAgentAdapter(failingSupervisor, undefined, {
        requestTimeoutMs: 50, userConfigIsolationVerified: true, authSourceHome
      }), fallback);
      await expect(adapter.start(context(events))).rejects.toThrow('stdio unavailable');
      expect(fallback.starts).toBe(0);
    } finally { await rm(authSourceHome, { recursive: true, force: true }); }
  });
});
