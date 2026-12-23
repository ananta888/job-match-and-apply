import { describe, expect, it } from 'vitest';
import {
  CLI_JOB_MCP_TOOLS,
  buildRootRequest,
  createCliJobMcpBridge,
  sanitizeCliMcpValue,
  validateCliMcpBaseUrl,
} from './cli-job-mcp-bridge.mjs';

const exampleProfile = {
  name: 'Mein Suchprofil',
  query: 'Software Engineer',
  regions: ['Berlin', 'Remote'],
  radiusKm: 50,
  workModels: ['remote', 'hybrid'],
  employmentTypes: ['full_time'],
  mustHave: ['TypeScript'],
  niceToHave: ['Angular'],
  exclude: ['Arbeitnehmerüberlassung'],
  sourceIds: ['arbeitnow', 'remotive'],
};

describe('OpenCode CLI job-search MCP bridge', () => {
  it('exposes a minimal read-only job-search allowlist', () => {
    expect(CLI_JOB_MCP_TOOLS.map((tool) => tool.name)).toEqual([
      'jobs.health',
      'jobs.capabilities',
      'jobs.sources',
      'jobs.search_profile',
      'jobs.search',
      'jobs.search_runs',
      'jobs.search_run',
      'jobs.inventory',
    ]);
    for (const tool of CLI_JOB_MCP_TOOLS) {
      expect(tool.annotations.readOnlyHint).toBe(true);
      expect(tool.annotations.destructiveHint).toBe(false);
      expect(tool.inputSchema.additionalProperties).toBe(false);
    }
    expect(CLI_JOB_MCP_TOOLS.some((tool) => /login|credential|session|submit|mail|shell|inventory\.(put|delete)/i.test(tool.name))).toBe(false);
  });

  it('restricts the Root API base URL to loopback HTTP origins', () => {
    expect(validateCliMcpBaseUrl('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
    expect(validateCliMcpBaseUrl('http://localhost:3000/')).toBe('http://localhost:3000');
    expect(() => validateCliMcpBaseUrl('http://example.com:3000')).toThrow(/cli_mcp_base_url_invalid/);
    expect(() => validateCliMcpBaseUrl('https://127.0.0.1:3000')).toThrow(/cli_mcp_base_url_invalid/);
  });

  it('maps tool calls only to fixed Root API paths and rejects unknown arguments', () => {
    expect(buildRootRequest('jobs.capabilities', {})).toEqual({ method: 'GET', path: '/api/capabilities' });
    expect(buildRootRequest('jobs.sources', {})).toEqual({ method: 'GET', path: '/api/sources' });
    expect(buildRootRequest('jobs.search_profile', {})).toEqual({ method: 'GET', path: '/api/config' });
    expect(buildRootRequest('jobs.search_runs', {})).toEqual({ method: 'GET', path: '/api/search-runs-summary', limit: 50 });
    expect(buildRootRequest('jobs.inventory', { category: 'inbox' })).toEqual({ method: 'GET', path: '/api/job-inventory', limit: 50, category: 'inbox' });
    expect(() => buildRootRequest('jobs.capabilities', { url: 'http://example.com' })).toThrow(/cli_mcp_arguments_invalid/);
    expect(() => buildRootRequest('portal.login', {})).toThrow(/cli_mcp_tool_unknown/);
  });

  it('merges only allowed preference overrides and never folds job search into inventory', () => {
    const request = buildRootRequest('jobs.search', {
      query: 'Python Developer',
      regions: ['Remote'],
      sourceIds: ['remotive'],
    }, exampleProfile);
    expect(request.method).toBe('POST');
    expect(request.path).toBe('/api/jobs/search?fold=false');
    expect(request.body.query).toBe('Python Developer');
    expect(request.body.regions).toEqual(['Remote']);
    expect(request.body.sourceIds).toEqual(['remotive']);
    expect(request.body.mustHave).toEqual(exampleProfile.mustHave);
    expect(request.body.name).toBe(exampleProfile.name);
    expect(() => buildRootRequest('jobs.search', { activeIdentityId: 'real' }, exampleProfile)).toThrow(/cli_mcp_arguments_invalid/);
    expect(() => buildRootRequest('jobs.search', { query: 'x' }, exampleProfile)).toThrow(/cli_mcp_arguments_invalid/);
    expect(() => buildRootRequest('jobs.search', {})).toThrow(/cli_mcp_profile_unavailable/);
  });

  it('accepts UUIDs only for jobs.search_run, preventing arbitrary path access', () => {
    const id = 'a75120fe-818f-406c-accf-5599c84e9e94';
    expect(buildRootRequest('jobs.search_run', { runId: id })).toEqual({ method: 'GET', path: `/api/search-runs/${id}` });
    expect(() => buildRootRequest('jobs.search_run', { runId: '../../api/config' })).toThrow(/cli_mcp_arguments_invalid/);
  });

  it('redacts sensitive keys from nested tool output', () => {
    expect(sanitizeCliMcpValue({ ok: true, items: [{ cookie: 'secret', title: 'Engineer' }] }))
      .toEqual({ ok: true, items: [{ cookie: '[redacted]', title: 'Engineer' }] });
  });

  it('returns searchPreferenceScore-labelled results and fail-closed errors', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/api/config')) return { ok: true, status: 200, text: async () => JSON.stringify({ searchProfile: exampleProfile }) };
      if (url.includes('/api/jobs/search?fold=false')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ runId: 'run-1', matches: [{ job: { title: 'Developer' }, searchPreferenceScore: 8 }], folded: false }) };
      }
      return { ok: false, status: 503, text: async () => 'Root API nicht erreichbar' };
    };
    const bridge = createCliJobMcpBridge({ baseUrl: 'http://127.0.0.1:3000', fetchImpl });
    const result = await bridge.handleCall('jobs.search', { query: 'Developer' });
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent.rankingLabel).toBe('searchPreferenceScore');
    expect(result.structuredContent.rankingDisclaimer).toContain('ATS');
    expect(result.structuredContent.data.folded).toBe(false);
    expect(calls[0].url).toBe('http://127.0.0.1:3000/api/config');
    expect(calls[1].url).toBe('http://127.0.0.1:3000/api/jobs/search?fold=false');

    const failure = await bridge.handleCall('jobs.capabilities', {});
    expect(failure.isError).toBe(true);
    expect(failure.content[0].text).toBe(JSON.stringify({ error: 'cli_mcp_root_api_unavailable' }));
  });

  it('wraps array Root responses into objects as required by MCP structuredContent', async () => {
    const fetchImpl = async (url) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify([{ id: 'remotive', name: 'Remotive' }]),
    });
    const bridge = createCliJobMcpBridge({ baseUrl: 'http://127.0.0.1:3000', fetchImpl });
    for (const [name, args, key] of [
      ['jobs.sources', {}, 'sources'],
      ['jobs.search_runs', { limit: 1 }, 'runs'],
      ['jobs.inventory', { limit: 1 }, 'items'],
    ]) {
      const result = await bridge.handleCall(name, args);
      expect(result.isError).toBeUndefined();
      expect(Array.isArray(result.structuredContent)).toBe(false);
      expect(result.structuredContent[key]).toEqual([{ id: 'remotive', name: 'Remotive' }]);
    }
  });
});
