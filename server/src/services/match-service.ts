import type { JobPosting, SearchPreferenceMatch, SearchProfile } from '../domain/models.js';

/** Comma- or semicolon-separated search terms, deduplicated, at most five per search. */
export function searchTerms(query: string): string[] {
  const terms = [...new Set(query.split(/[,;]/).map((term) => term.trim()).filter(Boolean))].slice(0, 5);
  return terms.length ? terms : [query.trim()];
}

function escapeRegExp(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/**
 * Short terms (≤ 3 characters) must stand as a whole word: "KI" must not hit "Kita", "IT"
 * not "mit"; all-caps acronyms are matched case-sensitively. Longer terms keep substring
 * matching so German compounds still count ("Digitalisierung" in "Digitalisierungsmanager").
 */
export function containsTerm(text: string, term: string): boolean {
  const trimmed = term.trim();
  if (!trimmed) return false;
  // "Projektmanager Digitalisierung" matches when every word occurs, in any order and
  // as part of compounds ("Projektmanagerin … Digitalisierungsstrategie"), not only the exact phrase.
  const words = trimmed.split(/\s+/);
  if (words.length > 1) return words.every((word) => containsTerm(text, word));
  if (trimmed.length > 3) return text.toLocaleLowerCase('de-DE').includes(trimmed.toLocaleLowerCase('de-DE'));
  const acronym = trimmed === trimmed.toUpperCase() && /\p{L}/u.test(trimmed);
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(trimmed)}(?![\\p{L}\\p{N}])`, acronym ? 'u' : 'iu');
  return pattern.test(text);
}

export function matchJob(profile: SearchProfile, job: JobPosting): SearchPreferenceMatch {
  const haystack = [job.title, job.company, job.description, ...job.skills].join(' ');
  const contains = (term: string): boolean => containsTerm(haystack, term);
  const searchText = [job.title, job.description, ...job.skills].join(' ');
  const terms = profile.query.trim() ? searchTerms(profile.query) : [];
  const queryMatched = terms.length === 0 || terms.some((term) => containsTerm(searchText, term));
  // Relevance of the ad to the search terms: in the title counts fully, only in the text half.
  // It replaces the former "empty filter = fully met" points, which gave every job in the
  // region 90 % regardless of what it was.
  const queryRelevance = terms.length === 0 ? 1
    : terms.some((term) => containsTerm(job.title, term)) ? 1 : queryMatched ? 0.5 : 0;
  const matchedMustHave = profile.mustHave.filter(contains);
  const missingMustHave = profile.mustHave.filter((term) => !contains(term));
  const matchedNiceToHave = profile.niceToHave.filter(contains);
  const exclusions = profile.exclude.filter(contains);
  const lower = (value: string) => value.trim().toLocaleLowerCase('de-DE');
  const region = profile.regions.find(place => lower(job.location).includes(lower(place))
    || (job.searchRegion && lower(job.searchRegion) === lower(place))
    || (lower(place) === 'remote' && job.workModel === 'remote'));
  const workModel = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'Vor Ort', unknown: 'Unbekannt' };
  const weights = profile.scoring ?? { mustHave: 60, niceToHave: 20, region: 10, workModel: 10 };
  const queryDetail = queryRelevance === 1 ? 'im Titel' : queryMatched ? 'nur im Text oder in Kenntnissen (½)' : 'nicht gefunden';
  const termFactor = (label: string, terms: string[], matches: string[]) => terms.length
    ? { label, ratio: matches.length / terms.length, detail: matches.length + ' von ' + terms.length + ' · ' + terms.join(', ') }
    : { label: 'Suchbegriff statt ' + label, ratio: queryRelevance, detail: profile.query + ' · ' + queryDetail };
  const active = [
    { key: 'mustHave', ...termFactor('Muss', profile.mustHave, matchedMustHave) },
    { key: 'niceToHave', ...termFactor('Wunsch', profile.niceToHave, matchedNiceToHave) },
    { key: 'region', label: 'Ort', ratio: region ? 1 : 0,
      detail: region && job.searchRegion === region ? 'Umkreis ' + region + ' · ' + profile.radiusKm + ' km'
        : (job.location || 'Unbekannt') + ' · gesucht ' + profile.regions.join(', ') },
    { key: 'workModel', label: 'Arbeitsmodell', ratio: profile.workModels.includes(job.workModel) ? 1 : 0,
      detail: workModel[job.workModel] + ' · gesucht ' + profile.workModels.map(model => workModel[model]).join(', ') }
  ] as const;
  const factors = active.filter(f => weights[f.key] > 0 && (f.key !== 'region' || profile.regions.length)
    && (f.key !== 'workModel' || profile.workModels.length));
  const total = factors.reduce((sum, f) => sum + weights[f.key], 0);
  const penalty = exclusions.length * 30;
  const scoreBreakdown = { mustHave: 0, niceToHave: 0, region: 0, workModel: 0, exclusions: -penalty };
  let cumulative = 0, allocated = 0, score = 0;
  const rows = factors.map(({ key, label, detail, ratio }) => {
    cumulative += weights[key];
    const max = Math.round(100 * cumulative / total) - allocated;
    allocated += max;
    const points = Math.round(max * ratio);
    scoreBreakdown[key] = points;
    score += points;
    return { label, detail, max, points };
  });
  const reasons: string[] = [];
  if (!queryMatched) reasons.push('Kein Suchbegriff gefunden.');
  if (missingMustHave.length) reasons.push('Muss fehlt: ' + missingMustHave.join(', '));
  if (exclusions.length) reasons.push('Ausschluss: ' + exclusions.join(', '));
  const salary = profile.minSalary ? (job.salaryMax
    ? 'Obergrenze ' + job.salaryMax.toLocaleString('de-DE') + ' € · gewünscht ab ' + profile.minSalary.toLocaleString('de-DE') + ' €'
    : 'Keine Gehaltsobergrenze angegeben. Die Stelle bleibt im Rennen.') : undefined;
  const tooLow = !!profile.minSalary && !!job.salaryMax && job.salaryMax < profile.minSalary;
  if (tooLow) reasons.push('Gehalt zu niedrig. ' + salary);
  return {
    job, searchPreferenceScore: Math.max(0, score - penalty), accepted: !reasons.length, queryMatched,
    matchedMustHave, missingMustHave, matchedNiceToHave, exclusions, scoreBreakdown,
    explanation: { factors: rows, penalty, reasons, salary: tooLow ? undefined : salary }
  };
}
