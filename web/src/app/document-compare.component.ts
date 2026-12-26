import { Component, ElementRef, inject, Input, OnChanges, OnDestroy, output, signal } from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { forkJoin, type Subscription } from 'rxjs';
import { ApiService } from './api.service';
import type { DocumentVersion } from './document-versions.component';
import { DocumentEditorComponent, type InlineBlock } from './document-editor.component';
import { alignDocuments, wordDiff, type Column, type Mark, type Row, type Side } from './document-diff';
import type { AnswerTone, DocumentDraft, DocumentMerge, DocumentPresentation } from './models';

type Workspace = {
  drafts:Record<Side,DocumentDraft>;
  rows:Row[];
  past:Row[][];
  future:Row[][];
  saved:DocumentMerge;
};
type Edit = {source:DocumentVersion;row:number;column:Column;block:InlineBlock};
const comparisons:[Column,Column][]=[['A','B'],['A','Mitte'],['Mitte','B']];

@Component({
  selector:'app-document-compare',
  imports:[DocumentEditorComponent],
  templateUrl:'./document-compare.component.html',
  styleUrl:'./document-compare.component.scss'
})
export class DocumentCompareComponent implements OnChanges,OnDestroy {
  @Input({required:true}) presentation!:DocumentPresentation;
  @Input({required:true}) a!:DocumentVersion;
  @Input({required:true}) b!:DocumentVersion;
  @Input() tone:AnswerTone='Sachlich';
  readonly diagnostics=output<void>();
  private host=inject(ElementRef<HTMLElement>);
  private api=inject(ApiService);
  private sanitizer=inject(DomSanitizer);
  private request?:Subscription;
  private key='';
  private workspaces=new Map<string,Workspace>();
  readonly columns:Column[]=['A','Mitte','B'];
  readonly comparisons=comparisons;
  readonly workspace=signal<Workspace|undefined>(undefined);
  readonly middle=signal<{id:string;peer:string;url?:SafeResourceUrl;revision:number;texts:string[]}|undefined>(undefined);
  readonly error=signal('');
  readonly saving=signal(false);
  readonly message=signal('');
  editing?:Edit;
  comparison=0;
  onlyChanges=false;
  preview?:SafeResourceUrl;
  download='';
  pdf='';
  dirty=false;
  hasMiddle=false;
  differences=0;
  visible:{index:number;row:Row;marks:Partial<Record<Column,Mark[]>>;changed:boolean}[]=[];

  private get pair() { return {sha256:this.a.sha256,peer:this.b.id,peerHash:this.b.sha256}; }

