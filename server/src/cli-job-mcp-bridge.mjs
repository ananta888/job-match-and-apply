#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

/**
 * Narrow, fail-closed stdio MCP bridge for OpenCode CLI.
 *
 * It never starts `job-search-mcp` itself, never reads candidate profiles or
 * credentials, and never accepts URLs, shell commands, login or write calls.
 * Every job-search capability is delegated to the fixed loopback Root API,
 * where the trusted-host job-search-mcp and portal policy remain owned.
 */

const SERVER_NAME = 'job-match-cli-mcp';
const SERVER_VERSION = '1.0.0';
const MAX_ARGUMENT_BYTES = 64 * 1024;
const MAX_RESULT_BYTES = 2 * 1024 * 1024;
const ROOT_TIMEOUT_MS = 30_000;
const SECRET_KEY = /(?:authorization|cookie|credential|password|secret|session|token)/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RANKING_LABEL = 'searchPreferenceScore';
const RANKING_DISCLAIMER = 'Die Reihenfolge ist ein deterministischer searchPreferenceScore aus Suchpräferenzen, kein ATS- oder Eignungsscore.';

function fail(code) {
  throw new Error(code);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function schema(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false };
}

export const CLI_JOB_MCP_TOOLS = Object.freeze([
  {
    name: 'jobs.health',
    title: 'Jobsuch-Bridge Status',
    description: 'Meldet den lokalen Protokollstatus der schmalen Read-only-Brücke zur Root-API.',
    inputSchema: schema({}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'jobs.capabilities',
    title: 'Jobsuch-Vertrag und Quellen',
    description: 'Liest den job-search-mcp-Fähigkeitsvertrag und die konfigurierten Quellen über die Root-API.',
    inputSchema: schema({}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'jobs.sources',
    title: 'Verfügbare Jobquellen',
    description: 'Liest den Connection- und Policy-Status der freigegebenen Quellen (ohne Login oder Credentials).',
    inputSchema: schema({}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'jobs.search_profile',
    title: 'Gespeichertes Suchprofil',
    description: 'Liest ausschließlich Suchpräferenzen (kein Kandidatenprofil, keine Evidenz).',
    inputSchema: schema({}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'jobs.search',
    title: 'Stellen suchen',
    description: 'Führt eine Root-seitige Stellensuche mit dem gespeicherten Suchprofil und optionalen Präferenz-Overrides aus; ohne Übernahme in die zentrale Jobliste.',
    inputSchema: schema({
      query: { type: 'string', minLength: 2, maxLength: 120 },
      regions: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 120 }, maxItems: 20 },
      sourceIds: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 120 }, maxItems: 30 },
      mustHave: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 200 }, maxItems: 50 },
      limit: { type: 'integer', minimum: 1, maximum: 25 },
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'jobs.search_runs',
    title: 'Bisherige Suchläufe',
    description: 'Liest die Zusammenfassung gespeicherter Suchläufe.',
    inputSchema: schema({ limit: { type: 'integer', minimum: 1, maximum: 50 } }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'jobs.search_run',
    title: 'Einzelnen Suchlauf lesen',
    description: 'Liest die minimierten Treffer eines einzelnen Suchlaufs anhand seiner UUID.',
    inputSchema: schema({ runId: { type: 'string', pattern: UUID.source } }, ['runId']),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'jobs.inventory',
    title: 'Zentrale Jobliste lesen',
    description: 'Liest die zentrale Jobliste optional gefiltert nach Kategorie, maximal 50 Einträge.',
    inputSchema: schema({
      limit: { type: 'integer', minimum: 1, maximum: 50 },
      category: { type: 'string', enum: ['inbox', 'apply', 'watchlist', 'archive'] },
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
]);

const TOOL_NAMES = new Set(CLI_JOB_MCP_TOOLS.map((tool) => tool.name));

/** Only HTTP loopback origins are permitted; no remote host, no Unix socket, no credential in URL. */
export function validateCliMcpBaseUrl(value) {
  if (typeof value !== 'string') fail('cli_mcp_base_url_invalid');
  const match = /^http:\/\/(?:127\.0\.0\.1|localhost):([1-9]\d{0,4})\/?$/.exec(value);
  if (!match) fail('cli_mcp_base_url_invalid');
  const port = Number(match[1]);
  if (!Number.isInteger(port) || port > 65535) fail('cli_mcp_base_url_invalid');
  return `http://${value.slice('http://'.length).replace(/\/$/, '')}`;
}

function assertAllowedArguments(args, allowed) {
  if (!isPlainObject(args)) fail('cli_mcp_arguments_invalid');
  if (Object.keys(args).some((key) => !allowed.has(key))) fail('cli_mcp_arguments_invalid');
}

function stringArray(value, maxItems, maxLength) {
  if (!Array.isArray(value) || value.length > maxItems
    || value.some((item) => typeof item !== 'string' || item.length < 1 || item.length > maxLength)) {
    fail('cli_mcp_arguments_invalid');
  }
  return [...value];
}

function optionalLimit(value, maximum) {
  if (value === undefined) return maximum;
  if (!Number.isInteger(value) || value < 1 || value > maximum) fail('cli_mcp_arguments_invalid');
  return value;
}

/** Validates tool arguments before any Root API call, independent of stored profile state. */
export function validateCliMcpArguments(name, args) {
  if (!TOOL_NAMES.has(name)) fail('cli_mcp_tool_unknown');
  if (!isPlainObject(args)) fail('cli_mcp_arguments_invalid');
  switch (name) {
    case 'jobs.health':
    case 'jobs.capabilities':
    case 'jobs.sources':
    case 'jobs.search_profile':
      assertAllowedArguments(args, new Set());
      return;
    case 'jobs.search_runs':
      assertAllowedArguments(args, new Set(['limit']));
      optionalLimit(args.limit, 50);
      return;
    case 'jobs.search_run':
      assertAllowedArguments(args, new Set(['runId']));
      if (typeof args.runId !== 'string' || !UUID.test(args.runId)) fail('cli_mcp_arguments_invalid');
      return;
    case 'jobs.inventory':
      assertAllowedArguments(args, new Set(['limit', 'category']));
      optionalLimit(args.limit, 50);
      if (args.category !== undefined && !['inbox', 'apply', 'watchlist', 'archive'].includes(args.category)) fail('cli_mcp_arguments_invalid');
      return;
    case 'jobs.search':
      assertAllowedArguments(args, new Set(['query', 'regions', 'sourceIds', 'mustHave', 'limit']));
      if (args.query !== undefined && (typeof args.query !== 'string' || args.query.length < 2 || args.query.length > 120)) fail('cli_mcp_arguments_invalid');
      if (args.regions !== undefined) stringArray(args.regions, 20, 120);
      if (args.sourceIds !== undefined) stringArray(args.sourceIds, 30, 120);
      if (args.mustHave !== undefined) stringArray(args.mustHave, 50, 200);
      optionalLimit(args.limit, 25);
      return;
    default:
      fail('cli_mcp_tool_unknown');
  }
}

/** Pure allowlist mapping from a validated tool call to a fixed Root API request. */
export function buildRootRequest(name, args, storedProfile) {
  validateCliMcpArguments(name, args);
  switch (name) {
    case 'jobs.health':
      return null;
    case 'jobs.capabilities':
    case 'jobs.sources':
    case 'jobs.search_profile':
      return {
        method: 'GET',
        path: name === 'jobs.capabilities' ? '/api/capabilities'
          : name === 'jobs.sources' ? '/api/sources'
            : '/api/config',
      };
    case 'jobs.search_runs':
      return { method: 'GET', path: '/api/search-runs-summary', limit: optionalLimit(args.limit, 50) };
    case 'jobs.search_run':
      return { method: 'GET', path: `/api/search-runs/${args.runId}` };
    case 'jobs.inventory':
      return {
        method: 'GET', path: '/api/job-inventory',
        limit: optionalLimit(args.limit, 50),
        category: args.category,
      };
    case 'jobs.search': {
      if (!isPlainObject(storedProfile)) fail('cli_mcp_profile_unavailable');
      const body = { ...storedProfile };
      if (args.query !== undefined) body.query = args.query;
      if (args.regions !== undefined) body.regions = stringArray(args.regions, 20, 120);
      if (args.sourceIds !== undefined) body.sourceIds = stringArray(args.sourceIds, 30, 120);
      if (args.mustHave !== undefined) body.mustHave = stringArray(args.mustHave, 50, 200);
      return { method: 'POST', path: '/api/jobs/search?fold=false', body, limit: optionalLimit(args.limit, 25) };
    }
    default:
      fail('cli_mcp_tool_unknown');
  }
}

/** Redacts secrets and caps recursion/cycles before any value reaches MCP output. */
export function sanitizeCliMcpValue(value, seen = new WeakSet(), depth = 0) {
  if (depth > 16) return '[truncated]';
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return value;
  if (Array.isArray(value)) return value.slice(0, 200).map((entry) => sanitizeCliMcpValue(entry, seen, depth + 1));
  if (typeof value !== 'object') return String(value);
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  const output = {};
  for (const [key, entry] of Object.entries(value).slice(0, 200)) {
    output[key] = SECRET_KEY.test(key) ? '[redacted]' : sanitizeCliMcpValue(entry, seen, depth + 1);
  }
  return output;
}

function serialized(value, maximum) {
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text, 'utf8') > maximum) fail('cli_mcp_result_too_large');
  return text;
}

function toolError(code) {
  return { content: [{ type: 'text', text: JSON.stringify({ error: code }) }], isError: true };
}

function safeErrorCode(error) {
  if (error instanceof Error && /^cli_mcp_[a-z0-9_]+$/.test(error.message)) return error.message;
  return 'cli_mcp_tool_failed';
}

export function createRootApiClient({ baseUrl, fetchImpl = globalThis.fetch, timeoutMs = ROOT_TIMEOUT_MS, maxBytes = MAX_RESULT_BYTES } = {}) {
  const origin = validateCliMcpBaseUrl(baseUrl);
  return {
    async call(request) {
      const init = {
        method: request.method,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { accept: 'application/json' },
      };
      if (request.body !== undefined) {
        init.headers['content-type'] = 'application/json';
        init.body = JSON.stringify(request.body);
      }
      let response;
      try {
        response = await fetchImpl(`${origin}${request.path}`, init);
      } catch {
        fail('cli_mcp_root_api_unavailable');
      }
      if (!response?.ok) fail(response?.status >= 500 || !response?.status ? 'cli_mcp_root_api_unavailable' : 'cli_mcp_root_api_rejected');
      if (Number(response.headers?.get?.('content-length')) > maxBytes) fail('cli_mcp_result_too_large');
      let text;
      try {
        text = await response.text();
      } catch {
        fail('cli_mcp_root_api_unavailable');
      }
      if (Buffer.byteLength(text, 'utf8') > maxBytes) fail('cli_mcp_result_too_large');
      try {
        return JSON.parse(text);
      } catch {
        fail('cli_mcp_root_api_invalid_json');
      }
    },
  };
}

function shapeResult(name, data, limit, category) {
  if (name === 'jobs.search_profile') {
    if (!isPlainObject(data?.searchProfile)) fail('cli_mcp_profile_unavailable');
    return {
      kind: 'search_preference',
      searchProfile: data.searchProfile,
      note: 'Suchpräferenzen sind keine Kandidaten-Evidenz und dürfen nicht als Bewerbungsclaims verwendet werden.',
    };
  }
  if (name === 'jobs.search') {
    const matches = Array.isArray(data?.matches) ? data.matches.slice(0, limit) : [];
    return {
      data: { ...data, matches },
      rankingLabel: RANKING_LABEL,
      rankingDisclaimer: RANKING_DISCLAIMER,
      sourceOwnership: 'job-search-mcp (Root trusted-host); Portalzugriff und Credentials verbleiben im Root-Prozess.',
    };
  }
  // MCP structuredContent must be a JSON object, never a bare array.
  if (name === 'jobs.sources' && Array.isArray(data)) return { sources: data };
  if (name === 'jobs.search_runs' && Array.isArray(data)) return { runs: data.slice(0, limit) };
  if (name === 'jobs.inventory' && Array.isArray(data)) {
    return { items: (category ? data.filter((entry) => entry?.category === category) : data).slice(0, limit) };
  }
  return data;
}

export function createCliJobMcpBridge({ baseUrl = process.env.JOB_MATCH_API_BASE_URL || 'http://127.0.0.1:3000', fetchImpl, now = () => new Date() } = {}) {
  const origin = validateCliMcpBaseUrl(baseUrl);
  const root = createRootApiClient({ baseUrl: origin, fetchImpl });
  const tools = CLI_JOB_MCP_TOOLS.map((tool) => ({ ...tool, inputSchema: structuredClone(tool.inputSchema), annotations: { ...tool.annotations } }));

  async function handleCall(name, args) {
    try {
      serialized(args ?? {}, MAX_ARGUMENT_BYTES);
      validateCliMcpArguments(name, args ?? {});
      if (name === 'jobs.health') {
        const health = {
          status: 'ok', server: SERVER_NAME, version: SERVER_VERSION, transport: 'stdio',
          networkListener: false, rootApi: 'loopback', rootBoundTools: TOOL_NAMES.size - 1,
          timestamp: now().toISOString(),
          note: 'Read-only-Brücke; kein job-search-mcp-Kindprozess, keine Portal-Login- oder Schreibwerkzeuge.',
        };
        return { content: [{ type: 'text', text: serialized(health, MAX_RESULT_BYTES) }], structuredContent: health };
      }
      const storedProfile = name === 'jobs.search'
        ? (await root.call({ method: 'GET', path: '/api/config' }))?.searchProfile
        : undefined;
      const verifiedRequest = buildRootRequest(name, args ?? {}, storedProfile);
      const raw = await root.call(verifiedRequest);
      const shaped = shapeResult(name, raw, verifiedRequest.limit, verifiedRequest.category);
      if (!isPlainObject(shaped)) fail('cli_mcp_result_shape_invalid');
      const safe = sanitizeCliMcpValue(shaped);
      return { content: [{ type: 'text', text: serialized(safe, MAX_RESULT_BYTES) }], structuredContent: safe };
    } catch (error) {
      return toolError(safeErrorCode(error));
    }
  }

  const server = new Server(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      capabilities: { tools: { listChanged: false } },
      instructions: 'Schmale, read-only OpenCode-CLI-Brücke zur lokalen Root-API. Keine Shell-, Login-, Credential-, Mail-, Bewerbungssubmit- oder Schreibwerkzeuge; job-search-mcp bleibt ein Root-seitiger trusted-host-Prozess.',
    },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: structuredClone(tools) }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => handleCall(request.params.name, request.params.arguments ?? {}));

  return {
    server,
    handleCall,
    async connectStdio() {
      await server.connect(new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: MAX_ARGUMENT_BYTES }));
    },
    async close() { await server.close(); },
  };
}

const directInvocation = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (directInvocation) {
  createCliJobMcpBridge().connectStdio().catch(() => {
    // stdout is reserved for MCP framing; do not print environment details or stack traces.
    process.stderr.write(`${SERVER_NAME}: startup failed\n`);
    process.exitCode = 1;
  });
}
