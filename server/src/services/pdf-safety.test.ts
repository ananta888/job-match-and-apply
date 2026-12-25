import { describe, expect, it } from 'vitest';
import { findUnsafePdfContent } from './pdf-safety.js';

const pdf = (body: string): Buffer => Buffer.from(`%PDF-1.7\n${body}\n%%EOF`, 'latin1');
const image = (data: string): string => `4 0 obj <</Filter/DCTDecode/Length 9>>\nstream\n${data}\nendstream endobj`;

describe('PDF safety check', () => {
  it.each([
    ['a destination on page one', '1 0 obj <</Type/Catalog/OpenAction[3 0 R /XYZ null null 0]>> endobj'],
    ['an inline page jump', '1 0 obj <</OpenAction <</S/GoTo/D[3 0 R /Fit]>> >> endobj'],
    ['a referenced page jump', '1 0 obj <</OpenAction 12 0 R>> endobj 12 0 obj <</Type/Action/S/GoTo/D[3 0 R/Fit]>> endobj'],
    ['a referenced destination', '1 0 obj <</OpenAction 12 0 R>> endobj 12 0 obj [3 0 R /Fit] endobj'],
    ['chance matches in image data', image('\xff/AA \x00/aa\x01/JS /js ')],
    ['longer harmless names', '1 0 obj <</AAPL:Keywords[]/JSX 1>> endobj'],
  ])('accepts %s', (_name, body) => { expect(findUnsafePdfContent(pdf(body))).toBeUndefined(); });

  it.each([
    ['a script', '<</S/JavaScript/JS(x)>>', 'Skript'],
    ['a script name inside stream data', image('/JavaScript '), 'Skript'],
    ['an obfuscated script name', '<</S/Java#53cript>>', 'Skript'],
    ['encryption', 'trailer <</Encrypt 9 0 R>>', 'verschlüsselt'],
    ['an attachment', '<</Type/EmbeddedFile>>', 'angehängte'],
    ['a program start', '<</S/Launch/F(x)>>', 'Aktion'],
    ['a form submission', '<</S/SubmitForm>>', 'Aktion'],
    ['additional actions', '1 0 obj <</AA<</O 5 0 R>> >> endobj', 'Aktion'],
    ['a website on opening', '<</OpenAction<</S/URI/URI(https://example.invalid)>> >>', 'Aktion'],
    ['a chained action', '<</OpenAction<</S/GoTo/D[3 0 R/Fit]/Next 5 0 R>> >>', 'Aktion'],
    ['an unresolvable start action', '<</OpenAction 12 0 R>>', 'Aktion'],
    ['one harmful version of an updated object',
      '<</OpenAction 2 0 R>> 2 0 obj [3 0 R/Fit] endobj 2 0 obj <</S/URI/URI(x)>> endobj 12 0 obj [3 0 R/Fit] endobj', 'Aktion'],
  ])('refuses %s', (_name, body, reason) => { expect(findUnsafePdfContent(pdf(body))).toContain(reason); });
});
