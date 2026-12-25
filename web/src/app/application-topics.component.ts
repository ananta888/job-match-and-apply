import { ProfileLearning } from './profile-learning';
import { AgentProgressComponent } from './agent-progress.component';
import { ChangeDetectorRef, Component, ElementRef, inject, Input, OnChanges, OnDestroy, output } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import type { Subscription } from 'rxjs';
import { ApiService } from './api.service';
import { answerTones, type AnswerTone } from './models';
import type { AgentProviderInstallation, ApplicationCase, ApplicationTopic, CandidateClaim, JobPosting } from './models';
import { evidenceOptions, groupTopics, openQuestions, questionFor, type TopicGroup, type TopicPlan } from './application-topics';

function topicFailure(code: unknown, status: number): string {
  switch (code) {
    case 'openrouter_output_truncated': return 'Die KI hat ihr Antwortlimit erreicht. Die unvollständige Antwort wurde verworfen.';
    case 'no_requirements': return 'Im Anzeigentext wurden keine Anforderungen erkannt. Prüfe, ob die Stellenbeschreibung vollständig ist.';
    case 'empty_groups': return 'Die KI hat keine Themen ausgewählt.';
    case 'unmatched_topics': return 'Die Themen der KI passen zu keiner der erkannten Anforderungen.';
    case 'invalid_response': return 'Die KI-Antwort hatte nicht das erwartete Format.';
    case 'provider_auth_failed': return 'Die Anmeldung ist fehlgeschlagen. Prüfe den API-Key des gewählten Anbieters.';
    case 'provider_reported_error': return 'Der Agent ist gestartet, meldet aber einen Fehler beim Modellaufruf.';
    case 'model_unavailable': return 'Die Modellkennung oder die API-Adresse ist ungültig.';
    case 'insufficient_credit': return 'Das Guthaben beim Anbieter reicht für den Modellaufruf nicht aus.';
    case 'rate_limit': return 'Der Anbieter begrenzt gerade die Anfragen. Versuche es in einigen Minuten erneut.';
    case 'timed_out': return 'Die KI hat zu lange gebraucht. Versuche es erneut oder wähle ein schnelleres Modell.';
    case 'provider_unavailable': return 'Die Anfrage ist beim Anbieter fehlgeschlagen. Prüfe Modell, Guthaben und Verbindung.';
    case 'emergency_stop': return 'Der Not-Aus ist aktiv. Du kannst weiterhin lokal arbeiten.';
    case 'budget_exceeded': return 'Das eingestellte KI-Budget ist aufgebraucht.';
  }
  if (status === 409) return 'Prüfe die Anbieterfreigabe und das gewählte Modell unter „KI einrichten“.';
  if (!status) return 'Die Verbindung zum lokalen Server wurde unterbrochen.';
  return 'Der Abgleich ist fehlgeschlagen. Bitte versuche es erneut.';
}

@Component({
  selector: 'app-application-topics',
  imports: [FormsModule, NgTemplateOutlet, AgentProgressComponent],
  templateUrl: './application-topics.component.html',
  styleUrl: './application-topics.component.scss'
})
export class ApplicationTopicsComponent implements OnChanges, OnDestroy {
  @Input({ required: true }) job!: JobPosting;
  @Input({ required: true }) documentType!: ApplicationCase['documentType'];
  @Input({ required: true }) plan!: TopicPlan;
  @Input() claims: CandidateClaim[] = [];
  @Input() providerId = '';
  @Input() identityId?:string;
  private readonly profile = inject(ProfileLearning);
  get learning() { return !this.identityId || this.identityId === this.profile.identity()?.id ? this.profile : undefined; }
  @Input() autoStart = true;
  @Input() tone: AnswerTone = 'Sachlich';
  readonly tones = answerTones;
  rewrite?: { id: string; tone: AnswerTone; key: string; error?: string; done?: boolean };
  private rewriteRequest?: Subscription;

  private cancelRewrite() {
    this.rewriteRequest?.unsubscribe();
    this.rewrite = undefined;
  }

  acceptAll() {
    if (this.grouping || this.rewriting) return;
    this.learning?.record('topic','all');
    this.plan.acceptAllDrafts(this.groups);
    if (this.rewrite && !this.plan.drafts.has(this.rewrite.id)) this.cancelRewrite();
  }

  questionText(topic: ApplicationTopic) {
    return this.plan.grouping?.questions?.find(item => item.id === topic.requirement_id)?.text
      ?? questionFor(topic,topic.classification === 'partial_match');
  }

