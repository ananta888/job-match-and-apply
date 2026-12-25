import { Parser } from 'htmlparser2';
import { z } from 'zod';

const line = z.string().trim().min(1).max(8000)
  .refine(text => !/<[!/?a-z][^>]*>|\bclaim-[\w-]+/i.test(text));
const section = z.object({
  heading: line.optional(),
  paragraphs: z.array(line).max(100).default([]),
  bullets: z.array(line).max(100).default([]),
}).strict().refine(value => value.paragraphs.length + value.bullets.length > 0);
const document = z.object({ title: line.max(250), sections: z.array(section).min(1).max(80) }).strict();

export function parseDocumentContent(content: string) {
  if (content.length > 200_000) throw new Error('application_content_too_large');
  const json = /^\s*```(?:json)?\s*([\s\S]*?)\s*```\s*$/i.exec(content)?.[1] ?? content;
  try { return document.parse(JSON.parse(json)); }
  catch { throw new Error('application_document_content_invalid'); }
}

export const caseSchema = z.object({
  documentType: z.enum(['cv', 'cover_letter', 'email']),
  identity: z.object({
    mode: z.enum(['real','incognito']), fullName: z.string(), location: z.string(),
    email: z.string(), phone: z.string(), linkedin: z.string(),
  }).optional(),
});

export function providerCaseContent(content: string): string {
  let data;
  try { data = JSON.parse(content); } catch { return content; }
  const cv = data?.sourceCv?.boundContent;
  if (typeof cv !== 'string') return content;
  const text = documentText(cv);
  if (text === cv) return content;
  data.sourceCv.boundContent = text;
  return JSON.stringify(data);
}

export function documentText(cv: string): string {
  if (!/<(?:!doctype|html|body|article|style|main|section|h1|div|p)\b/i.test(cv)) return cv;
  const ignored = new Set(['head','script','style','template','svg','noscript']);
  const chunks: string[] = [];
  let hidden = 0;
  new Parser({
    onopentag(name) { if (ignored.has(name)) hidden++; },
    ontext(value) { if (!hidden) chunks.push(value); },
    onclosetag(name) {
      if (ignored.has(name)) hidden--;
      if (!hidden && /^(?:p|div|br|h[1-6]|li|tr|section|header|footer|article)$/.test(name)) chunks.push('\n');
    },
  }).end(cv);
  return chunks.join('').replace(/\n\s*\n/g, '\n').trim();
}
