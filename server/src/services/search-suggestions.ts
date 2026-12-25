import { isDeepStrictEqual } from 'node:util';
import { defaultConfig } from '../config/defaults.js';
import type { SearchProfile } from '../domain/models.js';
import type { CandidateEvidenceSnapshot } from '../ports/candidate-profile.js';

function labels(values: unknown[]): string[] {
  const unique = new Map<string, string>();
  for (const value of values) {
    if (typeof value !== 'string' || /[;,@\r\n]|https?:|www\.|\d{5}/i.test(value)) continue;
    const label = value.trim().replace(/\s+/g, ' ');
    const key = label.toLocaleLowerCase('de');
    if (label.length >= 2 && label.length <= 120 && !unique.has(key)) unique.set(key, label);
  }
  return [...unique.values()];
}

function city(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const place = value.trim().replace(/^\d{4,5}\s+/, '');
  if (/^[\p{L}][\p{L} .’'()-]{1,60}$/u.test(place)
    && !/(straße|strasse|str\.|weg|platz|allee|gasse|ring)\s*$|^(remote|homeoffice|mobil)$/i.test(place)) return place;
}

export function searchSuggestions(profile: Record<string, unknown>, records: CandidateEvidenceSnapshot['records'], saved: SearchProfile) {
  const experience = [...records.experience].sort((a, b) =>
    String(b.end_date || b.start_date || '').localeCompare(String(a.end_date || a.start_date || '')));
  const roles = labels([...(Array.isArray(profile.target_titles) ? profile.target_titles : []),
    ...experience.map(entry => entry.role), ...records.education.map(entry => entry.field ?? entry.name ?? entry.degree)]);
  const skills = labels(records.skills.map(entry => entry.name));
  const query = roles[0] ?? skills[0];
  if (!query) return;
  const home = city(profile.location);
  const places = labels([home, ...experience.map(entry => city(entry.location))]);
  const preset: SearchProfile = {
    name: 'Mein Profil', query, sourceIds: [...saved.sourceIds], regions: home ? [home] : [],
    radiusKm: Math.min(200, saved.radiusKm), workModels: [], employmentTypes: [],
    mustHave: [], niceToHave: skills.filter(skill => skill !== query).slice(0, 6), exclude: []
  };
  return {
    roles, skills, places, profile: preset,
    initial: isDeepStrictEqual(saved, { ...defaultConfig.searchProfile, sourceIds: saved.sourceIds })
  };
}