  rewriteAnswer(topic: ApplicationTopic, tone: AnswerTone) {
    if (!this.ready || !this.installation || this.grouping || this.rewriting) return;
    const id = topic.requirement_id;
    const answer = this.plan.answers.get(id);
    this.learning?.record('tone',tone);
    const prior = this.plan.drafts.get(id);
    const draft = prior?.text ?? (answer && answer.mode !== 'link' ? answer.statement : '');
    const {runtimeTarget,distribution,version,executable} = this.installation;
    const key = crypto.randomUUID();
    this.rewrite = {id,tone,key};
    this.rewriteRequest = this.api.rewriteTopic(this.job, this.documentType, {
      providerId:this.providerId, runtimeTarget, wslDistribution:distribution,
      ...(version && executable ? {installation:{version,executable}} : {})
    }, { id, tone, draft, question:this.questionText(topic).slice(0,300) }, key).subscribe({
      next: result => {
        this.rewrite = {id,tone,key,done:true};
        this.plan.drafts.set(id,{text:result.answer,previous:prior && {text:prior.text,tone:prior.tone},tone,edited:true});
        this.view.markForCheck();
      },
      error: error => {
        const message = error.error?.code === 'invalid_response' ? 'Keine verwendbare Antwort erhalten.'
          : topicFailure(error.error?.code, error.status);
        this.rewrite = {id,tone,key,error:message};
        this.view.markForCheck();
      }
    });
  }

  get rewriting() { return !!this.rewrite && !this.rewrite.done && !this.rewrite.error; }

  undoRewrite(id: string) {
    const previous = this.plan.drafts.get(id)?.previous;
    if (previous) this.plan.drafts.set(id,{...previous,edited:true});
    this.cancelRewrite();
  }

