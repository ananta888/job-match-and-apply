import { Component, inject, Input, OnChanges, OnDestroy, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import type { Subscription } from 'rxjs';
import { AgentProgressComponent } from './agent-progress.component';
import { ApiService } from './api.service';
import { answerTones, type AnswerTone, type DocumentDraft, type DocumentPresentation } from './models';
import { ProfileLearning } from './profile-learning';

export interface InlineBlock {
  index:number;
  revision:number;
  text:string;
  tag:string;
  neighbours:{previous:string;next:string};
}

interface Edit {
  instruction:string;
  tone:AnswerTone;
  suggestion?:string;
  typed?:boolean;
  ownDraft?:string;
  suggestionTone?:AnswerTone;
  attempts?:Partial<Record<AnswerTone,number>>;
  feedback?:string;
  previous?:string;
  error?:string;
  progress?:{key:string;state:string;id?:string};
}

@Component({
  selector:'app-document-editor',
  imports:[FormsModule,AgentProgressComponent],
  templateUrl:'./document-editor.component.html',
  styleUrl:'./document-editor.component.scss'
})
export class DocumentEditorComponent implements OnChanges,OnDestroy {
  @Input({required:true}) presentation!:DocumentPresentation;
  @Input({required:true}) runId = '';
  @Input({required:true}) sha256 = '';
  @Input({required:true}) original!:SafeResourceUrl;
  @Input() provider = '';
  @Input() tone:AnswerTone = 'Sachlich';
  @Input() inline?:InlineBlock;
  readonly accepted = output<string>();
  readonly dismiss = output<void>();
  readonly diagnostics = output<void>();
  readonly learning = inject(ProfileLearning);
  private api = inject(ApiService);
  private sanitizer = inject(DomSanitizer);
  private request?:Subscription;
  readonly tones = answerTones;
  readonly draft = signal<DocumentDraft|undefined>(undefined);
  readonly error = signal('');
  readonly pending = signal<'saving'|'generating'|''>('');
  readonly changed = signal('');
  edits:Edit[] = [];
  active = -1;
  mode:'edit'|'layout'|'original' = 'edit';
  layout?:SafeResourceUrl;
  download = '';
  pdf = '';
  originalPdf = '';

  ngOnChanges(changes:Record<string,unknown>) {
    if (this.inline) {
      if (changes['inline']) {
        this.request?.unsubscribe();
        this.pending.set('');
        this.active=0;
        this.edits=[{instruction:'',tone:this.tone}];
        const {revision,text,tag}=this.inline;
        this.draft.set({revision,blocks:[{tag,text,original:text}]});
      }
      return;
    }
    if (changes['runId'] || changes['sha256']) this.load();
  }
  ngOnDestroy() { this.request?.unsubscribe(); }
  load() {
    this.request?.unsubscribe();
    this.pending.set('');
    this.draft.set(undefined);
    this.error.set('');
    this.changed.set('');
    this.mode = 'edit';
    this.active = -1;
    this.request = this.api.documentDraft(this.runId,this.sha256).subscribe({
      next:data=>{
        this.edits = data.blocks.map(()=>({instruction:'',tone:this.tone}));
        this.update(data);
      },
      error:()=>this.error.set('Die Abschnittsbearbeitung ist nicht verfügbar. Das Original bleibt erhalten.')
    });
  }
  private update(data:DocumentDraft) {
    const url = this.api.documentUrl(this.runId,this.sha256,data.revision);
    this.layout = this.sanitizer.bypassSecurityTrustResourceUrl(url);
    this.pdf = this.api.documentPdfUrl(this.runId,this.sha256,data.revision);
    this.originalPdf = this.api.documentPdfUrl(this.runId,this.sha256);
    this.download = url+'&download=1';
    this.draft.set(data);
  }
  label(tag:string,i:number) {
    return (tag==='h1' ? this.presentation.titleLabel : tag.startsWith('h') ? 'Überschrift' : tag==='li' ? 'Listenpunkt' : 'Absatz')+' '+(i+1);
  }
  select(i:number) {
    if (this.pending()) return;
    this.changed.set('');
    if (this.inline) return this.dismiss.emit();
    this.active = this.active===i ? -1 : i;
  }
  generate(i:number,mode:'regenerate'|'rewrite',tone?:AnswerTone) {
    const data = this.draft();
    const edit = this.edits[i];
    if (!data || !edit || this.pending()) return;
    if (tone) { edit.tone = tone; this.learning.record('tone',tone); }
    const key = crypto.randomUUID();
    edit.feedback = '';
    const counts = edit.attempts ??= {};
    const variation = counts[edit.tone] ?? 0;
    counts[edit.tone] = (variation + 1) % 4;
    if (edit.typed) edit.ownDraft = edit.suggestion?.trim();
    const draft = tone ? edit.ownDraft : edit.suggestion?.trim();
    edit.progress = {key,state:'running'};
    edit.error = '';
    this.changed.set('');
    this.pending.set('generating');
    this.learning.record('action',mode==='rewrite'?'rewrite_block':'new_block');
    this.request = this.api.rewriteDocumentBlock(this.runId,{
      sha256:this.sha256,revision:data.revision,index:this.inline?.index ?? i,tone:edit.tone,mode,instruction:edit.instruction.trim(),
      ...(this.inline ? {draft:this.inline.text,neighbours:this.inline.neighbours} : {}),
      variation,...(mode==='rewrite' && draft ? {draft} : {})
    },key).subscribe({
      next:result=>{
        const normalized = (value:string) => value.normalize('NFC').trim().replace(/\s+/g,' ');
        const from = normalized(result.text)===normalized(data.blocks[i].text) ? 'dem gespeicherten Abschnitt'
          : edit.suggestion && normalized(result.text)===normalized(edit.suggestion) ? 'dem bisherigen Vorschlag' : '';
        if (from) {
          edit.feedback = '„'+edit.tone+'“ war identisch mit '+from+'. Klicke erneut für eine andere Variante oder ergänze deinen Wunsch.';
        } else {
          edit.suggestion = result.text;
          edit.suggestionTone = edit.tone;
          edit.typed = false;
        }
        edit.progress = {key,state:from?'unchanged':'succeeded',id:result.analysisId};
        this.pending.set('');
      },
      error:err=>{
        edit.error = this.message(err);
        edit.progress = {key,state:'failed'};
        this.pending.set('');
      }
    });
  }
  discard(edit:Edit) {
    edit.suggestion = undefined;
    edit.ownDraft = undefined;
    edit.suggestionTone = undefined;
    edit.typed = false;
    edit.progress = undefined;
    edit.error = '';
    edit.feedback = '';
  }
  cancel(edit:Edit) {
    this.request?.unsubscribe();
    edit.progress = undefined;
    this.pending.set('');
  }
  save(i:number,text:string|null,undo=false) {
    const data = this.draft();
    const edit = this.edits[i];
    if (!data || !edit || this.pending() || (text!==null && !text.trim())) return;
    if (this.inline && text) {
      if (edit.typed) this.learning.text(this.presentation.learningKey,text);
      this.learning.record('action','apply_block');
      this.accepted.emit(text.trim());
      return;
    }
    this.pending.set('saving');
    this.changed.set('');
    edit.error = '';
    this.request = this.api.saveDocumentBlock(this.runId,{sha256:this.sha256,revision:data.revision,index:i,text}).subscribe({
      next:result=>{
        if (edit.typed && text && !undo) this.learning.text(this.presentation.learningKey,text);
        this.learning.record('action',undo || text===null ? 'undo':'apply_block');
        edit.previous = undo ? undefined : data.blocks[i].text;
        this.discard(edit);
        edit.attempts = {};
        this.update(result);
        this.changed.set('Abschnitt gespeichert. Die übrigen Texte bleiben unverändert.');
        this.pending.set('');
      },
      error:err=>{ edit.error = this.message(err); this.pending.set(''); }
    });
  }
  private message(err:{status:number;error?:{code?:string;error?:string}}) {
    if (err.status===409) return err.error?.error || 'Die Fassung ist nicht mehr aktuell. Bitte neu laden.';
    if (err.status===400) return 'Bitte gib nur den Text eines einzelnen Abschnitts ohne HTML ein.';
    if (err.error?.code==='invalid_block') return 'Die KI hat keinen verwendbaren Abschnitt geliefert. Bitte erneut versuchen.';
    if (err.error?.code==='timed_out') return 'Die Antwort dauerte zu lange. Bitte erneut versuchen.';
    return 'Der Abschnitt konnte nicht bearbeitet werden. Die gespeicherte Fassung bleibt erhalten.';
  }
}
