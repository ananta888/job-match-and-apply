import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { AppConfig, JobPosting, JobSourceCapabilities, SearchProfile, SourceStatus } from '../domain/models.js';
import type { JobSourcePort, LoginResult } from '../ports/job-source.js';
import { launchFromMcpSettings, validateJobSearchMcpRuntime } from '../services/job-search-mcp-launch.mjs';
import { searchTerms } from '../services/match-service.js';
export { searchTerms } from '../services/match-service.js';

type McpSettings = AppConfig['mcp'];
type SourceSearchFailure = { sourceId: string; category: string; retryable: boolean; detail: string };

const JOB_MCP_BASE_ENVIRONMENT_KEYS = [
  'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'XAUTHORITY',
  'LANG', 'LC_ALL', 'PATH', 'Path'
] as const;

/** Portal credentials stay in the upstream store; unrelated server secrets are not inherited. */
/** Portals that filter by "wo" + "umkreis" themselves: every hit lies within the radius. */
const RADIUS_SOURCES = new Set(['arbeitsagentur']);

/**
 * Places to search around. "Remote"/"Homeoffice" is a work model, not a place; without any
 * real place the portals are searched without a location (null).
 */
export function searchPlaces(regions: readonly string[]): Array<string | null> {
  const places = [...new Set(regions.map((region) => region.trim())
    .filter((region) => region && !/^(remote|homeoffice|home-office|mobil)$/i.test(region)))].slice(0, 5);
  return places.length ? places : [null];
}

/** Per-call budget for a browser portal; JOB_MCP_BROWSER_TIMEOUT_MS overrides (30 s – 5 min). */
export function browserPortalTimeoutMs(environment: NodeJS.ProcessEnv = process.env): number {
  const configured = Number(environment.JOB_MCP_BROWSER_TIMEOUT_MS);
  return Number.isFinite(configured) && configured >= 30_000 && configured <= 300_000 ? configured : 120_000;
}

export function buildTrustedHostMcpEnvironment(explicit: Readonly<Record<string, string>>, host: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const key of JOB_MCP_BASE_ENVIRONMENT_KEYS) if (host[key] !== undefined) environment[key] = host[key]!;
  for (const [key, value] of Object.entries(explicit)) environment[key] = value;
  return environment;
}

/**
 * Job search owns browser sessions, portal login and outbound portal access.
 * It therefore runs as an explicitly trusted stdio host service and must never
 * inherit an agent/container sandbox wrapper. This is separate from the agent
 * provider sandbox policy.
 */
export function assertTrustedHostMcpLaunch(settings: McpSettings): void {
  launchFromMcpSettings(settings as unknown as Record<string, unknown>, resolve(process.cwd(), '..'));
}

export interface McpRuntimeStatus {
  contract: 'job-search-mcp-runtime-status';
  contractVersion: '1.0';
  mode: 'stdio';
  state: 'ready_to_connect' | 'invalid';
  runtimeTarget?: 'windows' | 'wsl' | 'darwin' | 'linux';
  distribution?: string;
  launchValidated: boolean;
  /** Launch validation is not protocol connectivity; /api/sources proves the latter. */
  connected: false;
  note: string;
}

export async function inspectTrustedHostMcpRuntime(
  settings: McpSettings,
  projectRoot = resolve(process.cwd(), '..'),
  dependencies: Parameters<typeof validateJobSearchMcpRuntime>[1] = { projectRoot }
): Promise<McpRuntimeStatus> {
  try {
    const launch = launchFromMcpSettings(settings as unknown as Record<string, unknown>, projectRoot);
    const validated = await validateJobSearchMcpRuntime(launch, { ...dependencies, projectRoot });
    return {
      contract: 'job-search-mcp-runtime-status', contractVersion: '1.0', mode: 'stdio',
      state: 'ready_to_connect', runtimeTarget: validated.runtimeTarget,
      ...(validated.distribution ? { distribution: validated.distribution } : {}),
      launchValidated: true, connected: false,
      note: 'Direkter trusted-host-Startpfad und Integration-Venv sind validiert; eine MCP-Protokollverbindung wurde noch nicht hergestellt.'
    };
  } catch (error) {
    return {
      contract: 'job-search-mcp-runtime-status', contractVersion: '1.0', mode: 'stdio',
      state: 'invalid', launchValidated: false, connected: false,
      note: error instanceof Error ? error.message.slice(0, 240) : 'job_search_mcp_runtime_invalid'
    };
  }
}