  accept(topic: ApplicationTopic) {
    this.learning?.record('topic','accept');
    this.plan.acceptDraft(topic);
    if (this.rewrite?.id === topic.requirement_id) this.cancelRewrite();
  }
  @Input() providerName = '';
  @Input() installation?: AgentProviderInstallation;
  readonly setup = output<void>();
  readonly diagnostics = output<void>();
  readonly inspect = output<string>();
  readonly question = questionFor;
  groups: TopicGroup[] = [];
  grouping = false;
  traceKey?: string;
  groupError = '';
  private aiRequest?: Subscription;
  private startTimer?: ReturnType<typeof setTimeout>;
  private activePlan?: TopicPlan;
  private stopMatching() {
    this.cancelRewrite();
    clearTimeout(this.startTimer);
    this.aiRequest?.unsubscribe();
    if (this.activePlan) this.activePlan.matching = false;
    this.activePlan = undefined;
    this.grouping = false;
  }
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);

  get grouped() { return this.topics.length > 5 || !!this.plan.grouping; }

  get ready() {
    return !!this.providerId && this.installation?.support === 'supported'
      && this.installation.authStatus !== 'unauthenticated';
  }

  get shownCount() { return this.plan.grouping ? this.groups.reduce((n,g) => n + g.members.length, 0) : this.topics.length; }
  showAll = false;
  get questions() { return openQuestions(this.topics, this.plan); }

  answer(topic: ApplicationTopic) {
    this.learning?.record('topic','add');
    this.plan.choose(topic, 'add');
    this.view.detectChanges();
    const field = this.host.nativeElement.querySelector<HTMLTextAreaElement>('[data-answer="' + topic.requirement_id + '"]');
    const panel = field?.closest('details');
    if (panel) panel.open = true;
    field?.focus();
  }

  summary(group: TopicGroup): string {
    let confirmed = 0, partial = 0, linked = 0, changed = 0;
    for (const topic of group.members) {
      const id = topic.requirement_id;
      if (this.plan.answerLabel(id) || (this.plan.choices.has(id) && !this.plan.answers.has(id))) changed++;
      else if (this.suggestion(topic)) linked++;
      else if (topic.classification === 'direct_match') confirmed++;
      else if (topic.classification !== 'gap') partial++;
    }
    const gaps = group.members.length - confirmed - partial - changed - linked;
    return [confirmed && confirmed + ' belegt', partial && partial + ' teilweise', linked && linked + ' per KI zugeordnet', changed && changed + ' angepasst',
      gaps && gaps + ' ohne Angabe weggelassen'].filter(Boolean).join(' · ');
  }

  suggestion(topic: ApplicationTopic) {
    const id = this.plan.automaticLinks.get(topic.requirement_id);
    return id ? this.claims.find(c => c.id === id && c.allowedOutputs.includes(this.documentType)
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
    try {
      const choice = globalThis.localStorage?.getItem('jobmatch.topicProvider');
      return choice == null || choice === this.providerKey;
    }
    catch { return false; }
  }

  setAutomatic(enabled: boolean) {
    try {
      if (enabled) globalThis.localStorage.setItem('jobmatch.topicProvider', this.providerKey);
      else globalThis.localStorage.setItem('jobmatch.topicProvider', 'off');
    } catch { this.groupError = 'Die automatische Auswahl konnte nicht gespeichert werden.'; return; }
    if (enabled) this.autoGroup();
  }

  private autoGroup() {
    if (this.autoStart && this.ready && this.automatic && !this.loading && !this.grouping && !this.plan.grouping && !this.groupError) {
      clearTimeout(this.startTimer);
      this.activePlan = this.plan;
      this.plan.matching = true;
      this.startTimer = setTimeout(() => {
        if (this.ready && this.automatic && this.autoStart) this.groupWithAi(false);
        else this.stopMatching();
        this.view.markForCheck();
      }, 350);
    }
  }

  groupWithAi(manual = true) {
    if (!this.ready || !this.installation || this.grouping || this.rewriting) return;
    if (manual) this.learning?.record('action','match');
    this.cancelRewrite();
    const tone = this.tone;
    clearTimeout(this.startTimer);
    this.activePlan = this.plan;
    this.plan.matching = true;
    if (manual) this.host.nativeElement.scrollIntoView({ block: 'start' });
    this.grouping = true;
    this.traceKey = crypto.randomUUID();
    this.groupError = '';
    const { runtimeTarget, distribution, executable, version } = this.installation;
    const selected = this.providerKey;
    this.aiRequest = this.api.groupTopics(this.job, this.documentType, {
      providerId: this.providerId, runtimeTarget, wslDistribution: distribution,
      ...(version && executable ? { installation: { version, executable } } : {})
    }, { ...this.plan.context(), tone }, this.traceKey).subscribe({
      next: result => {
        this.plan.matching = false;
        if (selected !== this.providerKey) { this.grouping = false; this.view.markForCheck(); return; }
        this.showAll = false;
        const { matches, analysisId, ...grouping } = result;
        this.plan.grouping = grouping;
        this.plan.setDrafts(grouping.drafts ?? {},tone);
        this.plan.analysisId = analysisId;
        this.topics = matches;
        this.plan.matchedTopics = matches;
        this.plan.automaticLinks.clear();
        for (const topic of this.topics) {
          const id = result.links[topic.requirement_id];
          if (!id || topic.classification === 'direct_match') continue;
          this.plan.automaticLinks.set(topic.requirement_id, id);
          if (!this.suggestion(topic)) this.plan.automaticLinks.delete(topic.requirement_id);
        }
        this.groups = groupTopics(this.topics, grouping);
        const shown = new Set(this.groups.flatMap(group => group.members.map(topic => topic.requirement_id)));
        const edited = this.topics.filter(topic => this.plan.choices.has(topic.requirement_id) && !shown.has(topic.requirement_id));
        if (edited.length) this.groups.push({title:'Deine Ergänzungen',members:edited});
        this.grouping = false;
        this.view.markForCheck();
      },
      error: error => {
        this.plan.matching = false;
        this.grouping = false;
        const fallback = error.error?.matches;
        this.groupError = topicFailure(error.error?.code, error.status);
        if (!this.plan.grouping && !this.topics.length && Array.isArray(fallback) && fallback.length) {
          this.topics = fallback;
          this.groups = groupTopics(this.topics);
          this.groupError += ' Du kannst mit der lokalen Auswertung weiterarbeiten oder den Abgleich wiederholen.';
        } else if (this.topics.length) {
          this.groupError += ' Deine bisherige Auswahl bleibt erhalten.';
        }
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
    if (changes['plan'] || changes['documentType']) { this.filters = {}; this.load(); }
    else if (changes['providerId'] || changes['installation'] || changes['providerName'] || changes['autoStart']) this.autoGroup();
  }
  ngOnDestroy(): void { this.request?.unsubscribe(); this.stopMatching(); }

  load(refresh = false): void {
    this.request?.unsubscribe();
    this.stopMatching();
    this.groupError = '';
    this.traceKey = undefined;
    this.grouping = false;
    this.showAll = false;
    if (refresh) {
      this.plan.grouping = undefined;
      this.plan.analysisId = undefined;
      this.plan.matchedTopics = undefined;
      this.plan.drafts.clear();
      this.plan.draftTone = undefined;
      this.plan.automaticLinks.clear();
    }
    this.loading = false;
    this.failed = false;
    this.topics = [];
    this.groups = [];
    if (!refresh && this.plan.grouping && this.plan.matchedTopics) {
      this.topics = this.plan.matchedTopics;
      this.groups = groupTopics(this.topics, this.plan.grouping);
      return;
    }
    if (!refresh && this.automatic && this.autoStart) {
      this.autoGroup();
      return;
    }
    this.loading = true;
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
        if (!refresh) this.autoGroup();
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
