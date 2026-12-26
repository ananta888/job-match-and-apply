import {expect,it} from 'vitest';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {blockTask,decodeBlock,documentContent,DocumentDraftStore,documentRewrite} from './document-blocks.js';

it('keeps sender, signature, line breaks, accents and unchanged markup intact across restarts',async()=>{
  const html = '<article class="agent-document"><header><p>Name</p></header><h1>Über mich</h1><section><p>Hallo<br>Welt</p><p>A &amp; B</p><ul><li>Erfahrung</li></ul></section><footer>Name</footer></article>';
  const content = documentContent(html,{revision:0,changes:{}});
  expect(content.view.blocks.map(b=>b.text)).toEqual(['Über mich','Hallo\nWelt','A & B','Erfahrung']);
  const root = await mkdtemp(join(tmpdir(),'jma-letter-'));
  const id = randomUUID();
  const sha256 = 'f'.repeat(64);
  try {
    const store = new DocumentDraftStore(root);
    const save = () => store.access(id,sha256,html,0,{sha256,index:2,text:'Eigene Formulierung',revision:0});
    const results = await Promise.allSettled([save(),save()]);
    expect(results.map(r=>r.status)).toEqual(['fulfilled','rejected']);
    expect(await readFile(join(root,'agent-runs',id,'letter-draft.vault'),'utf8')).not.toContain('Eigene Formulierung');
    const draft = await new DocumentDraftStore(root).access(id,sha256,html,1);
    expect(draft.render()).toBe(html.replace('A &amp; B','Eigene Formulierung'));
    const pair = {sha256,peer:randomUUID(),peerHash:'e'.repeat(64)};
    const sources = {A:draft.view,B:draft.view};
    await store.merge(id,pair,html,sources,0,[{side:'B',index:3,text:'Kombinierte Fassung'}]);
    expect(await readFile(join(root,'agent-runs',id,'letter-merge-'+pair.peer+'.vault'),'utf8')).not.toContain('Kombinierte Fassung');
    const restored = await new DocumentDraftStore(root).merge(id,pair,html,sources,1);
    expect(restored.render()).toContain('<header><p>Name</p></header><ul><li>Kombinierte Fassung</li></ul><footer>Name</footer>');
  } finally { await rm(root,{force:true,recursive:true}); }
});

it('directs each tone explicitly, varies repeat attempts and distinguishes local edits from the source',()=>{
  const blocks = [{tag:'p',text:'Ich koordiniere die Abläufe.',original:'Ich koordiniere die Abläufe.'}];
  const base = {index:0,sha256:'f'.repeat(64),revision:0,mode:'rewrite',instruction:''};
  const job = {title:'Projektleitung',company:'Beispiel'};
  const directions = {
    Sachlich:'nüchtern',Kreativ:'Bild',Förmlich:'Höflichkeitsform',Lustig:'Pointe',Defensiv:'Konjunktiv',
    Selbstbewusst:'aktive Verben',Überheblich:'Übertreibung','Kurz und direkt':'kürze'
  };
  for (const [tone,signal] of Object.entries(directions)) {
    const prompt = blockTask(blocks,documentRewrite.parse({...base,tone}),job,[]);
    const instruction = prompt.split('{"stelle"')[0]!;
    expect(instruction).toContain(tone);
    expect(instruction).toContain(signal);
    expect(instruction).toContain('Keine Gedankenstriche');
    expect(JSON.parse(prompt.split('\n').at(-1)!)).toMatchObject({ton:tone,abschnitt:blocks[0]!.text});
  }
  const first = blockTask(blocks,documentRewrite.parse({...base,tone:'Lustig'}),job,[]);
  const again = blockTask(blocks,documentRewrite.parse({...base,tone:'Lustig',variation:1}),job,[]);
  expect(first).not.toBe(again);
  const own = blockTask(blocks,documentRewrite.parse({...base,tone:'Kreativ',draft:'Meine eigene Fassung.'}),job,[]);
  expect(own).toContain('Meine eigene Fassung.');
  expect(own).not.toContain(blocks[0]!.text);
});

it.each([
  ['Das klären wir im Gespräch – ich bin da entspannt.', 'Das klären wir im Gespräch, ich bin da entspannt.'],
  ['Ich habe – zum Beispiel im Smart-Meter-Gateway-Umfeld – mitgearbeitet.', 'Ich habe, zum Beispiel im Smart-Meter-Gateway-Umfeld, mitgearbeitet.'],
  ['Ich arbeite — wie vereinbart —, bis alles fertig ist.', 'Ich arbeite, wie vereinbart, bis alles fertig ist.'],
  ['Der Plan steht – Wir legen los.', 'Der Plan steht. Wir legen los.'],
  ['Der Plan steht. – Wir legen los.', 'Der Plan steht. Wir legen los.'],
  ['Die Einführung - gut vorbereitet – lief nach Plan.', 'Die Einführung, gut vorbereitet, lief nach Plan.'],
  ['Es lief—wie geplant—gut.', 'Es lief, wie geplant, gut.'],
  ['Mein Beitrag\u202f–\u00a0der Aufbau.', 'Mein Beitrag, der Aufbau.'],
])('removes sentence dashes in generated blocks: %s',(input,expected)=>{
  expect(decodeBlock(JSON.stringify({text:input}),value=>value)).toBe(expected);
});

it('retains dates, numbers, compounds and private values restored after rewriting',()=>{
  const input='IT-Projektleitung (1998–2001), 2002 – 2004, 03/2022 – heute, Mai 2021 – Juni 2022, 10 - 15 %, E-Mail, Aus- und Weiterbildung bei [[P_1]].';
  expect(decodeBlock(JSON.stringify({text:input}),value=>value.replace('[[P_1]]','A – B')))
    .toBe(input.replace('[[P_1]]','A – B'));
});
