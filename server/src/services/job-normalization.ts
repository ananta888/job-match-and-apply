import { createHash } from 'node:crypto';
import type { JobPosting, SourceReference } from '../domain/models.js';

/** Shape every stored job identifier must satisfy. */
export const SAFE_JOB_ID = /^job-[a-f0-9]{16}$/;

const normalized = (value: string): string => value.normalize('NFKC').trim().toLocaleLowerCase('de-DE').replace(/\s+/g, ' ');

function mergeReferences(left: SourceReference[] = [], right: SourceReference[] = []): SourceReference[] {
  const byKey = new Map<string, SourceReference>();
  for (const reference of [...left, ...right]) byKey.set(`${reference.sourceId}:${reference.externalId}`, reference);
  return [...byKey.values()];
}

const BA_JOB_DETAIL = 'https://www.arbeitsagentur.de/jobsuche/jobdetail/';
const BA_REFERENCE = /^\d+-[A-Za-z0-9._-]+$/;

/** Readable Arbeitsagentur link; links saved with a base64 reference return HTTP 410. */
export function repairJobUrl(url: string | undefined): string | undefined {
  if (!url?.startsWith(BA_JOB_DETAIL)) return url;
  const decoded = Buffer.from(url.slice(BA_JOB_DETAIL.length), 'base64url').toString('utf8');
  return BA_REFERENCE.test(decoded) ? `${BA_JOB_DETAIL}${decoded}` : url;
}

