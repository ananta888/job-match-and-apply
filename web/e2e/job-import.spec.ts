import AxeBuilder from '@axe-core/playwright';
import {test,expect} from './support/agent-api.fixture';

for (const width of [390,1440]) {
  test('imports a single job without MCP and keeps the original URL on fallback at '+width,async ({page,agentApi})=>{
    agentApi.seedPipelineCase();
    await page.setViewportSize({width,height:925});
    const url='https://jobs.example.org/angebot';
    const job={title:'Leitung Vertrieb',company:'Beispiel GmbH',location:'Köln',description:'Verantwortung für den Vertrieb.',
      workModel:'unknown',employmentType:'full_time'};
    const saved:unknown[]=[];
    const requests:string[]=[];
    await page.route('**/api/jobs/preview',async route=>{
      const body=route.request().postDataJSON();
      requests.push(Object.keys(body)[0]);
      if (width===390 && body.url) return route.fulfill({status:422,json:{detail:'Die Seite ist geschützt.'}});
      return route.fulfill({json:job});
    });
    await page.route('**/api/jobs/import',route=>{
      saved.push(route.request().postDataJSON());
      return route.fulfill({json:{key:'key',title:job.title,category:'inbox',added:true}});
    });
    await page.goto('/');
    const nav=page.locator('nav[aria-label="Hauptnavigation"]');
    await nav.getByRole('button',{name:width===390?'Jobsuche':'Meine Jobs',exact:true}).click();
    await page.getByRole('button',{name:/Stelle hinzufügen/}).click();
    const dialog=page.getByRole('dialog',{name:'Stelle hinzufügen'});
    await dialog.getByLabel(/Link zur Stellenanzeige/).fill(url);
    await dialog.getByRole('button',{name:'Link lesen'}).click();
    if (width===390) {
      await expect(dialog.getByRole('alert')).toContainText('geschützt');
      await dialog.getByLabel('Anzeigentext oder HTML').fill(job.description);
      await dialog.getByRole('button',{name:'Text auslesen'}).click();
    }
    await expect(dialog.getByLabel('Original-Link (optional)')).toHaveValue(url);
    await dialog.getByLabel('Ort (optional)').fill('Bonn');
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    const review=await new AxeBuilder({page}).include('app-job-import dialog').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
    expect(review.violations).toEqual([]);
    await dialog.getByRole('button',{name:'In Meine Jobs speichern'}).click();
    await expect(page.getByText(/Leitung Vertrieb.*gespeichert/)).toBeVisible();
    expect(saved).toEqual([{...job,location:'Bonn',url}]);
    expect(requests).toEqual(width===390 ? ['url','text'] : ['url']);
    await page.getByRole('button',{name:/Stelle hinzufügen/}).click();
    await dialog.locator('summary').click();
    await dialog.locator('input[type=file]').setInputFiles({name:'job.html',mimeType:'text/html',buffer:Buffer.from('<h1>Leitung Vertrieb</h1>')});
    await expect(dialog.getByLabel('Stellentitel')).toHaveValue(job.title);
    expect(requests.at(-1)).toBe('fileName');
    await page.keyboard.press('Escape');
  });
}
