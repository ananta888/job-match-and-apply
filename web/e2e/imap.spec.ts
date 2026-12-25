import { expect, test } from './support/agent-api.fixture';

for (const width of [390, 1440]) {
  test('selects and changes the IMAP folder at ' + width, async ({ page, agentApi }) => {
    await page.setViewportSize({ width, height: 900 });
    const folder = 'Bewerbungen/Rückmeldungen';
    const email = 'me@example.org';
    const account = { id: 'mail', label: email, email, host: 'imap.example.org', port: 993, mailbox: folder, enabled: false };
    const folders = ['INBOX', folder];
    let saved = false;
    await page.route('**/api/mail/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/api/mail/folders') {
        expect(request.postDataJSON()).toMatchObject({ username: email, secret: 'synthetic', secure: true, port: 993 });
        return route.fulfill({ json: folders });
      }
      if (path === '/api/mail/accounts') {
        if (request.method() === 'GET') return route.fulfill({ json: saved ? [account] : [] });
        expect(request.postDataJSON()).toMatchObject({ mailbox: folder, enabled: false, username: email, label: email });
        saved = true;
        return route.fulfill({ status: 201, json: account });
      }
      if (path === '/api/mail/accounts/mail/folders') {
        expect(request.postDataJSON()).toEqual({});
        return route.fulfill({ json: folders });
      }
      if (path === '/api/mail/accounts/mail/mailbox') {
        expect(request.method()).toBe('PUT');
        expect(request.postDataJSON()).toEqual({ mailbox: 'INBOX' });
        account.mailbox = 'INBOX';
        return route.fulfill({ json: account });
      }
      return route.fallback();
    });
    const open = async () => {
      await page.goto('/');
      await page.getByRole('navigation', { name: 'Hauptnavigation' }).getByText('Firmen & Antworten').click();
    };
    await open();
    const panel = page.getByRole('article', { name: 'IMAP-Konto' });
    await panel.getByLabel('E-Mail', { exact: true }).fill(email);
    await panel.getByLabel('IMAP-Server').fill(account.host);
    await panel.getByLabel('Passwort', { exact: true }).fill('synthetic');
    await panel.getByRole('button', { name: 'Verbinden und Ordner laden' }).click();
    await panel.getByRole('combobox', { name: 'IMAP-Ordner' }).selectOption({ label: folder });
    await panel.getByRole('button', { name: 'Konto speichern' }).click();
    await expect(panel.getByLabel('Abrufordner')).toHaveValue(folder);
    await expect(panel.getByText('IMAP-Ordner manuell')).toHaveCount(0);
    await panel.getByText('Weiteres Konto hinzufügen').click();
    await expect(panel.getByLabel('Passwort', { exact: true })).toHaveValue('');
    await expect(panel.getByLabel('E-Mail', { exact: true })).toHaveValue('');
    await panel.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(panel.getByText('Jetzt abrufen')).toHaveCount(0);
    expect(await panel.evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(width);
    await open();
    await panel.getByRole('button', { name: 'Ordner laden', exact: true }).click();
    await panel.getByLabel('Abrufordner').selectOption({ label: 'INBOX' });
    await expect.poll(() => account.mailbox).toBe('INBOX');
    await expect(panel.getByLabel('Abrufordner')).toHaveValue('INBOX');
  });
}
