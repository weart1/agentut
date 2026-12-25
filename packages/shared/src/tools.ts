import { z } from 'zod';

/**
 * The tool catalogue is the single list of things an agent may ask the platform to do.
 * An agent never talks to a service itself: it names a tool, the tool gateway checks and executes it.
 */
export const ACTION_KINDS = [
  'read', 'draft', 'send_one', 'send_bulk', 'delete', 'publish', 'modify_record', 'payment', 'permissions',
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export type ConfirmRule = 'never' | 'first_time' | 'always' | 'forbidden' | 'by_rule' | 'responsible';

/** "Actions that need confirmation" table from the specification (tab 7). */
export const CONFIRMATION: Record<ActionKind, { b2c: ConfirmRule; b2b: ConfirmRule; preapprove: 'yes' | 'known_recipient' | 'b2b_with_limit' | 'no' }> = {
  read: { b2c: 'never', b2b: 'never', preapprove: 'yes' },
  draft: { b2c: 'never', b2b: 'never', preapprove: 'yes' },
  send_one: { b2c: 'always', b2b: 'by_rule', preapprove: 'known_recipient' },
  send_bulk: { b2c: 'always', b2b: 'responsible', preapprove: 'no' },
  delete: { b2c: 'always', b2b: 'responsible', preapprove: 'no' },
  publish: { b2c: 'always', b2b: 'by_rule', preapprove: 'b2b_with_limit' },
  modify_record: { b2c: 'first_time', b2b: 'by_rule', preapprove: 'yes' },
  payment: { b2c: 'forbidden', b2b: 'forbidden', preapprove: 'no' },
  permissions: { b2c: 'forbidden', b2b: 'forbidden', preapprove: 'no' },
};

/** These kinds need a fresh sign-in before a person may approve them (screen B-22). */
export const REAUTH_KINDS: ActionKind[] = ['delete', 'send_bulk', 'payment'];

export interface ScopeInfo {
  scope: string;
  service: string;
  kind: ActionKind;
  label: string;
  /** Finishes the sentence "Reads: …", "Asks first: …" or "Never: …". */
  phrase: string;
  neverPhrase: string;
}

const scope = (s: string, service: string, kind: ActionKind, label: string, phrase: string, neverPhrase: string): ScopeInfo => ({ scope: s, service, kind, label, phrase, neverPhrase });

export const SCOPES: ScopeInfo[] = [
  scope('calendar.read', 'calendar', 'read', 'See your calendar', 'your calendar', 'reads your calendar'),
  scope('calendar.write', 'calendar', 'modify_record', 'Add and change events', 'adding calendar events', 'changes your calendar'),
  scope('calendar.delete', 'calendar', 'delete', 'Delete events', 'deleting events', 'deletes events'),
  scope('mail.read', 'mail', 'read', 'Read your email', 'your inbox', 'reads your email'),
  scope('mail.draft', 'mail', 'draft', 'Create drafts', 'your drafts folder', 'creates drafts'),
  scope('mail.send', 'mail', 'send_one', 'Send an email', 'sending a reply', 'sends emails'),
  scope('mail.send_bulk', 'mail', 'send_bulk', 'Send to many people', 'sending to many people', 'sends mass emails'),
  scope('mail.delete', 'mail', 'delete', 'Delete email', 'deleting emails', 'deletes emails'),
  scope('files.read', 'files', 'read', 'Read chosen files', 'the files you choose', 'opens your files'),
  scope('files.write', 'files', 'modify_record', 'Create and edit files', 'saving a file', 'changes your files'),
  scope('files.delete', 'files', 'delete', 'Move files to trash', 'moving files to trash', 'deletes files'),
  scope('chat.read', 'chat', 'read', 'Read team chat', 'the channels you choose', 'reads your team chat'),
  scope('chat.send', 'chat', 'send_one', 'Post a chat message', 'posting a message', 'posts messages'),
  scope('crm.read', 'crm', 'read', 'See CRM records', 'your CRM contacts and deals', 'opens your CRM'),
  scope('crm.write', 'crm', 'modify_record', 'Change CRM records', 'updating a CRM record', 'changes CRM records'),
  scope('shop.read', 'shop', 'read', 'See store orders and stock', 'your orders and stock', 'opens your store'),
  scope('shop.write', 'shop', 'modify_record', 'Change store records', 'updating an order or product', 'changes your store'),
  scope('code.read', 'code', 'read', 'Read repositories and issues', 'your repositories and issues', 'reads your code'),
  scope('code.write', 'code', 'publish', 'Comment on issues and reviews', 'posting a review comment', 'pushes code'),
  scope('social.publish', 'social', 'publish', 'Publish a post', 'publishing a post', 'publishes posts'),
  scope('webhook.send', 'webhook', 'send_one', 'Send data to your webhook', 'sending data to your webhook', 'sends data to other systems'),
  scope('knowledge.read', 'knowledge', 'read', 'Search files you add to this agent', 'files you add to this agent', 'searches your knowledge files'),
  scope('device.photos', 'device', 'read', 'Look at chosen photos on your phone', 'photos you choose on your phone', 'opens your photos'),
  scope('device.calendar', 'device', 'read', 'See events in the calendar of your phone', 'events in the calendar of your phone', 'opens the calendar of your phone'),
  scope('device.contacts', 'device', 'read', 'Look at contacts on your phone', 'contacts on your phone', 'opens your contacts'),
  scope('device.folder_read', 'device', 'read', 'See files in folders you choose on your computer', 'files in folders you choose on your computer', 'opens folders of your computer'),
  scope('device.folder_write', 'device', 'modify_record', 'Prepare changes of files on your computer', 'every change of files on your computer', 'changes files on your computer'),
  scope('payment.create', 'payment', 'payment', 'Make a payment', 'making a payment', 'makes payments'),
  scope('access.change', 'access', 'permissions', 'Change access rights', 'changing access rights', 'changes access rights'),
];
/** These rights work without an account of another service: files of the agent and data that the phone adds to a task or the computer shows to a local agent. */
export const withoutAccount = (service: string) => service === 'knowledge' || service === 'device';
export const SCOPE_MAP = new Map(SCOPES.map((s) => [s.scope, s]));

export interface ToolDef {
  name: string;
  scope: string;
  kind: ActionKind;
  description: string;
  params: z.ZodObject;
  /** Who or what the action touches; shown on the approval screen and used for "known recipient". */
  recipient?: (p: any) => string;
  summary: (p: any) => string;
  reversible: boolean;
  /** Result contains private content, which starts data-flow tracking. */
  privateData?: boolean;
  /** The field with a text that other people will read. It carries the mark of AI. */
  speaks?: 'body' | 'text';
}

/**
 * Other people have to know that a program wrote to them (EU AI Act, article 50). The platform adds this line itself, before
 * the approval, so the person sees the exact text. A person who edits the text answers for it and may take the line out.
 */
export const AI_MARK = 'Written by an AI agent.';
export const marked = (text: unknown) => typeof text === 'string' && text.trimEnd().endsWith(AI_MARK);
export function withMark(tool: ToolDef, p: any): any { const f = tool.speaks; return !f || marked(p[f]) ? p : { ...p, [f]: `${String(p[f]).trimEnd()}\n\n${AI_MARK}` }; }

const email = z.string().email().max(320);
const short = z.string().min(1).max(500);
const long = z.string().max(20_000);
const iso = z.string().min(10).max(40);

function tool(t: ToolDef): ToolDef { return t; }

export const TOOLS: ToolDef[] = [
  tool({ name: 'calendar.list_events', scope: 'calendar.read', kind: 'read', description: 'List calendar events between two times.', params: z.object({ from: iso, to: iso }), summary: () => 'Read calendar events', reversible: true, privateData: true }),
  tool({ name: 'calendar.create_event', scope: 'calendar.write', kind: 'modify_record', description: 'Add one event to the calendar.', params: z.object({ title: short, start: iso, end: iso, description: long.optional() }), recipient: (p) => p.title, summary: (p) => `Add "${p.title}" to your calendar`, reversible: true }),
  tool({ name: 'calendar.delete_event', scope: 'calendar.delete', kind: 'delete', description: 'Delete one calendar event.', params: z.object({ event_id: short, title: short.optional() }), recipient: (p) => p.title ?? p.event_id, summary: (p) => `Delete the event "${p.title ?? p.event_id}"`, reversible: false }),
  tool({ name: 'mail.search', scope: 'mail.read', kind: 'read', description: 'Search recent email and return sender, subject, date and text.', params: z.object({ query: z.string().max(500).default(''), limit: z.number().int().min(1).max(25).default(10) }), summary: () => 'Read recent email', reversible: true, privateData: true }),
  tool({ name: 'mail.create_draft', scope: 'mail.draft', kind: 'draft', description: 'Save a draft email. Nothing is sent.', params: z.object({ to: email, subject: short, body: long }), recipient: (p) => p.to, summary: (p) => `Save a draft to ${p.to}`, reversible: true }),
  tool({ name: 'mail.reply', speaks: 'body', scope: 'mail.send', kind: 'send_one', description: 'Reply to one received email.', params: z.object({ message_id: short, to: email, subject: short, body: long }), recipient: (p) => p.to, summary: (p) => `Send 1 email to ${p.to}`, reversible: false }),
  tool({ name: 'mail.send', speaks: 'body', scope: 'mail.send', kind: 'send_one', description: 'Send a new email to one person.', params: z.object({ to: email, subject: short, body: long }), recipient: (p) => p.to, summary: (p) => `Send 1 email to ${p.to}`, reversible: false }),
  tool({ name: 'mail.send_bulk', speaks: 'body', scope: 'mail.send_bulk', kind: 'send_bulk', description: 'Send the same email to up to 50 people.', params: z.object({ to: z.array(email).min(2).max(50), subject: short, body: long }), recipient: (p) => p.to.join(', '), summary: (p) => `Send ${p.to.length} emails`, reversible: false }),
  tool({ name: 'mail.delete', scope: 'mail.delete', kind: 'delete', description: 'Move one email to trash.', params: z.object({ message_id: short, subject: short.optional() }), recipient: (p) => p.subject ?? p.message_id, summary: (p) => `Delete the email "${p.subject ?? p.message_id}"`, reversible: true }),
  tool({ name: 'files.list', scope: 'files.read', kind: 'read', description: 'List files in the chosen folder.', params: z.object({ query: z.string().max(200).default('') }), summary: () => 'List files', reversible: true, privateData: true }),
  tool({ name: 'files.read', scope: 'files.read', kind: 'read', description: 'Read the text of one file.', params: z.object({ file_id: short }), summary: () => 'Read one file', reversible: true, privateData: true }),
  tool({ name: 'files.write', scope: 'files.write', kind: 'modify_record', description: 'Create a text file.', params: z.object({ name: short, content: z.string().max(200_000) }), recipient: (p) => p.name, summary: (p) => `Save the file "${p.name}"`, reversible: true }),
  tool({ name: 'files.delete', scope: 'files.delete', kind: 'delete', description: 'Move one file to trash.', params: z.object({ file_id: short, name: short.optional() }), recipient: (p) => p.name ?? p.file_id, summary: (p) => `Move "${p.name ?? p.file_id}" to trash`, reversible: true }),
  tool({ name: 'chat.list_messages', scope: 'chat.read', kind: 'read', description: 'Read recent messages in one channel.', params: z.object({ channel: short, limit: z.number().int().min(1).max(100).default(30) }), summary: (p) => `Read messages in ${p.channel}`, reversible: true, privateData: true }),
  tool({ name: 'chat.post_message', speaks: 'text', scope: 'chat.send', kind: 'send_one', description: 'Post one message to a channel or person.', params: z.object({ channel: short, text: z.string().min(1).max(4000) }), recipient: (p) => p.channel, summary: (p) => `Post 1 message to ${p.channel}`, reversible: false }),
  tool({ name: 'crm.search', scope: 'crm.read', kind: 'read', description: 'Find contacts or deals.', params: z.object({ query: z.string().max(200).default('') }), summary: () => 'Read CRM records', reversible: true, privateData: true }),
  tool({ name: 'crm.update', scope: 'crm.write', kind: 'modify_record', description: 'Change fields of one CRM record.', params: z.object({ record_id: short, name: short.optional(), fields: z.record(z.string(), z.string().max(2000)) }), recipient: (p) => p.name ?? p.record_id, summary: (p) => `Update the CRM record "${p.name ?? p.record_id}"`, reversible: true }),
  tool({ name: 'shop.list_orders', scope: 'shop.read', kind: 'read', description: 'List recent store orders and low-stock products.', params: z.object({ status: z.string().max(50).default('any') }), summary: () => 'Read store orders', reversible: true, privateData: true }),
  tool({ name: 'shop.update_order', scope: 'shop.write', kind: 'modify_record', description: 'Add a note or tag to one order.', params: z.object({ order_id: short, note: z.string().max(2000) }), recipient: (p) => p.order_id, summary: (p) => `Update order ${p.order_id}`, reversible: true }),
  tool({ name: 'code.list_issues', scope: 'code.read', kind: 'read', description: 'List open issues and pull requests.', params: z.object({ repo: short }), summary: (p) => `Read issues in ${p.repo}`, reversible: true, privateData: true }),
  tool({ name: 'code.comment', speaks: 'body', scope: 'code.write', kind: 'publish', description: 'Post one comment on an issue or pull request.', params: z.object({ repo: short, number: z.number().int().positive(), body: z.string().min(1).max(10_000) }), recipient: (p) => `${p.repo} no. ${p.number}`, summary: (p) => `Publish 1 comment in ${p.repo}`, reversible: false }),
  tool({ name: 'social.publish_post', speaks: 'text', scope: 'social.publish', kind: 'publish', description: 'Publish one post to a connected channel.', params: z.object({ channel: short, text: z.string().min(1).max(4000) }), recipient: (p) => p.channel, summary: (p) => `Publish 1 post to ${p.channel}`, reversible: false }),
  tool({ name: 'webhook.send', scope: 'webhook.send', kind: 'send_one', description: 'Send JSON to the webhook the buyer connected.', params: z.object({ event: short, data: z.record(z.string(), z.unknown()) }), recipient: () => 'your webhook', summary: (p) => `Send "${p.event}" to your webhook`, reversible: false }),
  tool({ name: 'knowledge.search', scope: 'knowledge.read', kind: 'read', description: 'Search the files the buyer added to this agent.', params: z.object({ query: z.string().min(1).max(500) }), summary: () => 'Search knowledge files', reversible: true }),
];
export const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));

