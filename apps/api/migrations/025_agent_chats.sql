-- The workspace: a person keeps several conversations with one agent, and each remembers what was said in it.
-- A chat has no text of its own. Its name is the first task, which stays encrypted with the other content.
create table agent_chats (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id), org_id uuid, installation_id uuid not null references installations(id) on delete cascade, created_at timestamptz not null default app_now(), last_at timestamptz not null default app_now());
create index on agent_chats (installation_id, user_id, last_at desc);
alter table runs add column chat_id uuid references agent_chats(id) on delete set null;
create index on runs (chat_id, queued_at) where chat_id is not null;
insert into agent_chats (user_id, org_id, installation_id, created_at, last_at) select user_id, org_id, installation_id, min(queued_at), max(queued_at) from runs where trigger = 'chat' and installation_id is not null group by 1, 2, 3;
update runs r set chat_id = c.id from agent_chats c where r.trigger = 'chat' and c.installation_id = r.installation_id and c.user_id = r.user_id;
alter table agent_chats enable row level security;
create policy own_rows on agent_chats to agentut_app using (user_id = app_user()) with check (user_id = app_user());
create policy service_all on agent_chats to agentut_service using (true) with check (true);
alter table agent_chats force row level security;
grant select, insert, update, delete on agent_chats to agentut_service, agentut_app;