  ngOnChanges() {
    const key=[this.a.id,this.a.sha256,this.b.id,this.b.sha256].join('/');
    if (key===this.key) return;
    this.key=key;
    this.load();
  }
  ngOnDestroy() { this.request?.unsubscribe(); }
  load() {
    this.request?.unsubscribe();
    this.saving.set(false);
    this.error.set('');
    this.message.set('');
    this.editing=undefined;
    this.preview=undefined;
    this.onlyChanges=false;
    const existing=this.workspaces.get(this.key);
    this.middle.set(undefined);
    this.workspace.set(existing);
    if (existing) { this.refresh(); return; }
    this.request=forkJoin({
      A:this.api.documentDraft(this.a.id,this.a.sha256),B:this.api.documentDraft(this.b.id,this.b.sha256),
      saved:this.api.documentMerge(this.a.id,this.pair)
    }).subscribe({
      next:({A,B,saved})=>{
        const drafts={A,B};
        try {
          const state={drafts,saved,rows:alignDocuments(drafts,saved),past:[],future:[]};
          this.workspaces.set(this.key,state);
          this.workspace.set(state);
          this.refresh();
        } catch { this.error.set('Diese Abschnitte lassen sich nicht zuordnen. Öffne Layout & Prompt für die Originale.'); }
      },
      error:()=>this.error.set('Die Abschnitte konnten nicht geladen werden. Die Originale findest du unter Layout & Prompt.')
    });
  }
  private blocks(rows:Row[]):DocumentMerge['blocks'] {
    return rows.flatMap(({Mitte})=>Mitte ? [{side:Mitte.side,index:Mitte.index,text:Mitte.text}] : []);
  }
  refresh() {
    const state=this.workspace()!;
    const [left,right]=comparisons[this.comparison];
    this.differences=0;
    this.visible=state.rows.flatMap((row,index)=>{
      const x=row[left]?.text ?? '',y=row[right]?.text ?? '';
      const changed=x!==y || row[left]?.tag!==row[right]?.tag;
      if (changed) this.differences++;
      if (this.onlyChanges && !changed) return [];
      const [l,r]=wordDiff(x,y);
      return [{row,index,changed,marks:{[left]:l,[right]:r}}];
    });
    this.hasMiddle=state.rows.some(row=>row.Mitte);
    this.dirty=JSON.stringify(this.blocks(state.rows))!==JSON.stringify(state.saved.blocks);
    const url=state.saved.revision && !this.dirty ? this.api.documentMergeUrl(this.a.id,this.pair,state.saved.revision) : '';
    this.pdf=url.replace('/merge.html?', '/merge.pdf?');
    this.download=url ? url+'&download=1' : '';
    this.middle.set({id:this.a.id,peer:this.b.id,revision:state.saved.revision,
      url:url ? this.sanitizer.bypassSecurityTrustResourceUrl(url) : undefined,
      texts:url ? [] : this.blocks(state.rows).map(block=>block.text)});
  }
  private change(rows:Row[],message:string) {
    const state=this.workspace()!;
    state.past=[...state.past.slice(-19),state.rows];
    state.future=[];
    state.rows=rows;
    this.editing=undefined;
    this.message.set(message);
    this.error.set('');
    this.refresh();
  }
  history(undo:boolean) {
    const state=this.workspace()!;
    const rows=(undo ? state.past : state.future).pop();
    if (!rows) return;
    (undo ? state.future : state.past).push(state.rows);
    state.rows=rows;
    this.message.set(undo ? 'Änderung zurückgenommen.' : 'Änderung wiederhergestellt.');
    this.refresh();
  }
  copy(from:Column,to:Column,index?:number) {
    const rows=this.workspace()!.rows.map((row,i)=>index===undefined || index===i ? {...row,[to]:row[from]} : row);
    this.change(rows,(index===undefined ? 'Alle Abschnitte' : 'Abschnitt '+(index+1))+' von '+from+' nach '+to+' übernommen.');
  }
  remove(index:number) {
    this.change(this.workspace()!.rows.map((row,i)=>index===i ? {...row,Mitte:undefined} : row),'Abschnitt aus der Mitte entfernt.');
  }
  edit(row:number,column:Column) {
    const {rows,drafts}=this.workspace()!;
    const cell=rows[row][column]!;
    const {side,index,text,tag}=cell;
    const previous=rows.slice(0,row).reverse().find(item=>item[column])?.[column]?.text.slice(-500) ?? '';
    const next=rows.slice(row+1).find(item=>item[column])?.[column]?.text.slice(0,500) ?? '';
    this.editing={row,column,source:side==='A'?this.a:this.b,
      block:{index,text,tag,revision:drafts[side].revision,neighbours:{previous,next}}};
    requestAnimationFrame(()=>this.host.nativeElement.querySelector('.editor')?.scrollIntoView({block:'start'}));
  }
  accept(text:string) {
    const {row,column}=this.editing!;
    this.change(this.workspace()!.rows.map((item,i)=>i===row ? {...item,[column]:{...item[column]!,text}} : item),
      'Abschnitt in '+column+' geändert.'+(column==='Mitte'?'':' Zum Speichern in die Mitte übernehmen.'));
  }
  save() {
    const state=this.workspace()!;
    const blocks=this.blocks(state.rows);
    if (!blocks.length || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.request=this.api.saveDocumentMerge(this.a.id,this.pair,{blocks,revision:state.saved.revision}).subscribe({
      next:saved=>{
        state.saved=saved;
        this.saving.set(false);
        this.message.set('Mitte für dieses Versionspaar lokal gespeichert.');
        this.refresh();
      },
      error:err=>{
        this.saving.set(false);
        this.error.set(err.status===409 ? 'Die Fassung wurde inzwischen geändert. Sichere deinen Text und öffne den Vergleich erneut.'
          : 'Speichern fehlgeschlagen. Prüfe, ob jeder Abschnitt nur einfachen Text enthält.');
      }
    });
  }
  toggleLayout() {
    const revision=this.workspace()!.saved.revision;
    this.preview=this.preview ? undefined : this.sanitizer.bypassSecurityTrustResourceUrl(this.api.documentMergeUrl(this.a.id,this.pair,revision));
  }
}
