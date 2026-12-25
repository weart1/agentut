-- An agent can also start by an event: a new letter, a new order, a signal of another system (RUN-1).
alter table schedules drop constraint schedules_frequency_check;
alter table schedules add constraint schedules_frequency_check check (frequency in ('hourly','daily','weekdays','weekly','monthly','event'));
alter table schedules add column event text check (event in ('mail.received','order.created','webhook.received')), add column hook_hash text unique;
alter table schedules add constraint schedules_event_needed check ((frequency = 'event') = (event is not null));
-- An appeal of a decision about a version, an agent, a supplier or content is answered by another employee (SUP-9).
alter table cases add column about text check (about in ('review','agent','supplier','content')), add column about_id uuid, add column first_by uuid;
create index on cases (about, about_id) where about is not null;
alter table review_tasks add column not_for uuid;
-- A withdrawal within a day after a sign-in from a new country waits for a person.
alter table users add column new_country_at timestamptz, add column new_country char(2);
