# Keys of one region. Each one has its own work, so access to one does not open the rest.
terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

variable "name" { type = string }
variable "account" { type = string }

locals {
  keys = {
    secrets = "Wraps the data keys of people and companies: tokens of services, letters, files, chats"
    data    = "Encrypts databases and disks"
    backup  = "Encrypts copies"
    logs    = "Encrypts logs"
  }
}

resource "aws_kms_key" "this" {
  for_each                = local.keys
  description             = "${var.name}: ${each.value}"
  enable_key_rotation     = true
  rotation_period_in_days = 365
  deletion_window_in_days = 30
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([
      { Sid = "Owner", Effect = "Allow", Principal = { AWS = "arn:aws:iam::${var.account}:root" }, Action = each.key == "secrets" ? ["kms:Describe*", "kms:List*", "kms:Get*", "kms:Enable*", "kms:Update*", "kms:Put*", "kms:Disable*", "kms:Tag*", "kms:Untag*", "kms:CreateGrant", "kms:RevokeGrant", "kms:ScheduleKeyDeletion", "kms:CancelKeyDeletion"] : ["kms:*"], Resource = "*" },
      ], each.key == "logs" ? [
      { Sid = "Logs", Effect = "Allow", Principal = { Service = "logs.amazonaws.com" }, Action = ["kms:Encrypt*", "kms:Decrypt*", "kms:ReEncrypt*", "kms:GenerateDataKey*", "kms:Describe*"], Resource = "*", Condition = { ArnLike = { "kms:EncryptionContext:aws:logs:arn" = "arn:aws:logs:*:${var.account}:*" } } },
      ] : [], each.key == "secrets" ? [
      # Administrators manage this key but can't open anything with it. Only the platform can, and only with the name
      # of an owner in the context, which CloudTrail writes down.
      { Sid = "Platform", Effect = "Allow", Principal = { AWS = "arn:aws:iam::${var.account}:root" }, Action = ["kms:Encrypt", "kms:Decrypt"], Resource = "*", Condition = { StringEquals = { "aws:PrincipalTag/agentut:vault" = "true" }, Null = { "kms:EncryptionContext:owner" = "false" } } },
    ] : [])
  })
  lifecycle { prevent_destroy = true }
}

resource "aws_kms_alias" "this" {
  for_each      = local.keys
  name          = "alias/${var.name}-${each.key}"
  target_key_id = aws_kms_key.this[each.key].key_id
}

output "arns" { value = { for k, v in aws_kms_key.this : k => v.arn } }
