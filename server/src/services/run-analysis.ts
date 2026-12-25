import type { AgentRunRequest } from '../ports/agent-runner.js';

interface Entry {
  id: string;
  workflow: string;
  provider: string;
  model?: string;
  runtime?: string;
  role?: string;
  parent?: string;
  traceKey?: string;
  timeoutMs?: number;
  started: string;
  state: string;
  elapsedMs?: number;
  error?: string;
  input: string;
  truncated: boolean;
  size: number;
}

const safeCode = (value: unknown) => typeof value === 'string' && /^[a-z0-9._:/-]{1,150}$/i.test(value) ? value : undefined;

function redact(text: string) {
  return text.replace(/\b(?:sk-[\w-]{10,}|(?:ghp_|github_pat_)[a-zA-Z0-9_]{12,})\b/g, '[gefiltert]')
    .replace(/(bearer\s+)[^\s"']+/gi, '$1[gefiltert]')
    .replace(/((?:authorization|password|passwort|passwd|secret|cookie|(?:access[_-]?)?token|api[_-]?key)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s,;]+)/gi, '$1"[gefiltert]"')
    .replace(/(https?:\/\/)[^/\s@]+@/gi, '$1[gefiltert]@');
}

export class RunAnalysis {
  private readonly entries = new Map<string, Entry>();

  begin(id: string, workflow: string, provider: string, text: string, request?: AgentRunRequest) {
    const input = redact(text);
    this.entries.set(id, {
      id: safeCode(request?.metadata?.cvAiStructuringRunId) ?? id,
      traceKey: safeCode(request?.metadata?.traceKey), timeoutMs: request?.limits?.wallTimeMs,
      workflow: safeCode(workflow) ?? 'agent', provider: safeCode(provider) ?? 'lokal',
      model: safeCode(request?.model), runtime: request?.runtimeTarget,
      role: safeCode(request?.metadata?.nodeRole), parent: safeCode(request?.metadata?.orchestrationId),
      started: new Date().toISOString(), state: 'running', size: Buffer.byteLength(text),
      input: input.slice(0, 192_000), truncated: input.length > 192_000,
    });
    while (this.entries.size > 50) this.entries.delete(this.entries.keys().next().value!);
  }

  finish(id: string, state: string, code?: string) {
    const entry = this.entries.get(id);
    if (!entry || (entry.state === 'failed' && state === 'succeeded')) return;
    entry.state = state;
    entry.elapsedMs = Date.now() - Date.parse(entry.started);
    entry.error = safeCode(code);
  }

  list() {
    return [...this.entries.values()].reverse().map(({input, ...summary}) => summary);
  }

  get(id: string) { return [...this.entries.values()].find(entry => entry.id === id); }
  clear() { this.entries.clear(); }
}
