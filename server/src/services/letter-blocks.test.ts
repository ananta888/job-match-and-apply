import {expect,it} from 'vitest';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {letterContent,LetterDraftStore} from './letter-blocks.js';

it('keeps sender, signature, line breaks, accents and unchanged markup intact across restarts',async()=>{
  const html = '<article class="agent-document"><header><p>Name</p></header><h1>Über mich</h1><section><p>Hallo<br>Welt</p><p>A &amp; B</p><ul><li>Erfahrung</li></ul></section><footer>Name</footer></article>';
  const content = letterContent(html,{revision:0,changes:{}});
  expect(content.view.blocks.map(b=>b.text)).toEqual(['Über mich','Hallo\nWelt','A & B','Erfahrung']);
  const root = await mkdtemp(join(tmpdir(),'jma-letter-'));
  const id = randomUUID();
  const sha256 = 'f'.repeat(64);
  try {
    const store = new LetterDraftStore(root);
    const save = () => store.access(id,sha256,html,0,{sha256,index:2,text:'Eigene Formulierung',revision:0});
    const results = await Promise.allSettled([save(),save()]);
    expect(results.map(r=>r.status)).toEqual(['fulfilled','rejected']);
    expect(await readFile(join(root,'agent-runs',id,'letter-draft.vault'),'utf8')).not.toContain('Eigene Formulierung');
    const draft = await new LetterDraftStore(root).access(id,sha256,html,1);
    expect(draft.render()).toBe(html.replace('A &amp; B','Eigene Formulierung'));
  } finally { await rm(root,{force:true,recursive:true}); }
});
