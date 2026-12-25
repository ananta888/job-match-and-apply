import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGENT_CONTRACT_VERSION, type AgentEventDraft, type AgentProviderInstallation, type ProviderRunContext } from '../ports/agent-runner.js';
import {
  GenericJsonlAgentAdapter, PROVIDER_RESOURCE_CEILINGS, agentManifestFingerprint,
  applyServerOwnedProviderToolMode, type AgentAdapterManifest,
} from './generic-jsonl-adapter.js';
import { CODEX_EXEC_MANIFEST, CLAUDE_CLI_MANIFEST, OPENCODE_MANIFEST, mapClaudeStreamEvent, mapCodexJsonlEvent, mapOpenCodeJsonEvent } from './provider-adapters.js';
import { LinuxBubblewrapSandboxBoundary } from './provider-sandbox.js';
import type { ProcessLaunchSpec, ProcessCallbacks, SupervisedProcess } from './process-supervisor.js';

describe('provider manifests', () => {
  it('uses the documented safe Codex exec contract', () => {
    expect(CODEX_EXEC_MANIFEST.command.args).toEqual([
      'exec', '--ignore-user-config', '--strict-config',
      '-c', 'sandbox_workspace_write.network_access=false',
      '-c', 'web_search="disabled"',
      '--json', '--color', 'never', '--sandbox', '{sandbox}', '--cd', '{workspace}', '-'
    ]);
    expect(CODEX_EXEC_MANIFEST.testedVersionPatterns).toEqual(['^(?:codex-cli|codex)\\s+0\\.147\\.0$']);
    expect(CODEX_EXEC_MANIFEST.command.args).not.toContain('--yolo');
    expect(CODEX_EXEC_MANIFEST.command.promptTransport).toBe('stdin');
    expect(CODEX_EXEC_MANIFEST.capabilities.extensions).toMatchObject({
      networkControl: true,
      networkEnforcement: 'codex-cli-0.147.0-fixed-offline-config-v1',
      networkAccessClaim: 'provider-control-plane-only',
      webSearch: 'disabled',
      sandboxNetworkAccess: false,
      supportedNetworkModes: ['disabled'],
    });
  });

  it('advertises Codex offline network control only for the exact conformed installation', async () => {
    const adapter = new GenericJsonlAgentAdapter(CODEX_EXEC_MANIFEST);
    const exact: AgentProviderInstallation = {
      provider: 'codex-exec', runtimeTarget: 'windows', executable: process.execPath,
      version: 'codex-cli 0.147.0', support: 'supported'
    };
    await expect(adapter.capabilities(exact)).resolves.toMatchObject({
      extensions: { networkControl: true, networkControlProof: 'exact-version-and-fixed-argv' }
    });
    for (const candidate of [
      { ...exact, version: 'codex-cli 0.147.1' },
      { ...exact, version: 'codex-cli 0.147.0\n' },
      { ...exact, support: 'untested' as const },
    ]) {
      await expect(adapter.capabilities(candidate)).resolves.toMatchObject({
        extensions: { networkControl: false, networkControlProof: 'unavailable-for-installation' }
      });
    }
  });

  it('checks Codex project MCP configuration before any provider process is spawned', async () => {
    const root = await mkdtemp(join(tmpdir(), 'codex-project-mcp-'));
    try {
      await mkdir(join(root, '.git'));
      await mkdir(join(root, '.codex'));
      await writeFile(join(root, '.codex', 'config.toml'), '[mcp_servers.jobs]\ncommand = "job-search-mcp"\n');
      const supervisor = { start(): SupervisedProcess { throw new Error('provider must not spawn'); } };
      const adapter = new GenericJsonlAgentAdapter(CODEX_EXEC_MANIFEST, supervisor);
      const installation: AgentProviderInstallation = {
        provider: 'codex-exec', runtimeTarget: 'windows', executable: process.execPath,
        version: 'codex 0.147.0', support: 'supported'
      };
      await expect(adapter.start({
        runId: 'codex-project-mcp', installation,
        request: { provider: 'codex-exec', task: 'safe task', workspaceRoot: root, runtimeTarget: 'windows', sandbox: 'read-only', network: 'disabled', approvalMode: 'deny' },
        async emit() {}
      })).rejects.toThrow('trusted_host_job_mcp_must_not_run_in_agent_sandbox');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('keeps OpenCode and Claude bypass flags out of built-in manifests', () => {
    expect(OPENCODE_MANIFEST.command.args).toEqual(['run', '--pure', '--agent', 'job-match-read-only', '--format', 'json', '--dir', '{workspace}']);
    expect(OPENCODE_MANIFEST.command.promptTransport).toBe('stdin');
    expect(OPENCODE_MANIFEST.command.args).not.toContain('--auto');
    expect(OPENCODE_MANIFEST.command.args).not.toContain('--dangerously-skip-permissions');
    expect(CLAUDE_CLI_MANIFEST.command.args).toContain('--safe-mode');
    expect(CLAUDE_CLI_MANIFEST.command.args).toContain('--strict-mcp-config');
    expect(CLAUDE_CLI_MANIFEST.command.args).toContain('acceptEdits');
    expect(CLAUDE_CLI_MANIFEST.command.promptTransport).toBe('stdin');
    expect(CLAUDE_CLI_MANIFEST.command.args.join(' ')).not.toContain('bypassPermissions');
    expect(CLAUDE_CLI_MANIFEST.command.args).not.toContain('--dangerously-skip-permissions');
    expect(OPENCODE_MANIFEST.capabilities.extensions?.serverOwnedNoToolsMode).toBe('cv-ai-structuring-v1');
    expect(OPENCODE_MANIFEST.capabilities.extensions?.serverOwnedNoToolsFixture)
      .toBe('contracts/fixtures/v1/opencode-cv-zero-tools-events.json');
    expect(CLAUDE_CLI_MANIFEST.capabilities.extensions?.serverOwnedNoToolsMode).toBe('cv-ai-structuring-v1');
    expect(CLAUDE_CLI_MANIFEST.capabilities.extensions?.serverOwnedNoToolsFixture)
      .toBe('contracts/fixtures/v1/claude-cli-cv-zero-tools-events.json');
    expect(CODEX_EXEC_MANIFEST.capabilities.extensions?.serverOwnedNoToolsMode).toBe('cv-ai-structuring-v1');
    expect(CODEX_EXEC_MANIFEST.capabilities.extensions?.serverOwnedNoToolsFixture)
      .toBe('contracts/fixtures/v1/codex-cv-zero-tools-events.json');
    // Codex attestation identifier must equal the emitted sandboxEnforcement.
    expect(CODEX_EXEC_MANIFEST.capabilities.extensions?.externalSandbox).toBe('codex-cli-sandbox-policy-0.147.0');
    expect(CODEX_EXEC_MANIFEST.capabilities.extensions?.networkAccessClaim).toBe('provider-control-plane-only');
  });

  it.each(['cv-ai-structuring', 'application-topic-groups'])('derives exact zero-tool argv for %s', workflowId => {
    const request = {
      approvalMode: 'deny' as const,
      metadata: { workflowId, providerToolMode: 'none', requiredRootMcpTools: [] },
    };
    const openCode = applyServerOwnedProviderToolMode('opencode', OPENCODE_MANIFEST.command.args, request);
    expect(openCode.slice(openCode.indexOf('--agent'), openCode.indexOf('--agent') + 2))
      .toEqual(['--agent', 'job-match-no-tools']);
    const claude = applyServerOwnedProviderToolMode('claude-cli', CLAUDE_CLI_MANIFEST.command.args, request);
    expect(claude.slice(claude.indexOf('--tools'), claude.indexOf('--tools') + 2)).toEqual(['--tools', '']);
    expect(claude.slice(claude.indexOf('--disallowedTools'), claude.indexOf('--disallowedTools') + 2))
      .toEqual(['--disallowedTools', '*']);
    // Codex has no tool-removal flag: the transform validates the contained
    // read-only offline argv and returns it unchanged (fail closed otherwise).
    const codexResolved = CODEX_EXEC_MANIFEST.command.args.map((argument) => (argument === '{sandbox}' ? 'read-only' : argument));
    expect(applyServerOwnedProviderToolMode('codex-exec', codexResolved, request)).toEqual(codexResolved);
    // The unresolved manifest args ({sandbox} placeholder) must not pass.
    expect(() => applyServerOwnedProviderToolMode('codex-exec', CODEX_EXEC_MANIFEST.command.args, request))
      .toThrow('provider_zero_tools_argv_contract_invalid');
    // A writable sandbox must fail closed even for the CV workflow.
    expect(() => applyServerOwnedProviderToolMode('codex-exec',
      codexResolved.map((argument) => (argument === 'read-only' ? 'workspace-write' : argument)), request))
      .toThrow('provider_zero_tools_argv_contract_invalid');
    // Stripping the fixed offline config must fail closed.
    expect(() => applyServerOwnedProviderToolMode('codex-exec',
      codexResolved.filter((argument) => argument !== '--strict-config'), request))
      .toThrow('provider_zero_tools_argv_contract_invalid');
    expect(() => applyServerOwnedProviderToolMode('claude-cli', CLAUDE_CLI_MANIFEST.command.args, {
      ...request, metadata: { ...request.metadata, workflowId: 'guided-job-analysis' },
    })).toThrow('server_owned_provider_tool_mode_invalid');
  });

  it('requires explicit fingerprint trust for local manifests', () => {
    const local: AgentAdapterManifest = { ...structuredClone(OPENCODE_MANIFEST), id: 'local-test', trust: 'local' };
    expect(() => new GenericJsonlAgentAdapter(local)).toThrow('explizit freigegeben');
    expect(() => new GenericJsonlAgentAdapter(local, undefined, undefined, undefined, new Set([agentManifestFingerprint(local)]))).not.toThrow();
  });
});

describe('provider event mapping', () => {
  it('maps known Codex events and preserves unknown types as warnings', () => {
    expect(mapCodexJsonlEvent({ type: 'item.completed', item: { id: '1', type: 'agent_message', text: 'done' } })).toEqual([
      { kind: 'agent_message_completed', data: { text: 'done', itemId: '1' } }
    ]);
    expect(mapCodexJsonlEvent({ type: 'future.event', secret: 'not copied' })).toEqual([
      { kind: 'warning', data: { code: 'unknown_codex_event', providerEventType: 'future.event' } }
    ]);
    expect(mapCodexJsonlEvent({ type: 'turn.completed', usage: { input_tokens: 3 } })[0]).toEqual({ kind: 'usage_updated', data: { inputTokens: 3 } });
  });

  it('normalizes synthetic OpenCode and Claude fixtures', () => {
    expect(mapOpenCodeJsonEvent({ type: 'text', text: 'hello' })[0]?.kind).toBe('agent_message_completed');
    expect(mapClaudeStreamEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'hello' }] } })[0]?.data).toEqual({ text: 'hello' });
    expect(mapClaudeStreamEvent({ type: 'result', subtype: 'success', result: 'done', usage: { input_tokens: 2 } }).map((event) => event.kind)).toEqual(['usage_updated']);
  });

  it('attests Claude tools exactly for the selected server-owned mode', async () => {
    const init = {
      type: 'system', subtype: 'init', claude_code_version: '2.1.232', permissionMode: 'acceptEdits',
      mcp_servers: [], plugins: [], skills: [], slash_commands: [],
    };
    expect(mapClaudeStreamEvent({ ...init, tools: ['Read'] })[0]?.kind).toBe('heartbeat');
    expect(mapClaudeStreamEvent({ ...init, tools: [] })[0]?.data).toMatchObject({
      code: 'claude_runtime_conformance_mismatch',
    });

    const zeroToolsContext = {
      request: {
        approvalMode: 'deny' as const,
        metadata: { workflowId: 'cv-ai-structuring', providerToolMode: 'none', requiredRootMcpTools: [] },
      },
    };
    expect(mapClaudeStreamEvent({ ...init, tools: [] }, zeroToolsContext)[0]?.kind).toBe('heartbeat');
    expect(mapClaudeStreamEvent({ ...init, tools: ['Read'] }, zeroToolsContext)[0]?.data).toMatchObject({
      code: 'claude_runtime_conformance_mismatch',
    });

    const fixture = JSON.parse(await readFile(resolve(
      process.cwd(), '..', 'contracts', 'fixtures', 'v1', 'claude-cli-cv-zero-tools-events.json',
    ), 'utf8')) as { conformance: { argumentTemplate: string[] }; events: unknown[] };
    expect(fixture.conformance.argumentTemplate)
      .toEqual(applyServerOwnedProviderToolMode('claude-cli', CLAUDE_CLI_MANIFEST.command.args, zeroToolsContext.request));
    const mapped = fixture.events.flatMap((event) => mapClaudeStreamEvent(event, zeroToolsContext));
    expect(mapped).toContainEqual(expect.objectContaining({
      kind: 'heartbeat', data: expect.objectContaining({ phase: 'initialized', tools: [] }),
    }));
    expect(mapped.some((event) => event.kind.startsWith('tool_'))).toBe(false);

    // The CLI streams one assistant event per text block, so a long answer
    // never arrives as a single message. The corpus has to contain that shape,
    // otherwise a consumer requiring exactly one message passes here and fails
    // against the real provider.
    const completed = mapped.filter((event) => event.kind === 'agent_message_completed');
    expect(completed.length).toBeGreaterThan(1);
    const reassembled = completed.map((event) => (event.data as { text: string }).text).join('');
    expect(JSON.parse(reassembled)).toMatchObject({ contract: 'ai-cv-structure-proposal' });
  });

  it('binds the OpenCode server-owned no-tools corpus to the deny-all agent argv without any tool call', async () => {
    const request = {
      approvalMode: 'deny' as const,
      metadata: { workflowId: 'cv-ai-structuring', providerToolMode: 'none', requiredRootMcpTools: [] },
    };
    const fixture = JSON.parse(await readFile(resolve(
      process.cwd(), '..', 'contracts', 'fixtures', 'v1', 'opencode-cv-zero-tools-events.json',
    ), 'utf8')) as { conformance: { argumentTemplate: string[] }; events: unknown[] };
    expect(fixture.conformance.argumentTemplate)
      .toEqual(applyServerOwnedProviderToolMode('opencode', OPENCODE_MANIFEST.command.args, request));
    const mapped = fixture.events.flatMap((event) => mapOpenCodeJsonEvent(event));
    expect(mapped.some((event) => event.kind === 'agent_message_completed')).toBe(true);
    expect(mapped.some((event) => event.kind.startsWith('tool_'))).toBe(false);
    expect(JSON.stringify(mapped)).not.toContain('must-not-be-copied');
  });

  it('binds the Codex server-owned no-tools corpus to the contained read-only argv without any tool call', async () => {
    const request = {
      approvalMode: 'deny' as const,
      metadata: { workflowId: 'cv-ai-structuring', providerToolMode: 'none', requiredRootMcpTools: [] },
    };
    const fixture = JSON.parse(await readFile(resolve(
      process.cwd(), '..', 'contracts', 'fixtures', 'v1', 'codex-cv-zero-tools-events.json',
    ), 'utf8')) as { conformance: { argumentTemplate: string[]; sandboxBackend: string }; events: unknown[] };
    // The corpus argv is the exact contained CV argv the transform accepts.
    expect(fixture.conformance.argumentTemplate)
      .toEqual(applyServerOwnedProviderToolMode('codex-exec', fixture.conformance.argumentTemplate, request));
    expect(fixture.conformance.argumentTemplate).toContain('--sandbox');
    expect(fixture.conformance.argumentTemplate[fixture.conformance.argumentTemplate.indexOf('--sandbox') + 1]).toBe('read-only');
    // The sandbox attestation identifier is the single source of truth.
    expect(fixture.conformance.sandboxBackend).toBe(CODEX_EXEC_MANIFEST.capabilities.extensions?.externalSandbox);
    const mapped = fixture.events.flatMap((event) => mapCodexJsonlEvent(event));
    expect(mapped.some((event) => event.kind === 'agent_message_completed')).toBe(true);
    expect(mapped.some((event) => event.kind.startsWith('tool_'))).toBe(false);
    expect(mapped.some((event) => event.kind.startsWith('approval'))).toBe(false);
    expect(JSON.stringify(mapped)).not.toContain('must-not-be-copied');
  });

  it('replays every versioned provider corpus without losing unknown additive types', async () => {
    const fixtures = [
      ['codex-exec-events.json', mapCodexJsonlEvent],
      ['opencode-events.json', mapOpenCodeJsonEvent],
      ['claude-cli-events.json', mapClaudeStreamEvent]
    ] as const;
    for (const [name, mapper] of fixtures) {
      const corpus = JSON.parse(await readFile(resolve(process.cwd(), '..', 'contracts', 'fixtures', 'v1', name), 'utf8')) as { events: unknown[] };
      const normalized = corpus.events.flatMap((event) => mapper(event));
      expect(normalized.length, name).toBeGreaterThan(0);
      expect(normalized.some((event) => event.kind === 'warning'), name).toBe(true);
      expect(JSON.stringify(normalized), name).not.toContain('must-not-be-copied');
    }
  });
});

