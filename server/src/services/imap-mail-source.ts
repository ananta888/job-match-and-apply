import { ImapFlow } from 'imapflow';
import type { ApplicationCase, CorrelatedMailMessage } from '../domain/models.js';
import type { EncryptedMailVault, MailAccountInput } from './mail-vault.js';
import { parseAndCorrelateMail } from './mail-correlation.js';
import { SafeHttpError } from './safe-http-error.js';

type Connection = Pick<MailAccountInput, 'host' | 'port' | 'secure' | 'username' | 'secret' | 'authType'>;

async function storedAccount(vault: EncryptedMailVault, id: string) {
  const account = await vault.getAccountSecret(id);
  if (!account) throw Object.assign(new Error('Mailkonto nicht gefunden.'), { statusCode: 404 });
  return account;
}

async function withImap<T>(account: Connection, operation: (client: ImapFlow) => Promise<T>): Promise<T> {
  const client = new ImapFlow({
    host: account.host, port: account.port, secure: account.secure,
    ...(!account.secure ? { doSTARTTLS: true } : {}),
    auth: account.authType === 'access_token'
      ? { user: account.username, accessToken: account.secret }
      : { user: account.username, pass: account.secret },
    logger: false, connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000
  });
  client.on('error', () => client.close());
  let connected = false;
  try {
    await client.connect();
    connected = true;
    return await operation(client);
  } catch {
    throw new SafeHttpError({
      statusCode: 503, stage: 'imap', errorCode: connected ? 'imap_mailbox_error' : 'imap_connection_error',
      publicDetail: connected
        ? 'Der IMAP-Ordner konnte nicht gelesen werden. Ordner und Zugriffsrechte prüfen.'
        : 'IMAP-Verbindung fehlgeschlagen. Server, Port, Verschlüsselung und Zugangsdaten prüfen.'
    });
  } finally {
    if (connected) await client.logout().catch(() => client.close());
    else client.close();
  }
}

export function listImapFolders(account: Connection): Promise<string[]> {
  return withImap(account, async client => {
    const paths = (await client.list())
      .filter(folder => folder.listed && ![...folder.flags].some(flag => /^\\(noselect|nonexistent)$/i.test(flag)))
      .map(folder => folder.path)
      .filter(path => path.length > 0 && path.length <= 1024 && !/[\r\n\0]/.test(path));
    return [...new Set(paths)].sort((a, b) => a === 'INBOX' ? -1 : b === 'INBOX' ? 1 : a.localeCompare(b, 'de'));
  });
}

export async function listStoredImapFolders(vault: EncryptedMailVault, id: string): Promise<string[]> {
  return listImapFolders(await storedAccount(vault, id));
}

export async function testImapAccount(vault: EncryptedMailVault, accountId: string, mailbox?: string) {
  const account = await storedAccount(vault, accountId);
  const path = mailbox ?? account.mailbox;
  return withImap(account, async client => {
    await client.mailboxOpen(path, { readOnly: true });
    return { status: 'connected', mailbox: path };
  });
}

export async function syncImapAccount(vault: EncryptedMailVault, accountId: string, applications: ApplicationCase[], limit = 100) {
  const account = await storedAccount(vault, accountId);
  if (!account.enabled) throw Object.assign(new Error('Mailkonto ist deaktiviert.'), { statusCode: 409 });
  const mailbox = account.mailbox;
  const messages: CorrelatedMailMessage[] = [];
  const cursor = await withImap(account, async client => {
    const folder = await client.mailboxOpen(mailbox, { readOnly: true });
    const uidValidity = String(folder.uidValidity);
    const previous = account.cursors?.find(item => item.mailbox === mailbox);
    let lastUid = previous && previous.uidValidity !== uidValidity ? 0 : account.lastUid ?? 0;
    const end = folder.uidNext ? folder.uidNext - 1 : undefined;
    if (folder.exists && (end === undefined || end > lastUid)) {
      const found = await client.search({ uid: `${lastUid + 1}:${end ?? '*'}` }, { uid: true });
      if (!found) throw new Error('imap_search_failed');
      const uids = found.filter(uid => uid > lastUid).sort((a, b) => a - b).slice(0, limit);
      if (uids.length) {
        for await (const item of client.fetch(uids, { uid: true, source: true }, { uid: true })) {
          if (!item.source) throw new Error('imap_message_unavailable');
          messages.push(await parseAndCorrelateMail(item.source, account.id, 'imap', applications));
          lastUid = Math.max(lastUid, item.uid);
        }
      }
    }
    return { mailbox, uidValidity, lastUid };
  });
  const added = await vault.saveImapBatch(account, cursor, messages);
  return { fetched: messages.length, added, lastUid: cursor.lastUid };
}
