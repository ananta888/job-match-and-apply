import { describe, expect, it } from 'vitest';
import type { JobPosting } from '../domain/models.js';
import { deduplicateJobs, jobIdentityKey, mergeJob } from './job-normalization.js';

const job = (sourceId: string, id: string, url?: string): JobPosting => ({
  id, sourceId, title: 'Senior Engineer', company: 'Example GmbH', location: 'Berlin',
  workModel: 'unknown', employmentType: 'unknown', description: sourceId === 'one' ? 'Kurz' : 'Eine längere Beschreibung',
  skills: sourceId === 'one' ? ['TypeScript'] : ['Angular'], url,
  sourceReferences: [{ sourceId, externalId: id, url, fetchedAt: '2026-08-13T00:00:00Z' }]
});

describe('deduplicateJobs', () => {
  it('keeps job identifiers in query strings while ignoring tracking', () => {
    const link = 'https://portal.example/view?jk=';
    expect(deduplicateJobs([job('one', 'a', link + '1'), job('one', 'b', link + '2'),
      job('one', 'a', link + '1&utm_campaign=xyz')])).toHaveLength(2);
  });

  it('combines identical cross-portal ads but keeps similar openings separate', () => {
    const description = 'Wir suchen Mitarbeitende für die technische Betreuung und die Leitung unseres Standorts Berlin.';
    const a = { ...job('one', 'a', 'https://one.example/a'), description };
    const b = { ...job('two', 'b', 'https://two.example/b'), description: description.toLowerCase() };
    expect(deduplicateJobs([a, b])[0]?.sourceReferences).toHaveLength(2);
    expect(deduplicateJobs([a, { ...b, description: description + ' Ab sofort.' }])).toHaveLength(2);
    expect(deduplicateJobs([a, { ...b, sourceId: a.sourceId }])).toHaveLength(2);
    expect(deduplicateJobs([a, { ...b, location: 'Halle' }])).toHaveLength(2);
  });

  it('merges duplicates without losing source provenance', () => {
    const result = deduplicateJobs([job('one', '1'), job('two', '2')]);
    expect(result).toHaveLength(1);
    expect(result[0]?.sourceReferences).toHaveLength(2);
    expect(result[0]?.skills.sort()).toEqual(['Angular', 'TypeScript']);
    expect(result[0]?.normalizationWarnings?.[0]).toContain('zusammengeführt');
    expect(result[0]?.fieldProvenance?.description).toMatchObject({ sourceId: 'two', strategy: 'longest_non_empty' });
    expect(result[0]?.mergeHistory?.[0]?.sourceIds).toEqual(['one', 'two']);
  });

  it('keeps semantically different jobs separate', () => {
    const second = job('two', '2'); second.title = 'Product Manager';
    expect(deduplicateJobs([job('one', '1'), second])).toHaveLength(2);
  });
});

describe('Arbeitsagentur links', () => {
  const base = 'https://www.arbeitsagentur.de/jobsuche/jobdetail/';
  const saved = job('arbeitsagentur', 'old', `${base}MTAwMDEtMTAwMzk3OTkwMy1T`);
  const found = job('arbeitsagentur', 'new', `${base}10001-1003979903-S`);

  it('keeps the identity of jobs saved with the former encoded link', () => {
    expect(jobIdentityKey(found)).toBe(jobIdentityKey(saved));
    expect(jobIdentityKey(saved)).toBe(`${base}mtawmdetmtawmzk3otkwmy1t`);
  });

  it.each(['15794-471642_50441-1-S', '14297-k58883.9090-S'])('recognizes the reference %s', (reference) => {
    const encoded = job('arbeitsagentur', 'old', `${base}${Buffer.from(reference).toString('base64url')}`);
    const plain = job('arbeitsagentur', 'new', `${base}${reference}`);
    expect(jobIdentityKey(plain)).toBe(jobIdentityKey(encoded));
    expect(mergeJob(encoded, plain).url).toBe(plain.url);
  });

  it('replaces the broken link when a saved job is merged', () => {
    expect(mergeJob(saved, found).url).toBe(found.url);
    expect(mergeJob(saved, saved).url).toBe(found.url);
    expect(mergeJob(job('one', '1', 'https://example.test/a'), found).url).toBe('https://example.test/a');
  });
});
