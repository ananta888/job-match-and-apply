import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './support/agent-api.fixture';

for (const width of [390, 1440]) {
  test('diagnoses search and the selected agent without passing personal data at ' + width, async ({ page, agentApi }) => {
    agentApi.seedReadyMcpRuntime();
    await page.setViewportSize({ width, height: 900 });
    const calls: unknown[] = [];
    await page.route('**/api/capabilities', route => route.fulfill({ json: {
      compatible: true, contractVersion: '1.0', sources: [
        { id: 'arbeitsagentur', name: 'Arbeitsagentur', enabled: true },
        { id: 'stepstone', name: 'StepStone', enabled: true }
      ]
    } }));
    await page.route('**/api/diagnostics/*', route => {
      if (route.request().method() === 'GET') return route.fallback();
      calls.push(route.request().postDataJSON());
      return route.fulfill({ json: calls.length === 1 ? { code: 'policy' }
        : calls.length === 2 ? { code: 'ok', count: 8, elapsedMs: 120 }
        : { code: 'ok', model: 'test-model', protocol: 'fixture-jsonl', elapsedMs: 250 } });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Technik & Tests', exact: true }).click();
    const area = page.locator('app-technical-diagnostics');
    const testModel = area.getByRole('button', { name: 'Modell testen' });
    await expect(testModel).toBeEnabled();
    expect(calls).toEqual([]);
    const search = area.getByRole('button', { name: 'Suche testen' });
    await search.click();
    await expect(area.getByText(/Portalzugriff ist gesperrt/)).toBeVisible();
    await area.getByLabel('Quelle für die Probesuche').selectOption('stepstone');
    await expect(area.getByText(/Portalzugriff ist gesperrt/)).toHaveCount(0);
    await search.click();
    await expect(area.getByText(/Suche erfolgreich · 8 Treffer/)).toBeVisible();
    await testModel.click();
    await expect(area.getByText(/Prüfcode korrekt/)).toBeVisible();
    expect(calls).toEqual([{ sourceId: 'arbeitsagentur' }, { sourceId: 'stepstone' },
      { providerId: 'codex-exec', runtimeTarget: 'windows' }]);
    await area.getByText('StepStone mit Browser ergänzen').click();
    await expect(area.getByText(/npm run setup:stepstone/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const audit = await new AxeBuilder({ page }).include('app-technical-diagnostics').analyze();
    expect(audit.violations.map(v => v.id)).toEqual([]);
    const run = {id:'test-run', workflow:'application-topic-groups', provider:'DeepSeek', model:'test-model',
      state:'succeeded', started:'2026-12-01T10:20:30Z', elapsedMs:312, size:320, truncated:false};
    await page.route('**/api/diagnostics/runs', route => route.fulfill({json:[run]}));
    await page.route('**/api/diagnostics/runs/test-run', route => route.fulfill({json:{...run,
      input:'Auftrag\n' + JSON.stringify({topics:[{topic:'cloud-architect'}],claims:[{id:0,statement:'Planung'}],previous:{groups:[]}})}}));
    await area.getByRole('button', { name:'Laufanalyse' }).click();
    await expect(area.getByText('test-model', {exact:true})).toBeVisible();
    await area.getByText(/Deterministische Voranalyse/).click();
    await expect(area.getByText(/cloud-architect/).first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const runsAudit = await new AxeBuilder({ page }).include('app-run-analysis').analyze();
    expect(runsAudit.violations.map(v => v.id)).toEqual([]);
    await area.getByRole('button', { name: 'Techniktests' }).click();
    await area.getByRole('button', { name: 'Quellen & MCP' }).click();
    await expect(page.getByTestId('mcp-runtime-panel')).toBeVisible();
  });
}
