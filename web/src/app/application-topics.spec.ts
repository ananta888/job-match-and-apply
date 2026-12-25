import { describe, expect, it } from 'vitest';
import { groupTopics } from './application-topics';
import type { ApplicationTopic } from './models';

describe('local topic groups', () => {
  it('separates mandatory points when all eleven topics belong to the same category', () => {
    const topics: ApplicationTopic[] = Array.from({ length: 11 }, (_, i) => ({
      requirement_id: 'req-' + i, competency: 'Methode ' + i,
      priority: i < 8 ? 'important' : 'must_have', classification: 'gap', evidence_claim_ids: [], rationale: ''
    }));
    const groups = groupTopics(topics);
    expect(groups.map(g => g.members.length)).toEqual([3, 8]);
    expect(groups[0]?.members.every(m => m.priority === 'must_have')).toBe(true);
    expect(groups.flatMap(g => g.members)).toHaveLength(11);
  });
});
