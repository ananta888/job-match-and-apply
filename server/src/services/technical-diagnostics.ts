import type { AppConfig } from '../domain/models.js';
import type { JobSourcePort } from '../ports/job-source.js';

export async function testJobSearch(config: AppConfig, source: JobSourcePort, sourceId: string) {
  if (config.mcp.mode !== 'stdio') return { code: 'demo' };
  try {
    const capabilities = await source.capabilities();
    if (!capabilities.compatible || !capabilities.tools.includes('mehrportal_suche')) return { code: 'incompatible' };
    const portal = capabilities.sources.find(item => item.id === sourceId);
    if (!portal || portal.compatible === false || sourceId === 'linkedin-profile') return { code: 'source_missing' };
    if (config.mcp.env.ALLOW_EXTERNAL_PORTALS !== '1') return { code: 'policy' };
    if (!portal.enabled) return { code: 'disabled' };
    if (sourceId === 'stepstone') {
      const status = (await source.statuses()).find(item => item.id === sourceId);
      if (status?.browserAvailable === false) return { code: 'browser' };
    }
  } catch { return { code: 'mcp_start' }; }
  try {
    const result = await source.searchDetailed({
      name: 'Techniktest', query: 'Projekt', regions: [], radiusKm: 25, sourceIds: [sourceId],
      workModels: [], employmentTypes: [], mustHave: [], niceToHave: [], exclude: []
    });
    const category = result.failures[0]?.category;
    if (category) return { code: ['policy', 'authentication', 'rate_limit', 'timeout', 'network', 'browser'].includes(category)
      ? category : 'portal_error' };
    const count = result.jobs.filter(job => job.sourceId === sourceId && job.title.trim()).length;
    return { code: count ? 'ok' : 'empty', count };
  } catch { return { code: 'portal_error' }; }
}
