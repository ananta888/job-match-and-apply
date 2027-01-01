import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './support/agent-api.fixture';

async function openSection(page: Page, label: string): Promise<void> {
  await page.goto('/');
  if (label === 'Agent Center' && await page.locator('.shell.simple-mode').count()) await page.locator('.mode-toggle').click();
  const navigation = page.locator('nav[aria-label="Hauptnavigation"] button').filter({ hasText: label });
  await expect(navigation).toBeVisible();
  await navigation.click();
}

async function openPipelineWorkbench(page: Page, mode: 'local' | 'automatic' = 'local'): Promise<void> {
  if (mode === 'local') await page.addInitScript(() => localStorage.setItem('jobmatch.topicProvider', 'off'));
  await openSection(page, 'Bewerbung');
  await page.locator('.application-docs button.compact').first().click();
  await expect(page.getByTestId('case-pipeline-workbench')).toBeVisible();
}

async function openReviewImport(page: Page) {
  await expect(page.getByTestId('case-pipeline-workbench').getByTestId('manual-review')).toHaveCount(0);
  await page.locator('nav[aria-label="Hauptnavigation"]').getByRole('button',{name:/Technik & Tests/}).click();
  await page.getByRole('button',{name:'Prüfdaten importieren',exact:true}).click();
  const review = page.getByTestId('manual-review');
  await expect(review.locator('#review-text')).toBeVisible();
  return review;
}

async function expectAxeClean(page: Page, selector: string): Promise<void> {
  const result = await new AxeBuilder({ page }).include(selector).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(result.violations, result.violations.map((item) => `${item.impact ?? 'unknown'} ${item.id}: ${item.help}`).join('\n')).toEqual([]);
}

const VALID_ITERATION_MANIFEST = JSON.stringify({
  schema_version: 1, mode: 'standard', execution: 'independent_agents', cycle: 1,
  passes: [
    { id: 'pass-author-1', role: 'author', independent_context: true, input_revision: 'source', output_revision: 'revision-1', findings: [] },
    { id: 'pass-evidence-ats-1', role: 'evidence_ats_reviewer', independent_context: true, input_revision: 'revision-1', output_revision: 'revision-2', findings: [] },
    { id: 'pass-recruiter-style-1', role: 'recruiter_style_reviewer', independent_context: true, input_revision: 'revision-2', output_revision: 'revision-3', findings: [] },
    { id: 'pass-finalizer-1', role: 'finalizer', independent_context: true, input_revision: 'revision-3', output_revision: 'final', findings: [] }
  ]
});

