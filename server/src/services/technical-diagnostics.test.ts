import { describe, expect, it, vi } from 'vitest';
import { defaultConfig } from '../config/defaults.js';
import type { JobSourcePort } from '../ports/job-source.js';
import { testJobSearch } from './technical-diagnostics.js';

function setup() {
  const config = structuredClone(defaultConfig);
  config.mcp.mode = 'stdio';
  config.mcp.env.ALLOW_EXTERNAL_PORTALS = '1';
  const searchDetailed = vi.fn<JobSourcePort['searchDetailed']>().mockResolvedValue({ jobs: [], failures: [] });
  const source: JobSourcePort = {
    capabilities: async () => ({ compatible: true, contract: 'job-search-mcp', contractVersion: '1.0', tools: ['mehrportal_suche'],
      errorCategories: [], sources: ['arbeitsagentur', 'stepstone'].map(id => ({
        id, name: id, enabled: true, access: 'public', supportsLogin: false, filters: [],
        loginRequiredForSearch: false, pagination: false, policyStatus: 'enabled'
      })) }),
    statuses: async () => [{ id: 'stepstone', name: 'StepStone', kind: 'mcp', enabled: true, connected: true,
      supportsLogin: true, browserAvailable: false, note: '' }],
    searchDetailed, search: vi.fn(), login: vi.fn(), logout: vi.fn()
  };
  return { config, source, searchDetailed };
}

describe('technical job-search diagnostics', () => {
  it('respects demo mode, policy, source availability and the optional browser', async () => {
    const { config, source, searchDetailed } = setup();
    expect((await testJobSearch(defaultConfig, source, 'arbeitsagentur')).code).toBe('demo');
    expect((await testJobSearch(config, source, 'missing')).code).toBe('source_missing');
    expect((await testJobSearch(config, source, 'stepstone')).code).toBe('browser');
    config.mcp.env.ALLOW_EXTERNAL_PORTALS = '0';
    expect((await testJobSearch(config, source, 'arbeitsagentur')).code).toBe('policy');
    expect(searchDetailed).not.toHaveBeenCalled();
  });

  it('uses a fixed anonymous query and distinguishes empty results from portal failure', async () => {
    const { config, source, searchDetailed } = setup();
    config.searchProfile.query = 'private query';
    expect(await testJobSearch(config, source, 'arbeitsagentur')).toEqual({ code: 'empty', count: 0 });
    expect(searchDetailed).toHaveBeenCalledWith(expect.objectContaining({ query: 'Projekt', regions: [], sourceIds: ['arbeitsagentur'] }));
    searchDetailed.mockResolvedValueOnce({ jobs: [], failures: [{
      sourceId: 'arbeitsagentur', category: 'rate_limit', retryable: true, detail: 'private details'
    }] });
    expect(await testJobSearch(config, source, 'arbeitsagentur')).toEqual({ code: 'rate_limit' });
  });
});