/** Keeps the key of jobs saved with the former base64 link, so they are not listed twice. */
function identityUrl(url: string): string {
  const reference = url.startsWith(BA_JOB_DETAIL) ? url.slice(BA_JOB_DETAIL.length).replace(/[?#].*$/, '') : '';
  return BA_REFERENCE.test(reference) ? `${BA_JOB_DETAIL}${Buffer.from(reference).toString('base64url')}` : url;
}

export function companyKey(name: string): string {
  return normalized(name);
}

export function companyAllowed(excluded: string[] = []) {
  const keys = new Set(excluded.map(companyKey));
  return (job: Pick<JobPosting, 'company'>) => !keys.has(companyKey(job.company));
}

function postingUrlKey(url: string): string {
  const link = identityUrl(url);
  const base = normalized(link).replace(/[?#].*$/, '');
  const params = new URLSearchParams(link.split('#')[0]?.split('?')[1] ?? '');
  const ids = new URLSearchParams();
  for (const [name, value] of params) {
    if (value && /^(?:id|job[_-]?id|jk|vjk|stellenid|vacancy[_-]?id|posting[_-]?id|currentJobId)$/i.test(name)) {
      ids.append(name.toLowerCase(), value);
    }
  }
  ids.sort();
  return ids.size ? base + '?' + ids.toString() : base;
}

function identicalAd(job: JobPosting): string | undefined {
  const description = normalized(job.description);
  if (description.length < 80 || !job.company.trim() || !job.title.trim() || !job.location.trim()) return;
  return createHash('sha256').update(JSON.stringify([job.title, job.company, job.location, description].map(normalized))).digest('hex');
}

/** Keep the original inventory key when another portal publishes the same text. */
export class PostingIndex {
  private readonly urls = new Map<string, string>();
  private readonly texts = new Map<string, { key: string; sources: Set<string> } | null>();

  add(key: string, job: JobPosting) {
    this.urls.set(jobIdentityKey(job), key);
    for (const ref of job.sourceReferences ?? []) {
      if (ref.url) this.urls.set(postingUrlKey(ref.url), key);
    }
    const hash = identicalAd(job);
    if (!hash) return;
    const known = this.texts.get(hash);
    if (known === null || (known && known.key !== key)) {
      this.texts.set(hash, null);
      return;
    }
    const sources = known?.sources ?? new Set<string>();
    sources.add(job.sourceId);
    for (const ref of job.sourceReferences ?? []) sources.add(ref.sourceId);
    this.texts.set(hash, { key, sources });
  }

  resolve(job: JobPosting): string {
    const key = jobIdentityKey(job);
    const exact = this.urls.get(key);
    if (exact) return exact;
    const hash = identicalAd(job);
    const same = hash && this.texts.get(hash);
    return same && !same.sources.has(job.sourceId) ? same.key : key;
  }
}

export function jobIdentityKey(job: JobPosting): string {
  const urlKey = job.url ? postingUrlKey(job.url) : '';
  const semanticKey = [job.title, job.company, job.location].map(normalized).join('|');
  return urlKey || semanticKey;
}

/**
 * Allowlist-safe identifier derived from the stable identity key.
 *
 * Sources hand out whatever they please as an id — the MCP sources use the
 * posting URL, which carries `/`, `?` and `&`. Those ids flow into agent
 * orchestration scopes, artifact metadata and process contexts, all of which
 * accept only a narrow character set, so an unnormalized id made every
 * case-bound orchestration fail. The source's own id stays available in
 * `sourceReferences[].externalId` and the address in `url`.
 */
export function safeJobId(job: JobPosting): string {
  return `job-${createHash('sha256').update(jobIdentityKey(job)).digest('hex').slice(0, 16)}`;
}

export function mergeJob(left: JobPosting, right: JobPosting): JobPosting {
  const prefer = (first: string, second: string): string => first.trim().length >= second.trim().length ? first : second;
  const selectedDescription = left.description.trim().length >= right.description.trim().length ? left : right;
  const references = mergeReferences(left.sourceReferences, right.sourceReferences);
  return {
    ...left,
    title: prefer(left.title, right.title), company: prefer(left.company, right.company),
    location: prefer(left.location, right.location), description: prefer(left.description, right.description),
    skills: [...new Set([...left.skills, ...right.skills])],
    salaryMin: left.salaryMin ?? right.salaryMin, salaryMax: left.salaryMax ?? right.salaryMax,
    salaryCurrency: left.salaryCurrency ?? right.salaryCurrency, language: left.language ?? right.language,
    url: repairJobUrl(left.url ?? right.url), publishedAt: left.publishedAt ?? right.publishedAt,
    fetchedAt: [left.fetchedAt, right.fetchedAt].filter(Boolean).sort().at(-1),
    sourceReferences: references,
    fieldProvenance: {
      ...(left.fieldProvenance ?? {}), ...(right.fieldProvenance ?? {}),
      description: { sourceId: selectedDescription.sourceId, externalId: selectedDescription.id, strategy: 'longest_non_empty' },
      skills: { sourceId: 'local-derived', externalId: references.map((item) => item.externalId).join(','), strategy: 'stable_union' }
    },
    mergeHistory: [...(left.mergeHistory ?? []), ...(right.mergeHistory ?? []), {
      mergedAt: [left.fetchedAt, right.fetchedAt].filter(Boolean).sort().at(-1) ?? 'unknown',
      sourceIds: [...new Set(references.map((item) => item.sourceId))], strategy: 'normalized_url_or_title_company_location'
    }],
    normalizationWarnings: [...new Set([
      ...(left.normalizationWarnings ?? []), ...(right.normalizationWarnings ?? []),
      left.sourceId === right.sourceId ? '' : `Duplikat aus ${left.sourceId} und ${right.sourceId} zusammengeführt.`
    ].filter(Boolean))]
  };
}

export function deduplicateJobs(jobs: JobPosting[]): JobPosting[] {
  const merged = new Map<string, JobPosting>();
  const index = new PostingIndex();
  for (const job of jobs) {
    const key = index.resolve(job);
    index.add(key, job);
    // Normalize on the way in, so no source-shaped id ever reaches storage.
    const incoming = { ...structuredClone(job), id: safeJobId(job) };
    merged.set(key, merged.has(key) ? mergeJob(merged.get(key)!, incoming) : incoming);
  }
  return [...merged.values()];
}
