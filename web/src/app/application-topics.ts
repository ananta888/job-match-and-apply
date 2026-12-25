import type { ApplicationTopic } from './models';

const instructions = {
  emphasize: 'Belegte Aspekte hervorheben',
  brief: 'Kurz und nur im belegten Umfang erwähnen',
  omit: 'Weglassen',
  question: 'Als kurze Frage an den Arbeitgeber formulieren, ohne Erfahrung zu behaupten',
};

export type TopicChoice = 'auto' | keyof typeof instructions;

export class TopicPlan {
  readonly choices = new Map<string, Exclude<TopicChoice, 'auto'>>();
  clarifications = false;

  reset(): void {
    this.choices.clear();
    this.clarifications = false;
  }

  choose(topic: ApplicationTopic, choice: TopicChoice): void {
    if (choice === 'auto') this.choices.delete(topic.requirement_id);
    else this.choices.set(topic.requirement_id, choice);
  }

  guidance(): string {
    const lines = [
      'Themen der Stellenanzeige: Belegtes verwenden, bei Teiltreffern nur nachgewiesene Aspekte nennen, unbelegte Anforderungen auslassen.',
      'Die Auswahl steuert nur die Formulierung. Sie liefert keine neuen Belege, Zeiträume oder Kenntnisstufen.',
    ];
    for (const [id, choice] of this.choices) {
      if (/^req-\d+-[a-z0-9-]+$/.test(id)) lines.push(id + ' – ' + instructions[choice]);
    }
    return lines.join('\n');
  }
}
