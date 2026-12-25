-- News about accounts of suppliers comes from the payment system with the number of that account.
alter table payment_events add column account text;
