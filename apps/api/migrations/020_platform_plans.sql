-- Paid plans of the platform live like the subscriptions of agents: a period, a renewal, failed payments and an end.
create table platform_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id), org_id uuid references orgs(id), supplier_id uuid references suppliers(id),
  plan text not null, period text not null check (period in ('month','year')), seats int not null default 1, price_cents int not null, tax_cents int not null default 0,
  next_plan text, next_seats int, next_period text check (next_period in ('month','year')),
  channel text not null default 'card', external_subscription_id text,
  status text not null default 'active' check (status in ('active','past_due','paused','ended')),
  auto_renew boolean not null default true, cancel_at_period_end boolean not null default false,
  period_start timestamptz not null, period_end timestamptz not null, credits_at timestamptz,
  past_due_since timestamptz, dunning_step int not null default 0, ended_at timestamptz,
  first_order_id uuid not null references orders(id), last_order_id uuid not null references orders(id), created_at timestamptz not null default app_now()
);
-- One person, one company and one supplier have one paid plan at a time.
create unique index platform_subscriptions_one on platform_subscriptions (coalesce(org_id, supplier_id, user_id)) where status <> 'ended';
create index on platform_subscriptions (external_subscription_id);
create index on platform_subscriptions (period_end) where status <> 'ended';
create index if not exists licenses_external on licenses (external_subscription_id);
alter table platform_subscriptions enable row level security;
alter table platform_subscriptions force row level security;
create policy service_all on platform_subscriptions to agentut_service using (true) with check (true);
grant select, insert, update, delete on platform_subscriptions to agentut_service;
-- The test bank remembers which payments repeat and which card pays for them, like the real one does.
alter table sandbox_charges add column recurring boolean not null default false, add column subscription text, add column back text;
create table sandbox_cards (subscription text primary key, card text not null);
alter table sandbox_cards enable row level security;
alter table sandbox_cards force row level security;
create policy service_all on sandbox_cards to agentut_service using (true) with check (true);
grant select, insert, update, delete on sandbox_cards to agentut_service;
