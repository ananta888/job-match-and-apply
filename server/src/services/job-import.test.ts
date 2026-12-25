import request from 'supertest';
import {expect,it,vi} from 'vitest';
import {createApp} from '../app.js';
import {MemoryConfigStore} from './config-store.js';
import {MemoryWorkspaceStore} from './workspace-store.js';
import {MemoryAuditLogger} from './audit-logger.js';
import {exportDocument} from './document-export.js';
import * as documents from '../adapters/public-job-document.js';
import {previewJob} from './job-import.js';

const posting={title:'Mechatroniker (m/w/d)',hiringOrganization:{name:'Beispiel GmbH'},
  jobLocation:{address:{addressLocality:'Dresden'}},employmentType:'FULL_TIME',
  description:'<p>Wir suchen Verstärkung für die Werkstatt.</p><ul><li>Montage &amp; Wartung</li></ul>'};
const html='<html><head><title>Portal</title><script type="application/ld+json">'+
  JSON.stringify({'@graph':[{'@type':'JobPosting',...posting}]})+'</script></head><body><h1>Portal</h1></body></html>';

it('imports public posting data with editable fields, scores, deduplicates and respects company exclusions without search',async()=>{
  const workspace=new MemoryWorkspaceStore();
  const config=new MemoryConfigStore();
  const api=request(createApp(config,new MemoryAuditLogger(),workspace));
  const url='https://jobs.example.org/stellen/Mechanik%20und%20Elektrik?id=7';
  const fetch=vi.spyOn(documents,'fetchJobDocument').mockResolvedValue({data:Buffer.from(html),type:'text/html'});
  try {
    const {body}=await api.post('/api/jobs/preview').send({url}).expect(200);
    expect(fetch).toHaveBeenCalledWith(url);
    expect(body).toMatchObject({title:posting.title,company:'Beispiel GmbH',location:'Dresden',employmentType:'full_time'});
    expect(body.description).toContain('Montage & Wartung');
    expect(body.description).not.toContain('Portal');
    expect(await workspace.listJobInventory()).toHaveLength(0);
    const input={...body,url,location:'Leipzig'};
    const first=await api.post('/api/jobs/import').send(input).expect(200);
    expect(first.body.added).toBe(true);
    const again=await api.post('/api/jobs/import').send({...input,url:url+'&utm_source=test'}).expect(200);
    expect(again.body.added).toBe(false);
    const list=await api.get('/api/job-inventory').expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].job).toMatchObject({location:'Leipzig',sourceId:'manual',id:expect.stringMatching(/^job-[a-f0-9]+$/)});
    expect(list.body[0].match.score).toEqual(expect.any(Number));
    await api.put('/api/job-inventory/'+encodeURIComponent(first.body.key)+'/category').send({category:'apply'}).expect(200);
    const application=await api.post('/api/application-cases').send({identityId:(await config.load()).activeIdentityId,
      match:{job:list.body[0].job},documentType:'cover_letter'}).expect(201);
    expect(application.body.job.description).toBe(body.description);
    expect(await workspace.listSearchRuns()).toHaveLength(0);
    await api.put('/api/config/excluded-companies').send({expectedRevision:(await config.loadSnapshot()).revision,
      excludedCompanies:['Beispiel GmbH']}).expect(200);
    await api.post('/api/jobs/import').send({...input,url:''}).expect(409);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally { fetch.mockRestore(); }
});

it('reads saved HTML, text and a real PDF without uploading any document to a provider',async()=>{
  const api=request(createApp(new MemoryConfigStore(),new MemoryAuditLogger(),new MemoryWorkspaceStore()));
  const text='Maurer (m/w/d)\nFirma: Musterbau\nOrt: Köln\nWir suchen Erfahrung im Hochbau.';
  const pdf=await exportDocument(text,'pdf');
  for (const source of [{text},{fileName:'Anzeige.txt',base64:Buffer.from(text).toString('base64')},
    {fileName:'Stelle.pdf',base64:pdf.data.toString('base64')}]) {
    const {body}=await api.post('/api/jobs/preview').send(source).expect(200);
    expect(body).toMatchObject({title:'Maurer (m/w/d)',company:'Musterbau',location:'Köln'});
    expect(body.description).toContain('Erfahrung im Hochbau');
  }
  const saved=await api.post('/api/jobs/preview').send({fileName:'Anzeige.html',base64:Buffer.from(html).toString('base64')}).expect(200);
  expect(saved.body.title).toBe(posting.title);
  const generic=previewJob('<nav>Login</nav><main><h1>Leitung Vertrieb</h1><p>Sie planen Kampagnen.</p><script>alert()</script></main>',true);
  expect(generic.title).toBe('Leitung Vertrieb');
  expect(generic.description).not.toMatch(/Login|alert/);
  await api.post('/api/jobs/preview').send({fileName:'Kaputt.pdf',base64:'JVBERi0w'}).expect(422);
  await api.post('/api/jobs/preview').send({text:'Zu kurz'}).expect(422);
});

it('rejects credentials, special ports, non-public addresses and non-web URLs before opening a connection',async()=>{
  for (const link of ['http://127.1/','http://[::1]','https://user@jobs.example.com','file:///tmp/ad','http://localhost:3000','https://10.0.0.1']) {
    expect(()=>documents.publicJobLink(link)).toThrow();
  }
  for (const address of ['127.0.0.1','169.254.169.254','192.168.3.2','10.0.0.1','::1','::ffff:127.0.0.1','fc00::1','fe80::1']) {
    expect(documents.publicAddress(address)).toBe(false);
  }
  expect(documents.publicAddress('1.1.1.1')).toBe(true);
});
