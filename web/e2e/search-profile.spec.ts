import type { SearchProfile } from '../src/app/models';
import { expect, test } from './support/agent-api.fixture';

for (const width of [390, 1440]) {
  test(`CV search, towns, scoring and pinned default at ${width}px`, async ({ page, agentApi }) => {
    agentApi.seedPipelineCase();
    await page.setViewportSize({ width, height: 1000 });
    const profile: SearchProfile = {
      name: 'Aus Lebenslauf', query: 'Polier', regions: ['Halle'], radiusKm: 50, workModels: [],
      employmentTypes: [], mustHave: [], niceToHave: ['Betonbau'], exclude: [], sourceIds: ['arbeitsagentur']
    };
    await page.route('**/api/candidate-profile', route => route.fulfill({ json: {
      valid: true, profile: {}, claims: [], searchSuggestions: {
        initial: true, roles: ['Polier', 'Maurer'], places: ['Halle', 'Leipzig'], skills: ['Betonbau'], profile
      }
    } }));
    const saved: SearchProfile[] = [];
    await page.route('**/api/config/search-profile', route => {
      saved.push(route.request().postDataJSON().searchProfile);
      return route.fulfill({ json: { revision: 1 } });
    });
    const updates: string[][] = [];
    await page.route('**/api/config/excluded-companies', route => {
      const { excludedCompanies, expectedRevision } = route.request().postDataJSON();
      updates.push(excludedCompanies);
      return route.fulfill({ json: { revision: expectedRevision + 1, excludedCompanies } });
    });
    let submitted: SearchProfile | undefined;
    await page.route('**/api/jobs/search*', route => {
      submitted = route.request().postDataJSON();
      return route.fulfill({ json: { runId: 'demo', duplicateCount: 2, partialFailures: [], matches: [{
        job: { id: 'demo', sourceId: 'arbeitsagentur', workModel: 'onsite', employmentType: 'full_time', company: 'Beispiel', title: 'Maurer', location: 'Halle', skills: [], description: 'Betonbau' },
        accepted: true, searchPreferenceScore: 100, matchedMustHave: [], missingMustHave: [], matchedNiceToHave: ['Betonbau'],
        explanation: { factors: [{ label: 'Ort', detail: 'Umkreis Halle · 25 km', max: 30, points: 30 }], reasons: [], penalty: 0 }
      }] } });
    });
    await page.goto('/');
    await page.locator('nav[aria-label="Hauptnavigation"] button').filter({ hasText: 'Jobsuche' }).click();
    const editor = page.locator('app-search-profile');
    const query = editor.getByLabel('Beruf oder Bereich');
    await expect(query).toHaveValue('Polier');
    await editor.getByRole('button', { name: 'Maurer' }).click();
    await editor.getByRole('button', { name: /Leipzig/ }).click();
    await editor.getByRole('button', { name: '25', exact: true }).click();
    await editor.getByText('Suchscore anpassen').click();
    await editor.getByLabel('Ort', { exact: true }).fill('30');
    await page.getByRole('button', { name: 'Als Standard speichern' }).click();
    await expect(editor.getByRole('button', { name: 'Standard' })).toBeVisible();
    expect(saved[0]).toMatchObject({ query: 'Polier, Maurer', regions: ['Halle', 'Leipzig'], pinned: true, radiusKm: 25, scoring: { region: 30 } });
    await query.fill('Maurer');
    await page.getByRole('button', { name: 'Suche starten', exact: true }).click();
    await page.getByText('Warum 100 von 100 Punkten?').click();
    await expect(page.getByText('Umkreis Halle · 25 km')).toBeVisible();
    await expect(page.getByText('Doppelte Treffer zusammengeführt · 2')).toBeVisible();
    await page.getByRole('button', { name: 'Firma ausschließen', exact: true }).click();
    await expect(page.locator('.job-card')).toHaveCount(0);
    await expect(page.getByTestId('adopt-search-results')).toHaveCount(0);
    await page.getByText('Firmen ausschließen (1)', { exact: true }).click();
    await page.getByRole('button', { name: 'Beispiel wieder zulassen' }).click();
    await expect(page.locator('.job-card')).toHaveCount(1);
    await expect(page.getByTestId('adopt-search-results')).toBeVisible();
    await page.getByLabel('Firmenname').fill('Beispiel Bau GmbH');
    await page.getByLabel('Firmenname').press('Enter');
    await expect(page.getByRole('button', { name: 'Beispiel Bau GmbH wieder zulassen' })).toBeVisible();
    await expect(page.locator('.job-card')).toHaveCount(1);
    expect(updates).toEqual([['Beispiel'], [], ['Beispiel Bau GmbH']]);
    expect(submitted?.query).toBe('Maurer');
    expect(saved).toHaveLength(1);
    await editor.getByRole('button', { name: 'Standard' }).click();
    await expect(query).toHaveValue('Polier, Maurer');
    await editor.getByRole('button', { name: 'Allgemein' }).click();
    await expect(query).toHaveValue('');
    await editor.getByRole('button', { name: 'Mein Profil' }).click();
    await expect(query).toHaveValue('Polier');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
