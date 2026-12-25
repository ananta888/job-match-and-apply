import { Component, inject, Input, OnDestroy, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import type { SafeResourceUrl } from '@angular/platform-browser';
import { Subscription } from 'rxjs';
import { ApiService } from './api.service';
import { LetterCompareComponent } from './letter-compare.component';
import type { AnswerTone, DocumentRevisionRequest, DocumentVariantReference } from './models';

export interface DocumentVersion {
  id: string;
  sha256: string;
  createdAt: string;
  provider: string;
  url: SafeResourceUrl;
  canEditLetter?: boolean;
}

@Component({
  selector: 'app-document-versions',
  imports: [DatePipe, FormsModule, LetterCompareComponent],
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
  layout=false;
  readonly revise = output<DocumentRevisionRequest>();
  readonly editLetter = output<string>();
  readonly opened = signal(false);
  readonly prompts = signal<Record<string, string>>({});
  private readonly api = inject(ApiService);
  private requests = new Subscription();
  readonly slots = ['A','B'] as const;
  selected = { A:'', B:'' };
  include = { A:true, B:true };
  instruction = '';
  private mostRecent?: string;

  open(dialog: HTMLDialogElement) {
    if (this.mostRecent !== this.versions[0]?.id) {
      this.mostRecent = this.versions[0]?.id;
      this.selected = { A:'', B:'' };
      this.include = { A:true, B:true };
      this.instruction = '';
    }
    for (const slot of this.slots) {
      if (!this.version(slot)) {
        const other = this.selected[slot === 'A' ? 'B' : 'A'];
        this.selected[slot] = this.versions.find(v => v.id !== other)?.id ?? '';
      }
      this.readPrompt(this.selected[slot]);
    }
    this.layout=false;
    this.opened.set(true);
    dialog.showModal();
  }

  version(slot: 'A'|'B') { return this.versions.find(v => v.id === this.selected[slot]); }

  private readPrompt(id: string) {
    const version = this.versions.find(v => v.id === id);
    if (!version || this.prompts()[id]) return;
    this.requests.add(this.api.documentPrompt(id, version.sha256).subscribe({
      next: result => {
        const from = (result.sources ?? []).map(source => {
          const index = this.versions.findIndex(v => v.id === source.id);
          return source.slot + ' · ' + (index < 0 ? 'ältere Fassung' : 'Version ' + (this.versions.length - index));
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
    this.readPrompt(id);
  }

  get sources() {
    const variants: DocumentVariantReference[] = [];
    for (const slot of this.slots) {
      const current = this.version(slot);
      if (current && this.include[slot]) variants.push({slot, id:current.id, sha256:current.sha256});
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