function parseToolResult(result: unknown): unknown {
  if (!result || typeof result !== 'object' || !('content' in result) || !Array.isArray(result.content)) {
    throw new Error('Der MCP lieferte kein direktes Werkzeugergebnis. Asynchrone MCP-Tasks werden noch nicht unterstützt.');
  }
  const text = result.content
    .filter((item): item is { type: 'text'; text: string } => Boolean(item && typeof item === 'object' && item.type === 'text' && typeof item.text === 'string'))
    .map((item: { text: string }) => item.text)
    .join('\n');
  try { return JSON.parse(text); } catch { return { text }; }
}

export function normalizeMcpJob(raw: Record<string, unknown>, index: number): JobPosting {
  const rawReference = raw.source_reference;
  const reference = rawReference && typeof rawReference === 'object' && !Array.isArray(rawReference)
    ? rawReference as Record<string, unknown>
    : {};
  const model = String(raw.arbeitsmodell ?? '').toLocaleLowerCase('de-DE');
  const workModel = model.includes('remote') ? 'remote' : model.includes('hybrid') ? 'hybrid' : model.includes('onsite') || model.includes('vor ort') ? 'onsite' : 'unknown';
  const topLevelUrl = typeof raw.link === 'string' ? raw.link : typeof raw.url === 'string' ? raw.url : undefined;
  const sourceId = String(reference.source_id ?? raw.source_id ?? raw.portal ?? 'mcp');
  const externalId = String(reference.external_id ?? raw.external_id ?? raw.id ?? topLevelUrl ?? `mcp-${index}`);
  const id = String(raw.id ?? externalId);
  const fetchedAt = typeof raw.fetched_at === 'string' ? raw.fetched_at : new Date().toISOString();
  const referenceFetchedAt = typeof reference.fetched_at === 'string' ? reference.fetched_at : fetchedAt;
  const referenceUrl = typeof reference.url === 'string' ? reference.url : topLevelUrl;
  return {
    id,
    sourceId,
    title: String(raw.titel ?? ''),
    company: String(raw.firma ?? raw.unternehmen ?? ''),
    location: String(raw.ort ?? ''),
    workModel,
    employmentType: ['full_time', 'part_time', 'contract', 'freelance', 'internship'].includes(String(raw.beschaeftigungsart))
      ? String(raw.beschaeftigungsart) as JobPosting['employmentType'] : 'unknown',
    description: String(raw.beschreibung ?? ''),
    skills: Array.isArray(raw.skills) ? raw.skills.map(String) : [],
    salaryMin: typeof raw.gehalt_min === 'number' ? raw.gehalt_min : undefined,
    salaryMax: typeof raw.gehalt_max === 'number' ? raw.gehalt_max : undefined,
    url: topLevelUrl,
    fetchedAt,
    sourceReferences: [{ sourceId, externalId, url: referenceUrl, fetchedAt: referenceFetchedAt }],
    normalizationWarnings: Array.isArray(raw.normalization_warnings) ? raw.normalization_warnings.map(String) : []
  };
}

function major(version: string): number { return Number.parseInt(version.split('.')[0] ?? '', 10); }

export class McpJobSourceAdapter implements JobSourcePort {
  constructor(private readonly settings: McpSettings) {}

  private async call(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    const launch = launchFromMcpSettings(this.settings as unknown as Record<string, unknown>, resolve(process.cwd(), '..'));
    const validated = await validateJobSearchMcpRuntime(launch, { projectRoot: resolve(process.cwd(), '..') });
    const transport = new StdioClientTransport({
      command: validated.command,
      args: validated.args,
      env: buildTrustedHostMcpEnvironment(validated.env)
    });
    const client = new Client({ name: 'job-match-and-apply', version: '0.1.0' });
    try {
      await client.connect(transport);
      const result = await client.callTool({ name, arguments: args }, undefined, timeoutMs ? { timeout: timeoutMs } : undefined);
      if ('isError' in result && result.isError) throw new Error(`MCP-Werkzeug ${name} meldete einen Fehler.`);
      return parseToolResult(result);
    } finally {
      await client.close();
    }
  }

