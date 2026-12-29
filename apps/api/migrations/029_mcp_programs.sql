-- Programs that a person let in through the sign-in page (OAuth) instead of a copied key.
-- kind: `agents` gives tasks to bought agents, `studio` helps a supplier to make agents.
create table mcp_programs (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, kind text not null check (kind in ('agents','studio')), name text not null, place text not null, client_hash text not null,
  installation_ids uuid[] not null default '{}', all_agents boolean not null default false, supplier_id uuid references suppliers(id) on delete cascade, scopes text[] not null default '{}',
  redirect_uri text not null, challenge text not null, code_hash text not null unique, code_expires_at timestamptz not null, code_used_at timestamptz, last_used_at timestamptz, revoked_at timestamptz, created_at timestamptz not null default app_now(), check ((kind = 'studio') = (supplier_id is not null)));
create index on mcp_programs (user_id) where revoked_at is null;
create index on mcp_programs (supplier_id) where revoked_at is null;
-- Only fingerprints. A used refresh token stays until its end: its second use closes the program.
create table mcp_tokens (hash text primary key, program_id uuid not null references mcp_programs(id) on delete cascade, kind text not null check (kind in ('access','refresh')), expires_at timestamptz not null, used_at timestamptz, created_at timestamptz not null default app_now());
create index on mcp_tokens (program_id);
create index on mcp_tokens (expires_at);
alter table mcp_programs enable row level security;
alter table mcp_programs force row level security;
create policy own_rows on mcp_programs to agentut_app using (user_id = app_user()) with check (user_id = app_user());
create policy service_all on mcp_programs to agentut_service using (true) with check (true);
grant select, insert, update, delete on mcp_programs to agentut_service, agentut_app;
alter table mcp_tokens enable row level security;
alter table mcp_tokens force row level security;
create policy service_all on mcp_tokens to agentut_service using (true) with check (true);
revoke all on mcp_tokens from agentut_app;
grant select, insert, update, delete on mcp_tokens to agentut_service;
