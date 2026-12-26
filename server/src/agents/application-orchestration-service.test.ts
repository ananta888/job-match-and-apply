import { profileTimings } from '../services/profile-timing.js';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentRunHandle, AgentRunRequest, ProviderRunContext } from '../ports/agent-runner.js';
import { OpenRouterHttpAgentAdapter } from './openrouter-http-adapter.js';
import { AgentControlCenter } from './agent-control-center.js';
import {
  ApplicationAgentOrchestrationService,
  type ApplicationOrchestrationGateAuthority,
  type ApplicationOrchestrationInputResolver,
  type CreateApplicationOrchestrationInput,
} from './application-orchestration-service.js';
import {
  JsonApplicationOrchestrationStore,
  MemoryApplicationOrchestrationStore,
  type ApplicationOrchestrationRecord,
} from './application-orchestration-store.js';
import { AgentArtifactStore } from './artifact-store.js';
import { FAKE_RUNTIME_TARGET, FakeAgentProvider } from './fake-agent-provider.js';
import { MemoryAgentRunStore } from './run-store.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

function hash(value: string): string { return createHash('sha256').update(value).digest('hex'); }
async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'application-orchestration-'));
  roots.push(root);
  return root;
}

const runtimeTarget = FAKE_RUNTIME_TARGET;
const gateAuthority: ApplicationOrchestrationGateAuthority = {
  async evidenceComplete() { return { complete: true, bindingSha256: hash('verified-evidence-binding') }; },
  async verifyRevisionConfirmation({ confirmation }) {
    return { valid: true, bindingSha256: hash(`${confirmation.gate}:${confirmation.confirmationReference}`) };
  },
};
const inputResolver: ApplicationOrchestrationInputResolver = {
  async resolve({ reference }) {
    const content = reference === 'untrusted_mail'
      ? JSON.stringify([{ id: 'mail-42', sourceReference: `local:${hash('mail:mail-42')}`, trust: 'untrusted_data' }])
      : reference === 'application_case'
        ? JSON.stringify({
            primaryApplicationCaseId: 'case-42',
            candidates: [{ id: 'case-42', sourceReference: `local:${hash('case:case-42')}` }],
          })
        : reference === 'company_cases'
          ? JSON.stringify([
              { id: 'case-42', sourceReference: `local:${hash('case:case-42')}` },
              { id: 'case-43', sourceReference: `local:${hash('case:case-43')}` },
            ])
          : reference === 'tracking_events'
            ? JSON.stringify([{ applicationCaseId: 'case-42', events: [{ id: 'event-42', sourceReference: `local:${hash('tracking:event-42')}` }] }])
            : `raw server-owned ${reference}`;
    return { content, sha256: hash(content) };
  },
};
const confirmationReference = (prefix: 'r' | 'u'): string => `${prefix.repeat(32)}.${'s'.repeat(43)}`;

const finalHtml = '<!doctype html><html lang="de"><head><title>Synthetic application</title></head><body><h1>Synthetic application</h1><p>Evidence-backed synthetic content.</p></body></html>';

const employerResponseProposal = JSON.stringify({
  schemaVersion: 1,
  classification: 'interview',
  confidence: 0.88,
  selectedMailId: 'mail-42',
  sourceReferences: [`local:${hash('mail:mail-42')}`],
  caseCandidates: [{
    caseId: 'case-42', confidence: 0.82, reason: 'Servergebundene Stellenreferenz stimmt ueberein.',
    sourceReferences: [`local:${hash('mail:mail-42')}`, `local:${hash('case:case-42')}`],
    requiredDecision: 'confirm_correlation_or_leave_unassigned',
  }],
  replyDraft: {
    subject: 'Re: Einladung', body: 'Vielen Dank. Ich pruefe den vorgeschlagenen Termin.', language: 'de',
    sourceReferences: [`local:${hash('mail:mail-42')}`],
    requiredDecision: 'review_edit_or_dismiss',
  },
});

it('lets a slow step finish inside the silent reserve without starting a second request',async()=>{
  const root = await temporaryRoot();
  class LateStyle extends RoleOutputProvider {
    override start(context:ProviderRunContext) {
      if (context.request.metadata?.nodeId === 'style') {
        return new FakeAgentProvider({steps:[{kind:'agent_message_completed',delayMs:1100,data:{text:'Stil geprüft'}}]}).start(context);
      }
      return super.start(context);
    }
  }
  const center = new AgentControlCenter(new MemoryAgentRunStore(),[new LateStyle()],
    {maxParallel:2,maxParallelPerProvider:2,allowedWorkspaceRoots:[root]});
  try {
    const service = new ApplicationAgentOrchestrationService(center,new AgentArtifactStore(join(root,'artifacts')),
      new MemoryApplicationOrchestrationStore(),gateAuthority,inputResolver,{runPersistenceProtection:'ephemeral',
        pollIntervalMs:5,timeouts:async()=>({style:1000})});
    const result = await waitForStatus(service,(await service.create(applicationInput(root))).id);
    expect(result.status).toBe('succeeded');
    const style = result.nodes.find(node=>node.nodeId==='style')!;
    expect(style).toMatchObject({estimateMs:1000,timeoutMs:1500,attempts:1});
    expect(style.runIds).toHaveLength(1);
    expect(style.budget!.wallTimeMs).toBeGreaterThan(1000);
  } finally { await center.dispose(); }
});

