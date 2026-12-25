import type { AnswerTone, ApplicationTopic, ApplicationTopicGroups, CandidateClaim, TopicAnswer, TopicContext } from './models';

export function questionFor(topic: ApplicationTopic, partial: boolean): string {
  const subject = [topic.competency, topic.qualification].join(' ');
  if (/jahr|monat|dauer|years?|months?/i.test(subject)) return 'Wie lange und in welchem Zusammenhang hast du das gemacht?';
  if (/abschluss|ausbildung|studium|zertifikat|lizenz|führerschein|diplom|anerkennung|certificate|degree/i.test(subject))
    return 'Welchen Abschluss oder Nachweis hast du genau?';
  if (/sprache|kenntnisse in wort|[abc][12]\b|fließend|verhandlungssicher/i.test(subject))
    return 'Welche Sprache nutzt du und wie sicher bist du darin?';
  return partial ? 'Welchen Teil hast du selbst gemacht?' : 'Was kannst du und wo hast du es angewendet?';
}

export function evidenceOptions(claims: CandidateClaim[], documentType: string, topic: ApplicationTopic, search: string, personal = true) {
  const words = (value: string) => value.toLocaleLowerCase('de').match(/[\p{L}\p{N}+#]+/gu) ?? [];
  const terms = words(personal ? topic.competency : '').filter(term => !['oder', 'und', 'mit', 'von', 'der', 'die', 'das', 'für'].includes(term));
  const filter = words(search);
  return claims.filter(c => c.category !== 'profile' && c.allowedOutputs.includes(documentType)
    && (c.status === 'user_confirmed' || (c.status === 'verified' && c.evidenceRefs.length > 0)))
    .map(claim => ({ claim, tokens: words(claim.statement) }))
    .filter(({ tokens }) => filter.every(word => tokens.some(token => token.includes(word))))
    .map(({ claim, tokens }) => ({ claim, score: terms.filter(term => tokens.some(token =>
      token === term || (term.length >= 5 && token.startsWith(term.slice(0, 5))))).length }))
    .sort((a, b) => b.score - a.score);
}

export interface TopicGroup {
  title: string;
  members: ApplicationTopic[];
}

function localCategory(topic: ApplicationTopic) {
  const subject = topic.competency;
  if (topic.priority === 'optional') return 'Zusätzliche Wünsche';
  if (/sprache|[a-zäöüß]+ischkenntnisse|deutschkenntnisse|englisch|kommunik|austausch|team|arbeitsweise|zusammenarbeit|\b[abc][12]\b/i.test(subject))
    return 'Sprachen & Zusammenarbeit';
  if (/abschluss|ausbildung|studium|qualifikation|studiert|zertifik|führerschein|lizenz|schule|diplom|degree|certificate/i.test(subject))
    return 'Ausbildung & Nachweise';
  if (/berufserfahrung|erfahrung|praxis|verantwort|tätigkeit|betrieb|entwickelt|experience|durchführ|betreu|leitung|\bjahre/i.test(subject + ' ' + (topic.qualification ?? '')))
    return 'Berufspraxis & Aufgaben';
  return 'Fachkenntnisse & Methoden';
}

export function groupTopics(topics: ApplicationTopic[], suggestions?: ApplicationTopicGroups): TopicGroup[] {
  const remaining = new Map(topics.map(topic => [topic.requirement_id, topic]));
  const groups: TopicGroup[] = [];
  if (suggestions) {
    for (const group of suggestions.groups) {
      const members: ApplicationTopic[] = [];
      for (const id of group.ids) {
        const topic = remaining.get(id);
        if (!topic) continue;
        members.push(topic);
        remaining.delete(id);
      }
      if (members.length) groups.push({ title: group.title, members });
    }

    return groups;
  }
  const categories = new Map<string, ApplicationTopic[]>();
  for (const topic of topics) {
    const key = localCategory(topic);
    const list = categories.get(key) ?? [];
    list.push(topic);
    categories.set(key, list);
  }
  if (categories.size === 1 && topics.length > 5) {
    const required = topics.filter(topic => topic.priority === 'must_have');
    const supported = topics.filter(topic => topic.classification === 'direct_match');
    if (required.length && required.length < topics.length) {
      categories.clear();
      categories.set('Pflichtanforderungen', required);
      categories.set('Weitere Anforderungen', topics.filter(topic => topic.priority !== 'must_have'));
    } else if (supported.length && supported.length < topics.length) {
      categories.clear();
      categories.set('Offene Punkte', topics.filter(topic => topic.classification !== 'direct_match'));
      categories.set('Im Profil belegt', supported);
    }
  }
  for (const [title, members] of categories) groups.push({ title, members });
  return groups;
}

export function openQuestions(topics: ApplicationTopic[], plan: TopicPlan) {
  const byId = new Map(topics.map(topic => [topic.requirement_id, topic]));
  const suggested = plan.grouping;
  const questions = suggested
    ? suggested.questions ?? suggested.groups.flatMap(group => group.question ? [group.question] : [])
    : topics.map(topic => ({ id: topic.requirement_id, text: questionFor(topic, topic.classification === 'partial_match') }));
  const priorities = { must_have: 0, important: 1, optional: 2 };
  return questions.flatMap(question => {
    const topic = byId.get(question.id);
    if (!topic || topic.classification === 'direct_match' || plan.automaticLinks.has(question.id)
        || plan.choices.has(question.id)) return [];
    return [{ ...question, topic, label: suggested?.labels?.[question.id] || topic.competency }];
  }).sort((a,b) => priorities[a.topic.priority] - priorities[b.topic.priority]);
}

const instructions = {
  add: 'Nur die eigene Angabe im fallgebundenen Profil verwenden, nichts ergänzen',
  partial: 'Nur die konkret beschriebene Teilerfahrung nennen, keine vollständige Erfüllung behaupten',
  link: 'Nur die zugeordnete Aussage im ursprünglichen Umfang nutzen, keine Gleichwertigkeit unterstellen',
  emphasize: 'Belegte Aspekte hervorheben',
  brief: 'Kurz und nur im belegten Umfang erwähnen',
  omit: 'Weglassen',
  question: 'Als kurze Frage an den Arbeitgeber formulieren, ohne Erfahrung zu behaupten',
};

export type TopicChoice = 'auto' | keyof typeof instructions;

export class TopicPlan {
  readonly choices = new Map<string, Exclude<TopicChoice, 'auto'>>();
  personal = true;
  grouping?: ApplicationTopicGroups;
  analysisId?: string;
  matchedTopics?: ApplicationTopic[];
  draftTone?: AnswerTone;
  readonly drafts = new Map<string, {text: string; tone: AnswerTone; previous?: {text:string; tone:AnswerTone}; edited?: boolean}>();

  setDrafts(values: Record<string, string>, tone: AnswerTone) {
    this.draftTone = tone;
    for (const [id, draft] of this.drafts) if (!draft.edited) this.drafts.delete(id);
    for (const [id, text] of Object.entries(values)) {
      if (!this.drafts.has(id)) this.drafts.set(id, {text,tone});
    }
  }

  availableDrafts(groups: TopicGroup[]): ApplicationTopic[] {
    if (!this.drafts.size) return [];
    return groups.flatMap(group => group.members.filter(topic => {
      const id = topic.requirement_id;
      const choice = this.choices.get(id);
      return topic.classification !== 'direct_match' && !this.automaticLinks.has(id)
        && (!choice || choice === 'add' || choice === 'partial')
        && !this.answerLabel(id) && !!this.drafts.get(id)?.text.trim();
    }));
  }

  get remainingAnswers() {
    return Math.max(0, 100 - this.submitted.length);
  }

  acceptAllDrafts(groups: TopicGroup[]) {
    const topics = this.availableDrafts(groups);
    if (topics.length > this.remainingAnswers) return;
    for (const topic of topics) this.acceptDraft(topic);
  }

  acceptDraft(topic: ApplicationTopic) {
    const id = topic.requirement_id;
    const statement = this.drafts.get(id)?.text.trim();
    if (!statement) return;
    const mode = this.choices.get(id) === 'partial' || (this.choices.get(id) !== 'add' && topic.classification === 'partial_match') ? 'partial' : 'add';
    this.choices.set(id,mode);
    this.answers.set(id,{requirementId:id, mode, statement});
    this.drafts.delete(id);
  }
  reviewOnly = false;
  matching = false;
  feedback = '';
  readonly automaticLinks = new Map<string, string>();

  context(): TopicContext {
    return {
      previous: this.grouping && {groups:this.grouping.groups, questions:this.grouping.questions, labels:this.grouping.labels, links:this.grouping.links},
      corrections: [...this.choices].map(([id, choice]) => {
        const answer = this.answers.get(id);
        return {id, choice, ...(answer?.mode === 'link' ? {claimId:answer.claimId} : {statement:answer?.statement})};
      }),
      feedback: this.feedback.trim() || undefined,
    };
  }
  clarifications = false;
  readonly answers = new Map<string, TopicAnswer>();

  restore(answers: TopicAnswer[]) {
    for (const answer of answers) {
      if (answer.mode === 'link' && answer.origin === 'ai') {
        this.automaticLinks.set(answer.requirementId, answer.claimId);
        continue;
      }
      this.choices.set(answer.requirementId, answer.mode);
      this.answers.set(answer.requirementId, structuredClone(answer));
    }
  }

  get submitted(): TopicAnswer[] {
    const manual = [...this.answers.values()].filter(answer => answer.mode === 'link' ? answer.claimId : answer.statement.trim())
      .map(answer => answer.mode === 'link' ? answer : { ...answer, statement: answer.statement.trim() });
    const automatic = [...this.automaticLinks].flatMap(([requirementId, claimId]): TopicAnswer[] =>
      this.choices.has(requirementId) ? [] : [{requirementId, mode:'link', claimId, origin:'ai'}]);
    return [...manual, ...automatic.slice(0, Math.max(0, 100 - manual.length))];
  }

  answerLabel(id: string): string {
    const answer = this.answers.get(id);
    if (!answer) return '';
    if (answer.mode === 'link') return answer.claimId ? 'Profilbeleg ausgewählt' : '';
    if (!answer.statement.trim()) return '';
    return answer.mode === 'partial' ? 'Teilerfahrung ergänzt' : 'Eigene Angabe';
  }

  reset(): void {
    this.choices.clear();
    this.answers.clear();
    this.clarifications = false;
    this.feedback = '';
    this.drafts.clear();
    if (this.draftTone) this.setDrafts(this.grouping?.drafts ?? {},this.draftTone);
  }

  choose(topic: ApplicationTopic, choice: TopicChoice): void {
    const requirementId = topic.requirement_id;
    const previous = this.answers.get(requirementId);
    this.answers.delete(requirementId);
    if (choice === 'add' || choice === 'partial') this.answers.set(requirementId,
      { requirementId, mode: choice, statement: previous && previous.mode !== 'link' ? previous.statement : '' });
    if (choice === 'link') this.answers.set(requirementId, { requirementId, mode: choice, claimId: '' });
    if (choice === 'auto') this.choices.delete(topic.requirement_id);
    else this.choices.set(topic.requirement_id, choice);
  }

  guidance(): string {
    const lines = [
      'Themen der Stellenanzeige: Belegtes verwenden, bei Teiltreffern nur nachgewiesene Aspekte nennen, unbelegte Anforderungen auslassen.',
      'Die Auswahl steuert nur die Formulierung. Sie liefert keine neuen Belege, Zeiträume oder Kenntnisstufen.',
    ];
    for (const [id, choice] of this.choices) {
      if (this.answers.has(id) && !this.submitted.some(answer => answer.requirementId === id)) continue;
      if (/^req-\d+-[a-z0-9-]+$/.test(id)) lines.push(id + ' – ' + instructions[choice]);
    }
    return lines.join('\n');
  }
}
