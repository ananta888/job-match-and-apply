import { it, expect } from 'vitest';
import { RunAnalysis } from './run-analysis.js';

it('links the configured time limit and provider input only to the public CV identifier', () => {
  const traces = new RunAnalysis();
  traces.begin('private', 'cv-ai-structuring', 'fake', 'Testprofil', {
    provider: 'fake', task: 'Testprofil', runtimeTarget: 'linux', workspaceRoot: '/test',
    network: 'disabled', sandbox: 'read-only', approvalMode: 'deny', limits: { wallTimeMs: 120000 },
    metadata: { cvAiStructuringRunId: 'public', retryInput: 'secret' }
  });
  traces.finish('private', 'timed_out', 'agent_run_timed_out');
  expect(traces.get('private')).toBeUndefined();
  expect(traces.get('public')).toMatchObject({ timeoutMs: 120000, state: 'timed_out', error: 'agent_run_timed_out' });
  expect(JSON.stringify(traces.list())).not.toMatch(/secret|private/);
});

it('keeps bounded, separated run inputs without credentials or raw controller metadata', () => {
  const traces = new RunAnalysis();
  traces.begin('one','job-search','stdio',JSON.stringify({query:'Marketing',apiKey:'sensitiveValue', password:'user secret'}));
  expect(traces.list()).toHaveLength(1);
  expect(JSON.stringify(traces.list())).not.toContain('Marketing');
  expect(traces.get('one')?.input).toContain('Marketing');
  expect(traces.get('one')?.input).not.toMatch(/sensitiveValue|user secret/);
  for (let i=0;i<50;i++) traces.begin(String(i),'job-search','stdio', 'x'.repeat(193000));
  expect(traces.get('one')).toBeUndefined();
  expect(traces.get('49')?.truncated).toBe(true);
  traces.finish('49','failed','invalid_response');
  traces.finish('49','succeeded');
  expect(traces.list()[0]).toMatchObject({id:'49',state:'failed',error:'invalid_response'});
  traces.clear();
  expect(traces.list()).toEqual([]);
});
