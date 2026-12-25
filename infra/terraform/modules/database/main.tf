# One PostgreSQL in two zones: every transaction is confirmed by both, so a lost zone loses no money.
terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

variable "name" { type = string }
variable "vpc_id" { type = string }
variable "subnets" { type = list(string) }
variable "key_arn" { type = string }
variable "size" { type = string }
variable "storage_gb" { type = number }
variable "clients" {
  type        = map(string)
  description = "Security groups that may connect"
}
variable "client_networks" {
  type        = list(string)
  default     = []
  description = "Networks of another region that may connect. Security groups do not reach that far."
}
variable "backup_tag" {
  type        = string
  description = "Copies go to the other region of the same side of the ocean: us or eu"
}

resource "aws_db_subnet_group" "this" {
  name       = var.name
  subnet_ids = var.subnets
}

resource "aws_security_group" "this" {
  name_prefix = "${var.name}-db-"
  vpc_id      = var.vpc_id
  description = "PostgreSQL, only from the parts that need it"
  lifecycle { create_before_destroy = true }
}

resource "aws_vpc_security_group_ingress_rule" "this" {
  for_each                     = var.clients
  security_group_id            = aws_security_group.this.id
  referenced_security_group_id = each.value
  from_port                    = 5432
  to_port                      = 5432
  ip_protocol                  = "tcp"
  description                  = each.key
}

resource "aws_vpc_security_group_ingress_rule" "networks" {
  for_each          = toset(var.client_networks)
  security_group_id = aws_security_group.this.id
  cidr_ipv4         = each.value
  from_port         = 5432
  to_port           = 5432
  ip_protocol       = "tcp"
}

resource "aws_db_parameter_group" "this" {
  name_prefix = "${var.name}-"
  family      = "postgres16"
  dynamic "parameter" {
    for_each = {
      "rds.force_ssl"                       = "1"
      "log_connections"                     = "1"
      "log_disconnections"                  = "1"
      "log_min_duration_statement"          = "1000"
      "log_parameter_max_length"            = "0" # queries go to the log without the values
      "log_parameter_max_length_on_error"   = "0"
      "idle_in_transaction_session_timeout" = "60000"
      "statement_timeout"                   = "120000"
    }
    content {
      name  = parameter.key
      value = parameter.value
    }
  }
  lifecycle { create_before_destroy = true }
}

resource "aws_db_instance" "this" {
  identifier                            = var.name
  engine                                = "postgres"
  engine_version                        = "16"
  instance_class                        = var.size
  allocated_storage                     = var.storage_gb
  max_allocated_storage                 = var.storage_gb * 10
  storage_type                          = "gp3"
  storage_encrypted                     = true
  kms_key_id                            = var.key_arn
  multi_az                              = true
  username                              = "postgres"
  manage_master_user_password           = true
  master_user_secret_kms_key_id         = var.key_arn
  db_subnet_group_name                  = aws_db_subnet_group.this.name
  vpc_security_group_ids                = [aws_security_group.this.id]
  parameter_group_name                  = aws_db_parameter_group.this.name
  publicly_accessible                   = false
  iam_database_authentication_enabled   = true
  backup_retention_period               = 30 # people are told that their data leaves the copies within 30 days
  backup_window                         = "07:00-08:00"
  maintenance_window                    = "sun:08:30-sun:09:30"
  copy_tags_to_snapshot                 = true
  deletion_protection                   = true
  skip_final_snapshot                   = false
  final_snapshot_identifier             = "${var.name}-final"
  delete_automated_backups              = false
  auto_minor_version_upgrade            = true
  enabled_cloudwatch_logs_exports       = ["postgresql", "upgrade"]
  performance_insights_enabled          = true
  performance_insights_kms_key_id       = var.key_arn
  performance_insights_retention_period = 7
  ca_cert_identifier                    = "rds-ca-rsa2048-g1"
  tags                                  = { Backup = var.backup_tag }
  lifecycle { prevent_destroy = true }
}

output "address" { value = aws_db_instance.this.address }
output "arn" { value = aws_db_instance.this.arn }
output "identifier" { value = aws_db_instance.this.identifier }
output "master_secret_arn" { value = aws_db_instance.this.master_user_secret[0].secret_arn }
output "security_group" { value = aws_security_group.this.id }
output "region" { value = aws_db_instance.this.region }
output "safe" { value = !aws_db_instance.this.publicly_accessible && aws_db_instance.this.storage_encrypted && aws_db_instance.this.multi_az && aws_db_instance.this.deletion_protection }
