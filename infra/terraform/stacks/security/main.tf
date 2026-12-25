# The account that watches the others. It is created first and needs nothing from the platform.
#   terraform init -backend-config=../backend.hcl -backend-config=key=security.tfstate && terraform apply -var-file=../production.tfvars
terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.27"
    }
  }
  backend "s3" {
    use_lockfile = true
    encrypt      = true
  }
}

variable "accounts" { type = object({ platform = string, security = string, status = string }) }
variable "journal_bucket" { type = string }

locals {
  regions = { us = "us-west-2", eu = "eu-west-1" }
  tags    = { Project = "agentut", Stack = "security" }
}

provider "aws" {
  region              = "us-east-1"
  allowed_account_ids = [var.accounts.security]
  default_tags { tags = local.tags }
}

module "journal" {
  source           = "../../modules/journal"
  name             = var.journal_bucket
  years            = 2
  platform_account = var.accounts.platform
  writers          = ["agentut-worker-*"]
  trail            = "arn:aws:cloudtrail:us-east-1:${var.accounts.platform}:trail/agentut"
}

resource "aws_kms_key" "vault" {
  for_each            = local.regions
  region              = each.value
  description         = "Copies of databases (${each.key})"
  enable_key_rotation = true
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Principal = { AWS = "arn:aws:iam::${var.accounts.security}:root" }, Action = "kms:*", Resource = "*" },
    { Effect = "Allow", Principal = { AWS = "arn:aws:iam::${var.accounts.platform}:root" }, Action = ["kms:Encrypt", "kms:Decrypt", "kms:ReEncrypt*", "kms:GenerateDataKey*", "kms:DescribeKey", "kms:CreateGrant"], Resource = "*" },
  ] })
}

resource "aws_backup_vault" "this" {
  for_each    = local.regions
  region      = each.value
  name        = "agentut-${each.key}"
  kms_key_arn = aws_kms_key.vault[each.key].arn
}

resource "aws_backup_vault_policy" "this" {
  for_each          = local.regions
  region            = each.value
  backup_vault_name = aws_backup_vault.this[each.key].name
  policy            = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { AWS = "arn:aws:iam::${var.accounts.platform}:root" }, Action = "backup:CopyIntoBackupVault", Resource = "*" }] })
}

# After three days of doubt the lock closes for good: a copy lives 30 days, whoever asks to delete it. Not longer
# either: people who delete their account are promised that the copies are gone by then.
resource "aws_backup_vault_lock_configuration" "this" {
  for_each            = local.regions
  region              = each.value
  backup_vault_name   = aws_backup_vault.this[each.key].name
  min_retention_days  = 30
  max_retention_days  = 30
  changeable_for_days = 3
}

output "journal_bucket" { value = module.journal.bucket }
output "vaults" { value = { for k, v in aws_backup_vault.this : k => v.arn } }