it('recovers a slow style review, learns from the timeout and leaves skipped steps on their own limits', async () => {
  const root = await temporaryRoot();
  class SlowStyle extends RoleOutputProvider {
    private slow = true;
    override start(context:ProviderRunContext) {
      if (this.slow && context.request.metadata?.nodeId === 'style') {
        this.slow = false;
        return new FakeAgentProvider({steps:[{kind:'agent_message_completed',delayMs:1900,data:{text:'late'}}]}).start(context);
      }
      return super.start(context);
    }
  }
  const center = new AgentControlCenter(new MemoryAgentRunStore(),[new SlowStyle()],
    {maxParallel:2,maxParallelPerProvider:2,allowedWorkspaceRoots:[root]});
  try {
    const store = new MemoryApplicationOrchestrationStore();
    const service = new ApplicationAgentOrchestrationService(center,new AgentArtifactStore(join(root,'artifacts')),
      store,gateAuthority,inputResolver,{runPersistenceProtection:'ephemeral',pollIntervalMs:5,
        timeouts:async()=>({style:1000,finalizer:25000})});
    const input = applicationInput(root);
    const stopped = await waitForStatus(service,(await service.create(input)).id);
    expect(stopped.failureReason).toBe('budget_exceeded:wallTimeMs');
    const original = stopped.nodes.find(n=>n.nodeId === 'style')!;
    expect(original.budget!.wallTimeMs).toBeGreaterThan(1500);
    expect(original.runIds).toHaveLength(1);
    expect(profileTimings([stopped],[{id:'case-42',documentType:'cover_letter'}],40).summary
      .find(row=>row.node==='style')?.timeoutFloor).toBe(1500);
    const slowId = original.runIds[0]!;
    await expect.poll(async () => (await center.get(slowId))?.state).toBe('cancelled');
    const events = await center.events(slowId);
    expect(events.filter(e=>e.kind==='run_completed').map(e=>e.data.state)).toEqual(['cancelled']);
    expect(events.map(e=>e.sequence)).toEqual(events.map((_,i)=>i+1));
    const old = {...stopped,nodes:stopped.nodes.map(n => n.nodeId !== 'style' ? n :
      {...n,status:'policy_blocked' as const,failureCategory:'policy_blocked',reason:'budget_exceeded:walltimems',estimateMs:undefined,timeoutMs:11000,
        budget:{...n.budget!,wallTimeMs:11007}})};
    const timings = profileTimings([old],[{id:'case-42',documentType:'cover_letter'}],40);
    expect(timings.forRun({...input,roleSettings:old.runConfig!.roleSettings}).style).toBe(16000);
    expect(timings.summary.some(row=>row.node==='finalizer')).toBe(false);
    const settled = (await service.get(stopped.id))!;
    await store.compareAndSwap({...old,revision:settled.revision+1},settled.revision);
    const retry = await waitForStatus(service,(await service.retryNode(stopped.id,'style')).id);
    expect(retry.status).toBe('succeeded');
    expect(retry.nodes.find(n=>n.nodeId==='style')?.timeoutMs).toBe(33000);
    expect(retry.nodes.find(n=>n.nodeId==='finalizer')).toMatchObject({estimateMs:25000,timeoutMs:37500});
    expect(retry.nodes.slice(0,3).map(n=>n.runIds)).toEqual(stopped.nodes.slice(0,3).map(n=>n.runIds));
  } finally { await center.dispose(); }
});

it('triples only the original estimate on manual retries without compounding',async () => {
  const root = await temporaryRoot();
  class SlowProvider extends RoleOutputProvider {
    private attempts = 0;
    override start(context:ProviderRunContext) {
      if (++this.attempts <= 2) {
        return new FakeAgentProvider({steps:[],outcome:{state:'timed_out'}}).start(context);
      }
      return super.start(context);
    }
  }
  const center = new AgentControlCenter(new MemoryAgentRunStore(),[new SlowProvider()],
    {maxParallel:2,maxParallelPerProvider:2,allowedWorkspaceRoots:[root]});
  try {
    const service = new ApplicationAgentOrchestrationService(center,new AgentArtifactStore(join(root,'artifacts')),
      new MemoryApplicationOrchestrationStore(),gateAuthority,inputResolver,{runPersistenceProtection:'ephemeral',
        pollIntervalMs:2,timeouts:async()=>({evidence:14000,author:22000})});
    const stopped = await waitForStatus(service,(await service.create(applicationInput(root))).id);
    expect(stopped.nodes[0]).toMatchObject({failureCategory:'timeout',estimateMs:14000,timeoutMs:21000});
    const repeated = await waitForStatus(service,(await service.retryNode(stopped.id,'evidence')).id);
    expect(repeated.status).toBe('failed');
    expect(repeated.nodes[0]).toMatchObject({previousTimeoutMs:21000,estimateMs:14000,timeoutMs:42000});
    const resumed = await waitForStatus(service,(await service.retryNode(repeated.id,'evidence')).id);
    expect(resumed.status).toBe('succeeded');
    expect(resumed.nodes[0]).toMatchObject({previousTimeoutMs:42000,estimateMs:14000,timeoutMs:42000});
    expect(resumed.nodes[1]?.timeoutMs).toBe(33000);
    expect((await center.get(resumed.nodes[0]!.runIds[0]!))?.request.limits?.wallTimeMs).toBe(42000);
  } finally { await center.dispose(); }
});

it('sends masked text to all five roles and renders structured content with the local sender', async () => {
  const root = await temporaryRoot();
  const identity = {mode:'real',fullName:'Alex Muster',email:'alex@example.org',location:'Ulm',phone:'',linkedin:''};
  const calls: string[] = [];
  class ContentProvider extends FakeAgentProvider {
    override start(context: ProviderRunContext): Promise<AgentRunHandle> {
      calls.push(JSON.stringify(context.request));
      const token = /Arbeit bei (\[\[P_[a-f0-9]+\]\])/.exec(context.request.task)?.[1];
      const text = context.request.metadata?.nodeRole === 'finalizer'
        ? JSON.stringify({title:'Lebenslauf',sections:[{heading:'Praxis',paragraphs:['Arbeit bei ' + token]}]})
        : 'Nachweis für Arbeit bei ' + token;
      return new FakeAgentProvider({steps:[{kind:'agent_message_completed', data:{text}}]}).start(context);
    }
  }
  const center = new AgentControlCenter(new MemoryAgentRunStore(), [new ContentProvider()],
    {maxParallel:2, maxParallelPerProvider:2, allowedWorkspaceRoots:[root]});
  const artifacts = new AgentArtifactStore(join(root, 'artifacts'));
  const service = new ApplicationAgentOrchestrationService(center, artifacts, new MemoryApplicationOrchestrationStore(),
    gateAuthority, {resolve: async args => args.reference === 'application_case'
      ? {content:JSON.stringify({documentType:'cv', identity})} : inputResolver.resolve(args)},
    {runPersistenceProtection:'ephemeral', pollIntervalMs:2});
  const created = await service.create({...applicationInput(root), prompt:'Arbeit bei Musterfirma',
    documentPrivacy:{ key:'local-test-key', rules:{name:true,address:true,contact:true,extra:'Musterfirma'}, facts:[] }});
  const done = await waitForStatus(service, created.id);
  expect(done.status).toBe('succeeded');
  expect(calls).toHaveLength(5);
  expect(calls.join('')).not.toMatch(/Alex Muster|Musterfirma|alex@example|local-test-key|retryInput/);
  const ref = done.artifactRefs.find(item => item.outputRef === 'final_html')!;
  const html = (await artifacts.read(ref.artifactId)).content.toString('utf8');
  expect(html).toContain('Alex Muster');
  expect(html).toContain('Arbeit bei Musterfirma');
  expect(html).not.toContain('[[P_');
  await center.dispose();
});

const nextActionsProposal = JSON.stringify({
  schemaVersion: 1,
  companyKey: 'example-ag',
  suggestions: [{
    id: 'follow-up-case-42', applicationCaseId: 'case-42', kind: 'follow_up',
    title: 'Rueckfrage pruefen', reason: 'Ein servergebundenes Trackingereignis liegt vor.', confidence: 0.8,
    sourceReferences: [`local:${hash('case:case-42')}`, `local:${hash('tracking:event-42')}`],
    requiredDecision: 'confirm_reminder_or_dismiss',
  }],
  conflicts: [],
});

