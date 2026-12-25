# Storage of the security account that the platform may only add to. It holds the journal of the platform, the log of
# the cloud and the logs of the entry.
terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

variable "name" { type = string }
variable "years" { type = number }
variable "writers" {
  type        = list(string)
  description = "Names of the roles of the platform that add the journal, with * at the end. The roles may appear later than the bucket."
}
variable "trail" {
  type        = string
  description = "ARN of the CloudTrail of the platform account"
}
variable "platform_account" { type = string }

locals {
  platform = { AWS = "arn:aws:iam::${var.platform_account}:root" }
  writers  = { ArnLike = { "aws:PrincipalArn" = [for w in var.writers : "arn:aws:iam::${var.platform_account}:role/${w}"] } }
}

resource "aws_s3_bucket" "this" {
  bucket              = var.name
  object_lock_enabled = true
  lifecycle { prevent_destroy = true }
}

resource "aws_s3_bucket_versioning" "this" {
  bucket = aws_s3_bucket.this.id
  versioning_configuration { status = "Enabled" }
}

# COMPLIANCE: until the term ends nobody can delete a file or shorten the term, not even the owner of the account.
resource "aws_s3_bucket_object_lock_configuration" "this" {
  bucket = aws_s3_bucket.this.id
  rule {
    default_retention {
      mode  = "COMPLIANCE"
      years = var.years
    }
  }
}

resource "aws_s3_bucket_public_access_block" "this" {
  bucket                  = aws_s3_bucket.this.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  bucket = aws_s3_bucket.this.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_ownership_controls" "this" {
  bucket = aws_s3_bucket.this.id
  rule { object_ownership = "BucketOwnerEnforced" }
}

resource "aws_s3_bucket_policy" "this" {
  bucket = aws_s3_bucket.this.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Sid = "OnlyEncrypted", Effect = "Deny", Principal = "*", Action = "s3:*", Resource = [aws_s3_bucket.this.arn, "${aws_s3_bucket.this.arn}/*"], Condition = { Bool = { "aws:SecureTransport" = "false" } } },
    { Sid = "Journal", Effect = "Allow", Principal = local.platform, Action = "s3:PutObject", Resource = ["${aws_s3_bucket.this.arn}/audit_log/*", "${aws_s3_bucket.this.arn}/security_events/*"], Condition = local.writers },
    { Sid = "NothingElse", Effect = "Deny", Principal = local.platform, Action = ["s3:GetObject", "s3:DeleteObject", "s3:DeleteObjectVersion", "s3:PutObjectRetention"], Resource = "${aws_s3_bucket.this.arn}/*" },
    { Sid = "TrailCheck", Effect = "Allow", Principal = { Service = "cloudtrail.amazonaws.com" }, Action = "s3:GetBucketAcl", Resource = aws_s3_bucket.this.arn, Condition = { StringEquals = { "aws:SourceArn" = var.trail } } },
    { Sid = "TrailWrite", Effect = "Allow", Principal = { Service = "cloudtrail.amazonaws.com" }, Action = "s3:PutObject", Resource = "${aws_s3_bucket.this.arn}/cloud/AWSLogs/${var.platform_account}/*", Condition = { StringEquals = { "aws:SourceArn" = var.trail } } },
  ] })
  depends_on = [aws_s3_bucket_public_access_block.this]
}

output "bucket" { value = aws_s3_bucket.this.bucket }
output "lock" { value = aws_s3_bucket_object_lock_configuration.this.rule[0].default_retention[0] }
