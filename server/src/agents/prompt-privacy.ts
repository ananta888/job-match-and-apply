import type { AgentConfigProfile } from './config-profile-store.js';

type Identity = { fullName: string; location: string; phone: string; email: string; linkedin: string };
type Fact = { field: string; value: string };

export function maskPrompt(text: string, rules: NonNullable<AgentConfigProfile['privacy']>,
  identities: readonly Identity[], facts: readonly Fact[]): string {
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
    if (rules.contact && /^(?:contact\.)?(?:email|phone|url)$/i.test(fact.field)) add(fact.value, 'Kontakt');
  }
  for (const term of rules.extra.split(/\r?\n/)) add(term, 'Privat');
  if (rules.contact) {
    text = text.replace(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/gi, '[E-Mail]')
      .replace(/(?:\+\d{1,3}|0\d{2,5})(?:[ ()/-]*\d){6,14}\b/g, '[Telefon]');
  }
  if (rules.address) {
    text = text.replace(/[\p{L}.-]+(?:straße|strasse|str\.|weg|platz|allee|gasse) +\d+[a-z]?\b/giu, '[Adresse]')
      .replace(/\b\d{5} +[\p{L}-]+/gu, '[Ort]');
  }
  for (const [value, label] of [...values].sort(([a],[b]) => b.length - a.length)) {
    const literal = JSON.stringify(value).slice(1,-1).replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(literal, 'giu'), '[' + label + ']');
  }
  return text;
}
