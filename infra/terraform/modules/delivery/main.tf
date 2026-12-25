# What the pipeline may do: put builds here and move people to a new version. It has no key of its own, GitHub proves
# who it is for every run.
terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

variable "name" { type = string }
variable "repository" { type = string }
variable "stage" { type = string }
variable "images" { type = set(string) }
variable "statements" {
  type        = any
  description = "What a rollout touches"
}
variable "downloads" { type = object({ host = string, zone_id = string, certificate = string }) }

resource "aws_ecr_repository" "this" {
  for_each             = var.images
  name                 = "${var.name}/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration { scan_on_push = true }
}

resource "aws_ecr_lifecycle_policy" "this" {
  for_each   = aws_ecr_repository.this
  repository = each.value.name
  policy     = jsonencode({ rules = [{ rulePriority = 1, description = "The last 60 builds are enough to go back", selection = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 60 }, action = { type = "expire" } }] })
}

locals { buckets = { releases = "${var.name}-releases", downloads = "${var.name}-downloads" } }

resource "aws_s3_bucket" "this" {
  for_each = local.buckets
  bucket   = each.value
}

resource "aws_s3_bucket_versioning" "this" {
  for_each = aws_s3_bucket.this
  bucket   = each.value.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_public_access_block" "this" {
  for_each                = aws_s3_bucket.this
  bucket                  = each.value.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  for_each = aws_s3_bucket.this
  bucket   = each.value.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_cloudfront_origin_access_control" "downloads" {
  name                              = "${var.name}-downloads"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

data "aws_cloudfront_cache_policy" "on" { name = "Managed-CachingOptimized" }
data "aws_cloudfront_cache_policy" "off" { name = "Managed-CachingDisabled" }

resource "aws_cloudfront_distribution" "downloads" {
  enabled         = true
  is_ipv6_enabled = true
  http_version    = "http2and3"
  comment         = "Programs for computers"
  aliases         = [var.downloads.host]
  origin {
    origin_id                = "files"
    domain_name              = aws_s3_bucket.this["downloads"].bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.downloads.id
  }
  default_cache_behavior {
    target_origin_id       = "files"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.on.id
  }
  # The list of versions decides what a computer installs next, so nobody waits for a cache.
  ordered_cache_behavior {
    path_pattern           = "/desktop/*.json"
    target_origin_id       = "files"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.off.id
  }
  restrictions {
    geo_restriction { restriction_type = "none" }
  }
  viewer_certificate {
    acm_certificate_arn      = var.downloads.certificate
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}

resource "aws_s3_bucket_policy" "downloads" {
  bucket = aws_s3_bucket.this["downloads"].id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Principal = { Service = "cloudfront.amazonaws.com" }, Action = "s3:GetObject", Resource = "${aws_s3_bucket.this["downloads"].arn}/*", Condition = { StringEquals = { "aws:SourceArn" = aws_cloudfront_distribution.downloads.arn } } },
    { Effect = "Deny", Principal = "*", Action = "s3:*", Resource = [aws_s3_bucket.this["downloads"].arn, "${aws_s3_bucket.this["downloads"].arn}/*"], Condition = { Bool = { "aws:SecureTransport" = "false" } } },
  ] })
}

resource "aws_route53_record" "downloads" {
  for_each = toset(["A", "AAAA"])
  zone_id  = var.downloads.zone_id
  name     = var.downloads.host
  type     = each.key
  alias {
    name                   = aws_cloudfront_distribution.downloads.domain_name
    zone_id                = aws_cloudfront_distribution.downloads.hosted_zone_id
    evaluate_target_health = false
  }
}

# A release is a list of digests. The pipeline signs it after all checks, and a rollout takes only a signed one.
resource "aws_kms_key" "release" {
  description              = "Signs releases of ${var.name}"
  key_usage                = "SIGN_VERIFY"
  customer_master_key_spec = "ECC_NIST_P256"
  deletion_window_in_days  = 30
  lifecycle { prevent_destroy = true }
}

resource "aws_kms_alias" "release" {
  name          = "alias/${var.name}-release"
  target_key_id = aws_kms_key.release.key_id
}

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

locals {
  roles = {
    # Builds come only from the main branch, a rollout only from its environment, which takes nothing but that branch.
    # The second person says yes before that, in the environment "yes" (.github/workflows/release.yml).
    build = { subject = "repo:${var.repository}:ref:refs/heads/main", statements = [
      { Effect = "Allow", Action = "ecr:GetAuthorizationToken", Resource = "*" },
      { Effect = "Allow", Action = ["ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"], Resource = [for r in aws_ecr_repository.this : r.arn] },
      { Effect = "Allow", Action = "s3:PutObject", Resource = "${aws_s3_bucket.this["releases"].arn}/*" },
      { Effect = "Allow", Action = "kms:Sign", Resource = aws_kms_key.release.arn },
    ] }
    rollout = { subject = "repo:${var.repository}:environment:${var.stage}", statements = concat(var.statements, [
      { Effect = "Allow", Action = "s3:GetObject", Resource = "${aws_s3_bucket.this["releases"].arn}/releases/*" },
      { Effect = "Allow", Action = "kms:Verify", Resource = aws_kms_key.release.arn },
    ]) }
    downloads = { subject = "repo:${var.repository}:environment:downloads", statements = [
      { Effect = "Allow", Action = ["s3:PutObject", "s3:GetObject"], Resource = "${aws_s3_bucket.this["downloads"].arn}/desktop/*" },
    ] }
  }
}

resource "aws_iam_role" "this" {
  for_each             = local.roles
  name                 = "${var.name}-${each.key}"
  max_session_duration = 7200
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect    = "Allow", Principal = { Federated = aws_iam_openid_connect_provider.github.arn }, Action = "sts:AssumeRoleWithWebIdentity"
    Condition = { StringEquals = { "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com", "token.actions.githubusercontent.com:sub" = each.value.subject } }
  }] })
}

resource "aws_iam_role_policy" "this" {
  for_each = local.roles
  role     = aws_iam_role.this[each.key].id
  policy   = jsonencode({ Version = "2012-10-17", Statement = each.value.statements })
}

output "registries" { value = { for k, r in aws_ecr_repository.this : k => r.repository_url } }
output "releases" { value = { bucket = aws_s3_bucket.this["releases"].bucket, arn = aws_s3_bucket.this["releases"].arn } }
output "release_key" { value = aws_kms_key.release.arn }
output "roles" { value = { for k, r in aws_iam_role.this : k => r.arn } }