function applicationProvider(): FakeAgentProvider {
  return new FakeAgentProvider({
    steps: [{ kind: 'agent_message_completed', data: { text: finalHtml } }],
    outcome: { state: 'succeeded' },
  });
}

class RoleOutputProvider extends FakeAgentProvider {
  override start(context: ProviderRunContext): Promise<AgentRunHandle> {
    const role = String(context.request.metadata?.nodeRole ?? 'unknown');
    const text = role === 'finalizer' ? finalHtml : `${role} review variant`;
    return new FakeAgentProvider({
      steps: role === 'finalizer' ? [
        { kind: 'agent_message_completed', data: { text: 'Zwischenstand: Die finale Fassung wird geprüft.' } },
        { kind: 'agent_message_completed', data: { text } },
      ] : [{ kind: 'agent_message_completed', data: { text } }],
      outcome: { state: 'succeeded' },
    }).start(context);
  }
}

function applicationInput(root: string): CreateApplicationOrchestrationInput {
  return {
    workflowId: 'evidence-application-package',
    providerId: 'fake',
    workspaceRoot: root,
    runtimeTarget,
    ownerId: 'local-user',
    prompt: 'Prepare the application for Frank Example <frank.private@example.test>.',
    scope: {
      applicationCaseId: 'case-42',
      applicationCaseRevision: 7,
      jobId: 'job-42',
      companyKey: 'example-ag',
      documentRevisionId: 'document-revision-7',
      workspaceRootId: 'workspace-local',
      identityMode: 'real',
    },
    claimIds: ['claim-verified-1'],
    reviewIds: ['review-ats-1', 'review-style-1'],
  };
}

async function waitForStatus(
  service: ApplicationAgentOrchestrationService,
  id: string,
  accepted: readonly string[] = ['succeeded', 'failed', 'waiting_for_gate', 'cancelled'],
): Promise<ApplicationOrchestrationRecord> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const value = await service.get(id);
    if (value && accepted.includes(value.status)) return value;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('orchestration_did_not_settle');
}

describe('ApplicationAgentOrchestrationService root domain tools', () => {
  async function runWithCodexProvider(rootDomainToolsAvailable?: () => Promise<boolean>) {
    const root = await temporaryRoot();
    const requests: AgentRunRequest[] = [];
    // Only codex-exec reaches the root-tool path at all.
    const provider = new FakeAgentProvider({
      steps: [{ kind: 'agent_message_completed', data: { text: finalHtml } }],
      outcome: { state: 'succeeded' },
    }, 'codex-exec');
    const center = new AgentControlCenter(new MemoryAgentRunStore(), [provider], {
      maxParallel: 2, maxParallelPerProvider: 2, allowedWorkspaceRoots: [root],
    });
    const observed = {
      enqueue: center.enqueue.bind(center),
      get: center.get.bind(center),
      events: center.events.bind(center),
      cancel: center.cancel.bind(center),
    };
    const service = new ApplicationAgentOrchestrationService(
      { ...observed, enqueue: async (request) => { requests.push(structuredClone(request)); return observed.enqueue(request); } },
      new AgentArtifactStore(join(root, 'artifacts')), new MemoryApplicationOrchestrationStore(),
      gateAuthority, inputResolver,
      {
        runPersistenceProtection: 'ephemeral', maxParallelNodes: 2, pollIntervalMs: 2,
        ...(rootDomainToolsAvailable ? { rootDomainToolsAvailable } : {}),
      },
    );
    const created = await service.create({ ...applicationInput(root), providerId: 'codex-exec' });
    const settled = await waitForStatus(service, created.id);
    return { settled, requests };
  }

  it('falls back to prompt context when the installation cannot serve root tools', async () => {
    // Previously this demanded tools the provider could not supply, so the node
    // failed with required_root_domain_tools_unavailable while every provider
    // without the bridge quietly succeeded on prompt context alone.
    const { settled, requests } = await runWithCodexProvider(async () => false);
    expect(requests[0]?.metadata?.requiredRootMcpTools).toEqual([]);
    expect(settled.nodes[0]?.status).not.toBe('failed');
  });

  it('does not request redundant workflow tools when every role input is materialized', async () => {
    const { requests } = await runWithCodexProvider(async () => true);
    expect(requests[0]?.metadata?.requiredRootMcpTools).toEqual([]);
    expect(requests[0]?.approvalMode).toBe('deny');
  });

  it('treats an unconfigured or failing probe as unavailable rather than failing the run', async () => {
    const unconfigured = await runWithCodexProvider();
    expect(unconfigured.requests[0]?.metadata?.requiredRootMcpTools).toEqual([]);
    const failing = await runWithCodexProvider(async () => { throw new Error('discovery_unavailable'); });
    expect(failing.requests[0]?.metadata?.requiredRootMcpTools).toEqual([]);
    expect(failing.settled.nodes[0]?.status).not.toBe('failed');
  });
});

