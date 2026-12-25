import { stepTimedOut, type ApplicationOrchestrationRecord } from '../agents/application-orchestration-store.js';
import type { CreateApplicationOrchestrationInput } from '../agents/application-orchestration-service.js';
import type { ApplicationCase } from '../domain/models.js';
import type { CareerNodeId, CareerRoleSettings } from '../agents/career-role-settings.js';
import { APPLICATION_AGENT_WORKFLOWS } from '../agents/application-workflows.js';

interface Execution {
  providerId:string; runtimeTarget:string; wslDistribution?:string; model?:string; roleSettings?:CareerRoleSettings;
}
const signature = (config:Execution, executable:string, kind:string, node:string) => {
  const role = config.roleSettings?.[node as CareerNodeId];
  return {provider:config.providerId, executable, runtime:config.runtimeTarget, distribution:config.wslDistribution,
    model:role?.model ?? config.model ?? '', reasoning:role?.reasoning ?? 'default', document:kind, node};
};

export function profileTimings(history:ApplicationOrchestrationRecord[], cases:Pick<ApplicationCase,'id'|'documentType'>[], margin:number) {
  const docs = new Map(cases.map(item => [item.id,item.documentType]));
  const workflow = APPLICATION_AGENT_WORKFLOWS.find(w => w.id === 'evidence-application-package')!;
  const limits = new Map(workflow.plan('local').nodes.map(n => [n.id,n.budget.wallTimeMs]));
  const groups = new Map<string,{key:ReturnType<typeof signature>; samples:number[]; recentTimeouts:number[]}>();
  const seen = new Set<string>();
  // A retry copies successful predecessors. Keep the date they actually ran.
  for (const run of [...history].sort((a,b) => a.createdAt.localeCompare(b.createdAt))) {
    const kind = docs.get(run.scope.applicationCaseId ?? '');
    if (!kind || !run.runConfig || run.workflowId !== workflow.id || run.workflowVersion !== workflow.version) continue;
    for (const node of run.nodes) {
      const ms = node.budget?.wallTimeMs;
      const id = node.runIds.at(-1);
      const timedOut = stepTimedOut(node);
      if (!id || seen.has(id) || (!timedOut && node.status !== 'succeeded') || !ms || !limits.has(node.nodeId)) continue;
      seen.add(id);
      const key = signature(run.runConfig,run.providerInstallation?.executable ?? '',kind,node.nodeId);
      const index = JSON.stringify(key);
      const group = groups.get(index) ?? {key,samples:[],recentTimeouts:[]};
      group.recentTimeouts.unshift(timedOut ? node.timeoutMs || ms : 0);
      if (group.recentTimeouts.length > 5) group.recentTimeouts.pop();
      if (!timedOut) {
        group.samples.unshift(ms);
        if (group.samples.length > 5) group.samples.pop();
      }
      groups.set(index,group);
    }
  }
  const rows = [...groups.values()].map(({key,samples,recentTimeouts}) => {
    const sorted = [...samples].sort((a,b)=>a-b);
    const median = sorted.length ? (sorted[Math.floor((sorted.length-1)/2)]! + sorted[Math.floor(sorted.length/2)]!) / 2 : undefined;
    const timeoutFloor = Math.max(...recentTimeouts);
    const baseline = Math.max(median ?? 0,timeoutFloor);
    const maximum = limits.get(key.node)!;
    const limit = Math.min(maximum, Math.ceil(baseline * (100 + margin) / 100_000) * 1000);
    const {executable,...display} = key;
    const connection = /^https:\/\/api\.deepseek\.com\//i.test(executable) ? 'DeepSeek direkt'
      : /^https:\/\/openrouter\.ai\//i.test(executable) ? 'OpenRouter'
      : key.provider === 'openrouter' ? 'OpenAI-kompatibel' : key.provider;
    return {key,fields:{...display,connection,samples,median,timeoutFloor,maximum,limit}};
  });
  return {
    summary:rows.map(r => r.fields),
    forRun(input:CreateApplicationOrchestrationInput) {
      const kind = docs.get(input.scope.applicationCaseId ?? '');
      if (!kind) return {};
      return Object.fromEntries(rows.filter(({key}) => JSON.stringify(key) ===
        JSON.stringify(signature(input,input.providerExecutable ?? '',kind,key.node))).map(r=>[r.key.node,r.fields.limit]));
    }
  };
}
