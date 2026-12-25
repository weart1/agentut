-- The public half of a key that an app keeps behind Face ID, a fingerprint or the code of the device.
-- A signature of this key proves that the owner of the device agreed right now.
alter table sessions add column device_key bytea check (device_key is null or length(device_key) = 32);
create index auth_challenges_device on auth_challenges ((data->>'code')) where kind = 'device_login' and used_at is null;
-- When the refresh token was changed last. A phone may lose the answer on a bad network and ask again within half a minute.
alter table sessions add column rotated_at timestamptz;
