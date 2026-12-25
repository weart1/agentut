# Copies of the databases. The first one is made all the time and stays with the database, the second follows it to
# another region within minutes, the third goes every day to a vault of the security account that nobody can empty.
# No copy lives longer than 30 days: this is the promise to people who delete their account.
terraform {
  required_providers {
    aws = {
      source                = "hashicorp/aws"
      configuration_aliases = [aws.away]
    }
  }
}

variable "name" { type = string }
variable "side" {
  type        = string
  description = "us or eu. A copy never leaves its side of the ocean."
}
variable "databases" { type = map(string) }
variable "key" { type = string }
variable "away_key" { type = string }
variable "locked_vault" {
  type        = string
  description = "ARN of the vault in the security account, in the other region"
}
variable "topic" { type = string }

resource "aws_db_instance_automated_backups_replication" "this" {
  provider               = aws.away
  for_each               = var.databases
  source_db_instance_arn = each.value
  kms_key_id             = var.away_key
  retention_period       = 30
}

resource "aws_backup_vault" "this" {
  name        = var.name
  kms_key_arn = var.key
}

resource "aws_iam_role" "this" {
  name_prefix        = "${var.name}-"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "backup.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}

resource "aws_iam_role_policy_attachment" "this" {
  for_each   = toset(["AWSBackupServiceRolePolicyForBackup", "AWSBackupServiceRolePolicyForRestores"])
  role       = aws_iam_role.this.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/${each.key}"
}

resource "aws_backup_plan" "this" {
  name = var.name
  rule {
    rule_name         = "daily"
    target_vault_name = aws_backup_vault.this.name
    schedule          = "cron(17 5 * * ? *)"
    start_window      = 60
    completion_window = 360
    lifecycle { delete_after = 30 }
    copy_action {
      destination_vault_arn = var.locked_vault
      lifecycle { delete_after = 30 }
    }
  }
}

resource "aws_backup_selection" "this" {
  name         = "databases"
  plan_id      = aws_backup_plan.this.id
  iam_role_arn = aws_iam_role.this.arn
  selection_tag {
    type  = "STRINGEQUALS"
    key   = "Backup"
    value = var.side
  }
}

# Once a quarter a copy is opened by itself. scripts/restore-drill.mjs then compares the money in it.
resource "aws_backup_restore_testing_plan" "this" {
  name                         = replace(var.name, "-", "_")
  schedule_expression          = "cron(0 9 ? 1,4,7,10 MON#1 *)"
  start_window_hours           = 4
  schedule_expression_timezone = "UTC"
  recovery_point_selection {
    algorithm             = "LATEST_WITHIN_WINDOW"
    include_vaults        = [aws_backup_vault.this.arn]
    recovery_point_types  = ["SNAPSHOT"]
    selection_window_days = 7
  }
}

resource "aws_backup_restore_testing_selection" "this" {
  name                      = "databases"
  restore_testing_plan_name = aws_backup_restore_testing_plan.this.name
  protected_resource_type   = "RDS"
  protected_resource_arns   = values(var.databases)
  iam_role_arn              = aws_iam_role.this.arn
  validation_window_hours   = 24
}

resource "aws_cloudwatch_event_rule" "failed" {
  name          = "${var.name}-failed"
  description   = "A copy, its transfer or its test did not work"
  event_pattern = jsonencode({ source = ["aws.backup"], "detail-type" = ["Backup Job State Change", "Copy Job State Change", "Restore Job State Change"], detail = { "$or" = [{ state = ["FAILED", "ABORTED", "EXPIRED"] }, { status = ["FAILED", "ABORTED"] }] } })
}

resource "aws_cloudwatch_event_target" "failed" {
  rule = aws_cloudwatch_event_rule.failed.name
  arn  = var.topic
}
data "aws_region" "away" { provider = aws.away }
output "away_region" { value = data.aws_region.away.region }
