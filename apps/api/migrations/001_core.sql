-- Identity, sessions, vault, audit, jobs. Every tenant table gets row-level security in 009_rls.sql.
create extension if not exists pg_trgm;

create table app_clock (one boolean primary key default true check (one), shift interval not null default '0');
insert into app_clock default values;
-- One clock for the whole system. Tests move it; in production the shift is always zero.
create function app_now() returns timestamptz language sql stable as $$ select now() + (select shift from app_clock) $$;

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null, name text not null default '', photo_url text,
  country char(2) not null default 'US', state text, region text not null default 'us' check (region in ('us','eu')),
  timezone text not null default 'America/New_York',
  status text not null default 'active' check (status in ('active','restricted','deleting','deleted')), status_reason text,
  plan text not null default 'free', plan_renews_at timestamptz,
  onboarding jsonb not null default '{}', history_days int not null default 30 check (history_days between 0 and 365),
  totp_secret_id uuid, totp_enabled boolean not null default false,
  payouts_blocked_until timestamptz, delete_at timestamptz, referred_by uuid references users(id),
  hide_read boolean not null default false, hide_typing boolean not null default false,
  month_limit_cents int, limit_override_until timestamptz,
  created_at timestamptz not null default app_now(), last_login_at timestamptz, last_login_country text);
create unique index users_email on users (lower(email));

create table identities (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, provider text not null, subject text not null, email text, created_at timestamptz not null default app_now(), unique (provider, subject));
create table passkeys (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, credential_id text not null unique, public_key bytea not null, counter bigint not null default 0, transports text[] not null default '{}', name text not null default 'Passkey', hardware boolean not null default false, created_at timestamptz not null default app_now(), last_used_at timestamptz);
create table auth_challenges (id uuid primary key default gen_random_uuid(), user_id uuid, kind text not null, value text not null, data jsonb not null default '{}', expires_at timestamptz not null, used_at timestamptz);
create table email_codes (id uuid primary key default gen_random_uuid(), email text not null, purpose text not null default 'login', code_hash text not null, attempts int not null default 0, expires_at timestamptz not null, used_at timestamptz, created_at timestamptz not null default app_now());
create index on email_codes (email, purpose, created_at desc);
create table auth_throttle (key text primary key, failures int not null default 0, blocked_until timestamptz, updated_at timestamptz not null default app_now());
create table recovery_codes (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, code_hash text not null, used_at timestamptz);
create table recovery_requests (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, cancel_token_hash text not null, new_email text, ready_at timestamptz not null, status text not null default 'waiting' check (status in ('waiting','cancelled','done')), created_at timestamptz not null default app_now());
-- One row per sign-in. The refresh token changes on every use; an old one closes the whole chain.
create table sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, audience text not null default 'app' check (audience in ('app','staff')),
  refresh_hash text not null, prev_hashes text[] not null default '{}', device_id text not null, device_name text not null default 'Unknown device', platform text not null default 'web', ip text, country text,
  reauth_at timestamptz, idle_expires_at timestamptz not null, expires_at timestamptz not null, revoked_at timestamptz, revoke_reason text, created_at timestamptz not null default app_now(), last_seen_at timestamptz not null default app_now());
create index on sessions (user_id) where revoked_at is null;
create table consents (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, kind text not null, version text, granted boolean not null, meta jsonb not null default '{}', created_at timestamptz not null default app_now());
create table push_tokens (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, session_id uuid references sessions(id) on delete cascade, platform text not null, token text not null unique, created_at timestamptz not null default app_now());

create schema vault;
-- Data keys are wrapped by the KMS key. Deleting a row makes everything encrypted with it unreadable, in backups too.
create table vault.data_keys (owner text primary key, wrapped bytea not null, kek_id text not null, created_at timestamptz not null default now(), rotated_at timestamptz);
create table vault.secrets (id uuid primary key default gen_random_uuid(), owner text not null, kind text not null, sealed bytea not null, created_at timestamptz not null default now());

create table audit_log (id bigint generated always as identity primary key, at timestamptz not null default app_now(),
  actor_type text not null check (actor_type in ('user','staff','agent','system')), actor_id text, org_id uuid, supplier_id uuid,
  action text not null, object_type text, object_id text, result text not null default 'ok', ip text, reason text, case_id text,
  before jsonb, after jsonb, prev_hash text, hash text);
create index on audit_log (org_id, at desc); create index on audit_log (actor_id, at desc); create index on audit_log (object_type, object_id);
create table security_events (id bigint generated always as identity primary key, at timestamptz not null default app_now(), kind text not null, severity text not null default 'medium', user_id uuid, agent_id uuid, version_id uuid, run_id uuid, details jsonb not null default '{}', action_taken text, status text not null default 'open', assignee uuid, resolved_at timestamptz);

create function forbid_change() returns trigger language plpgsql as $$ begin raise exception 'Rows in % cannot be changed or deleted', tg_table_name using errcode = '42501'; end $$;
create function audit_chain() returns trigger language plpgsql security definer as $$
declare last text; begin
  perform pg_advisory_xact_lock(7001);
  new.id := nextval(pg_get_serial_sequence('audit_log', 'id')); -- the number is taken under the lock: parallel writers must not change the order of the chain
  select hash into last from audit_log order by id desc limit 1;
  new.prev_hash := coalesce(last, '');
  new.hash := encode(sha256(convert_to(concat_ws('|', new.prev_hash, new.at, new.actor_type, new.actor_id, new.org_id, new.action, new.object_type, new.object_id, new.result, new.reason, new.before::text, new.after::text), 'utf8')), 'hex');
  return new; end $$;
create trigger audit_hash before insert on audit_log for each row execute function audit_chain();
create trigger audit_fixed before update or delete on audit_log for each row execute function forbid_change();

create table jobs (id bigint generated always as identity primary key, kind text not null, payload jsonb not null default '{}', dedupe_key text, run_at timestamptz not null default app_now(), attempts int not null default 0, max_attempts int not null default 5, locked_at timestamptz, done_at timestamptz, failed_at timestamptz, last_error text, created_at timestamptz not null default app_now());
create unique index jobs_dedupe on jobs (kind, dedupe_key) where done_at is null and failed_at is null and dedupe_key is not null;
create index jobs_ready on jobs (run_at) where done_at is null and failed_at is null;
create table idempotency_keys (scope text not null, key text not null, request_hash text not null, status int, response jsonb, created_at timestamptz not null default app_now(), primary key (scope, key));
create table settings (id uuid primary key default gen_random_uuid(), key text not null, value jsonb not null, effective_at timestamptz not null default app_now(), reason text not null, author uuid, approved_by uuid, created_at timestamptz not null default app_now());
create index on settings (key, effective_at desc);
create table analytics_events (id bigint generated always as identity primary key, at timestamptz not null default app_now(), event text not null, anon_id text, user_id uuid, agent_id uuid, props jsonb not null default '{}');
create index on analytics_events (agent_id, event, at); create index on analytics_events (event, at);
