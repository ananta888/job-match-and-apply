import AxeBuilder from '@axe-core/playwright';
import {test,expect} from './support/agent-api.fixture';

for (const width of [390,1440]) {
  test('edits a single completed letter block with one request and restores it at '+width,async ({page,agentApi})=>{
    agentApi.seedPipelineCase();
    await page.setViewportSize({width,height:960});
    await page.addInitScript(()=>localStorage.setItem('jobmatch.topicProvider','off'));
    const blocks = ['Bewerbung','Mein Einstieg.','Mein Projekt.','Mein Schluss.'].map((text,i)=>({tag:i?'p':'h1',text,original:text}));
    let revision=0;
    const loaded:string[]=[];
    const calls:Record<string,unknown>[]=[];
    await page.route('**/api/agent-orchestrations/*/letter**', async route=>{
      const req=route.request();
      if (req.url().includes('/letter.html')) return route.fulfill({contentType:'text/html',body:'<p>'+blocks[2].text+'</p>'});
      if (req.method()==='GET') loaded.push(new URL(req.url()).pathname.split('/').at(-2)!);
      if (req.method()==='POST') {
        calls.push(req.postDataJSON());
        const responses = ['Ein konkretes Projekt.','Mein Projekt kennt den Feierabend nur vom Hörensagen.',
          'Mein Projekt kennt den Feierabend nur vom Hörensagen.','Mein Projekt.','Klar und einfach.'];
        return route.fulfill({json:{analysisId:'test',text:responses[calls.length-1] ?? 'Ein konkretes Projekt.'}});
      }
      if (req.method()==='PUT') {
        const change=req.postDataJSON();
        blocks[change.index].text=change.text ?? blocks[change.index].original;
        revision++;
      }
      return route.fulfill({json:{revision,blocks}});
    });
    await page.goto('/');
    const toggle=page.locator('.sidebar').getByRole('button',{name:'Inkognito'});
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed','false');
    await page.locator('nav[aria-label="Hauptnavigation"]').getByRole('button',{name:'Bewerbung',exact:true}).click();
    await page.locator('.application-docs button.compact').first().click();
    await page.getByTestId('application-agent-start').click();
    const area=page.locator('app-letter-editor');
    await area.getByText('Mein Projekt.',{exact:true}).click({timeout:15000});
    await area.getByLabel('Was soll sich ändern?').fill('Den Nutzen kurz erklären');
    await area.getByRole('button',{name:'Kreativ',exact:true}).click();
    const draft=area.getByLabel(/Neuer Text/);
    await expect(draft).toHaveValue('Ein konkretes Projekt.');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({mode:'rewrite',tone:'Kreativ',index:2,revision:0,instruction:'Den Nutzen kurz erklären'});
    await expect(area.getByText('Mein Projekt.',{exact:true})).toBeVisible();
    await area.getByRole('button',{name:'Lustig',exact:true}).click();
    await expect(draft).toHaveValue('Mein Projekt kennt den Feierabend nur vom Hörensagen.');
    expect(calls[1]).not.toHaveProperty('draft');
    await area.getByRole('button',{name:'Förmlich',exact:true}).click();
    await expect(area.getByText(/identisch mit dem bisherigen Vorschlag/)).toBeVisible();
    await expect(draft).toHaveValue('Mein Projekt kennt den Feierabend nur vom Hörensagen.');
    await area.getByRole('button',{name:'Lustig',exact:true}).click();
    await expect(area.getByText(/identisch mit dem gespeicherten Abschnitt/)).toBeVisible();
    expect(calls[3]).toMatchObject({tone:'Lustig',variation:1});
    await draft.fill('Meine eigene Grundlage.');
    await area.getByRole('button',{name:'Kurz und direkt',exact:true}).click();
    await expect(draft).toHaveValue('Klar und einfach.');
    expect(calls[4]).toMatchObject({draft:'Meine eigene Grundlage.'});
    await draft.fill('Mein bearbeitetes Projekt.');
    await area.getByRole('button',{name:'Abschnitt übernehmen'}).click();
    await expect(area.getByText('Mein bearbeitetes Projekt.',{exact:true})).toBeVisible();
    await expect(area.getByText('Mein Einstieg.',{exact:true})).toBeVisible();
    await expect(area.getByText('Mein Schluss.',{exact:true})).toBeVisible();
    await area.getByRole('button',{name:'Layout',exact:true}).click();
    await expect(area.frameLocator('iframe').getByText('Mein bearbeitetes Projekt.')).toBeVisible();
    await area.getByRole('button',{name:'Abschnitte',exact:true}).click();
    await area.getByRole('button',{name:'Rückgängig'}).click();
    await expect(area.getByText('Mein Projekt.',{exact:true})).toBeVisible();
    await area.getByRole('button',{name:'Neu schreiben'}).click();
    await expect(draft).toHaveValue('Ein konkretes Projekt.');
    expect(calls[5]).toMatchObject({mode:'regenerate',index:2,revision:2});
    expect(agentApi.orchestrationCreateRequests).toHaveLength(1);
    expect(await area.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    const audit=await new AxeBuilder({page}).include('app-letter-editor').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
    expect(audit.violations).toEqual([]);
    if (width===1440) {
      const first=loaded[0];
      await page.getByTestId('application-agent-start').click();
      await expect.poll(()=>loaded.at(-1)).not.toBe(first);
      const versions=page.locator('app-document-versions');
      await versions.getByRole('button',{name:/Versionen vergleichen/}).click();
      const dialog=versions.getByRole('dialog');
      const slot=(await dialog.getByLabel('Version A').inputValue())===first ? 'A':'B';
      await dialog.getByRole('button',{name:'Abschnitte von '+slot+' bearbeiten'}).click();
      await expect.poll(()=>loaded.at(-1)).toBe(first);
      await expect(area.getByText('Mein Projekt.',{exact:true})).toBeVisible();
    }
  });
}
