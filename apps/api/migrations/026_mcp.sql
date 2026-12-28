-- MCP in both directions.
-- In: tools of a server that the buyer connected to one agent. The descriptions are kept as the buyer saw them, so a server can't quietly change what a tool says about itself.
create table agent_mcp (installation_id uuid not null references installations(id) on delete cascade, connection_id uuid not null references connections(id) on delete cascade, user_id uuid not null references users(id), slug text not null, tools jsonb not null default '[]', checked_at timestamptz not null default app_now(), created_at timestamptz not null default app_now(), primary key (installation_id, connection_id), unique (installation_id, slug));
-- Out: keys with which other programs of a person give tasks to chosen agents.
create table mcp_keys (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id), name text not null, prefix text not null, key_hash text not null unique, installation_ids uuid[] not null, expires_at timestamptz not null, last_used_at timestamptz, revoked_at timestamptz, created_at timestamptz not null default app_now());
create index on mcp_keys (user_id) where revoked_at is null;
alter table runs drop constraint runs_trigger_check;
alter table runs add constraint runs_trigger_check check (trigger in ('chat','button','schedule','event','setup','lab','workflow','test','mcp'));
do $$ declare t text; begin
  foreach t in array array['agent_mcp','mcp_keys'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy own_rows on %I to agentut_app using (user_id = app_user()) with check (user_id = app_user())', t);
    execute format('create policy service_all on %I to agentut_service using (true) with check (true)', t);
    execute format('alter table %I force row level security', t);
    execute format('grant select, insert, update, delete on %I to agentut_service, agentut_app', t);
  end loop;
end $$;
