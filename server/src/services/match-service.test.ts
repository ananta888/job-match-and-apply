import { describe, expect, it } from 'vitest';
import type { JobPosting, SearchProfile } from '../domain/models.js';
import { containsTerm, matchJob, searchTerms } from './match-service.js';

const profile: SearchProfile = {
  name: 'Test', query: 'Angular', regions: ['Berlin'], radiusKm: 50,
  workModels: ['hybrid'], employmentTypes: ['full_time'], mustHave: ['TypeScript'],
  niceToHave: ['Angular'], exclude: ['Arbeitnehmerüberlassung'], minSalary: 60000, sourceIds: ['demo']
};

const job: JobPosting = {
  id: '1', sourceId: 'demo', title: 'Angular Developer', company: 'Example', location: 'Berlin',
  workModel: 'hybrid', employmentType: 'full_time', description: 'TypeScript und Angular',
  skills: ['TypeScript', 'Angular'], salaryMax: 80000
};

describe('matchJob', () => {
  it('accepts a job that satisfies all hard filters', () => {
    const result = matchJob(profile, job);
    expect(result.accepted).toBe(true);
    expect(result.searchPreferenceScore).toBe(100);
    expect(Object.values(result.scoreBreakdown).reduce((sum, value) => sum + value, 0)).toBe(100);
  });

  it('rejects excluded wording even when skills match', () => {
    const result = matchJob(profile, { ...job, description: `${job.description} Arbeitnehmerüberlassung` });
    expect(result.accepted).toBe(false);
    expect(result.exclusions).toEqual(['Arbeitnehmerüberlassung']);
  });
});

describe('score explanation', () => {
  it('applies custom weights but never waives a hard rule', () => {
    const result = matchJob({ ...profile, scoring: { mustHave: 0, niceToHave: 50, region: 50, workModel: 0 } },
      { ...job, skills: [], description: '', salaryMax: 35000 });
    expect(result.searchPreferenceScore).toBe(100);
    expect(result.accepted).toBe(false);
    expect(result.explanation?.reasons.join(' ')).toMatch(/TypeScript.*35.000/);
  });
  it('normalizes active factors, explains title fallback and accounts for rounding and exclusions', () => {
    const result = matchJob({ ...profile, mustHave: [], regions: [], workModels: [], exclude: ['Angular'] }, job);
    expect(result.searchPreferenceScore).toBe(70);
    expect(result.explanation?.factors.map(f => f.max)).toEqual([75, 25]);
    expect(result.explanation?.factors[0]?.detail).toContain('Titel');
    expect(result.explanation?.penalty).toBe(30);
  });
});

describe('search term matching', () => {
  it('matches short acronyms only as whole words and case-sensitively', () => {
    expect(containsTerm('IT-Systemadministrator (m/w/d)', 'IT')).toBe(true);
    expect(containsTerm('Leiter IT und KI', 'KI')).toBe(true);
    expect(containsTerm('Staplerfahrer – zusätzlich pro Arbeitstag Essenszulage, mit Team', 'IT')).toBe(false);
    expect(containsTerm('Erzieher in der Kita', 'KI')).toBe(false);
  });

  it('keeps substring matching for longer terms so compounds count', () => {
    expect(containsTerm('Digitalisierungsmanager (m/w/d)', 'Digitalisierung')).toBe(true);
    expect(containsTerm('Arbeitnehmerüberlassungsvertrag', 'Arbeitnehmerüberlassung')).toBe(true);
  });

  it('flags portal hits that contain none of the comma-separated search terms', () => {
    const query = { ...profile, query: 'IT, KI, Digitalisierung' };
    expect(matchJob(query, { ...job, title: 'Staplerfahrer (m/w/d)', description: 'Zusätzlich pro Arbeitstag 9,- Essenszulagen', skills: [] }).queryMatched).toBe(false);
    expect(matchJob(query, { ...job, title: 'IT-Projektleiter', description: '', skills: [] }).queryMatched).toBe(true);
    expect(searchTerms('IT, KI, Digitalisierung')).toEqual(['IT', 'KI', 'Digitalisierung']);
  });
});

describe('empty must/nice filters', () => {
  const open = { ...profile, query: 'IT, Digitalisierung', mustHave: [], niceToHave: [], regions: ['München'] };
  const base = { ...job, location: 'Garching bei München', workModel: 'onsite' as const, skills: [] };

  it('no longer give a full score to an unrelated job in the region', () => {
    const forklift = matchJob(open, { ...base, title: 'Staplerfahrer (m/w/d)', description: 'Zusätzlich pro Arbeitstag 9,- Essenszulagen' });
    expect(forklift.searchPreferenceScore).toBe(10);
    expect(forklift.accepted).toBe(false);
  });

  it('rank a search term in the title above one only in the text', () => {
    const title = matchJob(open, { ...base, title: 'IT-Projektleiter (m/w/d)', description: '' });
    const text = matchJob(open, { ...base, title: 'Projektleiter (m/w/d)', description: 'Wir treiben die Digitalisierung voran.' });
    expect(title.searchPreferenceScore).toBe(90);
    expect(text.searchPreferenceScore).toBe(50);
    expect(title.accepted && text.accepted).toBe(true);
  });
});

describe('region score', () => {
  const munich = { ...profile, mustHave: [], niceToHave: [], query: 'IT', regions: ['München', 'Remote'] };
  const it_job = { ...job, title: 'IT-Projektleiter', description: '', skills: [], workModel: 'onsite' as const };

  it('counts a radius hit around a region as in the region', () => {
    expect(matchJob(munich, { ...it_job, location: '85716, Unterschleißheim' }).scoreBreakdown.region).toBe(0);
    expect(matchJob(munich, { ...it_job, location: '85716, Unterschleißheim', searchRegion: 'München' }).scoreBreakdown.region).toBe(10);
  });

  it('counts a remote job when Remote is one of the regions', () => {
    expect(matchJob(munich, { ...it_job, location: 'Hamburg', workModel: 'remote' }).scoreBreakdown.region).toBe(10);
  });
});

describe('multi-word search terms', () => {
  it('match when every word occurs, in any order', () => {
    expect(containsTerm('Projektmanagerin (m/w/d) für die Digitalisierung', 'Projektmanager Digitalisierung')).toBe(true);
    expect(containsTerm('Digitalisierungsprojekte: Projektmanager gesucht', 'Projektmanager Digitalisierung')).toBe(true);
    expect(containsTerm('Projektmanager Bau', 'Projektmanager Digitalisierung')).toBe(false);
  });
});