/** Which connection can serve which service; the first wave from tab 2. */
export interface ConnectorInfo { id: string; name: string; group: string; services: string[]; wave: 1 | 2; auth: 'oauth2' | 'token' | 'url' | 'none'; about: string }
export const CONNECTORS: ConnectorInfo[] = [
  { id: 'google', name: 'Google', group: 'Email and calendar', services: ['mail', 'calendar', 'files'], wave: 1, auth: 'oauth2', about: 'Gmail, Google Calendar and Google Drive' },
  { id: 'microsoft', name: 'Microsoft 365', group: 'Email and calendar', services: ['mail', 'calendar', 'files'], wave: 1, auth: 'oauth2', about: 'Outlook, Calendar and OneDrive' },
  { id: 'slack', name: 'Slack', group: 'Messaging', services: ['chat', 'social'], wave: 1, auth: 'oauth2', about: 'Channels you choose' },
  { id: 'telegram', name: 'Telegram', group: 'Messaging', services: ['chat', 'social'], wave: 1, auth: 'token', about: 'A bot you own' },
  { id: 'hubspot', name: 'HubSpot', group: 'CRM and sales', services: ['crm'], wave: 1, auth: 'oauth2', about: 'Contacts and deals' },
  { id: 'shopify', name: 'Shopify', group: 'Online store', services: ['shop'], wave: 1, auth: 'token', about: 'Orders and products' },
  { id: 'github', name: 'GitHub', group: 'Development', services: ['code'], wave: 1, auth: 'oauth2', about: 'Repositories and issues' },
  { id: 'webhook', name: 'Webhook', group: 'Other', services: ['webhook'], wave: 1, auth: 'url', about: 'Send results to your own system' },
  { id: 'practice', name: 'Practice workspace', group: 'Other', services: ['mail', 'calendar', 'files', 'chat', 'crm', 'shop', 'code', 'social', 'webhook'], wave: 1, auth: 'none', about: 'Made-up data for trying an agent. Nothing leaves Agentut' },
  { id: 'dropbox', name: 'Dropbox', group: 'Files', services: ['files'], wave: 2, auth: 'oauth2', about: 'Coming later' },
  { id: 'salesforce', name: 'Salesforce', group: 'CRM and sales', services: ['crm'], wave: 2, auth: 'oauth2', about: 'Coming later' },
  { id: 'teams', name: 'Microsoft Teams', group: 'Messaging', services: ['chat'], wave: 2, auth: 'oauth2', about: 'Coming later' },
  { id: 'quickbooks', name: 'QuickBooks', group: 'Accounting', services: ['accounting'], wave: 2, auth: 'oauth2', about: 'Coming later' },
  { id: 'jira', name: 'Jira', group: 'Development', services: ['code'], wave: 2, auth: 'oauth2', about: 'Coming later' },
];
export const CONNECTOR_MAP = new Map(CONNECTORS.map((c) => [c.id, c]));
