import type { ApplicationTopic, CandidateClaim, TopicAnswer } from './models';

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
  clarifications = false;
  readonly answers = new Map<string, TopicAnswer>();

  restore(answers: TopicAnswer[]) {
    for (const answer of answers) {
      this.choices.set(answer.requirementId, answer.mode);
      this.answers.set(answer.requirementId, structuredClone(answer));
    }
  }

  get submitted(): TopicAnswer[] {
    return [...this.answers.values()].filter(answer => answer.mode === 'link' ? answer.claimId : answer.statement.trim())
      .map(answer => answer.mode === 'link' ? answer : { ...answer, statement: answer.statement.trim() });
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
