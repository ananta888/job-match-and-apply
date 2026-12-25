import { describe, expect, it } from 'vitest';
import { groupTopics, openQuestions, TopicPlan } from './application-topics';
import type { ApplicationTopic } from './models';

describe('local topic groups', () => {
  it('accepts only current unanswered drafts and respects evidence, omissions and partial qualifications', () => {
    const plan = new TopicPlan();
    const topics = Array.from({length:9}, (_, i): ApplicationTopic => ({
      requirement_id:'req-' + i + '-test', competency:'Thema ' + i, priority:'important',
      classification:i === 1 ? 'partial_match' : i === 6 ? 'direct_match' : 'gap',
      evidence_claim_ids:[], rationale:''
    }));
    const ids = topics.map(t => t.requirement_id);
    plan.setDrafts(Object.fromEntries(ids.map((id,i) => [id, i === 5 ? '  ' : 'Entwurf ' + i])), 'Sachlich');
    plan.restore([{requirementId:ids[2],mode:'add',statement:'Eigene Antwort'}]);
    plan.choose(topics[3], 'omit');
    plan.automaticLinks.set(ids[4], 'claim-1');
    plan.choose(topics[7], 'partial');
    const groups = groupTopics(topics.slice(0,8));
    expect(plan.availableDrafts(groups).map(t => t.requirement_id)).toEqual([ids[0],ids[1],ids[7]]);
    plan.acceptAllDrafts(groups);
    expect(plan.availableDrafts(groups)).toHaveLength(0);
    expect(plan.submitted).toEqual([
      {requirementId:ids[2],mode:'add',statement:'Eigene Antwort'},
      {requirementId:ids[7],mode:'partial',statement:'Entwurf 7'},
      {requirementId:ids[0],mode:'add',statement:'Entwurf 0'},
      {requirementId:ids[1],mode:'partial',statement:'Entwurf 1'},
      {requirementId:ids[4],mode:'link',claimId:'claim-1',origin:'ai'}
    ]);
    expect(plan.choices.get(ids[3])).toBe('omit');
  });

  it('does not silently drop existing links or save a subset when the case limit is exceeded', () => {
    const plan = new TopicPlan();
    for (let i = 0; i < 99; i++) plan.automaticLinks.set('req-' + i + '-test','claim-' + i);
    const topics = [100,101].map((n): ApplicationTopic => ({
      requirement_id:'req-' + n + '-test', competency:'Beispiel', priority:'important',
      classification:'gap', evidence_claim_ids:[], rationale:''
    }));
    plan.setDrafts({'req-100-test':'Erster Vorschlag','req-101-test':'Zweiter Vorschlag'}, 'Sachlich');
    const before = plan.submitted;
    expect(plan.remainingAnswers).toBe(1);
    plan.acceptAllDrafts(groupTopics(topics));
    expect(plan.submitted).toEqual(before);
    expect(plan.drafts.size).toBe(2);
    plan.acceptAllDrafts(groupTopics(topics.slice(0,1)));
    expect(plan.remainingAnswers).toBe(0);
    expect(plan.submitted.slice(1)).toEqual(before);
  });

  it('keeps AI drafts out of submissions until accepted and preserves edited text and partial qualifications', () => {
    const plan = new TopicPlan();
    const id = 'req-1-beratung';
    const topic: ApplicationTopic = { requirement_id:id, competency:'Beratung', classification:'partial_match',
      priority:'important', evidence_claim_ids:[], rationale:'' };
    plan.setDrafts({[id]:'Ich würde mit einer Bedarfsanalyse beginnen.'}, 'Defensiv');
    expect(plan.submitted).toEqual([]);
    expect(plan.context().corrections).toEqual([]);
    plan.drafts.set(id, {text:'Meine Formulierung',tone:'Lustig',edited:true});
    plan.setDrafts({[id]:'Neuer Entwurf'},'Sachlich');
    plan.acceptDraft(topic);
    expect(plan.submitted).toEqual([{requirementId:id, mode:'partial',statement:'Meine Formulierung'}]);
    expect(plan.drafts.has(id)).toBe(false);
  });

  it('retains the last result for another pass and gives user corrections priority over automatic links', () => {
    const plan = new TopicPlan();
    const id = 'req-1-praxis';
    const topic: ApplicationTopic = { requirement_id:id, competency:'Praxis', classification:'gap',
      priority:'important', evidence_claim_ids:[], rationale:'' };
    plan.grouping = {groups:[{title:'Erfahrung',ids:[id]}],links:{[id]:'c1'}};
    plan.automaticLinks.set(id, 'c1');
    expect(plan.submitted).toEqual([{requirementId:id, mode:'link',claimId:'c1',origin:'ai'}]);
    plan.choose(topic,'omit');
    expect(plan.submitted).toEqual([]);
    expect(plan.context().previous).toEqual(plan.grouping);
    expect(plan.context().corrections).toMatchObject([{id,choice:'omit'}]);
    plan.choose(topic,'add');
    plan.answers.set(id,{requirementId:id,mode:'add',statement:'Mein Beispiel'});
    expect(plan.submitted).toEqual([{requirementId:id,mode:'add',statement:'Mein Beispiel'}]);
    expect(plan.context().corrections).toEqual([{id,choice:'add',statement:'Mein Beispiel'}]);
  });

  it('prioritizes required questions and drops satisfied, answered and omitted topics', () => {
    const plan = new TopicPlan();
    const topics: ApplicationTopic[] = ['optional','important','must_have','important','important'].map((priority,i) => ({
      requirement_id:'req-'+i, competency:'Test '+i, priority:priority as ApplicationTopic['priority'],
      classification:i===4 ? 'direct_match' : 'gap', evidence_claim_ids:[], rationale:'',
    }));
    expect(openQuestions(topics,plan).map(q => q.id)).toEqual(['req-2','req-1','req-3','req-0']);
    plan.choose(topics[2]!, 'omit');
    plan.automaticLinks.set('req-1','linked');
    expect(openQuestions(topics,plan).map(q => q.id)).toEqual(['req-3','req-0']);
  });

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
