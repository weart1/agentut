# The entry: CloudFront with a firewall outside, a load balancer without a public address inside.
terraform {
  required_providers {
    aws = {
      source                = "hashicorp/aws"
      configuration_aliases = [aws.global]
    }
  }
}

variable "name" { type = string }
variable "vpc_id" { type = string }
variable "subnets" { type = list(string) }
variable "hosts" {
  type        = map(string)
  description = "Public names and the hosted zone of each one"
}
variable "logs_bucket" { type = string }

locals { first = keys(var.hosts)[0] }

data "aws_ec2_managed_prefix_list" "cloudfront" { name = "com.amazonaws.global.cloudfront.origin-facing" }

resource "aws_security_group" "this" {
  name_prefix = "${var.name}-entry-"
  vpc_id      = var.vpc_id
  description = "Load balancer, reached by CloudFront and by our own sites"
  lifecycle { create_before_destroy = true }
}

resource "aws_vpc_security_group_ingress_rule" "cloudfront" {
  security_group_id = aws_security_group.this.id
  prefix_list_id    = data.aws_ec2_managed_prefix_list.cloudfront.id
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_egress_rule" "inside" {
  security_group_id = aws_security_group.this.id
  cidr_ipv4         = data.aws_vpc.this.cidr_block
  from_port         = 3000
  to_port           = 4001
  ip_protocol       = "tcp"
}

data "aws_vpc" "this" { id = var.vpc_id }

resource "aws_lb" "this" {
  name                       = var.name
  internal                   = true
  load_balancer_type         = "application"
  security_groups            = [aws_security_group.this.id]
  subnets                    = var.subnets
  drop_invalid_header_fields = true
  desync_mitigation_mode     = "strictest"
  enable_deletion_protection = true
  idle_timeout               = 120
  xff_header_processing_mode = "preserve" # CloudFront writes the address of a person, nobody adds to it here
  access_logs {
    bucket  = var.logs_bucket
    prefix  = var.name
    enabled = true
  }
}

resource "aws_acm_certificate" "inside" {
  domain_name               = local.first
  subject_alternative_names = [for h in keys(var.hosts) : h if h != local.first]
  validation_method         = "DNS"
  lifecycle { create_before_destroy = true }
}

resource "aws_acm_certificate" "outside" {
  provider                  = aws.global
  domain_name               = local.first
  subject_alternative_names = [for h in keys(var.hosts) : h if h != local.first]
  validation_method         = "DNS"
  lifecycle { create_before_destroy = true }
}

# The same names give the same records for both certificates.
resource "aws_route53_record" "proof" {
  for_each        = { for o in aws_acm_certificate.outside.domain_validation_options : o.domain_name => o }
  zone_id         = var.hosts[each.key]
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  records         = [each.value.resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "inside" {
  certificate_arn         = aws_acm_certificate.inside.arn
  validation_record_fqdns = [for r in aws_route53_record.proof : r.fqdn]
}

resource "aws_acm_certificate_validation" "outside" {
  provider                = aws.global
  certificate_arn         = aws_acm_certificate.outside.arn
  validation_record_fqdns = [for r in aws_route53_record.proof : r.fqdn]
}

resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.this.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = aws_acm_certificate_validation.inside.certificate_arn
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Not found"
      status_code  = "404"
    }
  }
}

resource "aws_cloudfront_vpc_origin" "this" {
  vpc_origin_endpoint_config {
    name                   = var.name
    arn                    = aws_lb.this.arn
    http_port              = 80
    https_port             = 443
    origin_protocol_policy = "https-only"
    origin_ssl_protocols {
      items    = ["TLSv1.2"]
      quantity = 1
    }
  }
}

# Names of rules that Amazon manages.
data "aws_cloudfront_cache_policy" "off" { name = "Managed-CachingDisabled" }
data "aws_cloudfront_cache_policy" "on" { name = "Managed-CachingOptimized" }
data "aws_cloudfront_origin_request_policy" "all" { name = "Managed-AllViewerAndCloudFrontHeaders-2022-06" }