  async capabilities(): Promise<JobSourceCapabilities> {
    const result = await this.call('capabilities', {}) as Record<string, unknown>;
    const contractVersion = String(result.contract_version ?? '0');
    const compatible = result.contract === 'job-search-mcp' && major(contractVersion) === 1;
    const sources = Array.isArray(result.sources) ? result.sources as Record<string, unknown>[] : [];
    return {
      contract: 'job-search-mcp', contractVersion, compatible,
      tools: Array.isArray(result.tools) ? result.tools.map(String) : [],
      errorCategories: Array.isArray(result.error_categories) ? result.error_categories.map(String) : [],
      sources: sources.map((source) => ({
        id: String(source.id), name: String(source.name), enabled: Boolean(source.enabled), access: String(source.access ?? 'unknown'),
        supportsLogin: Boolean(source.supports_login), loginRequiredForSearch: Boolean(source.login_required_for_search),
        filters: Array.isArray(source.filters) ? source.filters.map(String) : [], pagination: Boolean(source.pagination),
        policyStatus: String(source.policy_status ?? 'unknown')
        ,contractVersion: String(source.contract_version ?? contractVersion),
        compatible: major(String(source.contract_version ?? contractVersion)) === 1
      }))
    };
  }

  async statuses(): Promise<SourceStatus[]> {
    // The source catalog comes from the fast `capabilities` tool and must always
    // populate the list. The live `browser_status` probe can be slow (it inspects
    // the visible-login driver), so it is best-effort behind a short timeout: a
    // failure or timeout still returns every configured source, just without the
    // live driver/session overlay, instead of hanging or returning an empty list.
    const capabilities = await this.capabilities();
    let statusById = new Map<string, Record<string, unknown>>();
    let liveProbe = false;
    if (capabilities.sources.some(source => source.enabled && source.supportsLogin)) {
      try {
        const result = await this.call('browser_status', {}, 15_000) as Record<string, unknown>;
        const portals = Array.isArray(result.portale) ? result.portale as Record<string, unknown>[] : [];
        statusById = new Map(portals.map((portal) => [String(portal.portal_id), portal]));
        liveProbe = true;
      } catch { /* Live driver status unavailable; report the catalog with unknown live status. */ }
    }
    return capabilities.sources.filter((source) => source.enabled).map((source) => {
      const portal = statusById.get(source.id);
      return {
      id: source.id,
      name: source.name,
      kind: 'mcp',
      enabled: source.enabled,
      connected: source.supportsLogin ? Boolean(portal?.treiber_verfuegbar) : true,
      supportsLogin: source.supportsLogin,
      browserAvailable: typeof portal?.treiber_verfuegbar === 'boolean' ? portal.treiber_verfuegbar : undefined,
      sessionAvailable: Boolean(portal?.sitzung_vorhanden),
      note: Array.isArray(portal?.anmerkungen) ? portal.anmerkungen.map(String).join(' ')
        : liveProbe ? `${source.access}; Policy: ${source.policyStatus}`
        : `${source.access}; Policy: ${source.policyStatus} · Live-Status derzeit nicht verfügbar`
    }; });
  }

  async search(profile: SearchProfile): Promise<JobPosting[]> {
    return (await this.searchDetailed(profile)).jobs;
  }

