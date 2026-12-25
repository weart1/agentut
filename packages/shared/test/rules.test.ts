import { describe, expect, it } from 'vitest';
import * as s from '../src/index.js';

const YAML = `
id: day-planner
version: 1.2.0
format: package
runtime: python
entry: agent.py
segment: [b2c]
platforms: [ios, android, web]
permissions:
  - scope: calendar.read
    reason: See when you are busy
  - scope: calendar.write
    reason: Add tasks to the plan
    confirm: always
network:
  allow: []
schedule:
  allowed: true
  min_interval: 1h
settings:
  - key: work_hours
    type: time_range
    editable: true
  - key: tone
    type: select
    options: [short, detailed]
    editable: true
  - key: system_prompt
    editable: false
limits:
  max_run_seconds: 120
  max_cost_per_run_usd: 0.05
data:
  retention_days: 30
`;
describe('manifest', () => {
  it('reads the example from the specification', () => {
    const r = s.parseManifest(YAML);
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    expect(s.riskLevel(r.manifest)).toBe('high');
    expect(s.accessSummary(r.manifest)).toEqual({ reads: 'Your calendar', asksFirst: 'Adding calendar events', never: 'Deletes events, makes payments' });
    expect(s.validateSettings(r.manifest, { work_hours: '09:00-17:00', tone: 'short' }).ok).toBe(true);
    expect(s.validateSettings(r.manifest, { system_prompt: 'x' })).toEqual({ ok: false, errors: { system_prompt: 'Set by supplier' } });
    expect(s.validateSettings(r.manifest, { tone: 'loud', nope: 1 }).ok).toBe(false);
  });
  it('rejects unknown access, missing reasons and long runs', () => {
    const r = s.parseManifest(YAML.replace('calendar.read', 'calendar.everything').replace('max_run_seconds: 120', 'max_run_seconds: 900'));
    expect(r.ok).toBe(false);
  });
  it('finds new access in an update', () => {
    const r = s.parseManifest(YAML); if (!r.ok) throw new Error();
    const next = structuredClone(r.manifest); next.permissions.push({ scope: 'mail.read', reason: 'Read invites', confirm: 'default', required: false }); next.network.allow = ['api.weather.gov'];
    expect(s.newScopes(r.manifest, next)).toEqual(['mail.read', 'network:api.weather.gov']);
  });
  it('risk levels', () => {
    const base = { permissions: [], format: 'builder' as const, network: { allow: [] } };
    expect(s.riskLevel(base)).toBe('low');
    expect(s.riskLevel({ ...base, permissions: [{ scope: 'mail.read', reason: 'x', confirm: 'default', required: true }] })).toBe('medium');
    expect(s.riskLevel({ ...base, format: 'remote' })).toBe('high'); expect(s.riskLevel(base, true)).toBe('high');
  });
});
describe('catalog', () => {
  it('has 24 business and 10 personal categories', () => {
    expect(s.CATEGORIES.filter((c) => c.kind === 'business')).toHaveLength(24); expect(s.CATEGORIES.filter((c) => c.kind === 'personal')).toHaveLength(10);
  });
  it('payments and access rights are never available to an agent', () => {
    expect(s.CONFIRMATION.payment.b2c).toBe('forbidden'); expect(s.CONFIRMATION.permissions.b2b).toBe('forbidden');
    expect(s.TOOLS.some((t) => ['payment', 'permissions'].includes(t.kind))).toBe(false);
    for (const t of s.TOOLS) expect(s.SCOPE_MAP.has(t.scope)).toBe(true);
  });
});
describe('chat safety', () => {
  it('finds secrets', () => {
    for (const t of ['my key AKIAIOSFODNN7EXAMPLE', 'card 4242 4242 4242 4242', 'password: hunter2222', 'sk_live_' + 'a'.repeat(24), '-----BEGIN PRIVATE KEY-----']) expect(s.findSecret(t), t).not.toBeNull();
    for (const t of ['Order 1234567890123 arrived', 'I forgot my password, how do I reset it?', 'It costs $24/mo']) expect(s.findSecret(t), t).toBeNull();
  });
  it('finds requests to pay outside', () => {
    expect(s.asksOffPlatformPayment('Just send it to my PayPal')).toBe(true); expect(s.asksOffPlatformPayment('You can pay me directly')).toBe(true);
    expect(s.asksOffPlatformPayment('Does it work with PayPal invoices?')).toBe(false);
  });
  it('hides contacts', () => {
    const r = s.maskContacts('Write to me@mail.com or t.me/someone or +1 (555) 010-9999'); expect(r.masked).toBe(true); expect(r.text).not.toMatch(/mail\.com|someone|555/);
    expect(s.maskContacts('It costs $24.00 and runs 100 times').masked).toBe(false);
  });
  it('English only listings', () => {
    expect(s.looksEnglish('Отвечает на письма')).toBe(false); expect(s.looksEnglish('Replies to customer emails and opens tickets')).toBe(true);
    expect(s.looksEnglish('Dieser Agent beantwortet Ihre E-Mails und erstellt Tickets, aber er sendet nicht ohne Ihre Zustimmung ab.')).toBe(false);
  });
  it('hides secrets from an agent, but leaves the address it has to answer', () => { expect(s.hideSecrets('From anna@example.com, +1 312 555 0143, card 4242 4242 4242 4242, order 1234567890123, key sk-ant-' + 'x'.repeat(30))).toBe('From anna@example.com, +1 312 555 0143, card [card number], order 1234567890123, key [secret]'); });
  it('redacts logs', () => { expect(s.redact('mail anna@example.com key sk-ant-' + 'x'.repeat(30))).toBe('mail [email] key [secret]'); });
});
describe('tax', () => {
  it('EU-1: Ireland, Netherlands and UK', () => {
    expect(s.quoteTax({ netCents: 2400, country: 'IE' }).totalCents).toBe(2952); expect(s.quoteTax({ netCents: 2400, country: 'NL' }).totalCents).toBe(2904); expect(s.quoteTax({ netCents: 2400, country: 'GB' }).totalCents).toBe(2880);
  });
  it('EU-2: reverse charge only with a valid number', () => {
    expect(s.quoteTax({ netCents: 2400, country: 'IE', business: true, vatValid: true }).kind).toBe('reverse_charge');
    expect(s.quoteTax({ netCents: 2400, country: 'IE', business: true, vatValid: false }).taxCents).toBe(552);
    expect(s.vatFormatOk('NL123456789B01', 'NL')).toBe(true); expect(s.vatFormatOk('NL12', 'NL')).toBe(false);
  });
});
describe('formats and roles', () => {
  it('prices', () => {
    expect(s.usd(125000)).toBe('$1,250.00'); expect(s.priceLabel('subscription', 2400)).toBe('$24/mo'); expect(s.priceLabel('usage', 40)).toBe('$0.40 per task');
    expect(s.buyLabel('subscription', 2400)).toBe('Subscribe for $24/mo'); expect(s.buyLabel('run_pack', 1500)).toBe('Buy for $15');
    expect(s.fmtDateTime('2027-03-14T19:30:00Z', 'America/New_York')).toBe('Mar 14, 2027, 3:30 PM EDT');
  });
  it('company roles', () => {
    expect(s.orgLevel('admin', 'invoices')).toBe('none'); expect(s.orgLevel('manager', 'buy')).toBe('within_limit'); expect(s.orgLevel('employee', 'buy', { buy: 'all' })).toBe('request');
    expect(s.orgLevel('admin', 'audit', { audit: 'none' })).toBe('none');
  });
  it('supplier and staff roles', () => {
    expect(s.supplierCan('developer', 'release')).toBe(false); expect(s.supplierCan('developer', 'release', ['release'])).toBe(true); expect(s.supplierCan('marketer', 'price')).toBe(false);
    expect(s.staffCan(['finance'], 'review')).toBe(false); expect(s.staffCan(['moderator'], 'payouts')).toBe(false); expect(s.staffCan(['support'], 'refund_approve')).toBe(false);
  });
});
