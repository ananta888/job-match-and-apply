import { describe, expect, it } from 'vitest';
import { defaultConfig } from '../config/defaults.js';
import { searchSuggestions } from './search-suggestions.js';

const records = {
  experience: [
    { role: 'Maurer', location: 'Halle', end_date: '2019' },
    { role: 'Polier', location: 'Halle', end_date: 'present', company: 'Privat GmbH' }
  ],
  skills: [{ name: 'Betonbau' }, { name: 'betonbau' }, { name: 'Schalungsbau' }],
  education: [], languages: [], certifications: [], projects: []
};
describe('CV search suggestions', () => {
  it('prefers recent work and only proposes past locations, never an address or employer', () => {
    const hints = searchSuggestions({ location: 'Musterstraße 7', full_name: 'Privat' }, records, defaultConfig.searchProfile);
    expect(hints).toMatchObject({ roles: ['Polier', 'Maurer'], skills: ['Betonbau', 'Schalungsbau'], places: ['Halle'], initial: true,
      profile: { query: 'Polier', mustHave: [], niceToHave: ['Betonbau', 'Schalungsbau'], regions: [], workModels: [] } });
    expect(JSON.stringify(hints)).not.toMatch(/Privat|Musterstraße|TypeScript|minSalary/);
  });
  it('uses desired roles first, accepts city names and preserves a custom default', () => {
    const hints = searchSuggestions({ target_titles: ['Marketing Manager'], location: 'Frankfurt am Main' }, records,
      { ...defaultConfig.searchProfile, query: 'Maschinenbau' });
    expect(hints?.profile.query).toBe('Marketing Manager');
    expect(hints?.profile.regions).toEqual(['Frankfurt am Main']);
    expect(hints?.initial).toBe(false);
  });
  it('supports skills alone and does not invent a profession', () => {
    expect(searchSuggestions({}, { ...records, experience: [] }, defaultConfig.searchProfile)?.profile.query).toBe('Betonbau');
    expect(searchSuggestions({}, { ...records, skills: [], experience: [] }, defaultConfig.searchProfile)).toBeUndefined();
  });
});
