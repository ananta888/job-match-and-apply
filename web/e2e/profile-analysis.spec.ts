import AxeBuilder from '@axe-core/playwright';
import {expect,test} from './support/agent-api.fixture';

for (const width of [390,1440]) {
  test('profile analysis explains automatic choices and adjusts timeouts at '+width, async ({page,agentApi})=>{
    agentApi.seedCvImport();
    await page.setViewportSize({width,height:960});
    const settings = {mode:'auto',threshold:3,limit:200,saveTexts:true,timing:true,margin:40,
      questions:'auto',tone:'auto',document:'auto'};
    await page.route('**/api/profile-learning/**',async route=>{
      const req = route.request();
      if (req.method() === 'POST') Object.assign(settings,req.postDataJSON().changes);
      const full = new URL(req.url()).searchParams.get('texts') === 'true';
      const at = '2026-12-25T10:00:00Z';
      const entries = [...Array.from({length:3},(_,i)=>({id:String(i),kind:'tone',value:'Kreativ',at})),
        {id:'3',kind:'text',value:'topic',at,hasText:true,text:full ? 'Eigener Text' : undefined}];
      const timings = [{connection:'DeepSeek direkt',model:'test',runtime:'linux',document:'cover_letter',node:'evidence',
        samples:[9000,11000,10000],median:10000,limit:10000+settings.margin*100,maximum:600000}];
      await route.fulfill({json:{entries,settings,timings:full ? timings : undefined}});
    });
    await page.goto('/');
    const identity = page.locator('.sidebar').getByRole('button',{name:'Inkognito'});
    await identity.click();
    await expect(identity).toHaveAttribute('aria-pressed','false');
    await page.getByRole('button',{name:'Technik & Tests',exact:true}).click();
    await page.getByRole('button',{name:'Profilanalyse',exact:true}).click();
    const area = page.locator('app-profile-analysis');
    await expect(area.locator('strong').first()).toHaveText('Kreativ');
    await area.getByText('Erweiterte Einstellungen').click();
    await area.getByText(/Zeitlimits der Agenten/).click();
    await expect(area.getByText('Richtwert 14 s')).toBeVisible();
    await area.getByRole('combobox',{name:'Reserve'}).selectOption({label:'50 %'});
    await expect(area.getByText('Richtwert 15 s')).toBeVisible();
    await area.locator('summary').filter({hasText:'Eigene Texte'}).click();
    await expect(area.getByText('Eigener Text')).toBeVisible();
    await area.getByText(/Häufigkeiten & Verlauf/).click();
    expect(await area.evaluate(el=>el.scrollWidth <= el.clientWidth+1)).toBe(true);
    const audit = await new AxeBuilder({page}).include('app-profile-analysis')
      .withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();
    expect(audit.violations).toEqual([]);
    await page.locator('nav[aria-label="Hauptnavigation"]').getByRole('button',{name:'Bewerbung',exact:true}).click();
    await expect(page.getByLabel('KI-Antwortstil für den nächsten Abgleich')).toHaveValue('Kreativ');
  });
}
