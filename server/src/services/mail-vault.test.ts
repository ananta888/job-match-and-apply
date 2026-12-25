import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EncryptedMailVault } from './mail-vault.js';

describe('encrypted mail vault', () => {
  it('keeps progress private and rejects stale syncs after changing or disabling a folder', async () => {
    const root = await mkdtemp(resolve(tmpdir(), 'mail-cursor-'));
    try {
      const vault = new EncryptedMailVault(resolve(root, 'vault.json'), resolve(root, 'vault.key'));
      const account = await vault.saveAccount({
        label: 'Test', email: 'me@example.org', host: 'imap.example.org', port: 993, secure: true,
        username: 'mailbox', secret: 'synthetic', authType: 'password', enabled: true, mailbox: 'INBOX'
      });
      const cursor = { mailbox: 'INBOX', uidValidity: '217', lastUid: 62 };
      await vault.saveImapBatch(account, cursor, []);
      await expect(vault.saveImapBatch(account, cursor, [])).rejects.toMatchObject({ statusCode: 409 });
      const [inbox] = await vault.listAccounts();
      if (!inbox) throw new Error('Stored account missing');
      expect(inbox).not.toHaveProperty('cursors');
      expect(inbox).not.toHaveProperty('secret');
      const other = await vault.selectMailbox(account.id, 'Jobs/Rückfragen');
      expect(other.lastUid).toBeUndefined();
      await expect(vault.saveImapBatch(inbox, cursor, [])).rejects.toMatchObject({ statusCode: 409 });
      await vault.saveImapBatch(other, { ...cursor, mailbox: other.mailbox, lastUid: 3 }, []);
      expect((await vault.selectMailbox(account.id, 'INBOX')).lastUid).toBe(62);
      await vault.setAccountEnabled(account.id, false);
      await expect(vault.saveImapBatch(inbox, cursor, [])).rejects.toMatchObject({ statusCode: 409 });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it('round-trips accounts without exposing or storing plaintext secrets', async () => {
    const root = await mkdtemp(resolve(tmpdir(), 'mail-vault-')); const file = resolve(root, 'vault.json');
    const vault = new EncryptedMailVault(file, resolve(root, 'vault.key'));
    const account = await vault.saveAccount({ label: 'Bewerbung', email: 'me@example.org', host: 'imap.example.org', port: 993, secure: true, username: 'me@example.org', secret: 'very-private-secret', authType: 'password', enabled: false, mailbox: 'INBOX' });
    expect(account).not.toHaveProperty('secret');
    expect(JSON.stringify(await vault.listAccounts())).not.toContain('very-private-secret');
    expect(await readFile(file, 'utf8')).not.toContain('very-private-secret');
    expect((await vault.getAccountSecret(account.id))?.secret).toBe('very-private-secret');
    expect((await vault.setAccountEnabled(account.id, true)).enabled).toBe(true);
  });
});
