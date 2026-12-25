import { ProfileLearning } from './profile-learning';
import { ChangeDetectorRef, Component, inject, Input, OnDestroy, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { Subscription } from 'rxjs';
import { AgentProgressComponent } from './agent-progress.component';
import { ApiService } from './api.service';
import { answerTones, type AgentOrchestrationRecord, type AnswerTone } from './models';

@Component({
  selector:'app-finalizer-answers',
  imports:[FormsModule,AgentProgressComponent],
  templateUrl:'./finalizer-answers.component.html',
  styleUrl:'./finalizer-answers.component.scss'
})
export class FinalizerAnswersComponent implements OnDestroy {
  @Input({required:true}) round!: NonNullable<AgentOrchestrationRecord['finalizerQuestions']>;
  @Input({required:true}) orchestrationId!: string;
  @Input({required:true}) answers!: Record<string,string>;
  @Input({required:true}) provider!: string;
  @Input() tone: AnswerTone = 'Sachlich';
  @Input() busy = false;
  @Input() identityId?:string;
  private readonly profile = inject(ProfileLearning);
  get learning() { return this.identityId === this.profile.identity()?.id ? this.profile : undefined; }
  readonly edit = output<{id:string; text:string}>();
  readonly send = output<void>();
  readonly diagnostics = output<void>();
  readonly tones = answerTones;
  readonly styles: Record<string,AnswerTone | undefined> = {};
  readonly previous: Record<string,{text:string; tone?:AnswerTone} | undefined> = {};
  progress?: {key:string; tone:AnswerTone; state:'running'|'failed'|'succeeded'; error?:string};
  private request?: Subscription;
  private readonly api = inject(ApiService);
  private readonly view = inject(ChangeDetectorRef);

  get pending() { return this.progress?.state === 'running'; }
  get empty() { return this.round.questions.filter(q => !this.answers[q.id]?.trim()); }
  style(id:string) {
    return Object.hasOwn(this.styles,id) ? this.styles[id]
      : this.round.questions.find(q => q.id === id)?.suggestion ? this.round.tone : undefined;
  }

  update(id:string, text:string, tone?:AnswerTone) {
    this.styles[id] = tone;
    this.edit.emit({id,text});
  }

  undo(id:string) {
    this.learning?.record('action','undo');
    const old = this.previous[id];
    if (old) this.update(id,old.text,old.tone);
    delete this.previous[id];
  }

  propose(tone:AnswerTone, id?:string) {
    if (this.busy || this.pending) return;
    const items = (id ? [id] : this.empty.map(q => q.id)).map(id => ({id,draft:this.answers[id] ?? ''}));
    if (!items.length) return;
    if (id) this.learning?.record('tone',tone);
    const key = crypto.randomUUID();
    this.progress = {key,tone,state:'running'};
    this.request = this.api.draftFinalizerAnswers(this.orchestrationId,this.round.runId,tone,items,key).subscribe({
      next: result => {
        for (const item of items) {
          const answer = result.answers.find(a => a.id === item.id)?.answer;
          if (!answer || (this.answers[item.id] ?? '') !== item.draft) continue;
          this.previous[item.id] = {text:item.draft,tone:this.style(item.id)};
          this.update(item.id,answer,tone);
        }
        this.progress = {key,tone,state:'succeeded'};
        this.view.markForCheck();
      },
      error: error => {
        const message = error.status === 409 ? 'Prüfe, ob der Anbieter dieses Laufs noch eingerichtet ist.'
          : 'Kein Vorschlag verfügbar. Deine Antworten bleiben erhalten.';
        this.progress = {key,tone,state:'failed',error:message};
        this.view.markForCheck();
      }
    });
  }

  ngOnDestroy() { this.request?.unsubscribe(); }
}
