-- Terms of storage: statistics of tasks, decisions and the journal live for a year. A contract of a company can keep the journal longer.
alter table audit_copies add column trimmed_to bigint not null default 0;
drop trigger audit_fixed on audit_log;
create trigger audit_fixed before update on audit_log for each row execute function forbid_change();
create trigger audit_kept before delete on audit_log for each row when (old.at > app_now() - interval '1 year') execute function forbid_change();
grant delete on audit_log to agentut_service;
create index audit_log_at on audit_log (at); create index runs_queued_at on runs (queued_at); create index action_log_at on action_log (at); create index security_events_at on security_events (at); create index approvals_step on approvals (step_id); create index jobs_done on jobs (done_at) where done_at is not null; create index outbox_created on outbox (created_at); create index webhook_deliveries_created on webhook_deliveries (created_at); create index analytics_events_at on analytics_events (at); create index notifications_created on notifications (created_at); create index device_requests_run on device_requests (run_id);
