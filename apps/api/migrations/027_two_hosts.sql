-- The site and the workspace can renew one session in the same moment. Both answers reach one browser in any order, so both new tokens count until one of them is used.
alter table sessions add column twin_hash text;
