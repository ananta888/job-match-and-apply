import { Component, inject, Input, OnChanges, OnDestroy, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import type { Subscription } from 'rxjs';
import { AgentProgressComponent } from './agent-progress.component';
import { ApiService } from './api.service';
import { answerTones, type AnswerTone, type LetterDraft } from './models';
import { ProfileLearning } from './profile-learning';

interface Edit {
  instruction:string;
  tone:AnswerTone;
  suggestion?:string;
  typed?:boolean;
  previous?:string;
  error?:string;
  progress?:{key:string;state:string;id?:string};
}

@Component({
  selector:'app-letter-editor',
  imports:[FormsModule,AgentProgressComponent],
  templateUrl:'./letter-editor.component.html',
  styleUrl:'./letter-editor.component.scss'
})
export class LetterEditorComponent implements OnChanges,OnDestroy {
  @Input({required:true}) runId = '';
  @Input({required:true}) sha256 = '';
  @Input({required:true}) original!:SafeResourceUrl;
  @Input() provider = '';
  @Input() tone:AnswerTone = 'Sachlich';
  readonly diagnostics = output<void>();
  readonly learning = inject(ProfileLearning);
  private api = inject(ApiService);
  private sanitizer = inject(DomSanitizer);
  private request?:Subscription;
  readonly tones = answerTones;
  readonly draft = signal<LetterDraft|undefined>(undefined);
  readonly error = signal('');
  readonly pending = signal<'saving'|'generating'|''>('');
  readonly changed = signal('');
  edits:Edit[] = [];
  active = -1;
  mode:'edit'|'layout'|'original' = 'edit';
  layout?:SafeResourceUrl;
  download = '';

  ngOnChanges(changes:Record<string,unknown>) {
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
    this.request = this.api.letter(this.runId,this.sha256).subscribe({
      next:data=>{
        this.edits = data.blocks.map(()=>({instruction:'',tone:this.tone}));
        this.update(data);
      },
      error:()=>this.error.set('Die Abschnittsbearbeitung ist nicht verfügbar. Das Original bleibt erhalten.')
    });
  }
  private update(data:LetterDraft) {
    const url = this.api.letterUrl(this.runId,this.sha256,data.revision);
    this.layout = this.sanitizer.bypassSecurityTrustResourceUrl(url);
    this.download = url+'&download=1';
    this.draft.set(data);
  }
  label(tag:string,i:number) {
    return (tag==='h1' ? 'Betreff' : tag.startsWith('h') ? 'Überschrift' : tag==='li' ? 'Listenpunkt' : 'Absatz')+' '+(i+1);
  }
  select(i:number) {
    if (this.pending()) return;
    this.changed.set('');
    this.active = this.active===i ? -1 : i;
  }
  generate(i:number,mode:'regenerate'|'rewrite',tone?:AnswerTone) {
    const data = this.draft();
    const edit = this.edits[i];
    if (!data || !edit || this.pending()) return;
    if (tone) { edit.tone = tone; this.learning.record('tone',tone); }
    const key = crypto.randomUUID();
    edit.progress = {key,state:'running'};
    edit.error = '';
    this.changed.set('');
    this.pending.set('generating');
    this.learning.record('action',mode==='rewrite'?'rewrite_block':'new_block');
    this.request = this.api.rewriteLetter(this.runId,{
      sha256:this.sha256,revision:data.revision,index:i,tone:edit.tone,mode,instruction:edit.instruction.trim(),
      ...(mode==='rewrite' && edit.suggestion?.trim() ? {draft:edit.suggestion.trim()} : {})
    },key).subscribe({
      next:result=>{
        edit.suggestion = result.text;
        edit.typed = false;
        edit.progress = {key,state:'succeeded',id:result.analysisId};
        this.pending.set('');
      },
      error:err=>{
        edit.error = this.message(err);
        edit.progress = {key,state:'failed'};
        this.pending.set('');
      }
    });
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
    this.pending.set('saving');
    this.changed.set('');
    edit.error = '';
    this.request = this.api.saveLetter(this.runId,{sha256:this.sha256,revision:data.revision,index:i,text}).subscribe({
      next:result=>{
        if (edit.typed && text && !undo) this.learning.text('letter_block',text);
        this.learning.record('action',undo || text===null ? 'undo':'apply_block');
        edit.previous = undo ? undefined : data.blocks[i].text;
        edit.suggestion = undefined;
        edit.typed = false;
        edit.progress = undefined;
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
