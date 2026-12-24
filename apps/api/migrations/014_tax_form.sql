-- The kind of the tax form and the last digits. The full number is kept only in the vault.
alter table suppliers add column tax_form jsonb;
