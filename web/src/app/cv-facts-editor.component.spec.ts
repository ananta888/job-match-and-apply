import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { CvFactsEditorComponent } from './cv-facts-editor.component';
import type { CvFact, CvFactDecision } from './models';

const fact = (id: string, field: string, decision: CvFactDecision): CvFact => ({
  id, category: 'employment', recordId: 'record-1', field, value: `Wert ${id}`, decision,
  provenance: { sourceSha256: 'a'.repeat(64), anchor: 'line:1', origin: 'imported' },
});

function render(facts: CvFact[], drafts: Record<string, unknown> = {}) {
  const fixture = TestBed.createComponent(CvFactsEditorComponent);
  fixture.componentRef.setInput('facts', facts);
  fixture.componentRef.setInput('drafts', drafts);
  const emitted: string[][] = [];
  fixture.componentInstance.decideFacts.subscribe((event) => emitted.push([event.decision, ...event.facts.map((item) => item.id)]));
  fixture.detectChanges();
  const button = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')]
    .find((item) => item.textContent?.trim() === 'Alles richtig')!;
  return { button, emitted, fixture };
}

describe('CvFactsEditorComponent "Alles richtig"', () => {
  it('confirms every open fact of the record in one request and leaves decided facts alone', () => {
    const { button, emitted } = render([
      fact('a', 'role', 'pending'), fact('b', 'company', 'pending'),
      fact('c', 'location', 'rejected'), fact('d', 'details[0]', 'pending'), fact('e', 'start_date', 'confirmed'),
    ]);
    button.click();
    expect(emitted).toEqual([['confirm', 'a', 'b', 'd']]);
  });

  it('is disabled when nothing is open any more', () => {
    const { button } = render([fact('a', 'role', 'confirmed'), fact('b', 'company', 'rejected')]);
    expect(button.disabled).toBe(true);
  });

  it('offers the hidden group name of skills whose name is already confirmed', () => {
    const skill = (item: CvFact): CvFact => ({ ...item, category: 'skill' });
    const { button, emitted } = render([skill(fact('a', 'name', 'confirmed')), skill(fact('b', 'category', 'pending'))]);
    button.click();
    expect(emitted).toEqual([['confirm', 'b']]);
  });

  it('decides a skill together with its group name', () => {
    const skill = (item: CvFact): CvFact => ({ ...item, category: 'skill' });
    const { emitted, fixture } = render([skill(fact('a', 'name', 'pending')), skill(fact('b', 'category', 'pending'))]);
    const record = fixture.componentInstance.chipGroups('skill')[0]!.records[0]!;
    fixture.componentInstance.decideChip(record, 'confirm');
    fixture.componentInstance.decideChip(record, 'reject');
    expect(emitted).toEqual([['confirm', 'a', 'b'], ['reject', 'a', 'b']]);
  });

  it('never confirms masked personal data', () => {
    const { button } = render([{ ...fact('a', 'full_name', 'pending'), category: 'profile', recordId: 'profile' }]);
    expect(button.disabled).toBe(true);
  });
});
