import {it,expect} from 'vitest';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import request from 'supertest';
import {createApp} from '../app.js';
import {MemoryConfigStore} from './config-store.js';
import {ProfileLearningStore} from './profile-learning.js';

const change = {action:'record',event:{kind:'text',value:'answer',text:'Ich plane Schulungen.'}} as const;
it('keeps concurrent changes encrypted and isolated across restarts',async () => {
  const root = await mkdtemp(join(tmpdir(),'jma-learning-'));
  try {
    const store = new ProfileLearningStore(root);
    await Promise.all(Array.from({length:5},()=>store.access('p1',change)));
    for (const file of await readdir(root)) expect(await readFile(join(root,file),'utf8')).not.toContain(change.event.text);
    const restarted = new ProfileLearningStore(root);
    expect((await restarted.access('p1')).entries).toHaveLength(5);
    expect((await restarted.access('p2')).entries).toHaveLength(0);
    expect((await restarted.access('p1',{action:'clear',scope:'texts'})).entries.every(e=>!e.text)).toBe(true);
    await restarted.delete('p1');
    expect((await restarted.access('p1')).entries).toHaveLength(0);
  } finally { await rm(root,{force:true,recursive:true}); }
});

it('exposes personal texts only on request for the active real profile and respects opt-outs',async () => {
  const store = new MemoryConfigStore();
  const api = request(createApp(store));
  const path = '/api/profile-learning/p1';
  await api.get('/api/profile-learning/incognito-default').expect(409);
  await store.update(config=>({...config,activeIdentityId:'p1',identities:[...config.identities,
    {...config.identities[0]!,id:'p1',mode:'real' as const}]}));
  await api.get('/api/profile-learning/p2').expect(409);
  const result = await api.post(path).send(change).expect(200);
  expect(result.body.entries[0].hasText).toBe(true);
  expect(result.text).not.toContain(change.event.text);
  const data = (await api.get(path+'?texts=true').expect(200)).body;
  expect(data.entries[0].text).toBe(change.event.text);
  await api.post(path).send({action:'settings',changes:{margin:51}}).expect(400);
  await api.post(path).send({action:'remove',id:data.entries[0].id}).expect(200);
  await api.post(path).send({action:'settings',changes:{saveTexts:false,margin:50}}).expect(200);
  expect((await api.post(path).send(change)).body.entries[0].hasText).toBe(false);
  await api.post(path).send({action:'settings',changes:{mode:'off'}}).expect(200);
  const paused = (await api.post(path).send(change)).body;
  expect(paused.entries).toHaveLength(1);
  expect(paused.settings.margin).toBe(50);
});