test.describe('Bewerbungspipeline – offline browser contract', () => {
  for (const [code, reason] of [['empty_groups', 'an empty AI response'], ['openrouter_output_truncated', 'a truncated AI response']]) {
    test(`shows local requirements immediately after ${reason} and allows a retry`, async ({page,agentApi}) => {
      agentApi.seedPipelineCase();
      const id = 'req-1-schulungen';
      const matches = [{requirement_id:id,competency:'Planung und Durchführung von Schulungen',priority:'important',
        classification:'gap', evidence_claim_ids:[]}];
      let calls = 0;
      await page.route('**/api/applications/topic-groups', route => ++calls === 1
        ? route.fulfill({status:502,json:{code,matches}})
        : route.fulfill({json:{matches,analysisId:'retry',groups:[{title:'Kundentraining',ids:[id]}],links:{}}}));
      await openPipelineWorkbench(page,'automatic');
      const topics = page.getByTestId('application-topics');
      if (code === 'openrouter_output_truncated') await expect(topics).toContainText('Antwortlimit');
      await expect(topics).toContainText('lokalen Auswertung');
      expect(calls).toBe(1);
      await expect(topics.getByRole('combobox',{name:/Schulungen/})).toBeVisible();
      await topics.getByRole('button',{name:'Mit KI abgleichen'}).click();
      await expect(topics).toContainText('Kundentraining');
      expect(calls).toBe(2);
    });
  }

  test('keeps a step live beyond its displayed estimate without showing a timeout or a retry',async ({page,agentApi})=>{
    const run=agentApi.seedFinalizerRound();
    delete run.finalizerQuestions;
    run.status='running';
    const node=run.nodes.find(n=>n.nodeId==='finalizer')!;
    Object.assign(node,{status:'running',estimateMs:14000,timeoutMs:21000,failureCategory:undefined});
    await page.route('**/api/agent-orchestrations',route=>route.fulfill({json:{orchestrations:[run]}}));
    await page.route('**/api/diagnostics/runs',route=>route.fulfill({json:[
      {id:node.runIds[0],elapsedMs:16000,timeoutMs:21000,state:'running'}
    ]}));
    await openPipelineWorkbench(page);
    const step = page.getByRole('button',{name:/Abschluss · Läuft/});
    await expect(step).toContainText('0:16 verstrichen · Richtwert 0:14');
    await expect(step).not.toContainText('0:21');
    await expect(step.locator('progress')).not.toHaveAttribute('value');
    await expect(page.getByTestId('node-retry-finalizer')).toHaveCount(0);
  });

  test('explains the longer time limit on the repeated final step',async ({page,agentApi})=>{
    const run=agentApi.seedFinalizerRound();
    delete run.finalizerQuestions;
    Object.assign(run.nodes.find(n=>n.nodeId==='finalizer')!,{status:'succeeded',estimateMs:14000,timeoutMs:42000,previousTimeoutMs:21000,budget:{wallTimeMs:24626}});
    await page.route('**/api/agent-orchestrations',route=>route.fulfill({json:{orchestrations:[run]}}));
    await page.route('**/api/diagnostics/runs',route=>route.fulfill({json:[]}));
    await openPipelineWorkbench(page);
    await expect(page.getByText('Zeitlimit von 0:21 auf 0:42 erhöht',{exact:false}).first()).toBeVisible();
  });

  test('shows the actual style timeout and offers a retry only for that step',async ({page,agentApi})=>{
    const run = agentApi.seedFinalizerRound();
    run.failureReason = 'budget_exceeded:wallTimeMs';
    delete run.finalizerQuestions;
    const style = run.nodes.find(n=>n.nodeId === 'style')!;
    Object.assign(style,{status:'policy_blocked',failureCategory:'policy_blocked',reason:'budget_exceeded:walltimems',
      timeoutMs:11000,budget:{wallTimeMs:11007}});
    Object.assign(run.nodes.find(n=>n.nodeId === 'finalizer')!,{status:'skipped',reason:run.failureReason,
      failureCategory:undefined,runIds:[],attempts:0});
    await page.route('**/api/agent-orchestrations',route=>route.fulfill({json:{orchestrations:[run]}}));
    await page.route('**/api/diagnostics/runs',route=>route.fulfill({json:[
      {id:style.runIds[0],elapsedMs:10960,timeoutMs:11000,state:'cancelled'}
    ]}));
    await openPipelineWorkbench(page);
    const step = page.getByRole('button',{name:/Stilprüfung · Zeitlimit erreicht/});
    await expect(step).toContainText('0:11 verstrichen · Zeitlimit 0:11');
    await expect(page.getByRole('button',{name:/Abschluss · Übersprungen/})).toBeVisible();
    await expect(page.getByText(/„Stilprüfung“ hat das Zeitlimit von 0:11 erreicht/)).toBeVisible();
    await expect(page.getByText(/budget_exceeded/)).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Schritt wiederholen',exact:true})).toHaveCount(1);
    await expect(page.getByTestId('node-retry-style')).toBeEnabled();
  });

  for (const width of [390, 1440]) {
    test(`prefills final questions, edits one answer and continues without retrying reviews at ${width}px`, async ({page,agentApi}) => {
      const run = agentApi.seedFinalizerRound();
      await page.setViewportSize({width,height:960});
      const requests: {items:{id:string;draft:string}[];tone:string}[] = [];
      const sent: {id:string;answer:string}[][] = [];
      await page.route('**/api/agent-orchestrations/*/answer-drafts', route => {
        const payload = route.request().postDataJSON();
        requests.push(payload);
        const answers = payload.items.map((item:{id:string}) => ({id:item.id,answer:payload.tone + ' ' + item.id}));
        return route.fulfill({json:{answers,analysisId:'synthetic'}});
      });
      await page.route('**/api/agent-orchestrations/*/nodes/finalizer/retry', route => {
        sent.push(route.request().postDataJSON().refinement.answers);
        return route.fulfill({status:202,json:{...run,id:'next',status:'running',finalizerQuestions:undefined}});
      });
      await openPipelineWorkbench(page);
      const form = page.getByTestId('application-finalizer-questions');
      await expect(form).toBeVisible();
      await expect(page.getByTestId('node-retry-finalizer')).toHaveCount(0);
      await expect(page.getByRole('button',{name:/Abschluss · Wartet auf Antworten/})).toBeVisible();
      await expect(page.getByRole('button',{name:/Belege · Fertig/})).toContainText('0:09 verstrichen · Zeitlimit 0:14');
      const first = form.getByTestId('finalizer-answer-q1');
      await expect(first).toHaveValue('Ich würde meine Beratung hervorheben.');
      await expect(form.getByRole('button',{name:'Kreativ'}).first()).toHaveAttribute('aria-pressed','true');
      await form.getByRole('button',{name:/Offene Antworten vorschlagen/}).click();
      await expect(form.getByTestId('finalizer-answer-q2')).toHaveValue('Sachlich q2');
      expect(requests[0].items.map(q => q.id)).toEqual(['q2','q3']);
      await first.fill('Meine eigene Formulierung');
      const styles = form.getByRole('group',{name:'Antwort 1 umformulieren'});
      await styles.getByRole('button',{name:'Lustig'}).click();
      await expect(first).toHaveValue('Lustig q1');
      expect(requests[1].items).toEqual([{id:'q1',draft:'Meine eigene Formulierung'}]);
      await form.getByRole('button',{name:'Vorherige Formulierung'}).first().click();
      await expect(first).toHaveValue('Meine eigene Formulierung');
      await styles.getByRole('button',{name:'Kurz und direkt'}).click();
      await expect(first).toHaveValue('Kurz und direkt q1');
      await form.getByTestId('finalizer-answer-q3').clear();
      await expectAxeClean(page,'[data-testid="application-finalizer-questions"]');
      expect(await form.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await form.getByTestId('finalizer-answers-send').click();
      await expect.poll(() => sent.length).toBe(1);
      expect(sent[0].map(a => a.answer)).toEqual(['Kurz und direkt q1','Sachlich q2','Keine Ergänzung']);
    });

    test(`accepts all drafts including hidden questions and collapsed topics at ${width}px`, async ({page, agentApi}) => {
      const current = agentApi.seedPipelineCase();
      await page.setViewportSize({width,height:960});
      const ids = [1,2,3,4,5].map(i => 'req-' + i + '-planung');
      const matches = ids.map((requirement_id,i) => ({requirement_id,competency:'Planung ' + i,priority:'important',
        classification:i === 4 ? 'partial_match' : 'gap',evidence_claim_ids:[]}));
      const saved: unknown[] = [];
      await page.route('**/api/application-cases/*/topics', async route => {
        const payload = route.request().postDataJSON();
        saved.push(payload.answers);
        await route.fulfill({json:{...current,revision:payload.expectedRevision+1,topicAnswers:payload.answers}});
      });
      await page.route('**/api/applications/topic-groups', route => route.fulfill({json:{
        matches,groups:[{title:'Planung',ids}],links:{},analysisId:'batch',
        questions:ids.slice(0,4).map(id => ({id,text:'Wie planst du?'})),
        drafts:Object.fromEntries(ids.map((id,i) => [id,'Entwurf ' + i]))
      }}));
      await openPipelineWorkbench(page,'automatic');
      const topics = page.getByTestId('application-topics');
      await expect(topics.locator('.ask')).toHaveCount(3);
      await topics.locator('.ask textarea').first().fill('Eigene Formulierung');
      const all = topics.getByRole('button',{name:'Alles übernehmen (5)'});
      await expect(all).toBeVisible();
      await expectAxeClean(page,'[data-testid="application-topics"]');
      await all.click();
      await expect(topics.locator('.ask')).toHaveCount(0);
      await expect(topics).toContainText('5 angepasst');
      await expect(all).toHaveCount(0);
      expect(saved).toEqual([]);
      await page.getByTestId('application-agent-start').click();
      await expect.poll(() => saved.length).toBe(1);
      expect(saved[0]).toEqual(ids.map((requirementId,i) => ({requirementId,mode:i === 4 ? 'partial' : 'add',
        statement:i === 0 ? 'Eigene Formulierung' : 'Entwurf ' + i})));
    });

    test(`preselects the answer tone before a run and edits only one proposed answer at ${width}px`, async ({page, agentApi}) => {
      const current = agentApi.seedPipelineCase();
      await page.setViewportSize({width,height:960});
      const id = 'req-3-sql';
      const calls: {context?:{tone:string}; rewrite?:{id:string; tone:string; draft:string}}[] = [];
      const saved: unknown[] = [];
      await page.route('**/api/application-cases/*/topics', async route => {
        const payload = route.request().postDataJSON();
        saved.push(payload.answers);
        await route.fulfill({ json:{...current,revision:payload.expectedRevision+1,topicAnswers:payload.answers} });
      });
      await page.route('**/api/applications/topic-groups', route => {
        const data = route.request().postDataJSON();
        calls.push(data);
        if (data.rewrite) return route.fulfill({json:{answer:'Ich würde die Daten zuerst prüfen.',analysisId:'new-tone'}});
        return route.fulfill({json:{matches:[{requirement_id:id,competency:'SQL',priority:'important',classification:'gap',evidence_claim_ids:[]}],
          analysisId:'initial',groups:[{title:'Datenqualität',ids:[id]}],questions:[{id,text:'Wie prüfst du die Qualität?'}],
          links:{},drafts:{[id]:'Ich würde die Daten auf Herz und Nieren prüfen.'}}});
      });
      await openSection(page,'Bewerbung');
      const style = page.getByLabel('KI-Antwortstil für den nächsten Abgleich');
      await style.selectOption('Lustig');
      await page.getByRole('button',{name:'Als Standard',exact:true}).click();
      await openPipelineWorkbench(page,'automatic');
      await expect(style).toHaveValue('Lustig');
      const topics = page.getByTestId('application-topics');
      const card = topics.locator('.ask');
      await expect(card.getByRole('textbox')).toHaveValue(/Herz und Nieren/);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.context?.tone).toBe('Lustig');
      await card.getByRole('button',{name:'Förmlich'}).click();
      await expect(card.getByRole('textbox')).toHaveValue('Ich würde die Daten zuerst prüfen.');
      expect(calls[1]?.rewrite).toMatchObject({id,tone:'Förmlich',draft:'Ich würde die Daten auf Herz und Nieren prüfen.'});
      await expect(style).toHaveValue('Lustig');
      await topics.getByText('Datenqualität',{exact:true}).click();
      await expect(topics.locator('.group textarea')).toHaveValue('Ich würde die Daten zuerst prüfen.');
      await expectAxeClean(page,'[data-testid="application-topics"]');
      if (width === 1440) {
        await card.getByRole('textbox').fill('Ich prüfe Datensätze regelmäßig.');
        await card.getByRole('button',{name:'Übernehmen',exact:true}).click();
        await expect(card).toHaveCount(0);
      }
      await page.getByTestId('application-agent-start').click();
      await expect.poll(() => agentApi.orchestrationCreateRequests.length).toBe(1);
      expect(saved).toEqual(width === 1440 ? [[{requirementId:id,mode:'add',statement:'Ich prüfe Datensätze regelmäßig.'}]] : []);
    });

    test(`compares saved versions and requests a separate draft from the selected texts at ${width}px`, async ({page, agentApi}) => {
      test.setTimeout(75000);
      agentApi.seedPipelineCase();
      await page.setViewportSize({width,height:960});
      await openPipelineWorkbench(page);
      const start = page.getByTestId('application-agent-start');
      const versions = page.locator('app-document-versions');
      await start.click();
      await expect(versions).toContainText('Version überarbeiten');
      await start.click();
      await versions.getByRole('button',{name:/Versionen vergleichen/}).click();
      const dialog = versions.getByRole('dialog');
      await expect(dialog.locator('iframe[sandbox]')).toHaveCount(2);
      await expect(dialog.getByRole('button',{name:'Neue Fassung erstellen'})).toBeDisabled();
      await dialog.locator('summary').first().click();
      await expect(dialog.locator('pre').first()).toContainText('Erstelle ein belegbasiertes');
      const a = await dialog.getByLabel('Version A').inputValue();
      const b = await dialog.getByLabel('Version B').inputValue();
      expect(a).not.toBe(b);
      if (width === 390) await dialog.getByLabel('A verwenden').uncheck();
      const instruction = 'Bitte präziser formulieren und Beispiele kürzen.';
      await dialog.getByRole('textbox').fill(instruction);
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await expectAxeClean(page,'app-document-versions dialog');
      await dialog.getByRole('button',{name:'Neue Fassung erstellen'}).click();
      await expect(versions).toContainText('3 Fassungen');
      const request = agentApi.orchestrationCreateRequests[2]!;
      expect(request.prompt).toContain(instruction);
      const refs = [{slot:'A',id:a,sha256:'7'.repeat(64)},{slot:'B',id:b,sha256:'7'.repeat(64)}];
      expect(request.variants).toEqual(width === 390 ? refs.slice(1) : refs);
      await versions.getByRole('button',{name:/Versionen vergleichen/}).click();
      await expect(dialog.getByLabel('Version A').locator('option')).toHaveCount(3);
      await dialog.getByLabel('Version A').selectOption(b);
      await expect(dialog.getByLabel('Version B')).not.toHaveValue(b);
      await page.keyboard.press('Escape');
    });

    test(`uses automatic topic defaults and sends only selected preferences at ${width}px`, async ({ page, agentApi }) => {
      agentApi.seedPipelineCase();
      await page.setViewportSize({ width, height: 1000 });
      await openPipelineWorkbench(page);
      const topics = page.getByTestId('application-topics');
      await expect(topics.getByRole('listitem')).toHaveCount(3);
      await expect(topics).not.toContainText('Gate');
      const partial = topics.getByRole('listitem').filter({ hasText: 'Java oder TypeScript' });
      await expect(partial).toContainText('Teilweise belegt');
      await partial.locator('summary').click();
      await expect(partial.getByText('Tests in TypeScript geschrieben.')).toBeVisible();
      const angular = topics.getByRole('combobox', { name: /Angular/ });
      const sql = topics.getByRole('combobox', { name: /SQL/ });
      await expect(sql).toHaveValue('auto');
      await expect(sql.locator('option[value=emphasize]')).toHaveCount(0);
      await expect(topics.getByRole('checkbox', {name: /Rückfragen zu Ton/})).not.toBeChecked();
      await angular.selectOption('brief');
      await topics.getByRole('checkbox', {name: /Rückfragen zu Ton/}).check();
      await topics.getByRole('button', { name: 'Alles auf Standard' }).click();
      await expect(angular).toHaveValue('auto');
      await expect(topics.getByRole('checkbox', {name: /Rückfragen zu Ton/})).not.toBeChecked();
      if (width === 1440) {
        await angular.selectOption('emphasize');
        await sql.selectOption('question');
        await topics.getByRole('checkbox', {name: /Rückfragen zu Ton/}).check();
      }
      await expectAxeClean(page, '[data-testid="application-topics"]');
      await page.getByTestId('application-agent-start').click();
      await expect.poll(() => agentApi.orchestrationCreateRequests.length).toBe(1);
      const request = agentApi.orchestrationCreateRequests[0]!;
      expect(request.prompt).toContain('unbelegte Anforderungen auslassen');
      expect(request.prompt).not.toContain('Tests in TypeScript geschrieben.');
      if (width === 1440) {
        expect(request.clarifications).toBe(true);
        expect(request.prompt).toContain('req-1-angular – Belegte Aspekte hervorheben');
        expect(request.prompt).toContain('req-3-sql – Als kurze Frage');
      } else {
        expect(request.clarifications).toBeUndefined();
        expect(request.prompt).not.toContain('req-');
      }
    });
  }

  for (const width of [390, 1440]) {
    test(`keeps long vacancies compact and applies eligible AI links and sends corrections on retry at ${width}px`, async ({ page, agentApi }) => {
      agentApi.seedPipelineCase();
      await page.setViewportSize({ width, height: 1000 });
      const names = ['Abschluss', 'Betrieb', 'Python', 'SQL', 'Kommunikation', 'Sprachen', 'Ausbildung'];
      const matches = names.map((competency, i) => ({
        requirement_id: 'req-' + i + '-test', competency, priority: 'important',
        classification: i === 2 ? 'direct_match' : 'gap', evidence_claim_ids: []
      }));
      await page.route('**/api/applications/analyze', route => route.fulfill({ json: { jobAnalysis: {}, matchMatrix: { matches } } }));
      let attempts = 0;
      await page.route('**/api/applications/topic-groups', route => {
        if (attempts++) return route.fulfill({ status: 502, json: { code: 'openrouter_output_truncated' } });
        return route.fulfill({ json: {
          matches, analysisId: 'test-analysis',
          groups: [
            { title: 'Ausbildung & Praxis', ids: ['req-0-test', 'req-1-test', 'req-6-test'] },
            { title: 'Datenverarbeitung', ids: ['req-2-test', 'req-3-test'] },
            { title: 'Zusammenarbeit', ids: ['req-4-test'] }
          ],
          questions: [
            { id: 'req-1-test', text: 'Welche Systeme betreust du?' },
            { id: 'req-0-test', text: 'Welchen Abschluss hast du?' },
            { id: 'req-4-test', text: 'Mit wem stimmst du dich ab?' },
            { id: 'req-6-test', text: 'Was hast du in der Ausbildung gelernt?' },
          ],
          links: { 'req-3-test': 'fixture-claim' }
        } });
      });
      await openPipelineWorkbench(page, width === 390 ? 'automatic' : 'local');
      const topics = page.getByTestId('application-topics');
      await expect(topics.getByRole('combobox')).toHaveCount(0);
      if (width === 1440) await topics.getByRole('button', { name: 'Mit KI abgleichen' }).click();
      await expect(topics.locator('.group')).toHaveCount(3);
      await expect(topics).toContainText('Mit KI abgeglichen');
      await expect(topics).not.toContainText('Weitere Angaben der Anzeige');
      await topics.getByText('Datenverarbeitung').click();
      const sql = topics.getByRole('combobox', { name: /SQL/ });
      await expect(sql).toHaveValue('auto');
      await expect(sql.locator('option:checked')).toHaveText('Profilbeleg verwenden (Standard)');
      await sql.selectOption('omit');
      await expect(topics.getByText('Automatisch zugeordneter Profilbeleg')).toHaveCount(0);
      await sql.selectOption('auto');
      await topics.getByRole('button', { name: 'Beleg ändern' }).click();
      await expect(sql).toHaveValue('link');
      await expect(topics.getByText('4 offene Fragen')).toBeVisible();
      await expect(topics.locator('.ask')).toHaveCount(3);
      await topics.getByRole('button', { name: 'Alle 4 Fragen anzeigen' }).click();
      await expect(topics.locator('.ask')).toHaveCount(4);
      await topics.getByRole('button', { name: 'Nur die drei wichtigsten anzeigen' }).click();
      await expect(topics.locator('.ask')).toHaveCount(3);
      await topics.locator('.ask').filter({ hasText: 'Welche Systeme betreust du?' }).getByRole('button', { name: 'Antwort ergänzen' }).click();
      await expect(topics.locator('textarea[data-answer]')).toBeFocused();
      await topics.locator('textarea[data-answer]').fill('Ich betreue Produktionssysteme.');
      await expect(topics.getByText('3 offene Fragen')).toBeVisible();
      await topics.getByLabel('Was soll die KI noch einmal prüfen?').fill('Berücksichtige meine Projekte.');
      const repeat = page.waitForRequest('**/api/applications/topic-groups');
      await topics.getByRole('button', { name: 'Erneut mit KI abgleichen' }).click();
      const context = (await repeat).postDataJSON().context;
      expect(context.previous.questions[0].text).toBe('Welche Systeme betreust du?');
      expect(context.previous.links['req-3-test']).toBe('fixture-claim');
      expect(context.corrections).toContainEqual({ id:'req-1-test', choice:'add', statement:'Ich betreue Produktionssysteme.' });
      expect(context.feedback).toBe('Berücksichtige meine Projekte.');
      const status = topics.getByRole('status');
      await expect(status).toContainText('Antwortlimit erreicht');
      await expect(status).toContainText('unvollständige Antwort wurde verworfen');
      await expect(status).toContainText('Auswahl bleibt erhalten');
      await expect(sql).toHaveValue('link');
      await expect(topics.locator('textarea[data-answer="req-1-test"]')).toHaveValue('Ich betreue Produktionssysteme.');
      await expect(topics.getByLabel('Was soll die KI noch einmal prüfen?')).toHaveValue('Berücksichtige meine Projekte.');
      await expectAxeClean(page, '[data-testid="application-topics"]');
      await topics.getByRole('button', { name: 'Technik & Tests öffnen' }).click();
      await expect(page.getByRole('heading', { name: 'Agent & Modell' })).toBeVisible();
    });
  }

  for (const width of [390, 1440]) {
    test(`links profile evidence and adds personal statements only to this case at ${width}px`, async ({ page, agentApi }) => {
      const current = agentApi.seedPipelineCase();
      await page.setViewportSize({ width, height: 1000 });
      const requests: unknown[] = [];
      await page.route('**/api/application-cases/*/topics', async route => {
        const payload = route.request().postDataJSON();
        requests.push(payload.answers);
        await route.fulfill({ json: { ...current, revision: payload.expectedRevision + 1, topicAnswers: payload.answers } });
      });
      await openPipelineWorkbench(page);
      const topics = page.getByTestId('application-topics');
      await topics.getByRole('combobox', { name: /SQL/ }).selectOption('add');
      await topics.getByRole('button', { name: 'Allgemein' }).click();
      await expect(topics.getByLabel('Welche eigene Erfahrung möchtest du ergänzen?')).toBeVisible();
      await topics.getByRole('button', { name: 'Mein Profil' }).click();
      await topics.getByRole('textbox').fill('Ich prüfe Daten mit SQL.');
      await expect(topics.getByText('Eigene Angabe', { exact: true })).toBeVisible();
      await topics.getByRole('combobox', { name: /Java oder/ }).selectOption('link');
      await topics.getByRole('searchbox').fill('Angular');
      await topics.getByRole('radio').first().check();
      await expectAxeClean(page, '[data-testid="application-topics"]');
      await page.getByTestId('application-agent-start').click();
      await expect.poll(() => requests.length).toBe(1);
      expect(requests[0]).toEqual([
        { requirementId: 'req-3-sql', mode: 'add', statement: 'Ich prüfe Daten mit SQL.' },
        { requirementId: 'req-2-java-oder-typescript', mode: 'link', claimId: 'fixture-claim' }
      ]);
      await expect.poll(() => agentApi.orchestrationCreateRequests.length).toBe(1);
      expect(agentApi.orchestrationCreateRequests[0]?.prompt).not.toContain('Ich prüfe Daten mit SQL.');
    });
  }

  test('initializes local candidate and style templates with one action', async ({ page, agentApi }) => {
    agentApi.seedMissingProfileSetup();
    await openSection(page, 'Mein Profil');
    const setup = page.getByTestId('application-profile-setup');
    await expect(setup).toContainText('Kandidatenprofil');
    await expect(setup).toContainText('Fehlt');
    await expect(setup).toContainText('Nur leere Vorlagen');
    const initialize = setup.getByRole('button', { name: 'Profile anlegen', exact: true });
    await expect(initialize).toBeEnabled();
    await expect(setup.locator('input[type="checkbox"]')).toHaveCount(0);
    await initialize.click();
    await expect.poll(() => agentApi.profileSetupRequests.length).toBe(1);
    expect(agentApi.profileSetupRequests[0]).toEqual({ confirmed: true });
    await expect(setup).toContainText('Vorhanden');
    await expect(page.getByRole('status').filter({ hasText: 'Kandidatenfakten wurden nicht erfunden' })).toBeVisible();
    const style = page.getByTestId('style-profile-editor');
    await expect(style).toContainText('Revision');
    await expect(style).toContainText('nspell · nur lokal');
    await style.getByTestId('style-tone').fill('präzise und ruhig');
    await style.locator('summary').filter({ hasText: 'Wortschatz und Muster' }).click();
    await style.getByTestId('style-vocabulary-prefer').fill('umgesetzt\nbelegt\nnachgewiesen');
    await style.getByTestId('style-avoid-patterns').fill('Übertriebene Superlative\nUnbelegte Behauptung');
    await expect(style.getByTestId('style-save-confirmation')).toHaveCount(0);
    await style.getByTestId('save-style-profile').click();
    await expect.poll(() => agentApi.styleProfileUpdateRequests.length).toBe(1);
    const styleRequest = agentApi.styleProfileUpdateRequests[0];
    expect(styleRequest).toMatchObject({ expectedRevision: 3, expectedSha256: '8'.repeat(64), confirmed: true });
    expect(styleRequest['profile']).toMatchObject({
      tone: 'präzise und ruhig', vocabulary: { prefer: ['umgesetzt', 'belegt', 'nachgewiesen'], avoid: ['Guru', 'Rockstar'] },
      avoidPatterns: ['Übertriebene Superlative', 'Unbelegte Behauptung']
    });
    expect(JSON.stringify(styleRequest)).not.toMatch(/styleProfilePath|candidateProfilePath|local_server|yaml/i);
    await expect(style).toContainText(/Revision\s*4/);
    await expectAxeClean(page, '[data-testid="application-profile-setup"]');
    await expectAxeClean(page, '[data-testid="style-profile-editor"]');
  });

  test('opens the separate review import directly and only loads files for the selected case', async ({page,agentApi}) => {
    const application = agentApi.seedPipelineCase();
    await page.setViewportSize({width:390,height:900});
    await openSection(page,'Technik & Tests');
    await page.getByRole('button',{name:'Prüfdaten importieren',exact:true}).click();
    const review = page.getByTestId('manual-review');
    await expect(review.locator('#review-text')).toHaveCount(0);
    await review.getByText('Wann brauche ich die beiden Dateien?').click();
    await expect(review).toContainText('Schulungen geleitet');
    await review.getByLabel('Bewerbung und Dokument auswählen').selectOption(application.id);
    await review.getByLabel('Textdatei laden').setInputFiles({name:'annotated.md',mimeType:'text/markdown',buffer:Buffer.from('Meine Fassung')});
    await expect(review.locator('#review-text')).toHaveValue('Meine Fassung');
    await expect(review.getByRole('button',{name:'Fassung zur Freigabe vorbereiten'})).toBeDisabled();
    expect(await review.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await page.getByRole('button',{name:'Techniktests',exact:true}).click();
    await expect(review).toBeHidden();
    await page.getByRole('button',{name:'Prüfdaten importieren',exact:true}).click();
    await expect(review.locator('#review-text')).toHaveValue('Meine Fassung');
    expect(agentApi.pipelineFinalizeRequests).toHaveLength(0);
  });

  test('runs local language UX and exports only a hash-reviewed case revision', async ({ page, agentApi }) => {
    const application = agentApi.seedPipelineCase();
    await openPipelineWorkbench(page);
    const review = await openReviewImport(page);
    await review.getByLabel('Dokumenttext mit Belegverweisen').fill('Synthetischer belegter Angularrr Inhalt. <!-- evidence: fixture-claim -->');
    await review.getByLabel('Prüfprotokoll laden').setInputFiles({name:'iteration.yaml',mimeType:'text/yaml',buffer:Buffer.from(VALID_ITERATION_MANIFEST)});
    await expect(review.getByLabel('Prüfprotokoll zur gleichen Fassung')).toHaveValue(VALID_ITERATION_MANIFEST);
    await expect(review.locator('#review-text-help')).toBeVisible();
    await expect(review.locator('#review-log-help')).toBeVisible();
    await review.getByRole('button', { name: 'Text lokal prüfen', exact: true }).click();
    await expect.poll(() => agentApi.languageCheckRequests.length).toBe(1);
    expect(agentApi.languageCheckRequests[0]).toEqual({ content: 'Synthetischer belegter Angularrr Inhalt. <!-- evidence: fixture-claim -->', language: 'de-DE' });
    await expect(review).toContainText('nspell-local · 1 Hinweis(e)');
    await expect(review).toContainText('Vorschläge: Angular');

    await review.getByRole('button', { name: 'Fassung zur Freigabe vorbereiten', exact: true }).click();
    await expect.poll(() => agentApi.pipelineFinalizeRequests.length).toBe(1);
    expect(agentApi.pipelineFinalizeRequests[0]).toEqual({
      caseId: application.id,
      body: {
        annotatedContent: 'Synthetischer belegter Angularrr Inhalt. <!-- evidence: fixture-claim -->',
        iterationManifest: VALID_ITERATION_MANIFEST
      }
    });
    const workbench = page.getByTestId('case-pipeline-workbench');
    await expect(workbench).toBeVisible();
    await expect(workbench.getByTestId('manual-review')).toHaveCount(0);
    const revision = workbench.locator('.artifact-revision').filter({ hasText: 'proposed' });
    await expect(revision).toContainText('a'.repeat(64));
    await expect(revision).toContainText('1 Sprachhinweis(e)');
    await expect(revision).toContainText('Vorbereitung gebunden: Stellenanalyse · valide Match-Matrix · Fragenreview');
    await expect(revision).not.toContainText('1'.repeat(64));
    await expect(revision.locator('input[type="checkbox"]')).toHaveCount(0);
    await revision.getByRole('button', { name: 'Exakte Revision freigeben', exact: true }).click();
    await expect.poll(() => agentApi.artifactReviewRequests.length).toBe(1);
    expect(agentApi.artifactReviewRequests[0]).toEqual({
      caseId: application.id, revisionId: '22222222-2222-4222-8222-222222222222',
      body: { decision: 'approved', expectedSha256: 'a'.repeat(64), acknowledgedLanguageIssueCount: 1, confirmed: true }
    });
    const approved = workbench.locator('.artifact-revision').filter({ hasText: 'approved' });
    await approved.getByRole('button', { name: 'Fall mit dieser geprüften Revision freigeben', exact: true }).click();
    await expect.poll(() => agentApi.applicationTransitionRequests.length).toBe(1);
    expect(agentApi.applicationTransitionRequests[0]).toEqual({
      caseId: application.id,
      body: { state: 'approved', revisionId: '22222222-2222-4222-8222-222222222222', expectedSha256: 'a'.repeat(64), confirmed: true }
    });
    await expect(workbench).toContainText('Exportformat');
    await expect(approved.locator('.artifact-export input[type="checkbox"]')).toHaveCount(0);
    const download = page.waitForEvent('download');
    await approved.getByRole('button', { name: 'Hashgebundene Revision exportieren', exact: true }).click();
    expect((await download).suggestedFilename()).toBe('synthetische-bewerbung.pdf');
    await expect.poll(() => agentApi.artifactExportRequests.length).toBe(1);
    expect(agentApi.artifactExportRequests[0]).toEqual({
      caseId: application.id,
      body: { revisionId: '22222222-2222-4222-8222-222222222222', format: 'pdf', confirmed: true }
    });
    await expect(workbench).toContainText('Für diesen Bewerbungsfall verwendet');
    await expectAxeClean(page, '[data-testid="case-pipeline-workbench"]');
  });

  test('fails the language UX closed without a local backend and invalidates stale results on edits', async ({ page, agentApi }) => {
    agentApi.seedPipelineCase();
    agentApi.seedUnavailableLanguageBackend();
    await openPipelineWorkbench(page);
    const review = await openReviewImport(page);
    const content = review.getByLabel('Dokumenttext mit Belegverweisen');
    await content.fill('Synthetischer lokaler Text.');
    await review.getByRole('button', { name: 'Text lokal prüfen', exact: true }).click();
    await expect(review.locator('.language-result')).toContainText('Backend nicht verfügbar');
    await expect(review.locator('.language-result')).toContainText('kein Remote-Fallback');
    await content.fill('Synthetischer lokal geänderter Text.');
    await expect(review.locator('.language-result')).toHaveCount(0);
    await expectAxeClean(page, '[data-testid="manual-review"]');
  });

  test('keeps the case-bound language controls operable by keyboard with visible focus', async ({ page, agentApi }) => {
    agentApi.seedPipelineCase();
    await openPipelineWorkbench(page);
    const review = await openReviewImport(page);
    const content = review.getByLabel('Dokumenttext mit Belegverweisen');
    const manifest = review.getByLabel('Prüfprotokoll zur gleichen Fassung');
    await content.focus();
    await expect(content).toBeFocused();
    await content.fill('Synthetischer belegter Tastaturtext.');
    await page.keyboard.press('Tab');
    await expect(manifest).toBeFocused();
    await manifest.fill(VALID_ITERATION_MANIFEST);
    await page.keyboard.press('Tab');
    const languageButton = review.getByRole('button', { name: 'Text lokal prüfen', exact: true });
    await expect(languageButton).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => agentApi.languageCheckRequests.length).toBe(1);
    await expect(review.locator('.language-result')).toContainText('Backend verfügbar');
  });

  test('reviews and adopts only the approved case-bound pipeline package', async ({ page, agentApi }) => {
    const { artifact } = agentApi.seedAgentPipelinePackageRun();
    await openSection(page, 'Agent Center');
    const artifacts = page.locator('.agent-artifact-list');
    await expect(artifacts).toContainText('application-pipeline-package');
    await expect(artifacts).toContainText(artifact.sha256);
    const card = artifacts.locator('.agent-artifact').filter({ hasText: artifact.id });
    await expect(card.locator('input[type="checkbox"]')).toHaveCount(0);
    await card.getByRole('button', { name: 'Revision freigeben', exact: true }).click();
    await expect.poll(() => agentApi.agentArtifactReviewRequests.length).toBe(1);
    expect(agentApi.agentArtifactReviewRequests[0]).toEqual({
      runId: 'fixture-agent-package', artifactId: artifact.id,
      body: { decision: 'approved', expectedRevision: 1, confirmed: true }
    });
    await expect(card.locator('input[type="checkbox"]')).toHaveCount(0);
    await card.getByRole('button', { name: 'In Pipeline erneut prüfen und als Vorschlag übernehmen', exact: true }).click();
    await expect.poll(() => agentApi.agentArtifactAdoptionRequests.length).toBe(1);
    expect(agentApi.agentArtifactAdoptionRequests[0]).toEqual({
      runId: 'fixture-agent-package', artifactId: artifact.id, body: { expectedRevision: 2, confirmed: true }
    });
    await expect(artifacts).toContainText('Fachliche Revision vorgeschlagen');
    await artifacts.getByRole('button', { name: 'Zur revisionsgebundenen Prüfung', exact: true }).click();
    const workbench = page.getByTestId('case-pipeline-workbench');
    await expect(workbench).toContainText('proposed');
    await expect(workbench).toContainText('a'.repeat(64));
    await expectAxeClean(page, '[data-testid="case-pipeline-workbench"]');
  });

  test('opens case-bound mail triage and company next-actions without starting a run', async ({ page, agentApi }) => {
    const application = agentApi.seedPipelineCase();
    await openSection(page, 'Firmen & Antworten');
    const casePanel = page.locator('.application-crm').filter({ hasText: application.job.title });
    await casePanel.getByRole('button', { name: 'Mailtriage mit Agent', exact: true }).click();
    await expect(page.locator('select[name="agentWorkflow"]')).toHaveValue('employer-response-triage');
    await expect(page.locator('select[name="applicationCase"]')).toHaveValue(application.id);
    await expect(page.locator('textarea[name="agentPrompt"]')).toHaveValue(/Unternehmensantworten/);
    await expect.poll(() => agentApi.preflightRequests.some((item) => item.workflowId === 'employer-response-triage')).toBe(true);
    expect(agentApi.createRequests).toHaveLength(0);

    await openSection(page, 'Firmen & Antworten');
    await page.locator('.application-crm').filter({ hasText: application.job.title }).getByRole('button', { name: 'Nächste Schritte', exact: true }).click();
    await expect(page.locator('select[name="agentWorkflow"]')).toHaveValue('application-next-actions');
    await expect(page.locator('textarea[name="agentPrompt"]')).toHaveValue(/firmenweit/);
    await expect.poll(() => agentApi.preflightRequests.some((item) => item.workflowId === 'application-next-actions')).toBe(true);
    expect(agentApi.createRequests).toHaveLength(0);
  });

  test('passes an explicitly selected unassigned inbox mail to triage by UUID without echoing its content', async ({ page, agentApi }) => {
    const { application, message } = agentApi.seedUnassignedMail();
    await openSection(page, 'Firmen & Antworten');
    const mailCard = page.locator('.mail-card').filter({ hasText: message.subject });
    await mailCard.locator('select').selectOption(application.id);
    await mailCard.getByRole('button', { name: 'Gewählte Mail mit Agent triagieren', exact: true }).click();

    const center = page.getByTestId('agent-orchestration-center');
    await expect(center.locator('select[name="orchestrationWorkflow"]')).toHaveValue('employer-response-triage');
    await expect(center.locator('select[name="orchestrationProvider"]')).toHaveValue('codex-exec');
    await expect(center.locator('select[name="orchestrationCase"]')).toHaveValue(application.id);
    await expect(center).toContainText(message.id);
    await expect(center).not.toContainText(message.text);
    await center.getByRole('button', { name: 'Multi-Agent-Workflow starten', exact: true }).click();

    await expect.poll(() => agentApi.orchestrationCreateRequests.length).toBe(1);
    expect(agentApi.orchestrationCreateRequests[0]).toMatchObject({
      workflowId: 'employer-response-triage', providerId: 'codex-exec', runtimeTarget: 'windows',
      applicationCaseId: application.id, mailId: message.id
    });
    const submitted = JSON.stringify(agentApi.orchestrationCreateRequests[0]);
    expect(submitted).not.toContain(message.text);
    expect(submitted).not.toContain(message.from[0]);
    await expect(center).toContainText('response_drafter');
    await expect(center.locator('.orchestration-nodes > li')).toHaveCount(3);
    await expect(center).toContainText('Gate offen');
    await center.locator('.orchestration-gates .explicit-confirmation input[type="checkbox"]').check();
    await center.getByRole('button', { name: 'Nur offene Rollen fortsetzen', exact: true }).click();
    await expect.poll(() => agentApi.orchestrationContinueRequests.length).toBe(1);
    expect(agentApi.orchestrationContinueRequests[0]).toEqual({
      orchestrationId: '33333333-3333-4333-8333-000000000001', body: { expectedRevision: 1, userInput: { confirmed: true } }
    });
    await expect(center).toContainText('response_and_calendar_proposal');
    await expect(center).toContainText('Eine Nutzerentscheidung ist erforderlich');
    await center.getByRole('button', { name: 'Proposal im Node-Run prüfen', exact: true }).click();
    const artifacts = page.locator('.agent-artifact-list');
    await expect(artifacts).toContainText('employer-response-triage-proposal');
    await expect(artifacts).toContainText('PROPOSAL-ONLY');
    await artifacts.getByRole('button', { name: 'Inhalt bewusst anzeigen', exact: true }).click();
    const proposal = page.getByTestId('employer-response-triage-proposal');
    await expect(proposal).toContainText('91 %');
    await expect(proposal).toContainText(`mail:${message.id}`);
    await expect(proposal).toContainText('Fallkandidaten – manuell bestätigen');
    await expect(proposal).toContainText('Follow-up – nicht geplant');
    await expect(proposal).toContainText('Antwortentwurf – nicht gesendet');
    await expect(proposal.getByRole('button')).toHaveCount(0);
    await expectAxeClean(page, '[data-testid="employer-response-triage-proposal"]');
  });

  test('renders typed company next-actions as sourced proposals without an execution control', async ({ page, agentApi }) => {
    const { artifact } = agentApi.seedNextActionsProposal();
    await openSection(page, 'Agent Center');
    const center = page.getByTestId('agent-orchestration-center');
    await expect(center).toContainText('application_coordinator');
    await expect(center).toContainText('quellen- und confidence-gebundene nächste Schritte');
    await center.getByRole('button', { name: 'Quell-Run prüfen', exact: true }).click();
    const artifacts = page.locator('.agent-artifact-list');
    await expect(artifacts).toContainText(artifact.kind);
    await artifacts.getByRole('button', { name: 'Inhalt bewusst anzeigen', exact: true }).click();
    const proposal = page.getByTestId('application-next-actions-proposal');
    await expect(proposal).toContainText('78 %');
    await expect(proposal).toContainText('tracking:fixture-event');
    await expect(proposal).toContainText('Konflikthinweise – manuell klären');
    await expect(proposal).toContainText('nicht geplant');
    await expect(proposal.getByRole('button')).toHaveCount(0);
    await expectAxeClean(page, '[data-testid="application-next-actions-proposal"]');
  });

  test('renders stable desktop, tablet and mobile pipeline baselines', async ({ page, agentApi }) => {
    agentApi.seedPipelineCaseWithApprovedRevision();
    const viewports = [
      { name: 'desktop', width: 1440, height: 1000 },
      { name: 'tablet', width: 900, height: 1100 },
      { name: 'mobile', width: 390, height: 844 }
    ];
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openSection(page, 'Mein Profil');
      await expect(page.getByTestId('style-profile-editor')).toContainText('Schreibstil sicher konfigurieren');
      await expect(page).toHaveScreenshot(`application-style-profile-${viewport.name}.png`, { fullPage: true });
      await openPipelineWorkbench(page);
      const workbench = page.getByTestId('case-pipeline-workbench');
      await expect(workbench.locator('.artifact-revision[data-lifecycle="approved"]')).toContainText('Signierter Pipeline-Nachweis');
      await expect(workbench.getByTestId('manual-review')).toHaveCount(0);
      await expect(workbench.getByTestId('application-topics').getByRole('combobox', { name: /SQL/ })).toBeVisible();
      await expect(page).toHaveScreenshot(`application-pipeline-${viewport.name}.png`, { fullPage: true });
    }
  });
});
