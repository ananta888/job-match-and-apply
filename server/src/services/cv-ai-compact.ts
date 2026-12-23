/**
 * Expands the compact provider answer (line numbers and copied text) into the full
 * `ai-cv-structure-proposal`. Offsets, hashes and status fields are computed here instead of being
 * written by the model: that shortens the answer to a fraction and removes its usual failures.
 *
 * Nothing is loosened. Text that is not found literally in the cited lines is dropped, a value that
 * the contract would refuse becomes "unknown", and the submodule still validates the result.
 */
export interface CompactField {
  value: string | null;
  source_anchor: { line_start: number; line_end: number; char_start: number; char_end: number; quote: string } | null;
  confidence: number;
  alternatives: [];
  questions: string[];
  status: 'unverified';
}

type Row = Readonly<Record<string, unknown>>;

const BULLET = /^[\s\-–—*•·▪◦●○■□➢➤►▶\uf0b7\uf0a7]+/u;
const MONTHS = ['jan januar jänner january', 'feb februar february', 'mär mrz märz mar march', 'apr april', 'mai may', 'jun juni june',
  'jul juli july', 'aug august', 'sep sept september', 'okt oktober oct october', 'nov november', 'dez dezember dec december']
  .map((names) => names.split(' '));
const SECTION_KINDS = new Set(['profile', 'employment', 'education', 'projects', 'skills', 'languages', 'other']);
const COLLECTIONS = {
  employment: { scalars: ['employer', 'role', 'start_date', 'end_date', 'location'], lists: ['details'] },
  education: { scalars: ['institution', 'qualification', 'start_date', 'end_date', 'location'], lists: ['details'] },
  projects: { scalars: ['name', 'role', 'start_date', 'end_date'], lists: ['details', 'technologies'] },
  languages: { scalars: ['language', 'level'], lists: [] },
} as const;

/** Same date forms as `_date` in cv_import_contract.py; undefined when the contract would refuse it. */
export function comparableCvDate(value: string): string | undefined {
  const text = value.trim().toLowerCase();
  if (['heute', 'aktuell', 'present', 'current'].includes(text)) return 'present';
  if (/^\d{4}$/.test(text)) return text;
  const named = /^([a-zäöü]+)\.?\s*(\d{4})$/.exec(text);
  const month = named ? MONTHS.findIndex((names) => names.includes(named[1]!)) + 1 : 0;
  if (named && month) return `${named[2]}-${String(month).padStart(2, '0')}`;
  const numeric = /^(?:(\d{4})[-/.](\d{1,2})|(\d{1,2})[-/.](\d{4}))$/.exec(text);
  const number = Number(numeric?.[2] ?? numeric?.[3]);
  return numeric && number >= 1 && number <= 12 ? `${numeric[1] ?? numeric[4]}-${String(number).padStart(2, '0')}` : undefined;
}

function row(value: unknown): Row | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : undefined;
}

function unknownField(): CompactField {
  return { value: null, source_anchor: null, confidence: 0, alternatives: [], questions: ['Steht diese Angabe im Lebenslauf?'], status: 'unverified' };
}

function anchorKey(field: CompactField): string { return JSON.stringify(field.source_anchor); }

/** True for an answer in the full contract form; it is passed on untouched. */
function isFullForm(proposal: Row): boolean {
  const items = ['sections', 'employment', 'education', 'projects', 'skills', 'languages'].flatMap((key) => proposal[key] as unknown[]);
  return items.some((item) => row(item)?.status !== undefined);
}

export function expandCompactAiStructure(proposal: Row, lines: readonly string[]): Row {
  if (isFullForm(proposal)) return proposal;

  const lineText = (line: unknown): string | undefined =>
    typeof line === 'number' && Number.isInteger(line) && line >= 1 ? lines[line - 1] : undefined;

  const locate = (text: unknown, candidates: readonly unknown[], last = false): CompactField | undefined => {
    if (typeof text !== 'string') return undefined;
    const quote = text.trim();
    if (!quote || quote.length > 5_000) return undefined;
    for (const line of candidates) {
      const source = lineText(line);
      const index = source === undefined ? -1 : last ? source.lastIndexOf(quote) : source.indexOf(quote);
      if (source === undefined || index < 0) continue;
      const start = Array.from(source.slice(0, index)).length; // The contract counts code points.
      return {
        value: quote, confidence: 0.9, alternatives: [], questions: [], status: 'unverified',
        source_anchor: { line_start: line as number, line_end: line as number, char_start: start, char_end: start + Array.from(quote).length, quote },
      };
    }
    return undefined;
  };

  /** A line number stands for the whole line without its bullet; [line, text] for a part of it. */
  const locateItem = (item: unknown, candidates: readonly unknown[]): CompactField | undefined => {
    if (typeof item === 'number') return locate(lineText(item)?.replace(BULLET, ''), [item]);
    if (Array.isArray(item)) return locate(item[1], [item[0]]);
    return locate(item, candidates);
  };

  const unique = (fields: Array<CompactField | undefined>, used: Set<string>): CompactField[] => fields.filter((field): field is CompactField => {
    if (!field || used.has(anchorKey(field))) return false;
    used.add(anchorKey(field));
    return true;
  });

  const records = (key: keyof typeof COLLECTIONS): Row[] => {
    const seen = new Set<string>();
    return (proposal[key] as unknown[]).slice(0, 250).flatMap((item) => {
      const source = row(item);
      if (!source) return [];
      const candidates = Array.isArray(source.lines) ? source.lines : [source.lines];
      const used = new Set<string>();
      const result: Record<string, unknown> = { status: 'unverified' };
      for (const name of COLLECTIONS[key].scalars) {
        const field = locate(source[name], candidates, name === 'end_date');
        const accepted = field && (!name.endsWith('_date') || comparableCvDate(field.value!)) ? unique([field], used)[0] : undefined;
        result[name] = accepted ?? unknownField();
      }
      const start = (result.start_date as CompactField | undefined)?.value; const end = (result.end_date as CompactField | undefined)?.value;
      if (start && end) {
        const from = comparableCvDate(start)!; const to = comparableCvDate(end)!;
        if (from === 'present' || (to !== 'present' && from > to)) { result.start_date = unknownField(); result.end_date = unknownField(); }
      }
      for (const name of COLLECTIONS[key].lists) {
        const items = Array.isArray(source[name]) ? source[name] as unknown[] : [];
        result[name] = unique(items.slice(0, 250).map((entry) => locateItem(entry, candidates)), used);
      }
      const identity = JSON.stringify(result);
      const hasValue = Object.values(result).some((value) => Array.isArray(value) ? value.length > 0 : Boolean(row(value)?.value));
      if (!hasValue || seen.has(identity)) return [];
      seen.add(identity);
      return [result];
    });
  };

  const sections = (proposal.sections as unknown[]).slice(0, 250).flatMap((item) => {
    const source = row(item);
    const heading = locateItem(source?.line, []);
    return source && heading && SECTION_KINDS.has(String(source.kind)) ? [{ kind: source.kind, heading, status: 'unverified' }] : [];
  });
  return {
    ...proposal, sections,
    employment: records('employment'), education: records('education'), projects: records('projects'), languages: records('languages'),
    skills: unique((proposal.skills as unknown[]).slice(0, 250).map((item) => Array.isArray(item) ? locateItem(item, []) : undefined), new Set()),
  };
}
