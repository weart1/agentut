-- Model providers. Regions tell where data is processed; staff changes them in the admin console (A-10).
insert into model_providers (id, name, model, regions, input_micros_per_mtok, output_micros_per_mtok, priority, fallback) values
  ('anthropic', 'Claude Opus 5.6', 'claude-opus-5-6', '{us}', 4000000, 20000000, 10, 'anthropic-sonnet'),
  ('anthropic-sonnet', 'Claude Sonnet 5.6', 'claude-sonnet-5-6', '{us}', 2000000, 10000000, 20, null),
  ('anthropic-haiku', 'Claude Haiku 5.5', 'claude-haiku-5-5', '{us}', 100000, 500000, 30, null),
  ('compatible', 'Regional model', 'default', '{us,eu}', 1000000, 4000000, 40, null),
  ('practice', 'Practice model', 'practice', '{us,eu}', 200000, 800000, 1000, null);
alter table runs add column if not exists input_hash text;
alter table runs add column if not exists use_credits boolean not null default false;
alter table runs add column if not exists cancel_requested boolean not null default false;
alter table runs add column if not exists worker_beat timestamptz;
alter table approvals add column if not exists edited_ref uuid;
alter table approvals add column if not exists votes jsonb not null default '[]';
