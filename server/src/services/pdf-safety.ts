const LONG_MARKERS = /\/(JavaScript|Launch|RichMedia|EmbeddedFile|SubmitForm|ImportData|GoToR|Encrypt)\b/i;
const SHORT_MARKERS = /\/(?:JS|AA)\b/;
const STREAM_DATA = /\bstream\r?\n[\s\S]*?\bendstream\b/g;

const REASONS: Record<string, string> = {
  encrypt: 'Die PDF ist verschlüsselt oder hat eine Kopier- oder Bearbeitungssperre',
  embeddedfile: 'Die PDF enthält eine angehängte Datei',
  javascript: 'Die PDF enthält ein Skript',
};
const ACTIVE = 'Die PDF enthält eine automatische Aktion';

/** A page destination, or a plain GoTo action without a chained follow-up action. */
function isPageJump(value: string): boolean {
  if (/^\s*\[[^\]<>]*\]/.test(value)) return true;
  const dictionary = /^\s*<<([^<>]*)>>/.exec(value)?.[1];
  return dictionary !== undefined && /\/S\s*\/GoTo\b/.test(dictionary) && !/\/Next\b/.test(dictionary);
}

function opensOnlyAPage(value: string, text: string): boolean {
  const reference = /^\s*(\d+)\s+(\d+)\s+R\b/.exec(value);
  if (!reference) return isPageJump(value);
  // With incremental updates an object can exist several times; every version must be harmless.
  const objects = [...text.matchAll(new RegExp(`(?<!\\d)${reference[1]}\\s+${reference[2]}\\s+obj\\b`, 'g'))];
  return objects.length > 0 && objects.every((match) => isPageJump(text.slice(match.index + match[0].length)));
}

/**
 * Returns why a PDF is refused, or undefined. Distinctive markers count anywhere in the file.
 * The two-letter names JS and AA occur by chance in compressed images and fonts, so they count
 * only outside stream data; the actions they refer to still need one of the distinctive markers.
 */
export function findUnsafePdfContent(buffer: Buffer): string | undefined {
  const raw = buffer.toString('latin1');
  const structure = raw.replace(STREAM_DATA, 'stream endstream')
    .replace(/#([0-9a-f]{2})/gi, (_match, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
  const marker = (LONG_MARKERS.exec(raw) ?? LONG_MARKERS.exec(structure))?.[1];
  if (marker) return REASONS[marker.toLowerCase()] ?? ACTIVE;
  if (SHORT_MARKERS.test(structure)) return ACTIVE;
  for (const match of structure.matchAll(/\/OpenAction\b/gi)) {
    if (!opensOnlyAPage(structure.slice(match.index + match[0].length), structure)) return ACTIVE;
  }
  return undefined;
}
