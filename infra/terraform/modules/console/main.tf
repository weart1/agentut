# The door of the team. It is not on the internet: AWS Verified Access lets in only an employee who has just signed in
# with a hardware key, and only then the console asks for its own sign-in.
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
variable "host" { type = string }
variable "zone_id" { type = string }
variable "logs_bucket" { type = string }
variable "identity" {
  type        = object({ issuer = string, authorization = string, token = string, userinfo = string, client_id = string })
  description = "OpenID Connect of the company directory"
}
variable "identity_secret" {
  type      = string
  sensitive = true
}
variable "staff_group" { type = string }

data "aws_vpc" "this" { id = var.vpc_id }

resource "aws_security_group" "door" {
  name_prefix = "${var.name}-door-"
  vpc_id      = var.vpc_id
  description = "Verified Access"
  lifecycle { create_before_destroy = true }
}

resource "aws_vpc_security_group_egress_rule" "door" {
  security_group_id            = aws_security_group.door.id
  referenced_security_group_id = aws_security_group.this.id
  from_port                    = 443
  to_port                      = 443
  ip_protocol                  = "tcp"
}

resource "aws_vpc_security_group_ingress_rule" "door" {
  security_group_id = aws_security_group.door.id
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
  description       = "Everybody may knock, the policy below decides"
}

resource "aws_security_group" "this" {
  name_prefix = "${var.name}-"
  vpc_id      = var.vpc_id
  description = "Load balancer of the console"
  lifecycle { create_before_destroy = true }
}

resource "aws_vpc_security_group_ingress_rule" "this" {
  security_group_id            = aws_security_group.this.id
  referenced_security_group_id = aws_security_group.door.id
  from_port                    = 443
  to_port                      = 443
  ip_protocol                  = "tcp"
}

resource "aws_vpc_security_group_egress_rule" "this" {
  security_group_id = aws_security_group.this.id
  cidr_ipv4         = data.aws_vpc.this.cidr_block
  from_port         = 3003
  to_port           = 4001
  ip_protocol       = "tcp"
}

resource "aws_lb" "this" {
  name                       = var.name
  internal                   = true
  load_balancer_type         = "application"
  security_groups            = [aws_security_group.this.id]
  subnets                    = var.subnets
  drop_invalid_header_fields = true
  desync_mitigation_mode     = "strictest"
  enable_deletion_protection = true
  access_logs {
    bucket  = var.logs_bucket
    prefix  = var.name
    enabled = true
  }
}

resource "aws_acm_certificate" "this" {
  domain_name       = var.host
  validation_method = "DNS"
  lifecycle { create_before_destroy = true }
}

resource "aws_route53_record" "proof" {
  for_each        = { for o in aws_acm_certificate.this.domain_validation_options : o.domain_name => o }
  zone_id         = var.zone_id
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  records         = [each.value.resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "this" {
  certificate_arn         = aws_acm_certificate.this.arn
  validation_record_fqdns = [for r in aws_route53_record.proof : r.fqdn]
}

resource "aws_lb_listener" "this" {
  load_balancer_arn = aws_lb.this.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = aws_acm_certificate_validation.this.certificate_arn
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Not found"
      status_code  = "404"
    }
  }
}

resource "aws_verifiedaccess_trust_provider" "this" {
  policy_reference_name    = "staff"
  trust_provider_type      = "user"
  user_trust_provider_type = "oidc"
  oidc_options {
    issuer                 = var.identity.issuer
    authorization_endpoint = var.identity.authorization
    token_endpoint         = var.identity.token
    user_info_endpoint     = var.identity.userinfo
    client_id              = var.identity.client_id
    client_secret          = var.identity_secret
    scope                  = "openid profile groups"
  }
}

resource "aws_verifiedaccess_instance" "this" {
  description = var.name
}

resource "aws_verifiedaccess_instance_trust_provider_attachment" "this" {
  verifiedaccess_instance_id       = aws_verifiedaccess_instance.this.id
  verifiedaccess_trust_provider_id = aws_verifiedaccess_trust_provider.this.id
}

resource "aws_verifiedaccess_group" "this" {
  verifiedaccess_instance_id = aws_verifiedaccess_instance.this.id
  policy_document            = <<-CEDAR
    permit (principal, action, resource)
    when {
      context.staff.groups.contains("${var.staff_group}") &&
      context.staff.amr.contains("hwk")
    };
  CEDAR
  depends_on                 = [aws_verifiedaccess_instance_trust_provider_attachment.this]
}

resource "aws_verifiedaccess_endpoint" "this" {
  verified_access_group_id = aws_verifiedaccess_group.this.id
  application_domain       = var.host
  domain_certificate_arn   = aws_acm_certificate_validation.this.certificate_arn
  endpoint_domain_prefix   = "console"
  endpoint_type            = "load-balancer"
  attachment_type          = "vpc"
  security_group_ids       = [aws_security_group.door.id]
  load_balancer_options {
    load_balancer_arn = aws_lb.this.arn
    port              = 443
    protocol          = "https"
    subnet_ids        = var.subnets
  }
}

resource "aws_cloudwatch_log_group" "door" {
  name              = "/agentut/${var.name}/door"
  retention_in_days = 400
}

resource "aws_verifiedaccess_instance_logging_configuration" "this" {
  verifiedaccess_instance_id = aws_verifiedaccess_instance.this.id
  access_logs {
    cloudwatch_logs {
      enabled   = true
      log_group = aws_cloudwatch_log_group.door.name
    }
  }
}

resource "aws_route53_record" "this" {
  zone_id = var.zone_id
  name    = var.host
  type    = "CNAME"
  ttl     = 300
  records = [aws_verifiedaccess_endpoint.this.endpoint_domain]
}

output "listener" { value = aws_lb_listener.this.arn }
output "balancer" { value = { arn = aws_lb.this.arn, suffix = aws_lb.this.arn_suffix, dns = aws_lb.this.dns_name, zone = aws_lb.this.zone_id } }
output "security_group" { value = aws_security_group.this.id }
output "internal" { value = aws_lb.this.internal }
