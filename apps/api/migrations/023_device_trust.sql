-- What the shop and the phone itself say about the app of this session: 'genuine' is confirmed by Apple or Google,
-- 'changed' is not the app from the shop, 'broken' has its protection removed, 'unknown' can't be asked.
alter table sessions add column trust text check (trust in ('genuine', 'changed', 'broken', 'unknown'));
alter table sessions add column trust_at timestamptz;
