alter table refunds drop constraint refunds_kind_check;
alter table refunds add constraint refunds_kind_check check (kind in ('request','withdrawal','automatic','supplier_fault','platform','split','dispute'));
create index if not exists audit_log_case on audit_log (case_id) where case_id is not null;
create index if not exists audit_log_object on audit_log (object_type, object_id);
