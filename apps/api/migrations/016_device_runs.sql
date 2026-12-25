-- A task of a local agent belongs to one computer from the moment that computer takes it.
alter table runs add column on_device boolean not null default false;
alter table runs add column device_session uuid;
-- How many files the plan would touch, how many it touched in the end, and how many were taken back. Names of files never come here.
alter table runs add column device_plan jsonb;
alter table runs add column device_changes jsonb;
create index runs_on_device on runs (status, queued_at) where on_device and finished_at is null;
-- A computer of the company proves itself with a key that the admin puts there with the management profile.
create table org_device_keys (id uuid primary key default gen_random_uuid(), org_id uuid not null references orgs(id) on delete cascade, name text not null, key_hash text not null unique, created_by uuid not null, created_at timestamptz not null default app_now(), last_used_at timestamptz, revoked_at timestamptz);
create index on org_device_keys (org_id) where revoked_at is null;
alter table org_device_keys enable row level security;
alter table org_device_keys force row level security;
create policy service_all on org_device_keys to agentut_service using (true) with check (true);
grant select, insert, update, delete on org_device_keys to agentut_service;
