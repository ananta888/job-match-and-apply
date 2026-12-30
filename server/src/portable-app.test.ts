import express from 'express';
import request from 'supertest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPortableApp } from './portable-app.js';

describe('portable loopback UI', () => {
  let directory: string;
  let app: ReturnType<typeof createPortableApp>;
  let mutations = 0;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'jma-portable-test-'));
    await writeFile(join(directory, 'index.html'), '<html>local UI</html>');
    await writeFile(join(directory, 'main-test.js'), 'console.log("fake");');
    await writeFile(join(directory, '.private'), 'synthetic secret');
    const api = express();
    api.get('/api/health', (_, res) => res.json({ status: 'ok' }));
    api.post('/api/example', (_, res) => { mutations++; res.json({ ok: true }); });
    mutations = 0;
    app = createPortableApp(api, directory, 4201);
  });
  afterEach(async () => { await rm(directory, { recursive: true, force: true }); });
  const host = '127.0.0.1:4201';
  const origin = 'http://127.0.0.1:4201';
  it('serves the prebuilt UI and real API paths on one origin', async () => {
    expect((await request(app).get('/').set('Host', host)).text).toContain('local UI');
    expect((await request(app).get('/main-test.js').set('Host', host)).status).toBe(200);
    expect((await request(app).get('/api/health').set('Host', host)).body).toEqual({ status: 'ok' });
    expect((await request(app).get('/api/missing').set('Host', host)).status).toBe(404);
    expect((await request(app).get('/.private').set('Host', host)).status).not.toBe(200);
  });
  it('rejects DNS rebinding, foreign origins, cross-site navigation and unproven mutations', async () => {
    expect((await request(app).get('/').set('Host', 'example.invalid:4201')).status).toBe(403);
    expect((await request(app).post('/api/example').set('Host', host).set('Origin', 'https://example.invalid')).status).toBe(403);
    expect((await request(app).get('/api/health').set('Host', host).set('Sec-Fetch-Site', 'cross-site')).status).toBe(403);
    expect((await request(app).post('/api/example').set('Host', host)).status).toBe(403);
    expect(mutations).toBe(0);
    expect((await request(app).post('/api/example').set('Host', host).set('Origin', origin)).status).toBe(200);
    expect(mutations).toBe(1);
  });
});
