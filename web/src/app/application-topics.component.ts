import { ChangeDetectorRef, Component, inject, Input, OnChanges, OnDestroy, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { Subscription } from 'rxjs';
import { ApiService } from './api.service';
import type { ApplicationCase, ApplicationTopic, CandidateClaim, JobPosting } from './models';
import { evidenceOptions, questionFor, type TopicPlan } from './application-topics';

@Component({
  selector: 'app-application-topics',
  imports: [FormsModule],
  templateUrl: './application-topics.component.html',
  styleUrl: './application-topics.component.scss'
})
export class ApplicationTopicsComponent implements OnChanges, OnDestroy {
  @Input({ required: true }) job!: JobPosting;
  @Input({ required: true }) documentType!: ApplicationCase['documentType'];
  @Input({ required: true }) plan!: TopicPlan;
  @Input() claims: CandidateClaim[] = [];
  readonly question = questionFor;
  filters: Record<string, string> = {};
  options(topic: ApplicationTopic) {
    return evidenceOptions(this.claims, this.documentType, topic, this.filters[topic.requirement_id] ?? '', this.plan.personal);
  }
  readonly openProfile = output<void>();
  private readonly api = inject(ApiService);
  private readonly view = inject(ChangeDetectorRef);
  private request?: Subscription;
  topics: ApplicationTopic[] = [];
  loading = false;
  failed = false;

  ngOnChanges(changes: Record<string, unknown>): void {
    if (changes['plan'] || changes['job'] || changes['documentType']) { this.filters = {}; this.load(); }
  }
  ngOnDestroy(): void { this.request?.unsubscribe(); }

  load(): void {
    this.request?.unsubscribe();
    this.loading = true;
    this.failed = false;
    this.topics = [];
    this.request = this.api.analyze({ job: this.job }, this.documentType).subscribe({
      next: analysis => {
        this.topics = analysis.matchMatrix.matches ?? [];
        for (const [id, choice] of this.plan.choices) {
          const topic = this.topics.find(item => item.requirement_id === id);
          if (this.plan.answers.has(id)) continue;
          if (!topic || (choice !== 'omit' && (choice === 'question') !== (topic.classification === 'gap'))) {
            this.plan.choices.delete(id);
          }
        }
        this.loading = false;
        this.view.markForCheck();
      },
      error: () => {
        this.loading = false;
        this.failed = true;

        this.view.markForCheck();
      }
    });
  }
}
