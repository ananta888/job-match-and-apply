import { PDFParse } from 'pdf-parse';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import request, { type Response } from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, createDefaultAgentApiDependencies } from './app.js';
import { AgentControlCenter } from './agents/agent-control-center.js';
import { AgentArtifactStore } from './agents/artifact-store.js';
import { FAKE_RUNTIME_TARGET, FakeAgentProvider, type FakeAgentScript } from './agents/fake-agent-provider.js';
import { MemoryAgentRunStore } from './agents/run-store.js';
import { defaultConfig } from './config/defaults.js';
import type { ApplicationCase, IdentityProfile } from './domain/models.js';
import type { AgentRunHandle, ProviderRunContext } from './ports/agent-runner.js';
import { MemoryAuditLogger } from './services/audit-logger.js';
import {
  ApplicationPipelineProofAuthority,
  StaticApplicationPipelineProofKeyProvider,
} from './services/application-pipeline-proof.js';
import { MemoryConfigStore } from './services/config-store.js';
import { MemoryWorkspaceStore } from './services/workspace-store.js';

const roots: string[] = [];
const centers: AgentControlCenter[] = [];
afterEach(async () => {
  await Promise.allSettled(centers.splice(0).map((center) => center.dispose()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

it('reports a CLI authentication failure without returning private process output', async () => {
  const provider = new FakeAgentProvider({
    steps: [{ kind: 'error', data: { code: 'APIError', message: 'invalid API key: private details' } }],
    outcome: { state: 'failed', failure: { code: 'provider_reported_error', message: 'CLI error', retryable: false } }
  });
  const { app } = await apiFixture({ provider, isolated: true });
  const reply = await request(app).post('/api/diagnostics/agent').send({ providerId: 'fake', runtimeTarget }).expect(200);
  expect(reply.body.code).toBe('provider_auth_failed');
  expect(reply.text).not.toContain('private details');
});

it('groups topics with the selected tool-free provider and only returns eligible reference IDs', async () => {
  const output = {
    answers: [{item:1,text:'Schon verknüpft'}, {item:90,text:'Falsch'}],
    questions: [{item:0,text:'Was hast du geliefert?',answer:'Ich würde den Versand planen.'},{item:0,text:'Doppelte Frage?'},{item:99,text:'Unbekannt?'}],
    labels: [{item: 1, text:'Betrieb von Anlagen'}, {item: 0, text:'<img>'}],
    groups: [{ title: 'Auslieferung und Betrieb', items: [0, 1], question: { item: 1, text: 'Welche Anlagen hast du betrieben?' } }],
    links: [{ item: 1, claim: 0 }, { item: 0, claim: 9000 }]
  };
  const provider = new CapturingFakeProvider({ steps: [
    { kind: 'agent_message_completed', data: { text: JSON.stringify(output) } }
  ] });
  const { app, dependencies } = await apiFixture({ provider, isolated: true });
  const job = { id: 'group', sourceId: 'demo', title: 'Techniker', company: 'Test', location: 'Halle', workModel: 'onsite',
    employmentType: 'full_time', skills: ['Lieferung', 'Betrieb'], description: '' };
  const reply = await request(app).post('/api/applications/topic-groups').set('X-Analysis-Id', 'check-1')
    .send({ providerId: 'fake', runtimeTarget, job: {...job,description:'Stelle mit Schichtdienst'}, documentType: 'cover_letter',
      context: {tone:'Lustig',previous: { groups:[{title:'Technische Praxis',ids:['req-2-betrieb'],
        question:{id:'req-2-betrieb',text:'Welche Maschinen?'}}],links:{'req-2-betrieb':'claim-role'} },
        corrections:[{id:'req-1-lieferung',choice:'partial',statement:'Vertretung im Versand'}],
        feedback:'Auch die Werkstatt berücksichtigen.'} }).expect(200);
  const task = provider.requests[0]!.task;
  expect(task).toContain('Stelle mit Schichtdienst');
  expect(task).toContain('"tone":"Lustig"');
  expect(reply.body.drafts).toEqual({'req-1-lieferung':'Ich würde den Versand planen.'});
  expect(task).toContain('Deterministische Voranalyse ohne KI');
  expect(task).toContain('"portalTags":["Lieferung","Betrieb"]');
  expect(reply.body.matches).toHaveLength(2);
  const runs = await request(app).get('/api/diagnostics/runs').expect(200);
  expect(runs.headers['cache-control']).toBe('no-store');
  expect(runs.body[0]).toMatchObject({id:reply.body.analysisId, timeoutMs:90000, traceKey:'check-1', workflow:'application-topic-groups',state:'succeeded'});
  expect(runs.text).not.toContain('Stelle mit Schichtdienst');
  const detail = await request(app).get('/api/diagnostics/runs/' + reply.body.analysisId).expect(200);
  expect(detail.body.input).toContain('Stelle mit Schichtdienst');
  expect(detail.body.input).toContain('Vertretung im Versand');
  expect(detail.text).not.toContain('100,000 users');
  expect(detail.text).not.toContain('retryInput');
  await request(app).delete('/api/diagnostics/runs').expect(204);
  await request(app).get('/api/diagnostics/runs/' + reply.body.analysisId).expect(404);
  expect(task).toContain('Welche Maschinen?');
  expect(task).toContain('Vertretung im Versand');
  expect(task).toContain('Auch die Werkstatt berücksichtigen.');
  expect(task).toContain('"links":[{"item":1,"claim":0}]');
  expect(reply.body.labels).toEqual({ 'req-2-betrieb': 'Betrieb von Anlagen' });
  expect(reply.body.questions).toEqual([{id:'req-1-lieferung', text:'Was hast du geliefert?'}]);
  expect(reply.body.groups[0].ids).toEqual(['req-1-lieferung', 'req-2-betrieb']);
  expect(reply.body.links).toEqual({ 'req-2-betrieb': 'claim-role' });
  expect(provider.requests[0]?.task).not.toContain('100,000 users');
  expect(provider.requests[0]?.metadata).toMatchObject({ providerToolMode: 'none', reasoning: 'off', maxOutputTokens: 8192 });
  expect(await dependencies.store.list()).toEqual([]);
}, 15000);

it('rewrites only the selected answer in a known tone and keeps it separate from evidence', async () => {
  const provider = new CapturingFakeProvider({steps:[{ kind:'agent_message_completed',
    data:{text:JSON.stringify({answer:'Ich würde die Lieferung gemeinsam mit dem Team vorbereiten.'})} }]});
  const {app,dependencies} = await apiFixture({provider,isolated:true});
  const job = {id:'group', sourceId:'demo', title:'Logistik', company:'Test', location:'Halle', workModel:'onsite',
    employmentType:'full_time', skills:['Lieferung','Betrieb'], description:'Nur für den Abgleich'};
  const rewrite = {id:'req-1-lieferung',tone:'Förmlich',question:'Wie gehst du vor?',draft:'Ich würde im Team planen.'};
  const base = {providerId:'fake',runtimeTarget,job,documentType:'cover_letter'};
  await request(app).post('/api/applications/topic-groups').send({...base,rewrite:{...rewrite,tone:'frei'}}).expect(400);
  const response = await request(app).post('/api/applications/topic-groups').send({...base,rewrite}).expect(200);
  expect(response.body.answer).toContain('würde die Lieferung');
  expect(response.body.matches).toBeUndefined();
  expect(provider.requests).toHaveLength(1);
  const task = provider.requests[0]!.task;
  expect(task).toContain('"tone":"Förmlich"');
  expect(task).toContain('Ich würde im Team planen.');
  expect(task).not.toContain('Nur für den Abgleich');
  expect(task).not.toContain('100,000 users');
  expect(provider.requests[0]!.metadata).toMatchObject({nodeRole:'answer_draft', providerToolMode:'none'});
  expect(await dependencies.store.list()).toEqual([]);
},15000);

it('returns locally detected tasks for a formatted vacancy when the provider supplies no groups', async () => {
  const provider = new CapturingFakeProvider({steps:[{kind:'agent_message_completed', data:{text:'{"groups":[]}'}}]});
  const {app} = await apiFixture({provider,isolated:true});
  const job = {id:'formatted', sourceId:'demo', title:'Projektleitung', company:'Test', location:'Halle', workModel:'onsite',
    employmentType:'full_time', skills:['portal-tag'],
    description:'Über uns\nUnsere Geschichte\n**Deine Aufgaben:**\n• Planung und Durchführung von Schulungen\n**Deine Qualifikationen:**\n• Erfahrung mit Erwachsenenbildung\n**Unser Angebot:**\n• Urlaub'};
  const response = await request(app).post('/api/applications/topic-groups')
    .send({providerId:'fake',runtimeTarget,job,documentType:'cover_letter'}).expect(502);
  expect(response.body.code).toBe('empty_groups');
  expect(response.body.matches.map((m: {competency:string}) => m.competency))
    .toEqual(['portal-tag','Planung und Durchführung von Schulungen','Erwachsenenbildung']);
  expect(provider.requests[0]?.task).toContain('"topic":"Planung und Durchführung von Schulungen"');
  const traces = await request(app).get('/api/diagnostics/runs').expect(200);
  expect(traces.body[0]).toMatchObject({state:'failed',error:'empty_groups'});
},15000);

it('reports a truncated topic answer without exposing provider response details', async () => {
  const provider = new CapturingFakeProvider({ steps: [], outcome: { state: 'failed',
    failure: { code: 'openrouter_output_truncated', message: 'private raw data', retryable: false } } });
  const { app, dependencies } = await apiFixture({ provider, isolated: true });
  const job = { id: 'group', sourceId: 'demo', title: 'Techniker', company: 'Test', location: 'Halle', workModel: 'onsite',
    employmentType: 'full_time', skills: ['Lieferung', 'Betrieb'], description: '' };
  const reply = await request(app).post('/api/applications/topic-groups')
    .send({ providerId: 'fake', runtimeTarget, job, documentType: 'cover_letter' }).expect(502);
  expect(reply.body.code).toBe('openrouter_output_truncated');
  expect(reply.body.matches?.map((row: {competency:string}) => row.competency)).toEqual(['Lieferung', 'Betrieb']);
  expect(provider.requests).toHaveLength(1);
  expect(reply.text).not.toContain('private raw data');
  expect(await dependencies.store.list()).toEqual([]);
}, 15000);

it('requires a fresh JSON proof through the actual selected adapter and discards the diagnostic run', async () => {
  class Probe extends FakeAgentProvider {
    override async start(context: ProviderRunContext): Promise<AgentRunHandle> {
      expect(context.request.task).not.toContain(realIdentity.fullName);
      expect(context.request.metadata?.requiredRootMcpTools).toEqual([]);
      const text = context.request.task.slice(context.request.task.indexOf('{'));
      return new FakeAgentProvider({ steps: [{ kind: 'agent_message_completed', data: { text } }] }).start(context);
    }
  }
  const { app, dependencies } = await apiFixture({ provider: new Probe(), isolated: true });
  const body = { providerId: 'fake', runtimeTarget };
  await request(app).post('/api/diagnostics/agent').send({ ...body, prompt: 'custom input' }).expect(400);
  const reply = await request(app).post('/api/diagnostics/agent').send(body).expect(200);
  expect(reply.body.code).toBe('ok');
  expect(reply.body).not.toHaveProperty('text');
  expect(await dependencies.store.list()).toEqual([]);
});

it('does not count a successful process with a wrong answer as a working model', async () => {
  const { app } = await apiFixture({ provider: new FakeAgentProvider(), isolated: true });
  const reply = await request(app).post('/api/diagnostics/agent').send({ providerId: 'fake', runtimeTarget }).expect(200);
  expect(reply.body.code).toBe('invalid_response');
});

const runtimeTarget = FAKE_RUNTIME_TARGET;
const digest = (value: string): string => createHash('sha256').update(value).digest('hex');
const repositoryRoot = resolve(process.cwd(), '..');
const realIdentity: IdentityProfile = {
  id: 'real-candidate', label: 'Real candidate', mode: 'real', fullName: 'Erika Beispiel',
  email: 'erika@example.test', phone: '', location: 'Berlin', linkedin: '', placeholders: {},
};

function configuredStore(real = false): MemoryConfigStore {
  const configuration = structuredClone(defaultConfig);
  configuration.assistant = {
    skillPath: resolve(repositoryRoot, 'integrations', 'bewerbungs-schreib-assistent'),
    candidateProfilePath: resolve(repositoryRoot, 'integrations', 'bewerbungs-schreib-assistent', 'tests', 'fixtures', 'valid-candidate.yaml'),
    styleProfilePath: resolve(repositoryRoot, 'integrations', 'bewerbungs-schreib-assistent', 'tests', 'fixtures', 'valid-style.yaml'),
  };
  if (real) {
    configuration.identities = [realIdentity];
    configuration.activeIdentityId = realIdentity.id;
  }
  return new MemoryConfigStore(configuration);
}

async function apiFixture(options: { real?: boolean; provider?: FakeAgentProvider; isolated?: boolean } = {}) {
  const root = await mkdtemp(resolve(tmpdir(), 'agent-orchestration-api-'));
  roots.push(root);
  const store = configuredStore(options.real);
  const workspace = new MemoryWorkspaceStore();
  const proofAuthority = new ApplicationPipelineProofAuthority(
    new StaticApplicationPipelineProofKeyProvider(randomBytes(32)),
  );
  const workRoot = resolve(root, 'application-work');
  const dependencies = createDefaultAgentApiDependencies(true);
  dependencies.artifacts = new AgentArtifactStore(resolve(root, 'agent-artifacts'));
  if (options.isolated) dependencies.workspaceRoot = root;
  if (options.provider) {
    const runStore = new MemoryAgentRunStore();
    const center = new AgentControlCenter(runStore, [options.provider], {
      maxParallel: 2, maxParallelPerProvider: 2, allowedWorkspaceRoots: [dependencies.workspaceRoot],
    });
    dependencies.center = center;
    dependencies.store = runStore;
    dependencies.providers = [options.provider];
  }
  centers.push(dependencies.center);
  const app = createApp(
    store, new MemoryAuditLogger(), workspace, undefined, dependencies,
    { proofAuthority, workRoot },
  );
  return { app, root, store, workspace, proofAuthority, workRoot, dependencies };
}

async function waitForStatus(
  app: ReturnType<typeof createApp>,
  id: string,
  statuses: readonly string[] = ['succeeded', 'failed', 'waiting_for_gate', 'cancelled'],
): Promise<Response> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const response = await request(app).get(`/api/agent-orchestrations/${id}`);
    if (response.status === 200 && statuses.includes(String(response.body.status))) return response;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
  }
  throw new Error(`orchestration_did_not_reach:${statuses.join(',')}`);
}

function application(): ApplicationCase {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    job: {
      id: 'JOB-ORCHESTRATION-1', sourceId: 'test', title: 'Senior Software Engineer', company: 'Example GmbH',
      location: 'Berlin', workModel: 'hybrid', employmentType: 'full_time', description: 'RabbitMQ', skills: ['RabbitMQ'],
    },
    identityId: realIdentity.id,
    identityMode: 'real',
    documentType: 'cover_letter',
    state: 'review',
    createdAt: '2026-08-14T00:00:00.000Z',
    updatedAt: '2026-08-14T00:00:00.000Z',
    artifactNames: [], warnings: [], revision: 4,
  };
}

class BlockingFakeProvider extends FakeAgentProvider {
  private readonly releases = new Map<string, () => void>();

  override async start(context: ProviderRunContext): Promise<AgentRunHandle> {
    let release!: () => void;
    const blocked = new Promise<void>((resolvePromise) => { release = resolvePromise; });
    this.releases.set(context.runId, release);
    const completion = (async () => {
      await context.emit({ kind: 'process_started', data: { pid: 0, synthetic: true } });
      await blocked;
      this.releases.delete(context.runId);
      return { state: 'cancelled' as const };
    })();
    return { runId: context.runId, completion };
  }

  override async cancel(runId: string): Promise<void> { this.releases.get(runId)?.(); }
  override async dispose(): Promise<void> {
    for (const release of this.releases.values()) release();
    this.releases.clear();
  }
}

class CapturingFakeProvider extends FakeAgentProvider {
  readonly requests: ProviderRunContext['request'][] = [];

  override start(context: ProviderRunContext): Promise<AgentRunHandle> {
    this.requests.push(structuredClone(context.request));
    return super.start(context);
  }
}

class RoleAwareFakeProvider extends FakeAgentProvider {
  readonly requests: ProviderRunContext['request'][] = [];
  private readonly scripts = new Map<string, FakeAgentScript[]>();
  private readonly delegates: FakeAgentProvider[] = [];

  constructor(scripts: Record<string, FakeAgentScript[]>) {
    super({ steps: [{ kind: 'agent_message_completed', data: { text: 'synthetic fallback' } }] }, 'fake');
    for (const [role, queue] of Object.entries(scripts)) this.scripts.set(role, [...queue]);
  }

  override async start(context: ProviderRunContext): Promise<AgentRunHandle> {
    this.requests.push(structuredClone(context.request));
    const role = /Node: ([a-z0-9-]+);/.exec(context.request.task)?.[1] ?? 'unknown';
    const queue = this.scripts.get(role) ?? [];
    const script = queue.length > 1 ? queue.shift()! : queue[0] ?? { steps: [{ kind: 'agent_message_completed', data: { text: 'synthetic fallback' } }] };
    const delegate = new FakeAgentProvider(script, 'fake');
    this.delegates.push(delegate);
    return delegate.start(context);
  }

  override async cancel(runId: string): Promise<void> {
    await Promise.all(this.delegates.map((delegate) => delegate.cancel(runId).catch(() => undefined)));
    await super.cancel(runId).catch(() => undefined);
  }

  override async dispose(): Promise<void> {
    await Promise.all(this.delegates.map((delegate) => delegate.dispose()));
    await super.dispose();
  }
}

function successScript(text: string): FakeAgentScript {
  return { steps: [{ kind: 'agent_message_completed', data: { text } }], outcome: { state: 'succeeded' } };
}

function questionsScript(): FakeAgentScript {
  return successScript(JSON.stringify({
    schemaVersion: 1,
    questions: [{ id: 'q1', question: 'Welche Stärke soll im Anschreiben betont werden?', why: 'Persönlicher Fokus.', suggestion: 'Bitte die Prozessanalyse hervorheben.' }],
  }));
}

describe('public agent orchestration API', { timeout: 20_000 }, () => {
  it('creates guided server-owned analysis and exposes only the persisted safe projection via get/list', async () => {
    const value = await apiFixture();
    const privatePrompt = 'Find jobs for Erika Private via erika.private@example.test.';
    const created = await request(value.app).post('/api/agent-orchestrations').send({
      workflowId: 'guided-job-analysis', providerId: 'fake', prompt: privatePrompt, runtimeTarget,
    });
    expect(created.status, created.text).toBe(202);
    expect(created.headers['cache-control']).toBe('no-store');
    expect(created.text).not.toContain(privatePrompt);
    expect(created.text).not.toContain('erika.private@example.test');
    expect(created.body).toMatchObject({
      workflowId: 'guided-job-analysis', providerId: 'fake', status: 'queued',
      producesSuggestionsOnly: true, promptSha256: digest(privatePrompt),
      scope: { workspaceRootId: 'workspace-local', identityMode: 'incognito' },
    });

    const completed = await waitForStatus(value.app, created.body.id);
    expect(completed.body.status, JSON.stringify(completed.body, null, 2)).toBe('succeeded');
    expect(completed.body.nodes.map((node: { nodeId: string; status: string }) => [node.nodeId, node.status])).toEqual([
      ['source-analysis', 'succeeded'], ['evidence-ranking', 'succeeded'],
    ]);
    expect(completed.body.artifactRefs).toHaveLength(2);
    expect(completed.body.artifactRefs.every((artifact: { lifecycle: string }) => artifact.lifecycle === 'proposed')).toBe(true);
    expect(completed.headers['cache-control']).toBe('no-store');

    const listed = await request(value.app).get('/api/agent-orchestrations');
    expect(listed.status).toBe(200);
    expect(listed.headers['cache-control']).toBe('no-store');
    expect(listed.body.orchestrations).toContainEqual(expect.objectContaining({ id: created.body.id, status: 'succeeded' }));
    expect(listed.text).not.toContain(privatePrompt);
    expect((await request(value.app).get('/api/agent-orchestrations/33333333-3333-4333-8333-333333333333')).status).toBe(404);
  });

  it('runs all five roles without an intermediate browser gate and exposes the final HTML immediately', async () => {
    const finalHtml = '<!doctype html><html lang="de"><head><title>Belegter Vorschlag</title></head><body><h1>Belegter Vorschlag</h1><p>Sicherer Inhalt</p><script>alert(1)</script><!-- evidence: claim-role --></body></html>';
    const provider = new CapturingFakeProvider({
      steps: [{ kind: 'agent_message_completed', data: { text: finalHtml } }],
      outcome: { state: 'succeeded' },
    });
    const value = await apiFixture({
      real: true,
      provider,
    });
    const current = application();
    await value.workspace.saveApplicationCase(current);
    const created = await request(value.app).post('/api/agent-orchestrations').send({
      workflowId: 'evidence-application-package', providerId: 'fake', prompt: 'Prepare an evidence-backed proposal.',
      runtimeTarget, applicationCaseId: current.id,
    });
    expect(created.status, created.text).toBe(202);
    const completed = await waitForStatus(value.app, created.body.id);
    expect(completed.body.status, JSON.stringify(completed.body, null, 2)).toBe('succeeded');
    expect(completed.body.unresolvedGates).toEqual([]);
    expect(completed.body.resolvedGates).toEqual([expect.objectContaining({
      nodeId: 'evidence', gate: 'evidence_complete', authority: 'server_evidence',
    })]);
    expect(Object.values(completed.body.nodeRunIds).flat()).toHaveLength(5);
    expect(completed.body.nodeRunIds.finalizer).toHaveLength(1);
    expect(completed.body.conflicts).toEqual([]);
    expect(completed.body.artifactRefs).toHaveLength(5);
    const authorTask = provider.requests.find((candidate) => candidate.metadata?.nodeRole === 'author')?.task ?? '';
    const styleTask = provider.requests.find((candidate) => candidate.metadata?.nodeRole === 'recruiter_style_reviewer')?.task ?? '';
    const finalizerTask = provider.requests.find((candidate) => candidate.metadata?.nodeRole === 'finalizer')?.task ?? '';
    expect(authorTask).toContain('experience-example');
    expect(authorTask).toContain('"fullName":"Erika Beispiel"');
    expect(authorTask).toContain('<input reference="candidate_evidence">');
    expect(styleTask).toContain('<input reference="style_profile">');
    expect(finalizerTask).toContain('<input reference="candidate_evidence">');
    expect(finalizerTask).toContain('must not be visible in the document');
    const finalArtifactId = completed.body.nodes.find((node: { nodeId: string }) => node.nodeId === 'finalizer').artifacts[0].artifactId;
    expect(await value.dependencies.artifacts.get(finalArtifactId)).toMatchObject({
      kind: 'application-final-html', mediaType: 'text/html; charset=utf-8', lifecycle: 'proposed',
      provenance: { identityMode: 'real' },
    });

    const packageReference = completed.body.artifactRefs.find((artifact: { outputRef: string }) => artifact.outputRef === 'final_html');
    const html = await request(value.app)
      .get(`/api/agent-orchestrations/${created.body.id}/result.html`)
      .query({ sha256: packageReference.sha256 });
    expect(html.status, html.text).toBe(200);
    expect(html.headers['content-type']).toMatch(/^text\/html/);
    expect(html.headers['cache-control']).toBe('no-store');
    expect(html.headers['content-security-policy']).toContain("default-src 'none'");
    expect(html.text).toMatch(/^<!doctype html>/i);
    expect(html.text).not.toContain('Fünfter Agent');
    expect(html.text).toContain('<h1>Belegter Vorschlag</h1>');
    expect(html.text).toContain('<p>Sicherer Inhalt</p>');
    expect(html.text).not.toContain('alert(1)');
    expect(html.text).not.toContain('evidence:');
    expect(html.text).not.toContain('iterationManifest');

    const stale = await request(value.app)
      .get(`/api/agent-orchestrations/${created.body.id}/result.html`)
      .query({ sha256: '0'.repeat(64) });
    expect(stale.status).toBe(409);
  }, 30_000);

  it('combines only verified variants for the same job, identity and document type in a fresh five-role run', async () => {
    const provider = new CapturingFakeProvider({
      steps: [{kind:'agent_message_completed', data:{text:'<!doctype html><html><body><p>Vorschlag mit Praxisbezug</p></body></html>'}}],
      outcome: {state:'succeeded'}
    });
    const {app, workspace} = await apiFixture({real:true, provider});
    const current = application();
    await workspace.saveApplicationCase(current);
    const base = {workflowId:'evidence-application-package', providerId:'fake', runtimeTarget, applicationCaseId:current.id};
    const create = async (prompt:string, variants?: unknown[]) => {
      const result = await request(app).post('/api/agent-orchestrations').send({...base, prompt, variants}).expect(202);
      const done = await waitForStatus(app, result.body.id);
      expect(done.body.status).toBe('succeeded');
      const final = done.body.artifactRefs.find((item:{outputRef:string}) => item.outputRef === 'final_html');
      return {id:result.body.id, sha256:final.sha256};
    };
    const a = {slot:'A', ...await create('Erste Fassung')};
    const b = {slot:'B', ...await create('Zweite Fassung', [a])};
    const c = await create('Einstieg aus A und Schluss aus B', [a,b]);
    expect(new Set([a.id,b.id,c.id]).size).toBe(3);
    const tasks = provider.requests.filter(item => item.metadata?.orchestrationId === c.id);
    expect(tasks).toHaveLength(5);
    for (const {task} of tasks) {
      expect(task).toContain('Einstieg aus A und Schluss aus B');
      const variants = JSON.parse(task.split('<input reference="comparison_drafts">')[1]!.split('</input>')[0]!);
      expect(variants).toEqual([{...a,text:'Vorschlag mit Praxisbezug'},{...b,text:'Vorschlag mit Praxisbezug'}]);
    }
    const prompt = await request(app).get('/api/agent-orchestrations/' + c.id + '/result-prompt').query({sha256:c.sha256}).expect(200);
    expect(prompt.body).toEqual({prompt:'Einstieg aus A und Schluss aus B',sources:[{id:a.id,slot:'A'},{id:b.id,slot:'B'}]});
    expect(prompt.headers['cache-control']).toBe('no-store');
    const invalid = (variants:unknown[], applicationCaseId=current.id) => request(app).post('/api/agent-orchestrations')
      .send({...base, prompt:'Noch eine Fassung', variants, applicationCaseId});
    await invalid([a, {...a,slot:'B'}]).expect(400);
    await invalid([{...a,sha256:'0'.repeat(64)}]).expect(409);
    const other = {...current, id:'88888888-8888-4888-8888-888888888888'};
    for (const change of [{job:{...current.job,id:'another-job'}},{documentType:'cv' as const},{identityMode:'incognito' as const}]) {
      await workspace.saveApplicationCase({...other,...change});
      await invalid([a],other.id).expect(409);
    }
    expect(provider.requests).toHaveLength(15);
  }, 30000);

  it('binds a cover letter to an approved CV revision and fails closed when the binding breaks', async () => {
    const finalHtml = '<!doctype html><html lang="de"><head><title>Gebundenes Anschreiben</title></head><body><h1>Gebundenes Anschreiben</h1><p>Sicherer Inhalt</p></body></html>';
    const provider = new CapturingFakeProvider({
      steps: [{ kind: 'agent_message_completed', data: { text: finalHtml } }],
      outcome: { state: 'succeeded' },
    });
    const value = await apiFixture({ real: true, provider });
    const sourceCase: ApplicationCase = {
      ...application(), id: '33333333-3333-4333-8333-333333333334',
      documentType: 'cv', state: 'approved',
    };
    await value.workspace.saveApplicationCase(sourceCase);
    const revisionContent = '# Freigegebener Lebenslauf';
    const revision = {
      id: '44444444-4444-4444-8444-444444444444',
      applicationCaseId: sourceCase.id,
      companyKey: 'example-gmbh',
      jobId: sourceCase.job.id,
      type: 'cv' as const,
      lifecycle: 'approved' as const,
      sha256: createHash('sha256').update(revisionContent).digest('hex'),
      bytes: Buffer.byteLength(revisionContent),
      artifactPath: `${sourceCase.id}/revisions/44444444-4444-4444-8444-444444444444.md`,
      pipelineContractVersion: 'unverified',
      createdAt: new Date().toISOString(),
    };
    await value.workspace.saveArtifactRevision(revision);
    // The real flow writes the bytes via createArtifactRevision; the resolver
    // reads and hash-verifies exactly this file before roles see any content.
    await mkdir(resolve(value.workRoot, sourceCase.id, 'revisions'), { recursive: true });
    await writeFile(resolve(value.workRoot, revision.artifactPath), revisionContent, 'utf8');

    const created = await request(value.app).post('/api/application-cases').send({
      match: { job: sourceCase.job },
      identityId: realIdentity.id,
      documentType: 'cover_letter',
      documentPurpose: 'vacancy_cv',
      sourceCv: { caseId: sourceCase.id, revisionId: revision.id, sha256: revision.sha256 },
    });
    expect(created.status, created.text).toBe(201);
    expect(created.body.sourceCv).toMatchObject({
      caseId: sourceCase.id, revisionId: revision.id, sha256: revision.sha256,
    });
    expect(String(created.body.sourceCv.profileSha256)).toMatch(/^[a-f0-9]{64}$/);

    await value.workspace.saveArtifactRevision({
      ...revision,
      id: '66666666-6666-4666-8666-666666666666',
      lifecycle: 'proposed',
      artifactPath: `${sourceCase.id}/revisions/66666666-6666-4666-8666-666666666666.md`,
    });
    await value.workspace.saveArtifactRevision({
      ...revision,
      id: '77777777-7777-4777-8777-777777777777',
      type: 'cover_letter',
      artifactPath: `${sourceCase.id}/revisions/77777777-7777-4777-8777-777777777777.md`,
    });
    const candidates = await request(value.app).get('/api/application-cases/source-cv-candidates');
    expect(candidates.status, candidates.text).toBe(200);
    expect(candidates.body).toEqual([
      expect.objectContaining({
        caseId: sourceCase.id, revisionId: revision.id, sha256: revision.sha256,
        jobTitle: sourceCase.job.title, company: sourceCase.job.company,
      }),
    ]);

    const wrongSha = await request(value.app).post('/api/application-cases').send({
      match: { job: sourceCase.job }, identityId: realIdentity.id, documentType: 'cover_letter',
      sourceCv: { caseId: sourceCase.id, revisionId: revision.id, sha256: '0'.repeat(64) },
    });
    expect(wrongSha.status).toBe(409);
    const unknownRevision = await request(value.app).post('/api/application-cases').send({
      match: { job: sourceCase.job }, identityId: realIdentity.id, documentType: 'cover_letter',
      sourceCv: { caseId: sourceCase.id, revisionId: '55555555-5555-4555-8555-555555555555', sha256: revision.sha256 },
    });
    expect(unknownRevision.status).toBe(409);
    const malformedSha = await request(value.app).post('/api/application-cases').send({
      match: { job: sourceCase.job }, identityId: realIdentity.id, documentType: 'cover_letter',
      sourceCv: { caseId: sourceCase.id, revisionId: revision.id, sha256: 'nothex' },
    });
    expect(malformedSha.status).toBe(400);

    const started = await request(value.app).post('/api/agent-orchestrations').send({
      workflowId: 'evidence-application-package', providerId: 'fake', prompt: 'Prepare an evidence-backed proposal.',
      runtimeTarget, applicationCaseId: created.body.id,
    });
    expect(started.status, started.text).toBe(202);
    const completed = await waitForStatus(value.app, started.body.id);
    expect(completed.body.status, JSON.stringify(completed.body, null, 2)).toBe('succeeded');
    const authorTask = provider.requests.find((candidate) => candidate.metadata?.nodeRole === 'author')?.task ?? '';
    expect(authorTask).toContain('Bound CV: application_case.sourceCv');
    expect(authorTask).toContain(`"revisionId":"${revision.id}"`);
    expect(authorTask).toContain('"documentPurpose":"vacancy_cv"');

    const brokenCase: ApplicationCase = structuredClone(created.body);
    brokenCase.sourceCv = { ...brokenCase.sourceCv!, sha256: '1'.repeat(64) };
    await value.workspace.saveApplicationCase(brokenCase);
    const broken = await request(value.app).post('/api/agent-orchestrations').send({
      workflowId: 'evidence-application-package', providerId: 'fake', prompt: 'Prepare an evidence-backed proposal.',
      runtimeTarget, applicationCaseId: created.body.id,
    });
    expect(broken.status, broken.text).toBe(202);
    const failedRun = await waitForStatus(value.app, broken.body.id, ['failed']);
    expect(JSON.stringify(failedRun.body)).toContain('orchestration_source_cv_binding_broken');

    const changedProfileCase: ApplicationCase = structuredClone(created.body);
    changedProfileCase.sourceCv = { ...changedProfileCase.sourceCv!, profileSha256: '2'.repeat(64) };
    await value.workspace.saveApplicationCase(changedProfileCase);
    const changedProfile = await request(value.app).post('/api/agent-orchestrations').send({
      workflowId: 'evidence-application-package', providerId: 'fake', prompt: 'Prepare an evidence-backed proposal.',
      runtimeTarget, applicationCaseId: created.body.id,
    });
    expect(changedProfile.status, changedProfile.text).toBe(202);
    const failedProfile = await waitForStatus(value.app, changedProfile.body.id, ['failed']);
    expect(JSON.stringify(failedProfile.body)).toContain('orchestration_candidate_profile_changed_since_binding');
  }, 30_000);

  async function pdfText(file:Response) {
    expect(file.headers['content-type']).toContain('application/pdf');
    expect(file.headers['content-disposition']).toContain('attachment');
    expect(file.body.subarray(0,4).toString()).toBe('%PDF');
    const pdf=new PDFParse({data:file.body,isEvalSupported:false});
    try { return (await pdf.getText()).text; }
    finally { await pdf.destroy(); }
  }

  it.each(['cover_letter','cv'] as const)('updates only the finalizer of a %s with current inputs and the saved draft',async documentType=>{
    const provider = new RoleAwareFakeProvider({
      evidence:[successScript('Matrix')],author:[successScript('Entwurf')],ats:[successScript('ATS')],style:[successScript('Stil')],
      finalizer:['Erste Fassung','Zweite Fassung','Dritte Fassung'].map(text =>
        successScript('<!doctype html><html><body><h1>Dokument</h1><p>'+text+'</p></body></html>'))
    });
    const {app,workspace}=await apiFixture({real:true,provider,isolated:true});
    const item={...application(),documentType};
    await workspace.saveApplicationCase(item);
    const path='/api/agent-orchestrations';
    const base={workflowId:'evidence-application-package',providerId:'fake',prompt:'Dokument erstellen',runtimeTarget,applicationCaseId:item.id};
    const first=await request(app).post(path).send(base).expect(202);
    const original=(await waitForStatus(app,first.body.id)).body;
    expect(original.status).toBe('succeeded');
    const sha256=original.artifactRefs.find((r:{outputRef:string})=>r.outputRef==='final_html').sha256;
    await request(app).put(path+'/'+original.id+'/document').send({sha256,index:1,revision:0,text:'Manuelle Korrektur'}).expect(200);
    const update={...base,reuseFrom:original.id,prompt:'Projekt hervorheben',answerTone:'Kreativ'};
    const other={...item,id:'88888888-8888-4888-8888-888888888888'};
    await workspace.saveApplicationCase(other);
    await request(app).post(path).send({...update,applicationCaseId:other.id}).expect(409);
    expect(provider.requests).toHaveLength(5);
    const edited={...item,revision:item.revision+1,topicAnswers:[
      {requirementId:'req-1-rabbitmq',mode:'add' as const,statement:'Ich betreue verteilte Warteschlangen.'}
    ]};
    await workspace.saveApplicationCase(edited);
    const next=await request(app).post(path).send(update).expect(202);
    const result=(await waitForStatus(app,next.body.id)).body;
    expect(result.status).toBe('succeeded');
    expect(result.reusedFrom).toBe(original.id);
    expect(result.scope.applicationCaseRevision).toBe(edited.revision);
    expect(result.nodes.slice(0,4)).toEqual(original.nodes.slice(0,4));
    expect(result.nodeRunIds.finalizer).not.toEqual(original.nodeRunIds.finalizer);
    expect(provider.requests).toHaveLength(6);
    const task=provider.requests[5]!.task;
    expect(task).toContain('Ich betreue verteilte Warteschlangen.');
    for(const text of ['Node: finalizer;', 'Manuelle Korrektur','Projekt hervorheben','Kreativ','Matrix','Entwurf','ATS','Stil']) expect(task).toContain(text);
    const again=await request(app).post(path).send({...update,reuseFrom:result.id,prompt:'Noch kürzer'}).expect(202);
    expect((await waitForStatus(app,again.body.id)).body.status).toBe('succeeded');
    expect(provider.requests).toHaveLength(7);
    expect(provider.requests[6]!.task).toContain('Zweite Fassung');
    expect(provider.requests[6]!.task).not.toContain('Manuelle Korrektur');
    expect((await request(app).get(path+'/'+original.id+'/document').query({sha256})).body.blocks[1].text).toBe('Manuelle Korrektur');
    await workspace.saveApplicationCase({...edited,job:{...item.job,description:'Andere Anforderungen'}});
    await request(app).post(path).send(update).expect(409);
    expect(provider.requests).toHaveLength(7);
  });

  it('rewrites just one letter block with the pinned finalizer and saves separately from the verified original',async()=>{
    const letter = '<!doctype html><html><body><h1>Bewerbung</h1><p>Erster Absatz.</p><p>Mein Projekt.</p><p>Letzter Absatz.</p></body></html>';
    const provider = new RoleAwareFakeProvider({
      evidence:[successScript('Belege')],author:[successScript('Entwurf')],ats:[successScript('ATS')],style:[successScript('Stil')],
      finalizer:[successScript(letter)],unknown:[successScript('{"text":"Mein Projekt & meine Arbeit."}'),successScript('{"text":"<script>bad</script>"}')]
    });
    const {app,workspace} = await apiFixture({real:true,provider,isolated:true});
    const item = application();
    await workspace.saveApplicationCase(item);
    const created = await request(app).post('/api/agent-orchestrations').send({
      workflowId:'evidence-application-package',providerId:'fake',prompt:'Anschreiben',runtimeTarget,applicationCaseId:item.id
    }).expect(202);
    const done = await waitForStatus(app,created.body.id);
    expect(done.body.status,JSON.stringify(done.body.nodes.map((n:{reason?:string})=>n.reason))).toBe('succeeded');
    const sha256 = done.body.artifactRefs.find((r:{outputRef:string})=>r.outputRef==='final_html').sha256;
    const base = '/api/agent-orchestrations/'+created.body.id;
    const before = (await request(app).get(base+'/result.html').query({sha256}).expect(200)).text;
    const path = base+'/letter';
    const initial = await request(app).get(path).query({sha256}).expect(200);
    expect(initial.body.blocks[2].text).toBe('Mein Projekt.');
    const data = {sha256,revision:0,index:2};
    const payload = {...data,mode:'rewrite',tone:'Kreativ',instruction:'Knapp halten '+realIdentity.fullName};
    await request(app).post(path+'/rewrite').send({...payload,index:50}).expect(409);
    await request(app).post(path+'/rewrite').send({...payload,sha256:'0'.repeat(64)}).expect(409);
    const suggestion = await request(app).post(path+'/rewrite').send(payload).expect(200);
    expect(provider.requests).toHaveLength(6);
    const last = provider.requests.at(-1)!;
    expect(last.metadata).toMatchObject({nodeRole:'finalizer',workflowId:'letter-block',providerToolMode:'none'});
    expect(last.task).toContain('Mein Projekt.');
    expect(last.task).toContain('Kreativ');
    expect(last.task).not.toContain(realIdentity.fullName);
    expect(last.task).not.toContain('<style');
    expect((await request(app).get(path).query({sha256})).body).toEqual(initial.body);
    await request(app).post(path+'/rewrite').send({...payload,mode:'regenerate'}).expect(502);
    const accepted = await request(app).put(path).send({...data,text:suggestion.body.text}).expect(200);
    expect(accepted.body.revision).toBe(1);
    await request(app).put(path).send({...data,text:'Veraltet'}).expect(409);
    await request(app).put(path).send({...data,revision:1,text:'<script>bad</script>'}).expect(400);
    const after = await request(app).get(path+'.html').query({sha256,revision:1}).expect(200);
    const pdf=await pdfText(await request(app).get(path+'.pdf').query({sha256,revision:1}).expect(200));
    expect(pdf).toContain('Mein Projekt & meine Arbeit.');
    expect(pdf).not.toContain('<p>');
    expect(await pdfText(await request(app).get(path+'.pdf').query({sha256}).expect(200))).toContain('Mein Projekt.');
    await request(app).get(path+'.pdf').query({sha256,revision:0}).expect(409);
    expect(after.text).toBe(before.replace('Mein Projekt.','Mein Projekt &amp; meine Arbeit.'));
    expect((await request(app).get(base+'/result.html').query({sha256})).text).toBe(before);
    await request(app).put(path).send({...data,revision:1,text:null}).expect(200);
    expect((await request(app).get(path+'.html').query({sha256,revision:2})).text).toBe(before);
  },30000);

  it('edits and combines CV sections, preserves lists and refuses a letter from the same job',async()=>{
    const page=(name:string)=>'<!doctype html><html><body><h1>Lebenslauf</h1><h2>Berufspraxis</h2><ul><li>'+name+'</li><li>Montage</li></ul></body></html>';
    const steps=()=>Array.from({length:3},()=>successScript('OK'));
    const provider=new RoleAwareFakeProvider({
      evidence:steps(),author:steps(),ats:steps(),style:steps(),
      finalizer:['Projekt A','Projekt B','Anschreiben'].map(name=>successScript(page(name))),
      unknown:[successScript('{"text":"IT-Projektplanung (1998–2001) – im Team"}')]
    });
    const {app,workspace}=await apiFixture({real:true,provider,isolated:true});
    const cv:ApplicationCase={...application(),documentType:'cv',documentPurpose:'vacancy_cv'};
    const letter={...application(),id:'88888888-8888-4888-8888-888888888888'};
    await workspace.saveApplicationCase(cv);
    await workspace.saveApplicationCase(letter);
    async function create(item:ApplicationCase) {
      const result=await request(app).post('/api/agent-orchestrations').send({
        workflowId:'evidence-application-package',providerId:'fake',prompt:'Dokument erstellen',runtimeTarget,applicationCaseId:item.id
      }).expect(202);
      const run=await waitForStatus(app,result.body.id);
      expect(run.body.status).toBe('succeeded');
      return {id:run.body.id,hash:run.body.artifactRefs.find((r:{outputRef:string})=>r.outputRef==='final_html').sha256};
    }
    const a=await create(cv),b=await create(cv),other=await create(letter);
    const path='/api/agent-orchestrations/'+a.id+'/document';
    const pair={sha256:a.hash,peer:b.id,peerHash:b.hash};
    const original=await request(app).get(path).query({sha256:a.hash}).expect(200);
    expect(original.body.blocks.map((block:{tag:string})=>block.tag)).toEqual(['h1','h2','li','li']);
    await request(app).get(path+'/merge').query({...pair,peer:other.id,peerHash:other.hash}).expect(409);
    const target={sha256:a.hash,index:2,revision:0};
    const rewrite=await request(app).post(path+'/rewrite').send({...target,mode:'rewrite',tone:'Sachlich',instruction:''}).expect(200);
    expect(provider.requests.at(-1)?.metadata?.workflowId).toBe('cv-block');
    expect(provider.requests.at(-1)?.task).toContain('Lebenslauf');
    expect(provider.requests.at(-1)?.task).toContain('Keine Gedankenstriche');
    expect(rewrite.body.text).toBe('IT-Projektplanung (1998–2001), im Team');
    expect(provider.requests.at(-1)?.task).not.toContain('für ein Anschreiben');
    await request(app).put(path).send({...target,text:rewrite.body.text}).expect(200);
    const blocks=[{side:'A',index:0,text:'Lebenslauf'},{side:'A',index:1,text:'Berufspraxis'},
      {side:'B',index:2,text:'Projekt B'},{side:'A',index:3,text:'Montage'}];
    await request(app).put(path+'/merge').send({...pair,revision:0,blocks}).expect(200);
    const html=await request(app).get(path+'/merge.html').query({...pair,revision:1,download:1}).expect(200);
    expect(html.headers['content-disposition']).toContain('Lebenslauf');
    expect(html.text).toContain('<ul><li>Projekt B</li><li>Montage</li></ul>');
    const pdf=await request(app).get(path+'/merge.pdf').query({...pair,revision:1}).expect(200);
    expect(pdf.headers['content-disposition']).toContain('Lebenslauf-Mitte.pdf');
    expect(await pdfText(pdf)).toContain('Projekt B');
    expect((await request(app).get(path).query({sha256:a.hash})).body.blocks[2].text).toBe('IT-Projektplanung (1998–2001), im Team');
    expect(provider.requests).toHaveLength(16);
  },30000);

  it('combines two completed letters without changing their drafts or rerunning the agents',async()=>{
    const letter = (word:string)=>'<!doctype html><html><body><h1>Bewerbung</h1><p>'+word+'</p></body></html>';
    const steps = ()=>Array.from({length:4},()=>successScript('OK'));
    const provider = new RoleAwareFakeProvider({
      evidence:steps(),author:steps(),ats:steps(),style:steps(),
      finalizer:['Erste','Zweite','Dritte','Vierte'].map(word=>successScript(letter(word)))
    });
    const {app,workspace} = await apiFixture({real:true,provider,isolated:true});
    const item = application();
    await workspace.saveApplicationCase(item);
    async function create() {
      const created = await request(app).post('/api/agent-orchestrations').send({
        workflowId:'evidence-application-package',providerId:'fake',prompt:'Anschreiben',runtimeTarget,applicationCaseId:item.id
      }).expect(202);
      const done = await waitForStatus(app,created.body.id);
      expect(done.body.status,JSON.stringify(done.body.nodes.map((n:{reason?:string})=>n.reason))).toBe('succeeded');
      return {id:created.body.id,hash:done.body.artifactRefs.find((r:{outputRef:string})=>r.outputRef==='final_html').sha256};
    }
    const a = await create();
    const b = await create();
    const path = '/api/agent-orchestrations/'+a.id+'/letter/merge';
    const pair = {sha256:a.hash,peer:b.id,peerHash:b.hash};
    const blocks = [{side:'A',index:0,text:'Bewerbung'},{side:'B',index:1,text:'Zweite & mehr'}];
    const edit = {...pair,revision:0,blocks};
    await request(app).get(path).query({...pair,peer:a.id,peerHash:a.hash}).expect(409);
    await request(app).put(path).send({...edit,blocks:[{...blocks[0],index:99}]}).expect(409);
    await request(app).put(path).send({...edit,blocks:[{...blocks[0],text:'<script>bad</script>'}]}).expect(400);
    await request(app).put(path).send(edit).expect(200);
    await request(app).put(path).send(edit).expect(409);
    expect((await request(app).get(path).query(pair).expect(200)).body).toEqual({revision:1,blocks});
    const result = await request(app).get(path+'.html').query({...pair,revision:1}).expect(200);
    expect(result.text).toContain('<h1>Bewerbung</h1><p>Zweite &amp; mehr</p>');
    expect(result.text).not.toContain('Erste');
    const pdf=await pdfText(await request(app).get(path+'.pdf').query({...pair,revision:1}).expect(200));
    expect(pdf).toContain('Zweite & mehr');
    expect(pdf).not.toContain('Erste');
    await request(app).get(path+'.pdf').query({...pair,revision:2}).expect(409);
    expect(result.headers['content-security-policy']).toContain('sandbox');
    expect((await request(app).get('/api/agent-orchestrations/'+a.id+'/letter').query({sha256:a.hash})).body.blocks[1].text).toBe('Erste');
    expect(provider.requests).toHaveLength(10);

    const center = {slot:'Mitte',id:a.id,...pair,revision:1};
    const revise = (variants:unknown[])=>request(app).post('/api/agent-orchestrations').send({
      workflowId:'evidence-application-package',providerId:'fake',prompt:'Kürzer formulieren',runtimeTarget,applicationCaseId:item.id,variants
    });
    await revise([{...center,revision:2}]).expect(409);
    await revise([{...center,peerHash:'0'.repeat(64)}]).expect(409);
    await revise([{...center,text:'Eigene Daten'}]).expect(400);
    await revise([center,{slot:'B',id:a.id,sha256:a.hash}]).expect(400);
    const variants=[{slot:'A',id:a.id,sha256:a.hash},center,{slot:'B',id:b.id,sha256:b.hash}];
    for (const selection of [[center],variants]) {
      const result=await revise(selection).expect(202);
      const done=await waitForStatus(app,result.body.id);
      expect(done.body.status).toBe('succeeded');
      const final=done.body.artifactRefs.find((r:{outputRef:string})=>r.outputRef==='final_html');
      const prompt=await request(app).get('/api/agent-orchestrations/'+result.body.id+'/result-prompt').query({sha256:final.sha256}).expect(200);
      expect(prompt.body.sources).toContainEqual({slot:'Mitte',id:a.id,peer:b.id,revision:1});
      for (const {task} of provider.requests.slice(-5)) {
        const input=JSON.parse(task.split('<input reference="comparison_drafts">')[1]!.split('</input>')[0]!);
        expect(input.map((item:{slot:string})=>item.slot)).toEqual(selection.map(item=>item.slot));
        expect(input.find((item:{slot:string})=>item.slot==='Mitte').text).toBe('Bewerbung\nZweite & mehr');
      }
    }
    expect(provider.requests).toHaveLength(20);
  },30000);

  it('asks bounded finalizer questions, resumes with answers and binds the result', async () => {
    const finalHtml = '<!doctype html><html lang="de"><head><title>Anschreiben</title></head><body data-result="final-agent-html"><p>Sicherer Text</p></body></html>';
    const provider = new RoleAwareFakeProvider({
      evidence: [successScript('{"matrix":[]}')],
      author: [successScript('Entwurf')],
      ats: [successScript('{"findings":[]}')],
      style: [successScript('{"findings":[]}')],
      finalizer: [questionsScript(), successScript(finalHtml)],
      unknown: [successScript('{"answers":[{"id":"q1","answer":"Prozessanalyse zuerst."}]}'),
        successScript('{"answers":[{"id":"q2","answer":"Falscher Vorschlag."}]}')],
    });
    const value = await apiFixture({ real: true, provider, isolated: true });
    await value.workspace.saveApplicationCase(application());
    const created = await request(value.app).post('/api/agent-orchestrations').send({
      workflowId: 'evidence-application-package', providerId: 'fake', prompt: 'Guided Anschreiben.', answerTone: 'Kreativ',
      runtimeTarget, applicationCaseId: application().id, clarifications: true,
    });
    expect(created.status, created.text).toBe(202);
    expect(created.body.runConfig).toMatchObject({ providerId: 'fake', workflowVersion: '1.2.0', runtimeTarget });
    const asked = await waitForStatus(value.app, created.body.id, ['failed']);
    expect(asked.body.status).toBe('failed');
    expect(asked.body.finalizerQuestions).toMatchObject({
      nodeId: 'finalizer',
      tone: 'Kreativ', questions: [expect.objectContaining({ id: 'q1', suggestion:'Bitte die Prozessanalyse hervorheben.' })],
    });
    expect(asked.body.finalizerQuestions.runId).toBeTruthy();
    const finalizerNode = asked.body.nodes.find((node: { nodeId: string }) => node.nodeId === 'finalizer');
    expect(finalizerNode.status).toBe('failed');
    expect(finalizerNode.failureCategory).toBe('needs_input');
    expect(finalizerNode.artifacts).toContainEqual(expect.objectContaining({ outputRef: 'finalizer_questions' }));
    const firstFinalizer = provider.requests.find((request) => /Node: finalizer;/.test(request.task));
    expect(String(firstFinalizer?.task)).toContain('Guided cover-letter questions');
    expect(firstFinalizer?.task).not.toContain('Return only the finished document');
    expect(firstFinalizer?.task).toContain('tone: Kreativ');
    const path = '/api/agent-orchestrations/' + asked.body.id + '/answer-drafts';
    const draft = {runId:asked.body.finalizerQuestions.runId,tone:'Kurz und direkt',items:[{id:'q1',draft:'Bitte die Prozessanalyse hervorheben.'}]};
    await request(value.app).post(path).send({...draft,items:[{id:'q3',draft:''}]}).expect(409);
    await request(value.app).post(path).send({...draft,runId:application().id}).expect(409);
    await request(value.app).post(path).send({...draft,tone:'fremd'}).expect(400);
    const proposed = await request(value.app).post(path).send(draft);
    expect(proposed.status, proposed.text).toBe(200);
    expect(proposed.body.answers).toEqual([{id:'q1',answer:'Prozessanalyse zuerst.'}]);
    const rewrite = provider.requests.at(-1)!;
    expect(rewrite.task).toContain('Welche Stärke soll im Anschreiben betont werden?');
    expect(rewrite.task).toContain('"tone":"Kurz und direkt"');
    expect(rewrite.task).not.toContain('raw server-owned');
    expect(rewrite.metadata).toMatchObject({reasoning:'off',nodeRole:'answer_draft'});
    await request(value.app).post(path).send(draft).expect(502);

    const answered = await request(value.app)
      .post(`/api/agent-orchestrations/${asked.body.id}/nodes/finalizer/retry`)
      .send({
        confirmed: true,
        refinement: {
          instructions: '', includePreviousVersion: false,
          answers: [{ id: 'q1', question: 'Welche Stärke soll im Anschreiben betont werden?', answer: 'Keine Ergänzung' }],
        },
      });
    expect(answered.status, answered.text).toBe(202);
    expect(answered.body.retryOf).toEqual({ orchestrationId: asked.body.id, nodeId: 'finalizer' });
    // The frozen configuration is carried over unchanged.
    expect(answered.body.runConfig).toEqual(asked.body.runConfig);
    const resumed = await waitForStatus(value.app, answered.body.id);
    expect(resumed.body.status, JSON.stringify(resumed.body, null, 2)).toBe('succeeded');
    expect(resumed.body.artifactRefs).toContainEqual(expect.objectContaining({ outputRef: 'final_html' }));
    const answerRuns = provider.requests.filter((request) => /<answers>/.test(request.task));
    expect(answerRuns).toHaveLength(1);
    expect(String(answerRuns[0]?.task)).toContain('Keine Ergänzung');
    expect(String(answerRuns[0]?.task)).toContain('never candidate evidence');
    // Answers stay untrusted editing input: no claim or evidence artifact is produced from them.
    expect(resumed.body.artifactRefs.every((artifact: { outputRef: string }) => artifact.outputRef !== 'finalizer_questions')).toBe(true);
    // The source round stays persisted and untouched.
    const sourceAgain = await request(value.app).get(`/api/agent-orchestrations/${asked.body.id}`).expect(200);
    expect(sourceAgain.body.finalizerQuestions.questions[0].id).toBe('q1');
    const before = provider.requests.length;
    const update = {workflowId:'evidence-application-package',providerId:'fake',prompt:'Kürzer schreiben',
      runtimeTarget,applicationCaseId:application().id,reuseFrom:asked.body.id};
    await request(value.app).post('/api/agent-orchestrations').send(update).expect(409);
    const changed = await request(value.app).post('/api/agent-orchestrations').send({
      ...update,finalizerAnswers:{q1:'Prozessanalyse zuerst.'}
    }).expect(202);
    expect((await waitForStatus(value.app,changed.body.id)).body.status).toBe('succeeded');
    expect(provider.requests).toHaveLength(before+1);
    expect(provider.requests.at(-1)?.task).toContain('Prozessanalyse zuerst.');
  }, 30_000);

  it('retries one failed node selectively with frozen config and bounded attempts', async () => {
    const finalHtml = '<!doctype html><html lang="de"><head><title>CV</title></head><body data-result="final-agent-html"><p>Text</p></body></html>';
    const provider = new RoleAwareFakeProvider({
      evidence: [successScript('{"matrix":[]}')],
      author: [successScript('Entwurf')],
      ats: [
        { steps: [{ kind: 'agent_message_completed', data: { text: 'vertrag verletzt' } }], outcome: { state: 'failed', failure: { code: 'validation_contract_violation', message: 'synthetic validation failure', retryable: false } } },
        successScript('{"findings":[]}'),
      ],
      style: [successScript('{"findings":[]}')],
      finalizer: [successScript(finalHtml)],
    });
    const value = await apiFixture({ real: true, provider });
    await value.workspace.saveApplicationCase(application());
    const created = await request(value.app).post('/api/agent-orchestrations').send({
      workflowId: 'evidence-application-package', providerId: 'fake', prompt: 'CV Lauf.',
      runtimeTarget, applicationCaseId: application().id,
    });
    expect(created.status, created.text).toBe(202);
    const failed = await waitForStatus(value.app, created.body.id, ['failed']);
    expect(failed.body.status).toBe('failed');
    const atsNode = failed.body.nodes.find((node: { nodeId: string }) => node.nodeId === 'ats');
    expect(atsNode.status).toBe('failed');

    await request(value.app).post('/api/agent-orchestrations').send({
      workflowId:'evidence-application-package',providerId:'fake',prompt:'Nur Abschluss',
      runtimeTarget,applicationCaseId:application().id,reuseFrom:failed.body.id
    }).expect(409);
    const forbiddenOverride = await request(value.app)
      .post(`/api/agent-orchestrations/${failed.body.id}/nodes/ats/retry`).send({confirmed: true, reasoning: 'off'});
    expect(forbiddenOverride.status).toBe(409);
    const invalidOverride = await request(value.app)
      .post(`/api/agent-orchestrations/${failed.body.id}/nodes/ats/retry`).send({confirmed: true, reasoning: 'unlimited'});
    expect(invalidOverride.status).toBe(400);

    const retried = await request(value.app)
      .post(`/api/agent-orchestrations/${failed.body.id}/nodes/ats/retry`)
      .send({ confirmed: true });
    expect(retried.status, retried.text).toBe(202);
    expect(retried.body.retryOf).toEqual({ orchestrationId: failed.body.id, nodeId: 'ats' });
    // Unaffected predecessors keep their validated artifacts; the failed node and
    // its dependents start fresh.
    const sourceAuthor = failed.body.nodes.find((node: { nodeId: string }) => node.nodeId === 'author');
    const retryAuthor = retried.body.nodes.find((node: { nodeId: string }) => node.nodeId === 'author');
    expect(retryAuthor.artifacts).toEqual(sourceAuthor.artifacts);
    expect(retried.body.nodes.find((node: { nodeId: string }) => node.nodeId === 'ats').attempts).toBe(0);
    expect(retried.body.runConfig).toEqual(failed.body.runConfig);
    const resumed = await waitForStatus(value.app, retried.body.id);
    expect(resumed.body.status, JSON.stringify(resumed.body, null, 2)).toBe('succeeded');
    expect(resumed.body.artifactRefs).toContainEqual(expect.objectContaining({ outputRef: 'final_html' }));

    // Retry bounds: a chain of always-failing nodes ends with an explicit limit error.
    const limited = new RoleAwareFakeProvider({
      evidence: [successScript('{"matrix":[]}')],
      author: [successScript('Entwurf')],
      ats: [{ steps: [{ kind: 'agent_message_completed', data: { text: 'x' } }], outcome: { state: 'failed', failure: { code: 'validation_contract_violation', message: 'always', retryable: false } } }],
      style: [successScript('{"findings":[]}')],
      finalizer: [successScript(finalHtml)],
    });
    const second = await apiFixture({ real: true, provider: limited });
    await second.workspace.saveApplicationCase(application());
    const doomed = await request(second.app).post('/api/agent-orchestrations').send({
      workflowId: 'evidence-application-package', providerId: 'fake', prompt: 'Immer fehlerhaft.',
      runtimeTarget, applicationCaseId: application().id,
    });
    expect(doomed.status, doomed.text).toBe(202);
    let current = (await waitForStatus(second.app, doomed.body.id, ['failed'])).body;
    let retries = 0;
    for (; retries < 6; retries += 1) {
      const attempt = await request(second.app)
        .post(`/api/agent-orchestrations/${current.id}/nodes/ats/retry`)
        .send({ confirmed: true });
      if (attempt.status === 409) break;
      expect(attempt.status, attempt.text).toBe(202);
      current = (await waitForStatus(second.app, attempt.body.id, ['failed'])).body;
    }
    expect(retries).toBeLessThanOrEqual(5);
    const limit = await request(second.app)
      .post(`/api/agent-orchestrations/${current.id}/nodes/ats/retry`)
      .send({ confirmed: true });
    expect(limit.status).toBe(409);
  }, 30_000);

  it('uses the bound incognito identity while keeping candidate-profile contact claims out of every role', async () => {
    const finalHtml = '<!doctype html><html lang="de"><head><title>Inkognito CV</title></head><body><h1>Alex Beispiel</h1><p>Senior Software Engineer</p></body></html>';
    const provider = new CapturingFakeProvider({
      steps: [{ kind: 'agent_message_completed', data: { text: finalHtml } }],
      outcome: { state: 'succeeded' },
    });
    const value = await apiFixture({ provider });
    const current: ApplicationCase = {
      ...application(),
      identityId: 'incognito-default', identityMode: 'incognito', documentType: 'cv', state: 'selected',
    };
    await value.workspace.saveApplicationCase(current);
    const created = await request(value.app).post('/api/agent-orchestrations').send({
      workflowId: 'evidence-application-package', providerId: 'fake', prompt: 'Prepare an incognito CV preview.',
      runtimeTarget, applicationCaseId: current.id,
    });
    expect(created.status, created.text).toBe(202);
    const completed = await waitForStatus(value.app, created.body.id);
    expect(completed.body.status, JSON.stringify(completed.body, null, 2)).toBe('succeeded');
    const tasks = provider.requests.map((candidate) => candidate.task).join('\n');
    expect(tasks).toContain('"fullName":"Alex Beispiel"');
    expect(tasks).not.toContain('Erika Beispiel');
    expect(tasks).not.toContain('erika@example.test');
  }, 30_000);

  it('cancels a running orchestration only with the current revision and explicit confirmation', async () => {
    const provider = new BlockingFakeProvider();
    const value = await apiFixture({ provider });
    const created = await request(value.app).post('/api/agent-orchestrations').send({
      workflowId: 'guided-job-analysis', providerId: 'fake', prompt: 'Run a cancellable analysis.', runtimeTarget,
    });
    expect(created.status, created.text).toBe(202);
    let running: Response | undefined;
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const candidate = await request(value.app).get(`/api/agent-orchestrations/${created.body.id}`);
      const source = candidate.body.nodes?.find((node: { nodeId: string }) => node.nodeId === 'source-analysis');
      if (candidate.body.status === 'running' && source?.status === 'running' && source.runIds?.length === 1) {
        running = candidate;
        break;
      }
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
    }
    expect(running?.body.status).toBe('running');

    expect((await request(value.app).post(`/api/agent-orchestrations/${created.body.id}/cancel`).send({
      expectedRevision: running!.body.revision - 1, confirmed: true,
    })).status).toBe(409);
    expect((await request(value.app).post(`/api/agent-orchestrations/${created.body.id}/cancel`).send({
      expectedRevision: running!.body.revision, confirmed: false,
    })).status).toBe(400);

    const latest = await request(value.app).get(`/api/agent-orchestrations/${created.body.id}`);
    const cancelled = await request(value.app).post(`/api/agent-orchestrations/${created.body.id}/cancel`).send({
      expectedRevision: latest.body.revision, confirmed: true,
    });
    expect(cancelled.status, cancelled.text).toBe(200);
    const terminal = await waitForStatus(value.app, created.body.id, ['cancelled', 'failed']);
    expect(terminal.body).toMatchObject({ status: 'cancelled', failureReason: 'orchestration_cancelled' });
  });
});
