-- Servers of suppliers where agents work. One row is one agent and one host: a key never goes to another host, whatever the manifest says.
create table agent_servers (agent_id uuid not null references agents(id) on delete cascade, host text not null, supplier_id uuid not null references suppliers(id), auth text not null default 'none' check (auth in ('none','bearer','header','oauth')), secret_id uuid, fails int not null default 0, down_since timestamptz, checked_at timestamptz, last_error text, changed text, created_at timestamptz not null default app_now(), updated_at timestamptz not null default app_now(), primary key (agent_id, host));
alter table agent_servers enable row level security;
alter table agent_servers force row level security;
create policy service_all on agent_servers to agentut_service using (true) with check (true);
revoke all on agent_servers from agentut_app;
grant select, insert, update, delete on agent_servers to agentut_service;
