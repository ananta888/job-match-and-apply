import { describe, expect, it } from 'vitest';
import { comparableCvDate, expandCompactAiStructure, type CompactField } from './cv-ai-compact.js';

const LINES = ['BERUFSERFAHRUNG', 'Referentin | Muster GmbH, Köln', 'Mai 2022 – Okt. 2025', '• Erstellung von „Berichten"', '• Planung',
  'Kenntnisse: Excel, SQL', 'Deutsch (Muttersprache)'];
const empty = { sections: [], employment: [], education: [], projects: [], skills: [], languages: [] };
type Expanded = Record<string, Array<Record<string, CompactField & CompactField[]>>>;
const expand = (value: object) => expandCompactAiStructure({ ...empty, ...value }, LINES) as Expanded;

describe('expandCompactAiStructure', () => {
  it('computes exact anchors for copied text and whole detail lines', () => {
    const [entry] = expand({ employment: [{
      lines: [2, 3], role: 'Referentin', employer: 'Muster GmbH', location: 'Köln', start_date: 'Mai 2022', end_date: 'Okt. 2025', details: [4, 5],
    }] }).employment!;
    expect(entry!.employer!.source_anchor).toEqual({ line_start: 2, line_end: 2, char_start: 13, char_end: 24, quote: 'Muster GmbH' });
    expect(entry!.end_date!.source_anchor).toMatchObject({ line_start: 3, char_start: 11, char_end: 20 });
    expect(entry!.details!.map((item) => item.value)).toEqual(['Erstellung von „Berichten"', 'Planung']);
    expect(entry!.status).toBe('unverified');
  });

  it('never accepts text that is not literally in the cited lines', () => {
    const [entry] = expand({ employment: [{
      lines: [2, 3], role: 'Leiterin', employer: 'Muster GmbH', start_date: '05/2022', end_date: 'Okt. 2025', details: [99, [4, 'Erfunden'], 5],
    }] }).employment!;
    expect(entry!.role).toMatchObject({ value: null, source_anchor: null, confidence: 0, questions: [expect.any(String)] });
    expect(entry!.start_date!.value).toBeNull();
    expect(entry!.details!.map((item) => item.value)).toEqual(['Planung']);
  });

  it('drops one unusable or repeated item instead of losing the whole answer', () => {
    const entry = { lines: [2, 3], role: 'Referentin', start_date: 'Okt. 2025', end_date: 'Mai 2022', details: [5, 5] };
    const result = expand({
      employment: [entry, entry, { lines: [2], role: 'Unbekannt' }, 'kaputt'],
      skills: [[6, 'Excel'], [6, 'Excel'], [6, 'SQL'], [6, 'Python'], 7],
      languages: [{ lines: [7], language: 'Deutsch', level: 'Muttersprache' }],
      sections: [{ kind: 'employment', line: 1 }, { kind: 'erfunden', line: 1 }],
    });
    expect(result.employment).toHaveLength(1);
    expect(result.employment![0]!.start_date!.value).toBeNull();
    expect(result.employment![0]!.end_date!.value).toBeNull();
    expect(result.employment![0]!.details).toHaveLength(1);
    expect((result.skills as unknown as CompactField[]).map((item) => item.value)).toEqual(['Excel', 'SQL']);
    expect(result.languages![0]!.level!.value).toBe('Muttersprache');
    expect(result.sections).toHaveLength(1);
  });

  it('passes an answer in the full contract form through untouched', () => {
    const full = { ...empty, skills: [{ value: 'Excel', status: 'unverified' }] };
    expect(expandCompactAiStructure(full, LINES)).toBe(full);
  });

  it('knows the date forms of the CV contract', () => {
    expect(['Sept. 2016', '2016', '09/2016', '2016-9', 'heute', 'Herbst 2016', '13/2016'].map(comparableCvDate))
      .toEqual(['2016-09', '2016', '2016-09', '2016-09', 'present', undefined, undefined]);
  });
});
