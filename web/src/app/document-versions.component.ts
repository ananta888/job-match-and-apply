import { Component, inject, Input, OnDestroy, output, signal, ViewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import type { SafeResourceUrl } from '@angular/platform-browser';
import { Subscription } from 'rxjs';
import { ApiService } from './api.service';
import { DocumentCompareComponent } from './document-compare.component';
import type { AnswerTone, DocumentPresentation, DocumentRevisionRequest, DocumentVariantReference } from './models';

export interface DocumentVersion {
  id: string;
  sha256: string;
  createdAt: string;
  provider: string;
  url: SafeResourceUrl;
  editing?: DocumentPresentation;
}

@Component({
  selector: 'app-document-versions',
  imports: [DatePipe, FormsModule, DocumentCompareComponent],
  templateUrl: './document-versions.component.html',
  styleUrl: './document-versions.component.scss'
})
export class DocumentVersionsComponent implements OnDestroy {
  @Input({required:true}) versions: DocumentVersion[] = [];
  @Input({required:true}) documentName = '';
  @Input({required:true}) job = '';
  @Input({required:true}) provider = '';
  @Input() blocked = '';
  @Input() busy = false;
  @Input() tone:AnswerTone='Sachlich';
  readonly diagnostics=output<void>();
  @ViewChild('compare') compare?:DocumentCompareComponent;
  layout=false;
  readonly revise = output<DocumentRevisionRequest>();
  readonly editDocument = output<string>();
  readonly opened = signal(false);
  readonly prompts = signal<Record<string, string>>({});
  private readonly api = inject(ApiService);
  private requests = new Subscription();
  readonly slots = ['A','B'] as const;
  selected = { A:'', B:'' };
  private choice?:{A:boolean;B:boolean;Mitte:boolean};
  get middle() {
    const current=this.compare?.middle();
    return current && current.id===this.selected.A && current.peer===this.selected.B ? current : undefined;
  }
  get include() {
    const useMiddle=!!this.middle?.url;
    return this.choice ?? {A:!useMiddle,B:!useMiddle,Mitte:useMiddle};
  }
  choose(slot:'A'|'B'|'Mitte',checked:boolean) {
    this.choice={...this.include,[slot]:checked};
  }
  saveMiddle() {
    this.choice=undefined;
    this.compare?.save();
  }
  instruction = '';
  private mostRecent?: string;

  open(dialog: HTMLDialogElement) {
    if (this.mostRecent !== this.versions[0]?.id) {
      this.mostRecent = this.versions[0]?.id;
      this.selected = { A:'', B:'' };
      this.choice=undefined;
      this.instruction = '';
    }
    for (const slot of this.slots) {
      if (!this.version(slot)) {
        const other = this.selected[slot === 'A' ? 'B' : 'A'];
        this.selected[slot] = this.versions.find(v => v.id !== other)?.id ?? '';
      }
      this.readPrompt(this.selected[slot]);
    }
    if (this.version('A')?.editing && this.version('B')?.editing) this.choice=undefined;
    this.layout=false;
    this.opened.set(true);
    dialog.showModal();
  }

  pdfUrl(source:DocumentVersion) {
    return this.api.documentPdfUrl(source.id,source.sha256);
  }

  version(slot: 'A'|'B') { return this.versions.find(v => v.id === this.selected[slot]); }

  private readPrompt(id: string) {
    const version = this.versions.find(v => v.id === id);
    if (!version || this.prompts()[id]) return;
    this.requests.add(this.api.documentPrompt(id, version.sha256).subscribe({
      next: result => {
        const from = (result.sources ?? []).map(source => {
          const label=(id:string)=>{
            const index=this.versions.findIndex(v=>v.id===id);
            return index<0 ? 'ältere Fassung' : 'Version '+(this.versions.length-index);
          };
          return source.slot==='Mitte' && source.peer
            ? 'Mitte aus '+label(source.id)+' und '+label(source.peer)+' · Stand '+source.revision
            : source.slot+' · '+label(source.id);
        });
        this.prompts.update(all => ({...all, [id]: (from.length ? 'Vorlagen: ' + from.join(', ') + '\n\n' : '') + result.prompt}));
      },
      error: () => this.prompts.update(all => ({...all, [id]: 'Der ursprüngliche Auftrag ist nicht mehr verfügbar.'}))
    }));
  }

  select(slot: 'A'|'B', id: string) {
    const other = slot === 'A' ? 'B' : 'A';
    if (this.selected[other] === id) this.selected[other] = this.selected[slot];
    this.selected[slot] = id;
    if (this.choice?.Mitte || (this.version('A')?.editing && this.version('B')?.editing)) this.choice=undefined;
    this.readPrompt(id);
  }

  get sources() {
    const variants: DocumentVariantReference[] = [];
    for (const slot of this.slots) {
      const current = this.version(slot);
      if (current && this.include[slot]) variants.push({slot, id:current.id, sha256:current.sha256});
    }
    const middle=this.middle;
    const left=this.version('A'),right=this.version('B');
    if (this.include.Mitte && middle?.url && left && right) {
      variants.splice(this.include.A ? 1 : 0,0,{slot:'Mitte',id:left.id,sha256:left.sha256,
        peer:right.id,peerHash:right.sha256,revision:middle.revision});
    }
    return variants;
  }

  start(dialog: HTMLDialogElement) {
    if (!this.sources.length || !this.instruction.trim() || this.busy || this.blocked) return;
    this.revise.emit({ variants: this.sources, instruction: this.instruction.trim() });
    dialog.close();
  }

  close() {
    this.opened.set(false);
    this.requests.unsubscribe();
    this.requests = new Subscription();
    this.prompts.set({});
  }
  ngOnDestroy() { this.requests.unsubscribe(); }
}
