-- INS-3, the fourth level: a buyer makes an own version of an agent that allows it.
-- "resale" is false when the licence of the original doesn't let the version be sold: then only its author or one company may use it.
alter table agents
  add column copied_from uuid references agents(id) on delete set null,
  add column only_user_id uuid references users(id),
  add column resale boolean not null default true;
alter table agents add column open_to_all boolean generated always as (private_org_id is null and only_user_id is null) stored;
alter table agents add constraint closed_copy check (resale or private_org_id is not null or only_user_id is not null);
drop policy public_agents on agents;
create policy public_agents on agents for select to agentut_app using (status in ('selling','sales_stopped','suspended') and (open_to_all or private_org_id = any(app_orgs()) or only_user_id = app_user()));
