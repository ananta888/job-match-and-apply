import { expect,it } from 'vitest';
import { alignDocuments, wordDiff } from './document-diff';

const draft=(...texts:string[])=>({revision:0,blocks:texts.map((text,i)=>({text,original:text,tag:i?'p':'h1'}))});

it('aligns additional paragraphs without shifting the closing and restores edited text from B',()=>{
  const drafts={A:draft('Betreff','Mein Projekt.','Gruß'),B:draft('Betreff','Mehr Kontext.','Dein Projekt.','Gruß')};
  const rows=alignDocuments(drafts,{revision:0,blocks:[]});
  expect(rows.map(row=>[row.A?.index,row.Mitte?.index,row.B?.index])).toEqual([
    [0,0,0],[undefined,undefined,1],[1,1,2],[2,2,3]
  ]);
  const merged=alignDocuments(drafts,{revision:2,blocks:[{side:'B',index:2,text:'Unser Projekt.'}]});
  expect(merged.map(row=>row.Mitte?.text)).toEqual([undefined,undefined,'Unser Projekt.',undefined]);
});

it('marks only changed words and punctuation and preserves accents, line breaks and spaces',()=>{
  const left='Für Müller\n  ein gutes Projekt.',right='Für Müller\n  ein neues Projekt!';
  const [a,b]=wordDiff(left,right);
  expect(a.map(item=>item.text).join('')).toBe(left);
  expect(b.map(item=>item.text).join('')).toBe(right);
  expect(a.filter(item=>item.changed).map(item=>item.text)).toEqual(['gutes','.']);
  expect(b.filter(item=>item.changed).map(item=>item.text)).toEqual(['neues','!']);
});

it('preserves long paragraphs and empty sides without a large token matrix',()=>{
  const x='Wort '.repeat(2000),y='Anders '.repeat(2000);
  expect(wordDiff('',x)).toEqual([[],[{text:x,changed:true}]]);
  expect(wordDiff(x,y)[1].map(item=>item.text).join('')).toBe(y);
});