describe('ApplicationAgentOrchestrationService', () => {
  it('executes the Evidence/Author/ATS/Style/Finalizer DAG as separate, bounded AgentControlCenter runs', async () => {
    const root = await temporaryRoot();
    let active = 0; let maximum = 0;
    class TrackingProvider extends FakeAgentProvider {
      override async start(context: ProviderRunContext): Promise<AgentRunHandle> {
        active += 1; maximum = Math.max(maximum, active);
        const handle = await super.start(context);
        return { ...handle, completion: handle.completion.finally(() => { active -= 1; }) };
      }
    }
    const provider = new TrackingProvider({
      steps: [
        { delayMs: 15, kind: 'agent_message_completed', data: { text: finalHtml } },
        { kind: 'usage_updated', data: { inputTokens: 20, outputTokens: 10 } },
      ],
      outcome: { state: 'succeeded' },
    });
    const center = new AgentControlCenter(new MemoryAgentRunStore(), [provider], {
      maxParallel: 2, maxParallelPerProvider: 2, allowedWorkspaceRoots: [root],
    });
    const artifactStore = new AgentArtifactStore(join(root, 'artifacts'));
    const service = new ApplicationAgentOrchestrationService(
      center, artifactStore, new MemoryApplicationOrchestrationStore(), gateAuthority, {resolve: async args => args.reference === 'candidate_evidence'
        ? {content: JSON.stringify({claims: [{id: 'claim-verified-1', evidenceRefs: ['source-synthetic']}]})}
        : inputResolver.resolve(args)},
      { runPersistenceProtection: 'ephemeral', maxParallelNodes: 2, pollIntervalMs: 2 },
    );

    const created = await service.create({...applicationInput(root), reasoning: 'high', model: 'synthetic/model'});
    expect(created.status).toBe('queued');
    expect(created.redactedSummary).not.toContain('Frank');
    const completed = await waitForStatus(service, created.id);

    expect(completed.status).toBe('succeeded');
    expect(completed.nodes.map((node) => [node.nodeId, node.role, node.status])).toEqual([
      ['evidence', 'evidence_reviewer', 'succeeded'],
      ['author', 'author', 'succeeded'],
      ['ats', 'ats_reviewer', 'succeeded'],
      ['style', 'recruiter_style_reviewer', 'succeeded'],
      ['finalizer', 'finalizer', 'succeeded'],
    ]);
    expect(Object.values(completed.nodeRunIds).flat()).toHaveLength(5);
    expect(completed.artifactRefs).toHaveLength(5);
    expect(completed.artifactRefs.every((artifact) => artifact.lifecycle === 'proposed')).toBe(true);
    expect(maximum).toBe(2);

    const runs = await center.list();
    expect(runs).toHaveLength(5);
    for (const run of runs) {
      expect(run.request.metadata).toMatchObject({
        orchestrationId: created.id,
        workflowId: 'evidence-application-package',
        producesSuggestionsOnly: true,
      });
      expect(typeof run.request.metadata?.nodeRole).toBe('string');
      expect(run.request.network).toBe('disabled');
      expect(run.request.sandbox).toBe('read-only');
    }
    for (const role of ['author', 'ats_reviewer', 'recruiter_style_reviewer', 'finalizer']) {
      const run = runs.find((candidate) => candidate.request.metadata?.nodeRole === role);
      expect(run?.request.task).toContain('<input reference="candidate_evidence">');
      expect(run?.request.metadata?.reasoning).toBe('high');
      expect(run?.request.metadata?.allowedEvidenceIds).toEqual(['claim-verified-1', 'source-synthetic']);
      expect(run?.request.model).toBe('synthetic/model');
      expect(run?.request.task).toContain('<input reference="job">');
    }
    for (const role of ['author', 'recruiter_style_reviewer', 'finalizer']) {
      const run = runs.find((candidate) => candidate.request.metadata?.nodeRole === role);
      expect(run?.request.task).toContain('<input reference="style_profile">');
    }
    const finalizer = runs.find((run) => run.request.metadata?.nodeRole === 'finalizer');
    expect(finalizer?.request.task).toContain('Evidence-backed synthetic content');
    expect(finalizer?.request.task).toContain('Combine the available reviews');
    expect(finalizer?.request.task).toContain('Document: CV');
    expect(finalizer?.request.metadata?.outputRefs).toEqual(['document_content']);
    expect(finalizer?.request.metadata?.maxOutputTokens).toBe(50_000);
    expect(finalizer?.request.task).not.toContain('preserve supported content and evidence annotations');
    expect(finalizer?.request.task).toContain('Closed output contract (mandatory)');
    expect(finalizer?.request.task).toContain('no HTML, CSS');
    expect(finalizer?.request.task).toContain('Return exactly one JSON object');
    const finalArtifact = completed.artifactRefs.find((artifact) => artifact.outputRef === 'final_html')!;
    expect(await artifactStore.get(finalArtifact.artifactId)).toMatchObject({
      kind: 'application-final-html', mediaType: 'text/html; charset=utf-8', lifecycle: 'proposed',
      provenance: {
        reviewIds: expect.arrayContaining([
          'review-ats-1', 'review-style-1',
        ]),
      },
    });
    expect((await artifactStore.read(finalArtifact.artifactId)).content.toString('utf8')).toMatch(/^<!doctype html>/i);
    for (const reference of completed.artifactRefs) {
      expect(await artifactStore.get(reference.artifactId)).toMatchObject({ lifecycle: 'proposed' });
    }
  });

  it('honours classified retries and creates a new AgentRun for every attempt', async () => {
    const root = await temporaryRoot();
    let starts = 0;
    class FlakyProvider extends FakeAgentProvider {
      override async start(context: ProviderRunContext): Promise<AgentRunHandle> {
        starts += 1;
        if (starts !== 1) return super.start(context);
        const completion = (async () => {
          await context.emit({ kind: 'process_started', data: { pid: 0, synthetic: true } });
          const failure = { code: 'transport_interrupted', message: 'transport_interrupted', retryable: true };
          await context.emit({ kind: 'run_completed', data: { state: 'failed', failure } });
          return { state: 'failed' as const, failure };
        })();
        return { runId: context.runId, completion };
      }
    }
    const center = new AgentControlCenter(new MemoryAgentRunStore(), [new FlakyProvider({
      steps: [{ kind: 'agent_message_completed', data: { text: finalHtml } }], outcome: { state: 'succeeded' },
    })], {
      maxParallel: 2, maxParallelPerProvider: 2, allowedWorkspaceRoots: [root],
    });
    const service = new ApplicationAgentOrchestrationService(
      center, new AgentArtifactStore(join(root, 'artifacts')), new MemoryApplicationOrchestrationStore(), gateAuthority, inputResolver,
      { runPersistenceProtection: 'ephemeral', pollIntervalMs: 2, delay: async () => undefined },
    );
    const created = await service.create({
      workflowId: 'guided-job-analysis', providerId: 'fake', workspaceRoot: root, runtimeTarget, ownerId: 'local-user',
      prompt: 'Explain the deterministic ranking.', scope: { identityMode: 'none', workspaceRootId: 'workspace-local' },
    });
    const completed = await waitForStatus(service, created.id);
    expect(completed.status).toBe('succeeded');
    expect(completed.nodeRunIds['source-analysis']).toHaveLength(2);
    expect(completed.nodeRunIds['evidence-ranking']).toHaveLength(1);
    expect(starts).toBe(3);
  });

  it('runs the finalizer without consulting a browser user-input confirmation', async () => {
    const root = await temporaryRoot();
    const verify = vi.fn(gateAuthority.verifyRevisionConfirmation);
    const center = new AgentControlCenter(new MemoryAgentRunStore(), [applicationProvider()], {
      maxParallel: 2, maxParallelPerProvider: 2, allowedWorkspaceRoots: [root],
    });
    const service = new ApplicationAgentOrchestrationService(
      center, new AgentArtifactStore(join(root, 'artifacts')), new MemoryApplicationOrchestrationStore(),
      { ...gateAuthority, verifyRevisionConfirmation: verify }, inputResolver,
      { runPersistenceProtection: 'ephemeral', maxParallelNodes: 2, pollIntervalMs: 2 },
    );
    const input = applicationInput(root);
    input.confirmations = [{
      nodeId: 'finalizer', gate: 'user_input', applicationCaseId: 'case-42', applicationCaseRevision: 6,
      confirmationReference: confirmationReference('u'),
    }];
    const created = await service.create(input);
    const completed = await waitForStatus(service, created.id);
    expect(completed.status).toBe('succeeded');
    expect(completed.unresolvedGates).toEqual([]);
    expect(completed.nodeRunIds.finalizer).toHaveLength(1);
    expect(Object.values(completed.nodeRunIds).flat()).toHaveLength(5);
    expect(verify).not.toHaveBeenCalled();
  });

  it('keeps classified retry limits on the gate-resume path', async () => {
    const root = await temporaryRoot();
    let responseAttempts = 0;
    class GateRetryProvider extends FakeAgentProvider {
      override start(context: ProviderRunContext): Promise<AgentRunHandle> {
        if (context.request.metadata?.nodeRole === 'response_drafter' && ++responseAttempts === 1) {
          const completion = (async () => {
            await context.emit({ kind: 'process_started', data: { pid: 0, synthetic: true } });
            const failure = { code: 'transport_interrupted', message: 'transport_interrupted', retryable: true };
            await context.emit({ kind: 'run_completed', data: { state: 'failed', failure } });
            return { state: 'failed' as const, failure };
          })();
          return Promise.resolve({ runId: context.runId, completion });
        }
        return new FakeAgentProvider({
          steps: [{ kind: 'agent_message_completed', data: { text: context.request.metadata?.nodeRole === 'response_drafter'
            ? employerResponseProposal : 'bounded response proposal' } }],
          outcome: { state: 'succeeded' },
        }).start(context);
      }
    }
    const center = new AgentControlCenter(new MemoryAgentRunStore(), [new GateRetryProvider()], {
      maxParallel: 1, maxParallelPerProvider: 1, allowedWorkspaceRoots: [root],
    });
    const service = new ApplicationAgentOrchestrationService(
      center, new AgentArtifactStore(join(root, 'artifacts')), new MemoryApplicationOrchestrationStore(),
      gateAuthority, inputResolver,
      { runPersistenceProtection: 'ephemeral', pollIntervalMs: 2, delay: async () => undefined },
    );
    const created = await service.create({
      workflowId: 'employer-response-triage', providerId: 'fake', workspaceRoot: root, runtimeTarget,
      ownerId: 'local-user', prompt: 'Propose, do not send.',
      scope: {
        applicationCaseId: 'case-42', applicationCaseRevision: 7, jobId: 'job-42', companyKey: 'example-ag',
        mailId: 'mail-42', identityMode: 'real', workspaceRootId: 'workspace-local',
      },
    });
    const waiting = await waitForStatus(service, created.id);
    expect(waiting.nodeRunIds.respond).toEqual([]);
    await service.continue(created.id, [{
      nodeId: 'respond', gate: 'user_input', applicationCaseId: 'case-42', applicationCaseRevision: 7,
      confirmationReference: confirmationReference('u'),
    }]);
    const completed = await waitForStatus(service, created.id);
    expect(completed.status).toBe('succeeded');
    expect(completed.nodeRunIds.respond).toHaveLength(2);
    expect(responseAttempts).toBe(2);
  });

  it('persists company next actions only as a scope-bound typed proposal', async () => {
    const root = await temporaryRoot();
    const center = new AgentControlCenter(new MemoryAgentRunStore(), [new FakeAgentProvider({
      steps: [{ kind: 'agent_message_completed', data: { text: nextActionsProposal } }],
      outcome: { state: 'succeeded' },
    })], {
      maxParallel: 1, maxParallelPerProvider: 1, allowedWorkspaceRoots: [root],
    });
    const artifacts = new AgentArtifactStore(join(root, 'artifacts'));
    const service = new ApplicationAgentOrchestrationService(
      center, artifacts, new MemoryApplicationOrchestrationStore(), gateAuthority, inputResolver,
      { runPersistenceProtection: 'ephemeral', pollIntervalMs: 2 },
    );
    const created = await service.create({
      workflowId: 'application-next-actions', providerId: 'fake', workspaceRoot: root, runtimeTarget,
      ownerId: 'local-user', prompt: 'Nur Vorschlaege erzeugen.',
      scope: { companyKey: 'example-ag', identityMode: 'real', workspaceRootId: 'workspace-local' },
    });
    const completed = await waitForStatus(service, created.id);
    expect(completed.status).toBe('succeeded');
    const reference = completed.artifactRefs.find((candidate) => candidate.outputRef === 'suggestions')!;
    expect(await artifacts.get(reference.artifactId)).toMatchObject({
      kind: 'application-next-actions-proposal', mediaType: 'application/json', lifecycle: 'proposed',
    });
    const projection = JSON.parse((await artifacts.read(reference.artifactId)).content.toString('utf8')) as Record<string, unknown>;
    expect(projection).toMatchObject({ contract: 'application-next-actions-proposal', contractVersion: '1.0' });
    expect(projection.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('does not add a retry for the finalizer side-effect node', async () => {
    const root = await temporaryRoot();
    class FinalizerFailureProvider extends FakeAgentProvider {
      override start(context: ProviderRunContext): Promise<AgentRunHandle> {
        if (context.request.metadata?.nodeRole === 'finalizer') {
          return new FakeAgentProvider({
            steps: [],
            outcome: {
              state: 'failed',
              failure: { code: 'transport_interrupted', message: 'transport_interrupted', retryable: true },
            },
          }).start(context);
        }
        return new FakeAgentProvider({
          steps: [{ kind: 'agent_message_completed', data: { text: 'same reviewer proposal' } }],
          outcome: { state: 'succeeded' },
        }).start(context);
      }
    }
    const center = new AgentControlCenter(new MemoryAgentRunStore(), [new FinalizerFailureProvider()], {
      maxParallel: 2, maxParallelPerProvider: 2, allowedWorkspaceRoots: [root],
    });
    const service = new ApplicationAgentOrchestrationService(
      center, new AgentArtifactStore(join(root, 'artifacts')), new MemoryApplicationOrchestrationStore(),
      gateAuthority, inputResolver,
      { runPersistenceProtection: 'ephemeral', pollIntervalMs: 2, delay: async () => undefined },
    );
    const created = await service.create(applicationInput(root));
    const completed = await waitForStatus(service, created.id);
    expect(completed.status).toBe('failed');
    expect(completed.nodeRunIds.finalizer).toHaveLength(1);
  });

  it.each([
    ['wallTimeMs', 10 * 60_000],
    ['tokens', 12_000],
    ['costMicros', 4_000_000],
    ['toolCalls', 8],
    ['iterations', 4],
  ] as const)('fails gate continuation closed when cumulative %s budget is exhausted', async (key, limit) => {
    const root = await temporaryRoot();
    const store = new MemoryApplicationOrchestrationStore();
    const center = new AgentControlCenter(new MemoryAgentRunStore(), [applicationProvider()], {
      maxParallel: 2, maxParallelPerProvider: 2, allowedWorkspaceRoots: [root],
    });
    const service = new ApplicationAgentOrchestrationService(
      center, new AgentArtifactStore(join(root, 'artifacts')), store, gateAuthority, inputResolver,
      { runPersistenceProtection: 'ephemeral', maxParallelNodes: 2, pollIntervalMs: 2 },
    );
    const created = await service.create({
      workflowId: 'employer-response-triage', providerId: 'fake', workspaceRoot: root, runtimeTarget,
      ownerId: 'local-user', prompt: 'Propose, do not send.',
      scope: {
        applicationCaseId: 'case-42', applicationCaseRevision: 7, jobId: 'job-42', companyKey: 'example-ag',
        mailId: 'mail-42', identityMode: 'real', workspaceRootId: 'workspace-local',
      },
    });
    const waiting = await waitForStatus(service, created.id);
    const saturated: ApplicationOrchestrationRecord = {
      ...waiting,
      revision: waiting.revision + 1,
      budget: { ...waiting.budget, [key]: limit },
      updatedAt: new Date(Date.parse(waiting.updatedAt) + 1).toISOString(),
    };
    await store.compareAndSwap(saturated, waiting.revision);

    await expect(service.continue(created.id, [{
      nodeId: 'respond', gate: 'user_input', applicationCaseId: 'case-42', applicationCaseRevision: 7,
      confirmationReference: confirmationReference('u'),
    }])).rejects.toThrow(`budget_exceeded:${key}`);
    expect(await service.get(created.id)).toMatchObject({ status: 'failed', failureReason: `budget_exceeded:${key}` });
    expect((await center.list())).toHaveLength(2);
  });

  it('cancels a live node on observed usage overrun and never starts downstream nodes', async () => {
    const root = await temporaryRoot();
    const provider = new FakeAgentProvider({
      steps: [
        { kind: 'usage_updated', data: { inputTokens: 6_001, outputTokens: 0 } },
        { delayMs: 80, kind: 'agent_message_completed', data: { text: 'late result' } },
      ],
      outcome: { state: 'succeeded' },
    });
    const center = new AgentControlCenter(new MemoryAgentRunStore(), [provider], {
      maxParallel: 1, maxParallelPerProvider: 1, allowedWorkspaceRoots: [root],
    });
    const service = new ApplicationAgentOrchestrationService(
      center, new AgentArtifactStore(join(root, 'artifacts')), new MemoryApplicationOrchestrationStore(),
      gateAuthority, inputResolver, { runPersistenceProtection: 'ephemeral', pollIntervalMs: 2 },
    );
    const created = await service.create({
      workflowId: 'guided-job-analysis', providerId: 'fake', workspaceRoot: root, runtimeTarget, ownerId: 'local-user',
      prompt: 'Inspect live usage.', scope: { identityMode: 'none', workspaceRootId: 'workspace-local' },
    });
    const completed = await waitForStatus(service, created.id);
    expect(completed).toMatchObject({ status: 'failed', failureReason: 'budget_exceeded:tokens' });
    expect(completed.nodes.find((node) => node.nodeId === 'source-analysis')).toMatchObject({ status: 'policy_blocked' });
    expect(completed.nodeRunIds['evidence-ranking']).toEqual([]);
    expect(completed.artifactRefs).toEqual([]);
  });

  it('rejects a terminal overrun before creating an artifact or starting another node', async () => {
    const root = await temporaryRoot();
    const provider = new FakeAgentProvider({
      steps: [
        { kind: 'agent_message_completed', data: { text: 'must not become an artifact' } },
        { kind: 'usage_updated', data: { inputTokens: 5_001, outputTokens: 0 } },
      ],
      outcome: { state: 'succeeded' },
    });
    const center = new AgentControlCenter(new MemoryAgentRunStore(), [provider], {
      maxParallel: 1, maxParallelPerProvider: 1, allowedWorkspaceRoots: [root],
    });
    const service = new ApplicationAgentOrchestrationService(
      center, new AgentArtifactStore(join(root, 'artifacts')), new MemoryApplicationOrchestrationStore(),
      gateAuthority, inputResolver, { runPersistenceProtection: 'ephemeral', pollIntervalMs: 2 },
    );
    const created = await service.create({
      workflowId: 'guided-job-analysis', providerId: 'fake', workspaceRoot: root, runtimeTarget, ownerId: 'local-user',
      prompt: 'Inspect terminal usage.', scope: { identityMode: 'none', workspaceRootId: 'workspace-local' },
    });
    const completed = await waitForStatus(service, created.id);
    expect(completed).toMatchObject({ status: 'failed', failureReason: 'budget_exceeded:tokens' });
    expect(completed.nodeRunIds['evidence-ranking']).toEqual([]);
    expect(completed.artifactRefs).toEqual([]);
  });

  it('passes distinct complementary ATS/style reviews directly to the finalizer', async () => {
    const root = await temporaryRoot();
    const center = new AgentControlCenter(new MemoryAgentRunStore(), [new RoleOutputProvider()], {
      maxParallel: 2, maxParallelPerProvider: 2, allowedWorkspaceRoots: [root],
    });
    const service = new ApplicationAgentOrchestrationService(
      center, new AgentArtifactStore(join(root, 'artifacts')), new MemoryApplicationOrchestrationStore(),
      gateAuthority, inputResolver,
      { runPersistenceProtection: 'ephemeral', maxParallelNodes: 2, pollIntervalMs: 2 },
    );
    const created = await service.create(applicationInput(root));
    const completed = await waitForStatus(service, created.id);
    expect(completed.status).toBe('succeeded');
    expect(completed.conflicts).toEqual([]);
    expect(completed.nodeRunIds.finalizer).toHaveLength(1);
    const finalizer = (await center.list()).find((run) => run.request.metadata?.nodeRole === 'finalizer');
    expect(finalizer?.request.task).toContain('ats_reviewer review variant');
    expect(finalizer?.request.task).toContain('recruiter_style_reviewer review variant');
  });

  it('persists only prompt hashes/safe summaries and recovers active JSON records as orphaned without PID adoption', async () => {
    const root = await temporaryRoot();
    const orchestrationRoot = join(root, 'orchestrations');
    const store = new JsonApplicationOrchestrationStore(orchestrationRoot);
    const center = new AgentControlCenter(new MemoryAgentRunStore(), [new FakeAgentProvider()], {
      maxParallel: 1, maxParallelPerProvider: 1, allowedWorkspaceRoots: [root],
    });
    const privatePrompt = 'Contact Frank Private via frank.private@example.test and +49 170 1234567.';
    const privateResolver: ApplicationOrchestrationInputResolver = {
      async resolve({ reference }) { return { content: `PRIVATE-CANDIDATE-DATA:${reference}:Frank Private` }; },
    };
    const service = new ApplicationAgentOrchestrationService(
      center, new AgentArtifactStore(join(root, 'artifacts')), store, gateAuthority, privateResolver,
      { runPersistenceProtection: 'ephemeral', pollIntervalMs: 2 },
    );
    const created = await service.create({
      workflowId: 'guided-job-analysis', providerId: 'fake', workspaceRoot: root, runtimeTarget, ownerId: 'local-user',
      prompt: privatePrompt, scope: { identityMode: 'none', workspaceRootId: 'workspace-local' },
    });
    await waitForStatus(service, created.id);
    const persisted = (await Promise.all((await readdir(orchestrationRoot)).map((name) => readFile(join(orchestrationRoot, name), 'utf8')))).join('\n');
    expect(persisted).not.toContain(privatePrompt);
    expect(persisted).not.toContain('frank.private@example.test');
    expect(persisted).not.toContain('PRIVATE-CANDIDATE-DATA');
    expect(persisted).toContain(hash(privatePrompt));

    const completed = (await store.get(created.id))!;
    const active: ApplicationOrchestrationRecord = {
      ...completed,
      id: 'restart-canary',
      revision: 0,
      status: 'running',
      nodes: completed.nodes.map((node, index) => index === 0 ? { ...node, status: 'running' } : { ...node, status: 'pending' }),
      nodeRunIds: Object.fromEntries(completed.nodes.map((node) => [node.nodeId, [...node.runIds]])),
      artifactRefs: completed.nodes.flatMap((node) => node.artifacts),
      createdAt: '2026-08-14T10:00:00.000Z',
      updatedAt: '2026-08-14T10:01:00.000Z',
      finishedAt: undefined,
      failureReason: undefined,
      recovery: undefined,
    };
    await store.create(active);
    const recovered = await store.recoverOrphaned(new Date('2026-08-14T11:00:00.000Z'));
    expect(recovered).toEqual(['restart-canary']);
    expect(await store.get('restart-canary')).toMatchObject({
      status: 'orphaned',
      failureReason: 'server_restart_no_pid_adoption',
      recovery: { processAdoptionAllowed: false, reason: 'server_restart_no_pid_adoption' },
    });
  });
});

it('retries with the frozen raw sections instead of resolving changed candidate inputs', async () => {
  const root = await temporaryRoot();
  let changed = false;
  const resolver: ApplicationOrchestrationInputResolver = {resolve: async args => ({content: (changed ? 'changed ' : 'original ') + args.reference})};
  let failed = false;
  class RetryProvider extends RoleOutputProvider {
    override start(context: ProviderRunContext): Promise<AgentRunHandle> {
      if (context.request.metadata?.nodeId === 'ats' && !failed) {
        failed = true;
        return new FakeAgentProvider({steps: [], outcome: {state: 'failed', failure: {code: 'validation_contract_violation', message: 'synthetic', retryable: false}}}).start(context);
      }
      return super.start(context);
    }
  }
  const center = new AgentControlCenter(new MemoryAgentRunStore(), [new RetryProvider()], {maxParallel: 2, maxParallelPerProvider: 2, allowedWorkspaceRoots: [root]});
  const service = new ApplicationAgentOrchestrationService(center, new AgentArtifactStore(join(root, 'artifacts')), new MemoryApplicationOrchestrationStore(), gateAuthority, resolver, {runPersistenceProtection: 'ephemeral', pollIntervalMs: 2});
  const input = {...applicationInput(root), roleSettings: {ats: {model: 'synthetic/frozen', reasoning: 'off' as const}}};
  const source = await service.create(input);
  const stopped = await waitForStatus(service, source.id);
  const oldNode = stopped.nodes.find(n => n.nodeId === 'ats')!;
  changed = true; input.roleSettings.ats.model = 'synthetic/changed';
  const fork = await service.retryNode(source.id, 'ats');
  const resumed = await waitForStatus(service, fork.id);
  expect(resumed.status).toBe('succeeded');
  const node = resumed.nodes.find(n => n.nodeId === 'ats')!;
  expect(node.inputDigests).toEqual(oldNode.inputDigests);
  const run = await center.get(node.runIds[0]!);
  expect(run?.request.task).toContain('original candidate_evidence');
  expect(run?.request.task).not.toContain('changed candidate_evidence');
  expect(run?.request.model).toBe('synthetic/frozen');
  expect(run?.request.metadata?.reasoning).toBe('off');
  await center.dispose();
});

it('resumes a chain interrupted by a server restart from its unfinished step', async () => {
  const root = await temporaryRoot();
  const resolver: ApplicationOrchestrationInputResolver = {resolve: async args => ({content: 'original ' + args.reference})};
  let interrupted = false;
  class InterruptedProvider extends RoleOutputProvider {
    override start(context: ProviderRunContext): Promise<AgentRunHandle> {
      if (context.request.metadata?.nodeId === 'ats' && !interrupted) {
        interrupted = true;
        return new FakeAgentProvider({steps: [], outcome: {state: 'failed', failure: {code: 'synthetic_interrupt', message: 'synthetic', retryable: false}}}).start(context);
      }
      return super.start(context);
    }
  }
  const center = new AgentControlCenter(new MemoryAgentRunStore(), [new InterruptedProvider()], {maxParallel: 2, maxParallelPerProvider: 2, allowedWorkspaceRoots: [root]});
  const store = new MemoryApplicationOrchestrationStore();
  const service = new ApplicationAgentOrchestrationService(center, new AgentArtifactStore(join(root, 'artifacts')), store, gateAuthority, resolver, {runPersistenceProtection: 'ephemeral', pollIntervalMs: 2});
  const source = await service.create(applicationInput(root));
  const stopped = await waitForStatus(service, source.id);
  // What a restart leaves behind: the chain and its open step are "orphaned", later steps pending.
  const orphaned: ApplicationOrchestrationRecord = {
    ...stopped, revision: stopped.revision + 1, status: 'orphaned', failureReason: 'server_restart_no_pid_adoption',
    nodes: stopped.nodes.map((node) => node.status === 'succeeded' ? node : { ...node, status: node.nodeId === 'ats' ? 'orphaned' : 'pending' }),
  };
  await store.compareAndSwap(orphaned, stopped.revision);
  const fork = await service.retryNode(source.id, 'ats');
  const resumed = await waitForStatus(service, fork.id);
  expect(resumed.status).toBe('succeeded');
  expect(resumed.nodes.find((node) => node.nodeId === 'evidence')?.runIds).toEqual(stopped.nodes.find((node) => node.nodeId === 'evidence')?.runIds);
  await center.dispose();
});

it('applies the measured time limit to the request, isolates models and excludes reused steps',async () => {
  const root = await temporaryRoot();
  const center = new AgentControlCenter(new MemoryAgentRunStore(),[new RoleOutputProvider()],
    {maxParallel:2,maxParallelPerProvider:2,allowedWorkspaceRoots:[root]});
  try {
    const service = new ApplicationAgentOrchestrationService(center,new AgentArtifactStore(join(root,'artifacts')),
      new MemoryApplicationOrchestrationStore(),gateAuthority,inputResolver,{runPersistenceProtection:'ephemeral',
        pollIntervalMs:2,timeouts:async()=>({evidence:14000,author:99999999})});
    const input = {...applicationInput(root),model:'synthetic/model'};
    const run = await waitForStatus(service,(await service.create(input)).id);
    const node = run.nodes[0]!;
    expect(node).toMatchObject({estimateMs:14000,timeoutMs:21000});
    expect(run.nodes[1]!.timeoutMs).toBe(900000);
    expect((await center.get(node.runIds[0]!))?.request.limits?.wallTimeMs).toBe(21000);
    const samples = [1000,7000,10000,16000,60000].map((wallTimeMs,i) => ({...run,
      nodes:[{...node,runIds:['agent-'+i],budget:{...node.budget!,wallTimeMs}}]}));
    const timings = profileTimings([...samples,samples[0]!],[{id:'case-42',documentType:'cover_letter'}],40);
    expect(timings.summary[0]).toMatchObject({median:10000,limit:14000});
    const exact = {...input,roleSettings:run.runConfig!.roleSettings};
    expect(timings.forRun(exact)).toEqual({evidence:14000});
    expect(timings.forRun({...exact,providerExecutable:'different'})).toEqual({});
    expect(timings.forRun({...exact,roleSettings:{evidence:{model:'other'}}})).toEqual({});
  } finally { await center.dispose(); }
});

it('retries truncated evidence through DeepSeek direct and applies each frozen reasoning setting on the wire', async () => {
  const root = await temporaryRoot();
  const calls: {max_tokens:number; thinking?:{type:string}; reasoning_effort?:string; response_format?:unknown}[] = [];
  const adapter = new OpenRouterHttpAgentAdapter({
    endpoint:'https://api.deepseek.com/chat/completions',
    credentialEnv:() => ({OPENROUTER_API_KEY:'synthetic'}),
    fetchImpl:async (_,init) => {
      const body = JSON.parse(String(init?.body));
      calls.push(body);
      if (calls.length === 1) return Response.json({
        choices:[{finish_reason:'length',message:{content:''}}],
        usage:{prompt_tokens:41190,completion_tokens:8000,completion_tokens_details:{reasoning_tokens:8000}}
      });
      const content = body.max_tokens === 50_000
        ? JSON.stringify({title:'Bewerbung',sections:[{paragraphs:['Hiermit bewerbe ich mich auf die Stelle.']}]})
        : 'Supported by claim-verified-1.';
      return Response.json({choices:[{finish_reason:'stop',message:{content}}],usage:{prompt_tokens:60,completion_tokens:20}});
    }
  });
  const center = new AgentControlCenter(new MemoryAgentRunStore(), [adapter],
    {maxParallel:2,maxParallelPerProvider:2,allowedWorkspaceRoots:[root]});
  try {
    const service = new ApplicationAgentOrchestrationService(center, new AgentArtifactStore(join(root,'artifacts')),
      new MemoryApplicationOrchestrationStore(),gateAuthority,inputResolver,{runPersistenceProtection:'ephemeral',pollIntervalMs:2});
    const initial = await service.create({...applicationInput(root),providerId:'openrouter',model:'deepseek-flash'});
    const failed = await waitForStatus(service,initial.id);
    expect(failed.nodes[0]).toMatchObject({status:'failed',reason:'openrouter_output_truncated'});
    expect(calls).toHaveLength(1);
    const retry = await service.retryNode(initial.id,'evidence');
    const completed = await waitForStatus(service,retry.id);
    expect(completed.nodes.map(n => n.status)).toEqual(Array(5).fill('succeeded'));
    expect(calls.map(c => c.max_tokens)).toEqual([8000,8000,12000,6000,6000,50000]);
    expect(calls.slice(0,5).map(c => c.thinking?.type)).toEqual(Array(5).fill('disabled'));
    expect(calls[5]).toMatchObject({thinking:{type:'enabled'},reasoning_effort:'high'});
    expect(calls.every(c => !c.response_format)).toBe(true);
  } finally { await center.dispose(); }
});

it.each(['openrouter', 'fake'])('explicit fast finalizer retry with provider %s', async providerId => {
  const root = await temporaryRoot();
  class FinalizerProvider extends RoleOutputProvider {
    override start(context: ProviderRunContext): Promise<AgentRunHandle> {
      if (context.request.metadata?.nodeId === 'finalizer' && context.request.metadata?.reasoning !== 'off') {
        return new FakeAgentProvider({steps: [], outcome: {state: 'failed', failure: {code: 'openrouter_output_truncated', message: 'synthetic budget failure', retryable: false}}}, providerId).start(context);
      }
      return super.start(context);
    }
  }
  const center = new AgentControlCenter(new MemoryAgentRunStore(), [new FinalizerProvider(undefined, providerId)], {maxParallel: 2, maxParallelPerProvider: 2, allowedWorkspaceRoots: [root]});
  const service = new ApplicationAgentOrchestrationService(center, new AgentArtifactStore(join(root, 'artifacts')), new MemoryApplicationOrchestrationStore(), gateAuthority, inputResolver, {runPersistenceProtection: 'ephemeral', pollIntervalMs: 2});
  const initial = await service.create({...applicationInput(root), providerId, model: 'synthetic/frozen', roleSettings: {finalizer: {reasoning: 'high'}}});
  const failed = await waitForStatus(service, initial.id);
  expect(failed.status).toBe('failed');
  if (providerId !== 'openrouter') {
    await expect(service.retryNode(initial.id, 'finalizer', undefined, 'off')).rejects.toThrow('reasoning_override_not_allowed');
  } else {
    const retried = await service.retryNode(initial.id, 'finalizer', undefined, 'off');
    const completed = await waitForStatus(service, retried.id);
    expect(completed.status).toBe('succeeded');
    expect(completed.runConfig?.roleSettings?.finalizer?.reasoning).toBe('off');
    expect((await service.get(initial.id))?.runConfig?.roleSettings?.finalizer?.reasoning).toBe('high');
    expect(completed.nodes.slice(0,4).map(n=>n.artifacts)).toEqual(failed.nodes.slice(0,4).map(n=>n.artifacts));
    const oldNode = failed.nodes.find(n=>n.nodeId === 'finalizer')!;
    const newNode = completed.nodes.find(n=>n.nodeId === 'finalizer')!;
    expect(newNode.inputDigests).toEqual(oldNode.inputDigests);
    const run = await center.get(newNode.runIds[0]!);
    expect(run?.request.metadata).toMatchObject({reasoning: 'off', maxOutputTokens: 10_000});
    expect(run?.request.model).toBe('synthetic/frozen');
  }
  await center.dispose();
});
