import { expect, test } from './support/agent-api.fixture';

for (const width of [390, 1440]) {
  test('configures DeepSeek and privacy in one save at ' + width, async ({page, agentApi}) => {
    await page.setViewportSize({width, height: 900});
    await page.route('**/api/agents/config-profile', async route => {
      if (route.request().method() !== 'GET') return route.fallback();
      const response = {source:'primary', profile:{schemaVersion:3, profileId:'safe-default', updatedAt:'2026-08-14T08:00:00.000Z',
        providers:[{provider:'openrouter', enabled:true, runtimeTarget:'linux'}], features:{}, budgets:{warningAtPercent:80}}};
      await route.fulfill({json:response});
    });
    let sent;
    await page.route('**/api/agents/providers/openrouter/credentials', async route => {
      sent = route.request().postDataJSON();
      await route.fulfill({json:{providerId:'openrouter',hasSecret:true,envKeys:['OPENROUTER_API_KEY']}});
    });
    await page.goto('/');
    await page.getByRole('button',{name:'KI einrichten'}).click();
    const form = page.locator('.ai-setup');
    await expect(form.getByLabel('Modell')).toHaveValue('deepseek/deepseek-v4.1-flash-1214');
    await form.getByLabel('Anbieter').selectOption({label:'DeepSeek direkt'});
    await expect(form.getByLabel('Modell')).toHaveValue('deepseek-flash');
    await expect(form.getByLabel('Basis-URL')).toHaveValue('https://api.deepseek.com');
    await form.getByLabel('API-Key').fill('synthetic');
    await form.getByLabel('Weitere Angaben').fill('Testfirma');
    expect(await form.evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(width);
    await form.getByRole('button',{name:'KI-Einstellungen speichern'}).click();
    await expect(form).toHaveCount(0);
    expect(sent).toMatchObject({expectedBaseUrl:'https://api.deepseek.com',env:{OPENROUTER_API_KEY:'synthetic'}});
    expect(agentApi.agentConfigProfileSaveRequests[0]).toMatchObject({profile:{privacy:{name:true,address:true,contact:true,extra:'Testfirma'}}});
    expect(JSON.stringify(agentApi.agentConfigProfileSaveRequests)).not.toContain('synthetic');
  });
}
