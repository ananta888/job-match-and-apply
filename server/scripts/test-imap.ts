import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setDefaultCACertificates } from 'node:tls';
import { setTimeout as delay } from 'node:timers/promises';
import { ImapFlow } from 'imapflow';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { MemoryConfigStore } from '../src/services/config-store.js';
import { EncryptedMailVault } from '../src/services/mail-vault.js';

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const root = await mkdtemp(join(tmpdir(), 'jma-imap-'));
let id = '';
try {
  id = docker('run', '--rm', '-d', '-p', '127.0.0.1::993', '-p', '127.0.0.1::143', 'jma-imap-test:local');
  const port = (n: number) => Number(docker('port', id, String(n)).split(':').pop());
  for (let attempt = 0; attempt < 60; attempt++) {
    await delay(250);
    if (docker('exec', id, 'sh', '-c', 'test -S /run/dovecot/auth-client && echo ready || echo waiting') === 'ready') break;
  }
  setDefaultCACertificates([docker('exec', id, 'cat', '/tmp/server.pem')]);
  const connection = {
    host: '127.0.0.1', port: port(993), secure: true,
    username: 'mailbox', secret: docker('exec', id, 'cat', '/tmp/password')
  };
  const client = new ImapFlow({
    host: connection.host, port: connection.port, secure: true, logger: false,
    auth: { user: connection.username, pass: connection.secret }
  });
  const folder = 'Bewerbungen/Rückmeldungen';
  const email = (name: string) => [
    'From: Job <hr@example.org>', 'To: me@example.org', 'Subject: ' + name,
    'Message-ID: <' + name + '@example.org>', '', 'Testnachricht', ''
  ].join('\r\n');
  await client.connect();
  try {
    await client.mailboxCreate(folder);
    await client.append('INBOX', email('Andere'));
    await client.append('INBOX', email('Privat'));
    await client.append(folder, email('Antwort'));
    const vault = new EncryptedMailVault(join(root, 'vault'), join(root, 'key'));
    const api = request(createApp(new MemoryConfigStore(), undefined, undefined, vault));
    for (const settings of [connection, { ...connection, port: port(143), secure: false }]) {
      await api.post('/api/mail/folders').send(settings).expect(200, ['INBOX', folder]);
    }
    assert.deepEqual(await vault.listAccounts(), []);
    const rejected = await api.post('/api/mail/folders').send({ ...connection, secret: 'invalid-test' }).expect(503);
    assert.ok(!rejected.text.includes('invalid-test'));
    console.log('TLS, STARTTLS, nested folder listing and failed login passed');
    const saved = await api.post('/api/mail/accounts').send({
      ...connection, label: 'Test', email: 'me@example.org', mailbox: folder
    }).expect(201);
    assert.equal(saved.body.enabled, false);
    assert.ok(!saved.text.includes(connection.secret));
    const base = '/api/mail/accounts/' + saved.body.id;
    await api.post(base + '/folders').send({}).expect(200, ['INBOX', folder]);
    const sync = (limit = 100) => api.post(base + '/sync').send({ confirmed: true, limit });
    const select = (mailbox: string) => api.put(base + '/mailbox').send({ mailbox });
    await sync().expect(409);
    await api.patch(base).send({ enabled: true, confirmed: true }).expect(200);
    await select('Fehlt').expect(503);
    assert.equal((await vault.listAccounts())[0]?.mailbox, folder);
    await sync().expect(200, { fetched: 1, added: 1, lastUid: 1 });
    assert.deepEqual((await vault.listMessages()).map(item => item.subject), ['Antwort']);
    await client.mailboxOpen(folder, { readOnly: true });
    assert.deepEqual(await client.search({ seen: false }, { uid: true }), [1]);
    await client.mailboxClose();
    await select('INBOX').expect(200);
    await sync(1).expect(200, { fetched: 1, added: 1, lastUid: 1 });
    await sync().expect(200, { fetched: 1, added: 1, lastUid: 2 });
    await select(folder).expect(200);
    await sync().expect(200, { fetched: 0, added: 0, lastUid: 1 });
    await client.append(folder, email('Nachtrag'));
    await sync().expect(200, { fetched: 1, added: 1, lastUid: 2 });
    assert.equal((await vault.listMessages()).length, 4);
    await client.mailboxDelete(folder);
    await client.mailboxCreate(folder);
    await client.append(folder, email('NeueMailbox'));
    await sync().expect(200, { fetched: 1, added: 1, lastUid: 1 });
    assert.equal((await vault.listMessages()).length, 5);
    console.log('Selected folder, unread flags, per-folder progress and repeat sync passed');
  } finally {
    await client.logout();
  }
} finally {
  if (id) docker('rm', '-f', id);
  await rm(root, { force: true, recursive: true });
}
