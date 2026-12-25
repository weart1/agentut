# The status page has an account, a region and a door of its own: it must answer when everything else does not.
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
variable "domain" { type = string }
variable "zones" { type = object({ site = string, content = string, status = string }) }
variable "status_image" { type = string }
variable "people" { type = map(string) }

locals {
  tags = { Project = "agentut", Stack = "status" }
  host = "status.${var.domain}"
}

provider "aws" {
  region              = "eu-west-1"
  allowed_account_ids = [var.accounts.status]
  default_tags { tags = local.tags }
}

provider "aws" {
  alias               = "global"
  region              = "us-east-1"
  allowed_account_ids = [var.accounts.status]
  default_tags { tags = local.tags }
}

module "network" {
  source = "../../modules/network"
  name   = "agentut-status"
  cidr   = "10.90.0.0/16"
  zones  = ["eu-west-1a", "eu-west-1b"]
}

module "keys" {
  source  = "../../modules/keys"
  name    = "agentut-status"
  account = var.accounts.status
}

module "logs" {
  source = "../../modules/logs"
  name   = "agentut-status-entry-logs"
}

module "edge" {
  source      = "../../modules/edge"
  providers   = { aws = aws, aws.global = aws.global }
  name        = "agentut-status"
  vpc_id      = module.network.vpc_id
  subnets     = module.network.subnets.app
  hosts       = { (local.host) = var.zones.status }
  logs_bucket = module.logs.bucket
}

resource "aws_ecs_cluster" "this" { name = "agentut-status" }

resource "aws_sns_topic" "this" { name = "agentut-status" }

resource "aws_sns_topic_subscription" "this" {
  for_each  = var.people
  topic_arn = aws_sns_topic.this.arn
  endpoint  = each.key
  protocol  = each.value
}

module "status" {
  source       = "../../modules/service"
  name         = "agentut-status"
  cluster      = aws_ecs_cluster.this
  region       = "eu-west-1"
  vpc_id       = module.network.vpc_id
  subnets      = module.network.subnets.app
  image        = var.status_image
  port         = 3002
  health       = "/healthz"
  cpu          = 256
  memory       = 512
  least        = 2
  most         = 6
  environment  = { API_URL = "https://api.${var.domain}", APP_URL = "https://${var.domain}", PROBE_WEB = "https://${var.domain}/robots.txt", STATUS_URL = "https://${local.host}" }
  secrets      = {}
  statements   = []
  vault        = false
  clients      = { balancer = module.edge.security_group }
  listeners    = { people = { arn = module.edge.listener, priority = 10, hosts = [local.host] } }
  balancer     = module.edge.balancer.suffix
  alarm_topic  = aws_sns_topic.this.arn
  slow_seconds = 1
  logs_key     = module.keys.arns.logs
  secrets_key  = module.keys.arns.data
}
