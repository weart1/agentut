-- How far the journal has been copied to the locked storage of the security account.
create table audit_copies (source text primary key check (source in ('audit_log', 'security_events')), last_id bigint not null default 0, copied_at timestamptz not null default app_now());
insert into audit_copies (source) values ('audit_log'), ('security_events'); -- before the row rules: they bind the owner too
alter table audit_copies enable row level security;
alter table audit_copies force row level security;
create policy service_all on audit_copies to agentut_service using (true) with check (true);
grant select, insert, update on audit_copies to agentut_service;
