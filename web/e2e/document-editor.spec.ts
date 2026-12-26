import AxeBuilder from '@axe-core/playwright';
import {test,expect} from './support/agent-api.fixture';

for (const cv of [false,true]) for (const width of [390,1440]) {
  const name=cv ? 'Lebenslauf' : 'Anschreiben';
  test('edits a single completed '+(cv?'CV':'letter')+' block with one request and restores it at '+width,async ({page,agentApi})=>{
    const application=cv ? agentApi.seedCvPipelineCase() : agentApi.seedPipelineCase();
    if (cv) agentApi.seedCvImport();
    await page.setViewportSize({width,height:960});
    await page.addInitScript(()=>localStorage.setItem('jobmatch.topicProvider','off'));
    const blocks = [name,'Mein Einstieg.','Mein Projekt.','Mein Schluss.'].map((text,i)=>({tag:i===0?'h1':cv&&i===2?'li':'p',text,original:text}));
    test.setTimeout(60000);
    let revision=0;
    let merge={revision:0,blocks:[] as {text:string}[]};
    const loaded:string[]=[];
    const calls:Record<string,unknown>[]=[];
    await page.route('**/api/agent-orchestrations/*/document**', async route=>{
      const req=route.request();
      if (req.url().includes('.pdf?')) {
        return route.fulfill({contentType:'application/pdf',headers:{'Content-Disposition':'attachment; filename='+name+'.pdf'},body:'%PDF-test'});
      }
      if (req.url().includes('/document/merge.html')) {
        return route.fulfill({contentType:'text/html',body:merge.blocks.map(b=>'<p>'+b.text+'</p>').join('')});
      }
      if (req.url().includes('/document/merge')) {
        if (req.method()==='PUT') merge={revision:merge.revision+1,blocks:req.postDataJSON().blocks};
        return route.fulfill({json:merge});
      }
      if (req.url().includes('/document.html')) return route.fulfill({contentType:'text/html',body:'<p>'+blocks[2].text+'</p>'});
      if (req.method()==='GET') {
        loaded.push(new URL(req.url()).pathname.split('/').at(-2)!);
        if (loaded.at(-1)!==loaded[0]) {
          const other=structuredClone(blocks);
          other[2].text=other[2].original='Dein Projekt.';
          other.splice(2,0,{tag:'p',text:'Mehr Kontext.',original:'Mehr Kontext.'});
          return route.fulfill({json:{revision:0,blocks:other}});
        }
      }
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
    const navigation=page.locator('nav[aria-label="Hauptnavigation"]');
    if (cv) {
      await navigation.getByRole('button',{name:'Lebenslauf',exact:true}).click();
      await page.locator('.cv-import-inventory').getByRole('button',{name:'Öffnen'}).click();
      await page.getByTestId('cv-confirm-adopt').click();
      await page.getByRole('navigation',{name:'Lebenslauf-Schritte'}).getByRole('button',{name:/Zielstelle/}).click();
      await page.getByTestId('cv-case-select').selectOption(application.id);
      await page.getByRole('button',{name:'Agentenkette öffnen →',exact:true}).click();
    } else {
      await navigation.getByRole('button',{name:'Bewerbung',exact:true}).click();
      await page.locator('.application-docs button.compact').first().click();
    }
    await page.getByTestId(cv?'cv-agent-start':'application-agent-start').click();
    const area=page.locator('app-document-editor');
    await expect(area.getByRole('heading',{name,exact:true})).toBeVisible();
    if (cv) await expect(area.getByRole('button',{name:/Listenpunkt 3 bearbeiten/})).toBeVisible();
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
    const audit=await new AxeBuilder({page}).include('app-document-editor').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
    expect(audit.violations).toEqual([]);
    {
      const first=loaded[0];
      const update=page.getByTestId('finalizer-update');
      await expect(page.getByRole('button',{name:'Alle fünf neu starten'})).toBeVisible();
      await update.getByLabel('Schreibstil für den Abschluss').selectOption('Kreativ');
      await update.getByLabel('Änderungswunsch').fill('Meine Projekte hervorheben');
      await update.getByRole('button',{name:'Nur Abschluss aktualisieren'}).click();
      await expect.poll(()=>loaded.at(-1)).not.toBe(first);
      await expect(page.locator('app-agent-progress .status-text').filter({hasText:'Übernommen'})).toHaveCount(4);
      expect(agentApi.orchestrationCreateRequests[1]).toMatchObject({
        reuseFrom:first,answerTone:'Kreativ',prompt:expect.stringContaining('Meine Projekte hervorheben')
      });
      const versions=page.locator('app-document-versions');
      await versions.getByRole('button',{name:/Versionen vergleichen/}).click();
      const dialog=versions.getByRole('dialog');
      const compare=dialog.locator('app-document-compare');
      await expect(compare.getByText('Mitte · Dein '+name,{exact:true})).toBeVisible();
      await expect(compare.locator('del')).toHaveText(['Mehr Kontext.','Dein']);
      await expect(compare.locator('ins')).toHaveText('Mein');
      expect(await dialog.getByLabel('Version B').inputValue()).toBe(first);
      expect(loaded.slice(-2)).toContain(first);
      await expect(compare.getByRole('button',{name:'B · Abschnitt 4 bearbeiten, Mein Projekt.'})).toBeVisible();
      const button=(name:string)=>compare.getByRole('button',{name,exact:true});
      await compare.getByLabel(/Nur Unterschiede/).check();
      await expect(compare.locator('.line')).toHaveCount(2);
      await button('Abschnitt 4 von B nach A').click();
      await expect(compare.locator('.line')).toHaveCount(1);
      await button('Rückgängig').click();
      await button('Abschnitt 4 von A nach B').click();
      await expect(compare.locator('.line')).toHaveCount(1);
      await button('Rückgängig').click();
      await button('Abschnitt 4 von B nach Mitte').click();
      await button('A ↔ Mitte').click();
      await expect(compare.locator('.line')).toHaveCount(1);
      await button('Mitte ↔ B').click();
      await expect(compare.locator('.line')).toHaveCount(1);
      await compare.getByLabel(/Nur Unterschiede/).uncheck();
      await button('Mitte · Abschnitt 4 bearbeiten, Mein Projekt.').click();
      const inline=compare.locator('app-document-editor');
      await inline.getByRole('button',{name:'Kreativ',exact:true}).click();
      await expect(inline.getByLabel(/Neuer Text/)).toHaveValue('Ein konkretes Projekt.');
      expect(calls.at(-1)).toMatchObject({index:2,revision:2,draft:'Mein Projekt.',tone:'Kreativ',
        neighbours:{previous:'Mehr Kontext.',next:'Mein Schluss.'}});
      await inline.getByRole('button',{name:'Abschnitt übernehmen'}).click();
      await button('Mitte speichern').click();
      await button('Mitte ansehen').click();
      await expect(compare.frameLocator('iframe').getByText('Ein konkretes Projekt.')).toBeVisible();
      await button('Zum Vergleich').click();
      await dialog.getByRole('button',{name:'Layout & Prompt'}).click();
      await expect(dialog.locator('iframe[sandbox]')).toHaveCount(3);
      await expect(dialog.getByLabel('Mitte verwenden')).toBeChecked();
      await expect(dialog.getByLabel('A verwenden')).not.toBeChecked();
      await expect(dialog.getByLabel('B verwenden')).not.toBeChecked();
      await expect(dialog.frameLocator('iframe[title="'+name+' · Mitte"]').getByText('Ein konkretes Projekt.')).toBeVisible();
      const pdf=dialog.locator('.center').getByRole('link',{name:'Als PDF speichern'});
      await expect(pdf).toHaveAttribute('download',name+'-Mitte.pdf');
      await expect(pdf).toHaveAttribute('href',/document\/merge\.pdf\?.*revision=1/);
      const downloaded=page.waitForEvent('download');
      await pdf.click();
      expect((await downloaded).suggestedFilename()).toMatch(/\.pdf$/);
      await dialog.getByRole('button',{name:'Abschnitte vergleichen'}).click();
      await dialog.getByRole('button',{name:'Schließen',exact:true}).click();
      await versions.getByRole('button',{name:/Versionen vergleichen/}).click();
      await expect(button('Mitte · Abschnitt 4 bearbeiten, Ein konkretes Projekt.')).toBeVisible();
      await expect(button('B · Abschnitt 4 bearbeiten, Mein Projekt.')).toBeVisible();
      expect(agentApi.orchestrationCreateRequests).toHaveLength(2);
      expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
      const review=await new AxeBuilder({page}).include('app-document-compare').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
      expect(review.violations).toEqual([]);
      await button('Alles aus B → Mitte').click();
      await dialog.getByRole('button',{name:'Layout & Prompt'}).click();
      await dialog.getByRole('button',{name:'Mitte speichern und verwenden'}).click();
      await expect(dialog.getByLabel('Mitte verwenden')).toBeChecked();
      const a=await dialog.getByLabel('Version A').inputValue();
      const b=await dialog.getByLabel('Version B').inputValue();
      if (width===1440) {
        await dialog.getByLabel('A verwenden').check();
        await dialog.getByLabel('B verwenden').check();
      }
      await dialog.getByLabel('Was soll die neue Fassung ändern?').fill('Mitte kürzen');
      await dialog.getByRole('button',{name:'Neue Fassung erstellen'}).click();
      await expect.poll(()=>agentApi.orchestrationCreateRequests.length).toBe(3);
      const refs=agentApi.orchestrationCreateRequests[2].variants!;
      expect(refs.map(source=>source.slot)).toEqual(width===1440 ? ['A','Mitte','B'] : ['Mitte']);
      expect(refs.find(source=>source.slot==='Mitte')).toMatchObject({id:a,peer:b,revision:2});
    }
  });
}
