import type { DocumentDraft, DocumentMerge } from './models';

export type Side = 'A'|'B';
export type Column = Side|'Mitte';
export type Cell = DocumentMerge['blocks'][number] & {tag:string};
export type Row = Partial<Record<Column,Cell>>;
export type Mark = {text:string;changed:boolean};

function align<T>(a:T[],b:T[],score:(x:T,y:T)=>number) {
  const width = b.length+1;
  const values = new Float64Array((a.length+1)*width);
  const match = new Uint8Array(values.length);
  for (let i=1;i<=a.length;i++) {
    for (let j=1;j<=b.length;j++) {
      const k = i*width+j;
      const weight = score(a[i-1],b[j-1]);
      const paired = values[k-width-1]+weight;
      const skip = Math.max(values[k-width],values[k-1]);
      if (weight>0 && paired>=skip) { values[k]=paired; match[k]=1; }
      else values[k]=skip;
    }
  }
  const pairs:[T|undefined,T|undefined][]=[];
  let i=a.length,j=b.length;
  while (i||j) {
    const k=i*width+j;
    if (match[k]) pairs.push([a[--i],b[--j]]);
    else if (!j || (i && values[k-width]>=values[k-1])) pairs.push([a[--i],undefined]);
    else pairs.push([undefined,b[--j]]);
  }
  return pairs.reverse();
}

export function wordDiff(left:string,right:string) {
  const tokens = (s:string)=>s.match(/[\p{L}\p{M}\p{N}]+|\s+|[^\s]/gu) ?? [];
  const a=tokens(left),b=tokens(right);
  const result:[Mark[],Mark[]]=[[],[]];
  const add=(side:0|1,text:string|undefined,changed:boolean)=>{
    if (!text) return;
    const last=result[side].at(-1);
    if (last && last.changed===changed) last.text+=text;
    else result[side].push({text,changed});
  };
  let start=0,end=0;
  while (start<a.length && a[start]===b[start]) start++;
  while (end<Math.min(a.length,b.length)-start && a.at(-1-end)===b.at(-1-end)) end++;
  const x=a.slice(start,a.length-end),y=b.slice(start,b.length-end);
  const prefix=a.slice(0,start).join(''),suffix=a.slice(a.length-end).join('');
  add(0,prefix,false); add(1,prefix,false);
  if (x.length*y.length>400000) {
    add(0,x.join(''),true); add(1,y.join(''),true);
  } else {
    for (const [l,r] of align(x,y,(l,r)=>l!==r ? 0 : /^\s+$/.test(l) ? 1 : 3)) {
      add(0,l,!r); add(1,r,!l);
    }
  }
  add(0,suffix,false); add(1,suffix,false);
  return result;
}

export function alignDocuments(drafts:Record<Side,DocumentDraft>,merge:DocumentMerge):Row[] {
  const cells = (side:Side)=>drafts[side].blocks.map(({text,tag,original},index)=>({
    cell:{side,index,text,tag},original,words:new Set(original.toLowerCase().match(/[\p{L}\p{N}]+/gu))
  }));
  const a=cells('A'),b=cells('B');
  if (a.length*b.length>250000) throw new Error('Zu viele Abschnitte');
  const rows:Row[]=align(a,b,(l,r)=>{
    if (l.cell.tag!==r.cell.tag) return 0;
    if (l.original===r.original) return 8;
    let common=0;
    for (const word of l.words) if (r.words.has(word)) common++;
    return .4+6*common/Math.max(1,l.words.size+r.words.size);
  }).map(([x,y])=>({A:x?.cell,B:y?.cell,Mitte:merge.revision ? undefined : x?.cell}));
  for (const block of merge.blocks) {
    const row=rows.find(item=>item[block.side]?.index===block.index);
    if (!row || row.Mitte) throw new Error('Unbekannter Abschnitt');
    row.Mitte={...block,tag:row[block.side]!.tag};
  }
  return rows;
}
