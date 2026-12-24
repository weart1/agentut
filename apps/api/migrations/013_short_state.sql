-- Short technical state: one-time tickets, sign-in steps of connections, last seen marks.
-- It is not part of the platform settings, which are kept forever with an author and a reason.
create table short_state (key text primary key, value jsonb not null, created_at timestamptz not null default app_now());
alter table short_state enable row level security;
create policy service_all on short_state to agentut_service using (true) with check (true);
grant select, insert, update, delete on short_state to agentut_service;
revoke all on short_state from agentut_app;