  async searchDetailed(profile: SearchProfile): Promise<{ jobs: JobPosting[]; failures: SourceSearchFailure[] }> {
    const searchableIds = profile.sourceIds.filter((id) => id !== 'linkedin-profile');
    if (!searchableIds.length) return { jobs: [], failures: [] };
    const places = searchPlaces(profile.regions);
    const radiusKm = Number.isSafeInteger(profile.radiusKm) && profile.radiusKm >= 0 ? Math.min(200, profile.radiusKm) : undefined;

    // Browser-login portals (e.g. StepStone) deadlock the shared mehrportal_suche
    // call when batched with others, hanging the whole search until the MCP
    // request times out. Isolate each login portal into its own bounded call so
    // one stuck browser portal can never block the fast HTTP portals; a failure
    // or timeout is reported per source instead of failing the entire search.
    let loginIds = new Set<string>();
    try { loginIds = new Set((await this.capabilities()).sources.filter((source) => source.supportsLogin).map((source) => source.id)); }
    catch { /* capabilities probe unavailable; fall back to a single batched call below */ }

    const nonLogin = searchableIds.filter((id) => !loginIds.has(id));
    const groups: string[][] = loginIds.size === 0
      ? [searchableIds]
      : [...(nonLogin.length ? [nonLogin] : []), ...searchableIds.filter((id) => loginIds.has(id)).map((id) => [id])];

    // Sequential, not concurrent: two MCP processes contend on the shared
    // browser driver, which reintroduces the StepStone stall. Running one group
    // at a time keeps each browser portal isolated so it fails fast on its own.
    const jobs: JobPosting[] = [];
    const failures: SourceSearchFailure[] = [];
    // "IT, KI, Digitalisierung" means three searches, not one literal phrase with commas
    // that no ad contains. Results are merged; the caller deduplicates jobs.
    // Every region is searched; a browser portal (one isolated group) only for the first,
    // because each browser run takes up to a minute.
    for (const term of searchTerms(profile.query)) {
      for (const [placeIndex, ort] of places.entries()) {
        for (const ids of groups) {
          if (placeIndex > 0 && ids.length === 1 && loginIds.has(ids[0]!)) continue;
          const result = await this.searchGroup(ids, term, ort, radiusKm);
          jobs.push(...result.jobs.map((job) => ort && RADIUS_SOURCES.has(job.sourceId) ? { ...job, searchRegion: ort } : job));
          for (const failure of result.failures) {
            if (!failures.some((known) => known.sourceId === failure.sourceId && known.category === failure.category)) failures.push(failure);
          }
        }
      }
    }
    return { jobs, failures };
  }

  private async searchGroup(portalIds: string[], query: string, ort: string | null, radiusKm?: number): Promise<{ jobs: JobPosting[]; failures: SourceSearchFailure[] }> {
    // A single isolated group is a browser portal (StepStone): starting the headless browser,
    // loading the SPA and reading results regularly takes 30–60 s on a laptop.
    const timeoutMs = portalIds.length === 1 ? browserPortalTimeoutMs() : 45_000;
    try {
      const result = await this.call('mehrportal_suche', {
        portal_ids: portalIds, query, ort, ...(ort && radiusKm !== undefined ? { umkreis_km: radiusKm } : {}),
      }, timeoutMs) as Record<string, unknown>;
      const jobs = Array.isArray(result.angebote) ? result.angebote as Record<string, unknown>[] : [];
      const errors = Array.isArray(result.errors) ? result.errors as Record<string, unknown>[] : [];
      return {
        jobs: jobs.map(normalizeMcpJob),
        failures: errors.map((item) => ({
          sourceId: String(item.portal_id ?? item.source_id ?? 'unknown'), category: String(item.category ?? 'internal'),
          retryable: Boolean(item.retryable), detail: String(item.detail ?? item.message ?? 'Quelle fehlgeschlagen.').slice(0, 500)
        }))
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        jobs: [],
        failures: portalIds.map((sourceId) => ({
          sourceId, category: 'retryable_dependency', retryable: true,
          detail: `Quelle war nicht rechtzeitig erreichbar: ${detail}`.slice(0, 500)
        }))
      };
    }
  }

  async login(portalId: string): Promise<LoginResult> {
    const result = await this.call('portal_login', { portal_id: portalId, sichtbar: true, auto: true }) as Record<string, unknown>;
    return { status: String(result.status ?? 'ok'), portalId, note: typeof result.hinweis === 'string' ? result.hinweis : undefined };
  }

  async logout(portalId: string): Promise<LoginResult> {
    const result = await this.call('portal_sitzung_loeschen', { portal_id: portalId }) as Record<string, unknown>;
    return { status: String(result.status ?? 'ok'), portalId };
  }
}