resource "aws_cloudfront_distribution" "this" {
  enabled         = true
  is_ipv6_enabled = true
  http_version    = "http2and3"
  comment         = var.name
  aliases         = keys(var.hosts)
  price_class     = "PriceClass_100"
  web_acl_id      = aws_wafv2_web_acl.this.arn

  origin {
    origin_id   = "platform"
    domain_name = aws_lb.this.dns_name
    vpc_origin_config {
      vpc_origin_id            = aws_cloudfront_vpc_origin.this.id
      origin_read_timeout      = 60
      origin_keepalive_timeout = 60
    }
  }

  default_cache_behavior {
    target_origin_id         = "platform"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.off.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all.id
    compress                 = true
  }

  # Files with a digest in the name never change.
  ordered_cache_behavior {
    path_pattern             = "/_next/static/*"
    target_origin_id         = "platform"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.on.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all.id
    compress                 = true
  }

  restrictions {
    geo_restriction { restriction_type = "none" }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.outside.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}

resource "aws_route53_record" "this" {
  for_each = { for x in setproduct(keys(var.hosts), ["A", "AAAA"]) : "${x[0]}-${x[1]}" => { host = x[0], type = x[1] } }
  zone_id  = var.hosts[each.value.host]
  name     = each.value.host
  type     = each.value.type
  alias {
    name                   = aws_cloudfront_distribution.this.domain_name
    zone_id                = aws_cloudfront_distribution.this.hosted_zone_id
    evaluate_target_health = false
  }
}

resource "aws_wafv2_web_acl" "this" {
  provider = aws.global
  name     = var.name
  scope    = "CLOUDFRONT"
  default_action {
    allow {}
  }

  dynamic "rule" {
    for_each = { 0 = "AWSManagedRulesAmazonIpReputationList", 1 = "AWSManagedRulesKnownBadInputsRuleSet", 2 = "AWSManagedRulesSQLiRuleSet", 3 = "AWSManagedRulesCommonRuleSet" }
    content {
      name     = rule.value
      priority = tonumber(rule.key)
      override_action {
        none {}
      }
      statement {
        managed_rule_group_statement {
          name        = rule.value
          vendor_name = "AWS"
          # Files and long letters are normal here: the API checks their size itself.
          dynamic "rule_action_override" {
            for_each = rule.key == "3" ? ["SizeRestrictions_BODY", "CrossSiteScripting_BODY"] : rule.key == "2" ? ["SQLi_BODY"] : []
            content {
              name = rule_action_override.value
              action_to_use {
                count {}
              }
            }
          }
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = rule.value
        sampled_requests_enabled   = false # samples hold headers of people
      }
    }
  }

  # The API counts requests per person as well. This is the limit for one address before it reaches the API.
  dynamic "rule" {
    for_each = { sign-in = { priority = 10, limit = 100, path = "/auth/" }, all = { priority = 11, limit = 6000, path = "/" } }
    content {
      name     = "limit-${rule.key}"
      priority = rule.value.priority
      action {
        block {
          custom_response {
            response_code = 429
          }
        }
      }
      statement {
        rate_based_statement {
          limit                 = rule.value.limit
          evaluation_window_sec = 300
          aggregate_key_type    = "IP"
          scope_down_statement {
            byte_match_statement {
              search_string         = rule.value.path
              positional_constraint = "CONTAINS"
              field_to_match {
                uri_path {}
              }
              text_transformation {
                priority = 0
                type     = "URL_DECODE"
              }
            }
          }
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "limit-${rule.key}"
        sampled_requests_enabled   = false
      }
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = var.name
    sampled_requests_enabled   = false
  }
}

resource "aws_cloudwatch_log_group" "waf" {
  provider          = aws.global
  name              = "aws-waf-logs-${var.name}"
  retention_in_days = 30
}

resource "aws_wafv2_web_acl_logging_configuration" "this" {
  provider                = aws.global
  resource_arn            = aws_wafv2_web_acl.this.arn
  log_destination_configs = [aws_cloudwatch_log_group.waf.arn]
  dynamic "redacted_fields" {
    for_each = toset(["authorization", "cookie", "x-api-key"])
    content {
      single_header { name = redacted_fields.value }
    }
  }
  redacted_fields {
    query_string {}
  }
  logging_filter {
    default_behavior = "DROP"
    filter {
      behavior    = "KEEP"
      requirement = "MEETS_ANY"
      condition {
        action_condition { action = "BLOCK" }
      }
      condition {
        action_condition { action = "COUNT" }
      }
    }
  }
}

output "listener" { value = aws_lb_listener.https.arn }
output "balancer" { value = { arn = aws_lb.this.arn, suffix = aws_lb.this.arn_suffix, dns = aws_lb.this.dns_name, zone = aws_lb.this.zone_id } }
output "security_group" { value = aws_security_group.this.id }
output "internal" { value = aws_lb.this.internal }
