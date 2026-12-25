# The journal and the copies must survive an angry administrator.
mock_provider "aws" {
  override_during = plan
  source          = "../../mocks"
}

variables {
  accounts       = { platform = "111111111111", security = "222222222222", status = "333333333333" }
  journal_bucket = "agentut-journal"
}

run "plan" {
  command = plan
  assert {
    condition     = module.journal.lock.mode == "COMPLIANCE" && module.journal.lock.years >= 1
    error_message = "The journal can be deleted before its term"
  }
  assert {
    condition     = alltrue([for l in aws_backup_vault_lock_configuration.this : l.min_retention_days == 30 && l.max_retention_days == 30 && l.changeable_for_days != null])
    error_message = "Copies of databases can be deleted early"
  }
  assert {
    condition     = aws_backup_vault.this["eu"].region == "eu-west-1"
    error_message = "Copies of the EU left the EU"
  }
}
