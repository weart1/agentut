-- Usage revenue has no order: it is one hold per run.
alter table sale_holds alter column order_id drop not null;
alter table sale_holds add column run_id uuid;
create unique index on sale_holds (run_id) where run_id is not null;
create index on sale_holds (supplier_id, status, available_at);
-- State of the built-in test provider. It answers like Stripe so the same code path is used everywhere.
create table sandbox_charges (session_id text primary key, payment_id uuid, license_id uuid, method text not null, amount_cents int not null, state text not null default 'open', charge_id text, refunded_cents int not null default 0, card text, created_at timestamptz not null default app_now(), paid_at timestamptz);
alter table sandbox_charges enable row level security;
create policy service_all on sandbox_charges to agentut_service using (true) with check (true);
grant select, insert, update, delete on sandbox_charges to agentut_service;
alter table licenses add column runs_reset_at timestamptz;
alter table licenses add column pending_price_cents int;
alter table orders add column parent_id uuid references orders(id);
create index on orders (parent_id) where parent_id is not null;
