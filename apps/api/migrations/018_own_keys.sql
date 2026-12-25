-- A company of the Enterprise plan can lock its data key with a key of its own and get its own machines for agents.
alter table vault.data_keys add column outer_key text;
alter table org_security add column own_key text, add column own_key_state text check (own_key_state in ('open', 'closed')), add column own_key_at timestamptz;

-- Which machines take the job. Empty: the common ones.
alter table jobs add column pool text;
create table worker_beats (host text primary key, pool text not null, at timestamptz not null default app_now());
alter table worker_beats enable row level security;
alter table worker_beats force row level security;
create policy service_all on worker_beats to agentut_service using (true) with check (true);
grant select, insert, update, delete on worker_beats to agentut_service;
