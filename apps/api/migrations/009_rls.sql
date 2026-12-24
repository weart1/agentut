-- Tenants are separated three times: in code, here, and by encryption keys.
create function app_user() returns uuid language sql stable as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;
create function app_orgs() returns uuid[] language sql stable as $$ select coalesce(string_to_array(nullif(current_setting('app.org_ids', true), ''), ',')::uuid[], '{}') $$;
create function app_suppliers() returns uuid[] language sql stable as $$ select coalesce(string_to_array(nullif(current_setting('app.supplier_ids', true), ''), ',')::uuid[], '{}') $$;

do $$ declare t text; begin
  -- Nothing is readable by the application role until it is granted below.
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy service_all on %I to agentut_service using (true) with check (true)', t);
  end loop;
  foreach t in array array['identities','passkeys','sessions','consents','push_tokens','favorites','follows','notifications','notification_prefs','exports','recovery_codes'] loop
    execute format('create policy own_rows on %I to agentut_app using (user_id = app_user()) with check (user_id = app_user())', t);
  end loop;
  foreach t in array array['orders','payments','licenses','refunds','installations','installation_history','grants','connections','schedules','runs','run_steps','run_events','approvals','action_log','knowledge_files','projects','milestones','offers','invoices','cases'] loop
    execute format('create policy buyer_rows on %I to agentut_app using (user_id = app_user() or org_id = any(app_orgs())) with check (user_id = app_user() or org_id = any(app_orgs()))', t);
  end loop;
  foreach t in array array['projects','milestones','offers','cases'] loop
    execute format('create policy supplier_rows on %I to agentut_app using (supplier_id = any(app_suppliers())) with check (supplier_id = any(app_suppliers()))', t);
  end loop;
  foreach t in array array['departments','org_roles','org_members','org_invites','org_agent_policy','org_rules','org_requests','org_policies','org_security','org_filters','org_templates','org_reports','workflows','workflow_runs'] loop
    execute format('create policy org_rows on %I to agentut_app using (org_id = any(app_orgs())) with check (org_id = any(app_orgs()))', t);
  end loop;
  foreach t in array array['supplier_members','supplier_invites','supplier_api_keys','supplier_awards','promo_codes','campaigns','quick_replies','payouts','sale_holds','demand_saves'] loop
    execute format('create policy supplier_rows on %I to agentut_app using (supplier_id = any(app_suppliers())) with check (supplier_id = any(app_suppliers()))', t);
  end loop;
  foreach t in array array['agent_tests','agent_errors','plans','agent_versions'] loop
    execute format('create policy supplier_rows on %I to agentut_app using (agent_id in (select id from agents where supplier_id = any(app_suppliers()))) with check (agent_id in (select id from agents where supplier_id = any(app_suppliers())))', t);
  end loop;
  foreach t in array array['version_checks','version_comments'] loop
    execute format('create policy supplier_rows on %I to agentut_app using (version_id in (select v.id from agent_versions v join agents a on a.id = v.agent_id where a.supplier_id = any(app_suppliers()))) with check (version_id in (select v.id from agent_versions v join agents a on a.id = v.agent_id where a.supplier_id = any(app_suppliers())))', t);
  end loop;
  foreach t in array array['categories','storefront','storefront_picks','bundles','documents','countries','status_components','status_days','status_incidents','app_clock','feature_flags'] loop
    execute format('create policy public_read on %I for select to agentut_app using (true)', t);
  end loop;
end $$;

create policy own_user on users to agentut_app using (id = app_user()) with check (id = app_user());
create policy own_org on orgs to agentut_app using (id = any(app_orgs())) with check (id = any(app_orgs()));
create policy own_supplier on suppliers to agentut_app using (id = any(app_suppliers())) with check (id = any(app_suppliers()));
create policy public_agents on agents for select to agentut_app using (status in ('selling','sales_stopped','suspended') and (private_org_id is null or private_org_id = any(app_orgs())));
create policy supplier_agents on agents to agentut_app using (supplier_id = any(app_suppliers())) with check (supplier_id = any(app_suppliers()));
create policy public_plans on plans for select to agentut_app using (active);
create policy public_versions on agent_versions for select to agentut_app using (status in ('released','rolled_back'));
create policy public_reviews on reviews for select to agentut_app using (hidden_at is null);
create policy own_reviews on reviews to agentut_app using (user_id = app_user()) with check (user_id = app_user());
create policy chat_sides on conversations to agentut_app using (user_id = app_user() or org_id = any(app_orgs()) or supplier_id = any(app_suppliers())) with check (user_id = app_user() or org_id = any(app_orgs()) or supplier_id = any(app_suppliers()));
do $$ declare t text; begin
  foreach t in array array['messages','message_files','conversation_reads'] loop
    execute format('create policy chat_rows on %I to agentut_app using (conversation_id in (select id from conversations)) with check (conversation_id in (select id from conversations))', t);
  end loop; end $$;

grant usage on schema public to agentut_app, agentut_service;
grant select, insert, update, delete on all tables in schema public to agentut_service;
grant usage, select on all sequences in schema public to agentut_app, agentut_service;
grant select, insert, update, delete on all tables in schema public to agentut_app;
-- Money, the audit log, staff tables and secrets are out of reach for the application role.
revoke all on ledger_tx, ledger_lines, audit_log, security_events, jobs, idempotency_keys, settings, payment_events, crypto_payments, payout_batches, recon_runs, recon_mismatches, staff, staff_requests, data_access, incidents, incident_notices, vulnerabilities, fraud_cases, fraud_rules, account_links, alerts, user_notes, email_codes, auth_challenges, auth_throttle, recovery_requests, model_providers, kill_switches, effects, chat_flags, chat_restrictions, outbox, review_tasks from agentut_app;
revoke insert, update, delete on categories, storefront, storefront_picks, documents, countries, status_components, status_days, status_incidents, app_clock, feature_flags, sale_holds, orders, payments, licenses, invoices, supplier_awards from agentut_app;
revoke update, delete on ledger_tx, ledger_lines, audit_log from agentut_service;
revoke update on app_clock from agentut_service;
grant usage on schema vault to agentut_vault;
grant select, insert, update, delete on all tables in schema vault to agentut_vault;
