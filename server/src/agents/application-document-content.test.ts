import { expect, it } from 'vitest';
import { renderApplicationContent } from './application-result-html.js';
import { refinementTask } from './finalizer-refinement.js';
import { providerCaseContent } from './application-document-content.js';
import { openrouterOutputProblem } from './openrouter-http-adapter.js';
import { prepareDocumentTask } from './prompt-privacy.js';

const identity = { mode: 'real', fullName: 'Alex Test', email: 'alex@test.invalid', location: 'Halle', phone: '0123456789', linkedin: '' };
const privacy = { key: 'local-only', rules: { name: true, address: true, contact: true, extra: 'A & B\nC <D>' }, facts: [] };
const text = JSON.stringify({ identity, employers: ['A & B','C <D>'] });

it.each(['cv','cover_letter'])('restores two private companies and the sender only inside local %s output', documentType => {
  const { task, restore } = prepareDocumentTask(text, privacy, identity, false);
  expect(task).not.toMatch(/Alex|Halle|alex@|012345|A & B|C <D>/);
  const names = JSON.parse(task).employers;
  expect(names[0]).not.toBe(names[1]);
  expect(prepareDocumentTask(text, privacy, identity, false).task).toEqual(task);
  const content = JSON.stringify({ title: 'Bewerbung', sections: [{ paragraphs: [names[1]], bullets: [names[0]] }] });
  expect(openrouterOutputProblem(content, ['document_content'])).toBeNull();
  const html = renderApplicationContent(content, {identityMode: 'real',restore}, {documentType,identity});
  expect(html).toContain('<li>A &amp; B</li>');
  expect(html).toContain('<p>C &lt;D&gt;</p>');
  expect(html).toContain('alex@test.invalid');
  expect(html).not.toContain('[[P_');
  expect(html.match(/<style>/g)).toHaveLength(1);
  expect(html.match(/Alex Test/g)).toHaveLength(documentType === 'cv' ? 1 : 2);
  expect(() => restore('[[P_unknown]]')).toThrow('placeholder_unknown');
});

it('keeps incognito data hidden, validates question and content formats and discards the bound layout', () => {
  const { task, restore } = prepareDocumentTask(text, privacy, identity, true);
  expect(task).not.toMatch(/Alex|Halle|A & B|C <D>|\[\[P_/);
  const content = JSON.stringify({title:'Test', sections:[{paragraphs:['[Privat]']}]});
  const html = renderApplicationContent(content, {identityMode:'incognito',restore}, {documentType:'cv', identity:{...identity,mode:'incognito'}});
  expect(html).not.toMatch(/Alex|Halle|A & B|C <D>/);
  expect(html).toContain('Inkognito-Vorschau');
  expect(openrouterOutputProblem('{"schemaVersion":1,"questions":[{"id":"q1","question":"Wie lange?","why":"Dauer fehlt."}]}', ['document_content'])).toBeNull();
  for (const bad of ['<html></html>', content.replace('[Privat]', '<style>css</style>'), '{"title":"X","sections":[]}']) {
    expect(openrouterOutputProblem(bad,['document_content'])).toBeTruthy();
  }
  const raw = JSON.stringify({sourceCv:{boundContent:'<html><head><style>.secret{}</style></head><body><p>CV &amp; Text</p><script>hidden</script></body></html>'}});
  const revision = refinementTask({instructions:'Kürzer', previousVersion:{artifactId:'x',sha256:'abc',content:html}}).join(' ');
  expect(revision).not.toMatch(/<style|<!doctype/);
  expect(revision).toContain('[Privat]');
  expect(JSON.parse(providerCaseContent(raw)).sourceCv.boundContent).toBe('CV & Text');
});
