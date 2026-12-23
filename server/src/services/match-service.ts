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
  const mustScore = profile.mustHave.length === 0 ? queryRelevance * 60 : (matchedMustHave.length / profile.mustHave.length) * 60;
  const niceScore = profile.niceToHave.length === 0 ? queryRelevance * 20 : (matchedNiceToHave.length / profile.niceToHave.length) * 20;
  // In the region: the place name occurs in the location, the portal found it within the
  // radius around that region (e.g. Unterschleißheim for München), or "Remote" is a region
  // and the job is remote.
  const lower = (value: string) => value.trim().toLocaleLowerCase('de-DE');
  const regionScore = profile.regions.some((region) => lower(job.location).includes(lower(region))
    || (job.searchRegion !== undefined && lower(job.searchRegion) === lower(region))
    || (lower(region) === 'remote' && job.workModel === 'remote')) ? 10 : 0;
  const workModelScore = profile.workModels.includes(job.workModel) ? 10 : 0;
  const salaryAccepted = !profile.minSalary || !job.salaryMax || job.salaryMax >= profile.minSalary;
  const accepted = missingMustHave.length === 0 && exclusions.length === 0 && salaryAccepted && queryMatched;
  const exclusionScore = -exclusions.length * 30;
  return {
    job,
    searchPreferenceScore: Math.max(0, Math.round(mustScore + niceScore + regionScore + workModelScore + exclusionScore)),
    accepted,
    queryMatched,
    matchedMustHave,
    missingMustHave,
    matchedNiceToHave,
    exclusions,
    scoreBreakdown: {
      mustHave: Math.round(mustScore), niceToHave: Math.round(niceScore), region: regionScore,
      workModel: workModelScore, exclusions: exclusionScore
    }
  };
}
