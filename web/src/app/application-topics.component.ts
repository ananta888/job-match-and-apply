import { ChangeDetectorRef, Component, ElementRef, inject, Input, OnChanges, OnDestroy, output } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import type { Subscription } from 'rxjs';
import { ApiService } from './api.service';
import type { AgentProviderInstallation, ApplicationCase, ApplicationTopic, CandidateClaim, JobPosting } from './models';
import { evidenceOptions, groupTopics, questionFor, type TopicGroup, type TopicPlan } from './application-topics';

@Component({
  selector: 'app-application-topics',
  imports: [FormsModule, NgTemplateOutlet],
  templateUrl: './application-topics.component.html',
  styleUrl: './application-topics.component.scss'
})
export class ApplicationTopicsComponent implements OnChanges, OnDestroy {
  @Input({ required: true }) job!: JobPosting;
  @Input({ required: true }) documentType!: ApplicationCase['documentType'];
  @Input({ required: true }) plan!: TopicPlan;
  @Input() claims: CandidateClaim[] = [];
  @Input() providerId = '';
  @Input() providerName = '';
  @Input() installation?: AgentProviderInstallation;
  readonly setup = output<void>();
  readonly question = questionFor;
  groups: TopicGroup[] = [];
  grouping = false;
  groupError = '';
  private aiRequest?: Subscription;
  private readonly host = inject(ElementRef<HTMLElement>);

  get grouped() { return this.topics.length > 5 || !!this.plan.grouping; }

  get ready() {
    return !!this.providerId && this.installation?.support === 'supported'
      && this.installation.authStatus !== 'unauthenticated';
  }

  answer(group: TopicGroup, panel: HTMLDetailsElement) {
    const topic = group.members.find(item => item.requirement_id === group.question?.id);
    if (!topic) return;
    this.plan.choose(topic, 'add');
    this.view.detectChanges();
    panel.querySelector<HTMLTextAreaElement>('[data-answer="' + topic.requirement_id + '"]')?.focus();
  }

  summary(group: TopicGroup): string {
    let confirmed = 0, partial = 0, changed = 0;
    for (const topic of group.members) {
      const id = topic.requirement_id;
      if (this.plan.answerLabel(id) || (this.plan.choices.has(id) && !this.plan.answers.has(id))) changed++;
      else if (topic.classification === 'direct_match') confirmed++;
      else if (topic.classification !== 'gap') partial++;
    }
    const gaps = group.members.length - confirmed - partial - changed;
    return [confirmed && confirmed + ' belegt', partial && partial + ' teilweise', changed && changed + ' angepasst',
      gaps && gaps + ' ohne Angabe weggelassen'].filter(Boolean).join(' · ');
  }

  suggestion(topic: ApplicationTopic) {
    const id = this.plan.grouping?.links[topic.requirement_id];
    return id && this.plan.personal ? this.claims.find(c => c.id === id && c.allowedOutputs.includes(this.documentType)
      && c.category !== 'profile' && (c.status === 'user_confirmed' || (c.status === 'verified' && c.evidenceRefs.length))) : undefined;
  }

  link(topic: ApplicationTopic, id: string) {
    this.plan.choose(topic, 'link');
    this.plan.answers.set(topic.requirement_id, { requirementId: topic.requirement_id, mode: 'link', claimId: id });
  }

  private get providerKey() {
    return JSON.stringify([this.providerId, this.providerName, this.installation?.runtimeTarget, this.installation?.distribution]);
  }

  get automatic() {
    try { return globalThis.localStorage?.getItem('jobmatch.topicProvider') === this.providerKey; }
    catch { return false; }
  }

  setAutomatic(enabled: boolean) {
    try {
      if (enabled) globalThis.localStorage.setItem('jobmatch.topicProvider', this.providerKey);
      else globalThis.localStorage.removeItem('jobmatch.topicProvider');
    } catch { this.groupError = 'Die automatische Auswahl konnte nicht gespeichert werden.'; return; }
    if (enabled) this.autoGroup();
  }

  private autoGroup() {
    if (this.ready && this.automatic && !this.loading && !this.plan.grouping && this.topics.length > 5 && !this.groupError) {
      this.groupWithAi(false);
    }
  }

  groupWithAi(manual = true) {
    if (!this.ready || !this.installation || this.grouping) return;
    if (manual) this.host.nativeElement.scrollIntoView({ block: 'start' });
    this.grouping = true;
    this.groupError = '';
    const { runtimeTarget, distribution, executable, version } = this.installation;
    const selected = this.providerKey;
    this.aiRequest = this.api.groupTopics(this.job, this.documentType, {
      providerId: this.providerId, runtimeTarget, wslDistribution: distribution,
      ...(version && executable ? { installation: { version, executable } } : {})
    }).subscribe({
      next: result => {
        if (selected !== this.providerKey) { this.grouping = false; this.view.markForCheck(); return; }
        this.plan.grouping = result;
        this.groups = groupTopics(this.topics, result);
        this.grouping = false;
        this.view.markForCheck();
      },
      error: () => {
        this.grouping = false;
        this.groupError = 'KI-Abgleich nicht verfügbar. Deine bisherige Auswahl bleibt erhalten.';
        this.view.markForCheck();
      }
    });
  }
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
    else if (changes['providerId'] || changes['installation'] || changes['providerName']) this.autoGroup();
  }
  ngOnDestroy(): void { this.request?.unsubscribe(); this.aiRequest?.unsubscribe(); }

  load(refresh = false): void {
    this.request?.unsubscribe();
    this.aiRequest?.unsubscribe();
    this.groupError = '';
    this.grouping = false;
    if (refresh) this.plan.grouping = undefined;
    this.loading = true;
    this.failed = false;
    this.topics = [];
    this.request = this.api.analyze({ job: this.job }, this.documentType).subscribe({
      next: analysis => {
        this.topics = analysis.matchMatrix.matches ?? [];
        this.groups = groupTopics(this.topics, this.plan.grouping);
        for (const [id, choice] of this.plan.choices) {
          const topic = this.topics.find(item => item.requirement_id === id);
          if (this.plan.answers.has(id)) continue;
          if (!topic || (choice !== 'omit' && (choice === 'question') !== (topic.classification === 'gap'))) {
            this.plan.choices.delete(id);
          }
        }
        this.loading = false;
        this.autoGroup();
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