describe('GenericJsonlAgentAdapter process boundary', () => {
  it.runIf(process.platform !== 'win32')('uses the discovered native Linux executable when no WSL runtimeExecutable exists', async () => {
    const root = await mkdtemp(join(tmpdir(), 'native-provider-start-'));
    await mkdir(join(root, '.git'));
    let launch: ProcessLaunchSpec | undefined;
    const supervisor = { start(spec: ProcessLaunchSpec): SupervisedProcess {
      launch = spec;
      return { pid: 42, completion: Promise.resolve({ termination: 'exit', exitCode: 0, signal: null, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false, startedAt: 'a', finishedAt: 'b' }), async writeInput() {}, async cancel() {} };
    } };
    const adapter = new GenericJsonlAgentAdapter(OPENCODE_MANIFEST, supervisor, undefined, undefined, undefined, false, undefined, undefined,
      new LinuxBubblewrapSandboxBoundary(async () => true, () => '/home/synthetic'));
    try {
      const handle = await adapter.start({
        runId: 'native-start', installation: { provider: 'opencode', runtimeTarget: 'linux', executable: '/usr/local/bin/opencode', version: '1.14.41', support: 'supported' },
        request: { provider: 'opencode', runtimeTarget: 'linux', workspaceRoot: root, task: 'Synthetic task', sandbox: 'read-only', network: 'disabled', approvalMode: 'deny' },
        async emit() {}
      });
      expect((await handle.completion).state).toBe('succeeded');
      expect(launch?.args).toContain('/usr/local/bin/opencode');
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it('constructs fixed argv, sends the prompt via stdin and emits parsed events', async () => {
    let captured: ProcessLaunchSpec | undefined; let callbacks: ProcessCallbacks | undefined;
    const supervisor = { start(spec: ProcessLaunchSpec, handlers: ProcessCallbacks): SupervisedProcess {
      captured = spec; callbacks = handlers;
      queueMicrotask(() => { handlers.onStart?.(42); handlers.onStdout?.('{"kind":"agent_message_completed","data":{"text":"ok"}}\n'); });
      return { pid: 42, completion: Promise.resolve({ termination: 'exit', exitCode: 0, signal: null, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false, startedAt: 'a', finishedAt: 'b' }), async writeInput() {}, async cancel() {} };
    } };
    const manifest = { ...structuredClone(CODEX_EXEC_MANIFEST), protocol: 'canonical-jsonl' as const };
    const adapter = new GenericJsonlAgentAdapter(manifest, supervisor, undefined, undefined, undefined, false);
    const emitted: AgentEventDraft[] = [];
    const installation: AgentProviderInstallation = { provider: 'codex-exec', runtimeTarget: 'windows', executable: process.execPath, version: 'codex-cli 0.147.0', support: 'supported' };
    const context: ProviderRunContext = {
      runId: 'run', installation,
      request: { provider: 'codex-exec', task: 'private task', workspaceRoot: process.cwd(), runtimeTarget: 'windows', sandbox: 'read-only', network: 'disabled', approvalMode: 'deny' },
      async emit(event) { emitted.push(event); }
    };
    const handle = await adapter.start(context);
    expect((await handle.completion).state).toBe('succeeded');
    expect(captured?.args).toEqual([
      'exec', '--ignore-user-config', '--strict-config',
      '-c', 'sandbox_workspace_write.network_access=false',
      '-c', 'web_search="disabled"',
      '--json', '--color', 'never', '--sandbox', 'read-only', '--cd', process.cwd(), '-'
    ]);
    expect(captured?.stdin).toBe('private task');
    expect(captured?.args).not.toContain('private task');
    expect(captured?.env).not.toHaveProperty('SYNTHETIC_PRIVATE_TOKEN');
    expect(captured?.limits).toEqual(expect.objectContaining(PROVIDER_RESOURCE_CEILINGS));
    expect(emitted.map((event) => event.kind)).toEqual(['process_started', 'agent_message_completed', 'run_completed']);
    expect(emitted.at(-1)?.data).toEqual({ state: 'succeeded', exitCode: 0, termination: 'exit' });
    expect(Object.prototype.hasOwnProperty.call(emitted.at(-1)?.data ?? {}, 'failure')).toBe(false);
    expect(emitted[0]).toMatchObject({
      kind: 'process_started',
      data: {
        sandboxEnforcement: 'codex-cli-sandbox-policy-0.147.0',
        networkEnforcement: 'codex-cli-0.147.0-fixed-offline-config-v1',
        networkMechanism: 'server-owned-config-plus-codex-sandbox-policy',
        networkAccessClaim: 'provider-control-plane-only'
      }
    });
    expect((adapter as unknown as { contexts: Map<string, unknown> }).contexts.size).toBe(0);
    expect(callbacks).toBeDefined();
  });

  it('allows a run to tighten but never raise server-owned resource ceilings', async () => {
    const launches: ProcessLaunchSpec[] = [];
    const supervisor = { start(spec: ProcessLaunchSpec): SupervisedProcess {
      launches.push(spec);
      return { completion: Promise.resolve({ termination: 'exit', exitCode: 0, signal: null, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false, startedAt: 'a', finishedAt: 'b' }), async writeInput() {}, async cancel() {} };
    } };
    const manifest = { ...structuredClone(CODEX_EXEC_MANIFEST), id: 'resource-fixture', protocol: 'canonical-jsonl' as const, testedVersionPatterns: ['^fixture 1\\.'] };
    const adapter = new GenericJsonlAgentAdapter(manifest, supervisor);
    const base: ProviderRunContext = {
      runId: 'tightened',
      installation: { provider: 'resource-fixture', runtimeTarget: 'windows', executable: process.execPath, version: 'fixture 1.0', support: 'supported' },
      request: {
        provider: 'resource-fixture', task: 'safe', workspaceRoot: process.cwd(), runtimeTarget: 'windows',
        sandbox: 'read-only', network: 'disabled', approvalMode: 'deny',
        limits: { maxResidentMemoryBytes: 1024, maxChildProcesses: 2 },
      },
      async emit() {},
    };
    await (await adapter.start(base)).completion;
    await (await adapter.start({
      ...base, runId: 'raised', request: { ...base.request, limits: { maxResidentMemoryBytes: Number.MAX_SAFE_INTEGER, maxChildProcesses: 999 } },
    })).completion;
    expect(launches[0]?.limits).toEqual(expect.objectContaining({ maxResidentMemoryBytes: 1024, maxChildProcesses: 2 }));
    expect(launches[1]?.limits).toEqual(expect.objectContaining(PROVIDER_RESOURCE_CEILINGS));
  });

  it('rejects option-like positional prompts and model/profile argument injection', async () => {
    const supervisor = { start(): SupervisedProcess { throw new Error('must not spawn'); } };
    const installation: AgentProviderInstallation = { provider: 'opencode', runtimeTarget: 'windows', executable: process.execPath, version: 'fixture', support: 'supported' };
    const argumentManifest: AgentAdapterManifest = {
      ...structuredClone(OPENCODE_MANIFEST),
      command: { ...structuredClone(OPENCODE_MANIFEST.command), args: [...OPENCODE_MANIFEST.command.args, '{prompt}'], promptTransport: 'argument' }
    };
    const adapter = new GenericJsonlAgentAdapter(argumentManifest, supervisor, undefined, undefined, undefined, true);
    const base: ProviderRunContext = {
      runId: 'run', installation,
      request: { provider: 'opencode', task: '--auto', workspaceRoot: process.cwd(), runtimeTarget: 'windows', sandbox: 'read-only', network: 'disabled', approvalMode: 'deny' },
      async emit() {}
    };
    await expect(adapter.start(base)).rejects.toThrow('Optionspräfix');
    await expect(adapter.start({ ...base, request: { ...base.request, task: 'safe', model: '--dangerous' } })).rejects.toThrow('Modell');
  });
});
