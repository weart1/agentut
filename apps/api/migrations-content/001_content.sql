-- Private content lives in the region of its owner. Everything here is encrypted with the owner's key.
create table content (id uuid primary key default gen_random_uuid(), owner text not null, kind text not null, sealed bytea not null, size int not null, expires_at timestamptz, created_at timestamptz not null default now());
create index on content (owner); create index on content (expires_at) where expires_at is not null;
grant select, insert, update, delete on content to agentut_service;
