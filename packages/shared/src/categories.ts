export interface Category {
  slug: string; name: string; kind: 'business' | 'personal'; icon: string; tone: 'blue' | 'violet' | 'orange' | 'green' | 'sky' | 'red' | 'purple';
  tasks: string[]; connections: string[]; rule: string | null; sensitive: boolean;
}
const b = (slug: string, name: string, icon: string, tone: Category['tone'], tasks: string[], connections: string[], rule: string | null = null, sensitive = false): Category => ({ slug, name, kind: 'business', icon, tone, tasks, connections, rule, sensitive });
const p = (slug: string, name: string, icon: string, tone: Category['tone'], tasks: string[], rule: string | null = null): Category => ({ slug, name, kind: 'personal', icon, tone, tasks, connections: [], rule, sensitive: false });

/** 24 business categories and 10 personal ones (tab 2). */
export const CATEGORIES: Category[] = [
  b('retail', 'Retail', 'store', 'blue', ['Forecast stock', 'Answer shoppers', 'Watch prices'], ['shop', 'chat']),
  b('online-stores', 'Online stores', 'cart', 'sky', ['Write product pages', 'Handle returns', 'Recover carts'], ['shop', 'mail'], 'Marketing messages go only to people who agreed to receive them.'),
  b('restaurants', 'Restaurants and cafes', 'cup', 'orange', ['Book tables', 'Plan purchasing', 'Answer reviews'], ['calendar', 'mail'], 'A person confirms every answer about allergens.'),
  b('hotels', 'Hotels and tourism', 'bed', 'violet', ['Answer guests', 'Plan routes', 'Track occupancy'], ['calendar', 'mail'], 'Passport details are hidden from agents.'),
  b('beauty', 'Beauty and appointments', 'scissors', 'red', ['Take bookings', 'Send reminders', 'Win clients back'], ['calendar', 'chat', 'crm']),
  b('healthcare', 'Healthcare and clinics', 'heart', 'red', ['Schedule visits', 'Prepare leaflets', 'Draft documents'], ['calendar', 'files'], 'Agents never diagnose. Every agent passes an extended review.', true),
  b('fitness', 'Fitness and sports', 'dumbbell', 'green', ['Run the schedule', 'Renew memberships', 'Draft workouts'], ['crm', 'calendar'], 'Agents do not give medical advice.'),
  b('education', 'Education', 'book', 'blue', ['Check assignments', 'Plan classes', 'Answer parents'], ['mail', 'files'], "Children's data is used only with consent.", true),
  b('real-estate', 'Real estate', 'home', 'green', ['Match listings', 'Write descriptions', 'Answer requests'], ['crm', 'mail'], 'Agents never filter people by personal traits.'),
  b('construction', 'Construction and repair', 'hammer', 'orange', ['Draft estimates', 'Track deadlines', 'Report from site'], ['files', 'calendar'], 'A specialist approves every estimate.'),
  b('manufacturing', 'Manufacturing', 'factory', 'purple', ['Plan production', 'Track defects', 'Request repairs'], ['files', 'webhook'], 'Agents never control machines directly.'),
  b('logistics', 'Logistics and delivery', 'truck', 'sky', ['Plan routes', 'Update statuses', 'Prepare documents'], ['files', 'mail'], 'A dispatcher confirms every route.'),
  b('auto', 'Auto repair and dealers', 'car', 'red', ['Book service', 'Find parts', 'Remind about maintenance'], ['crm', 'calendar']),
  b('agriculture', 'Agriculture', 'leaf', 'green', ['Summarize weather', 'Plan field work', 'Track harvest'], ['files']),
  b('finance', 'Finance and insurance', 'chart', 'green', ['Sort applications', 'Check documents', 'Prepare reports'], ['crm', 'files'], 'Agents do not decide on loans or payouts.', true),
  b('accounting', 'Accounting and taxes', 'receipt', 'blue', ['Sort invoices', 'Reconcile', 'Remind about deadlines'], ['files', 'mail'], 'A person approves every filing and payment.', true),
  b('legal', 'Legal services', 'scale', 'purple', ['Find risks', 'Draft documents', 'Track deadlines'], ['files', 'calendar'], 'Not a substitute for a lawyer.', true),
  b('marketing', 'Marketing', 'megaphone', 'orange', ['Plan posts', 'Write copy', 'Report results'], ['social', 'files'], 'Posts go live only after approval.'),
  b('sales', 'Sales', 'target', 'violet', ['Qualify leads', 'Write emails', 'Prepare for meetings'], ['crm', 'mail', 'calendar'], 'Email volume is limited. Spam is not allowed.'),
  b('support', 'Support', 'chat', 'blue', ['Answer customers', 'Sort requests', 'Keep the help center fresh'], ['mail', 'chat'], 'A person takes over whenever a customer asks.'),
  b('hr', 'HR', 'people', 'sky', ['Sort resumes', 'Onboard people', 'Answer employees'], ['mail', 'files'], 'No candidate is rejected without a person.', true),
  b('it', 'IT and development', 'code', 'purple', ['Review code', 'Triage incidents', 'Write docs'], ['code', 'chat'], 'Changes always go through review.'),
  b('media', 'Media and creative', 'film', 'red', ['Transcribe', 'Plan edits', 'Collect ideas'], ['files'], 'Copyright is checked during review.'),
  b('nonprofit', 'Nonprofit and public sector', 'hands', 'green', ['Sort requests', 'Find grants', 'Prepare reports'], ['mail', 'files'], 'Data is stored under local law.', true),
  p('planning', 'Planning', 'calendar', 'blue', ['Plan my day', 'Build habits', 'Keep reminders'], 'Reading and changing your calendar are separate choices.'),
  p('email', 'Email and messages', 'mail', 'sky', ['Summarize my inbox', 'Draft replies', 'Unsubscribe'], 'Nothing is sent without your approval.'),
  p('files', 'Phone and files', 'folder', 'green', ['Find duplicate photos', 'Tidy files', 'Free up space'], 'Nothing is deleted without your approval.'),
  p('money', 'Money', 'wallet', 'green', ['Track subscriptions', 'Plan a budget', 'Sort receipts'], 'No investment advice and no payments.'),
  p('learning', 'Learning', 'cap', 'violet', ['Explain a topic', 'Prepare for an exam', 'Practice a language'], 'Age limits apply.'),
  p('health', 'Health and sports', 'heart', 'red', ['Plan meals', 'Track sleep', 'Plan workouts'], 'Agents never diagnose.'),
  p('home', 'Home and family', 'home', 'orange', ['Make shopping lists', 'Plan a menu', 'Share chores'], 'Every adult taking part agrees first.'),
  p('travel', 'Travel', 'pin', 'purple', ['Plan a trip', 'Pack a bag', 'Collect documents'], 'Only you buy tickets.'),
  p('shopping', 'Shopping', 'bag', 'orange', ['Compare prices', 'Track discounts', 'Choose a gift'], 'Affiliate links are always marked.'),
  p('creative', 'Creative', 'brush', 'violet', ['Write a text', 'Find ideas', 'Edit an image'], 'Fake images of real people are not allowed.'),
];
export const CATEGORY_MAP = new Map(CATEGORIES.map((c) => [c.slug, c]));
export const MIN_AGENTS_PER_CATEGORY = 2;

export const SEGMENTS = [
  { id: 'solo', name: 'Self-employed', size: '1', matters: 'Quick start and a low price', gets: 'Personal account and ready templates' },
  { id: 'small', name: 'Small business', size: '2–50', matters: 'Saving time, simple setup', gets: 'Team, limits, shared balance' },
  { id: 'mid', name: 'Mid-size', size: '51–500', matters: 'Integrations, control, paperwork', gets: 'Roles, approvals, SSO, audit log' },
  { id: 'enterprise', name: 'Enterprise', size: 'Over 500', matters: 'Security, contract, own environment', gets: 'Dedicated environment, SLA, SCIM, private catalog' },
] as const;
