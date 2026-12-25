import { createHmac } from 'node:crypto';
import type { AgentConfigProfile } from './config-profile-store.js';

type Identity = { fullName: string; location: string; phone: string; email: string; linkedin: string };
type Fact = { field: string; value: string };

export function maskPrompt(text: string, rules: NonNullable<AgentConfigProfile['privacy']>,
  identities: readonly Identity[], facts: readonly Fact[],
  substitute = (_value: string, label: string) => `[${label}]`): string {
  const values = new Map<string, string>();
  function add(value: string, label: string) {
    if (value?.trim()) values.set(value.trim(), label);
  }
  for (const person of identities) {
    if (rules.name) add(person.fullName, 'Name');
    if (rules.address) add(person.location, 'Adresse');
    if (rules.contact) for (const value of [person.email, person.phone, person.linkedin]) add(value, 'Kontakt');
  }
  for (const fact of facts) {
    if (rules.name && /^(?:profile\.)?(?:full_name|first_name|last_name|fullName)$/i.test(fact.field)) add(fact.value, 'Name');
    if (rules.address && /^(?:contact\.|profile\.)?(?:address|street|postal_code|city|location)$/i.test(fact.field)) add(fact.value, 'Adresse');
    if (rules.contact && /^(?:contact\.)?(?:email|phone|url|linkedin|portfolio|website)$/i.test(fact.field)) add(fact.value, 'Kontakt');
  }
  for (const term of rules.extra.split(/\r?\n/)) add(term, 'Privat');
  const literals = new Map<string, {value: string; label: string}>();
  for (const [value, label] of values) {
    for (const literal of [value, JSON.stringify(value).slice(1,-1)]) {
      literals.set(literal.toLowerCase(), {value, label});
    }
  }
  const patterns = [...literals.keys()].sort((a,b) => b.length - a.length)
    .map(value => value.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&'));
  if (rules.contact) patterns.push(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/u.source, /(?:\+\d{1,3}|0\d{2,5})(?:[ ()/-]*\d){6,14}\b/u.source);
  if (rules.address) patterns.push(/[\p{L}.-]+(?:straße|strasse|str\.|weg|platz|allee|gasse) +\d+[a-z]?\b/u.source, /\b\d{5} +[\p{L}-]+/u.source);
  if (!patterns.length) return text;
  return text.replace(new RegExp('\\[\\[P_[a-f0-9]{16}\\]\\]|' + patterns.join('|'), 'giu'), match => {
    if (match.startsWith('[[P_')) return match;
    const known = literals.get(match.toLowerCase());
    return substitute(known?.value ?? match, known?.label ?? (match.includes('@') ? 'E-Mail'
      : /^\d{5} /.test(match) ? 'Ort' : /^[+0]/.test(match) ? 'Telefon' : 'Adresse'));
  });
}

export interface DocumentPrivacy {
  key: string;
  rules: NonNullable<AgentConfigProfile['privacy']>;
  facts: Fact[];
}

export function prepareDocumentTask(text: string, privacy: DocumentPrivacy | undefined, identity: Identity | undefined, incognito: boolean) {
  const values = new Map<string, string>();
  const task = privacy ? maskPrompt(text, privacy.rules, identity ? [identity] : [], privacy.facts,
    incognito ? undefined : value => {
      const token = '[[P_' + createHmac('sha256', privacy.key).update(value).digest('hex').slice(0,16) + ']]';
      values.set(token, value);
      return token;
    }) : text;
  return { task, restore(line: string) {
    return line.replace(/\[\[P_[^\]]*(?:\]\]|$)/gi, token => {
      const value = values.get(token);
      if (!value) throw new Error('application_privacy_placeholder_unknown');
      return value;
    });
  } };
}
