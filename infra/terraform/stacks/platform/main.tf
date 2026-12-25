# The platform itself: the main region in the US, and a region in the EU that keeps the content of people from the EU.
# Apply after stacks/security. Values of secrets never come here: see docs/runbooks/launch.md.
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

provider "aws" {
  region              = local.home
  allowed_account_ids = [var.accounts.platform]
  default_tags { tags = local.tags }
}
provider "aws" {
  alias               = "us_away"
  region              = "us-west-2"
  allowed_account_ids = [var.accounts.platform]
  default_tags { tags = local.tags }
}
provider "aws" {
  alias               = "eu"
  region              = "eu-central-1"
  allowed_account_ids = [var.accounts.platform]
  default_tags { tags = local.tags }
}
provider "aws" {
  alias               = "eu_away"
  region              = "eu-west-1"
  allowed_account_ids = [var.accounts.platform]
  default_tags { tags = local.tags }
}

locals {
  home  = "us-east-1"
  tags  = { Project = "agentut", Stack = "platform" }
  hosts = { site = var.domain, www = "www.${var.domain}", api = "api.${var.domain}", console = "console.${var.domain}", downloads = "downloads.${var.domain}" }
  zones = ["us-east-1a", "us-east-1b", "us-east-1c"]

  # What every server part must know. Names are the ones of apps/api/src/core/config.ts.
  server = merge({
    WEB_URL                     = "https://${local.hosts.site}"
    ADMIN_URL                   = "https://${local.hosts.console}"
    STATUS_URL                  = "https://status.${var.domain}"
    API_URL                     = "https://${local.hosts.api}"
    CONTENT_URL                 = "https://${var.content_domain}"
    INLINE_WORKER               = "false"
    TRUST_PROXY                 = "private"
    COUNTRY_HEADER              = "cloudfront-viewer-country"
    KMS_KEY_ARN                 = module.keys.arns.secrets
    SIGNING_BUILD_KEY           = aws_kms_key.agents["build"].arn
    SIGNING_RELEASE_KEY         = aws_kms_key.agents["release"].arn
    SIGNING_BUILD_PREVIOUS      = join(",", var.previous_agent_keys.build)
    SIGNING_RELEASE_PREVIOUS    = join(",", var.previous_agent_keys.release)
    AUDIT_BUCKET                = var.journal_bucket
    AUDIT_REGION                = "us-east-1"
    PAYMENT_MODE                = "stripe"
    STRIPE_TAX                  = "true"
    VAT_PROVIDER                = "vies"
    MAIL_API_URL                = var.mail_api_url
    MAIL_FROM                   = "Agentut <no-reply@${var.domain}>"
    PUSH_RELAY_URL              = var.push_relay_url
    ANDROID_PASSKEY_ORIGIN      = var.android_passkey_origin
    CLAMAV_HOST                 = "antivirus.agentut.internal:3310"
    OTEL_EXPORTER_OTLP_ENDPOINT = "http://collector.agentut.internal:4318"
    }, { for name, value in { APPLE_APP_ID = var.app_checks.apple_app_id, GOOGLE_CLOUD_PROJECT = var.app_checks.google_cloud_project } : name => value if value != "" }, var.stage == "test" ? {
    # The test copy has a practice bank and shows sign-in codes, so checks can walk through it. It never holds real people.
    NODE_ENV     = "test-copy"
    DEV_LOGIN    = "true"
    PAYMENT_MODE = "sandbox"
    VAT_PROVIDER = "offline"
    STRIPE_TAX   = "false"
  } : {})
  # Names of values inside of the secrets. Each part has a secret of its own, so a leak of one is changed alone.
  secret_names = concat([
    "DATABASE_URL", "DATABASE_SERVICE_URL", "DATABASE_VAULT_URL", "CONTENT_DB_US", "CONTENT_DB_EU", "JWT_SECRET",
    "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_CONNECT_WEBHOOK_SECRET", "MAIL_API_KEY", "ANTHROPIC_API_KEY",
  ], var.connections)
}

# ---- networks

module "network" {
  source = "../../modules/network"
  name   = "agentut"
  cidr   = "10.10.0.0/16"
  zones  = local.zones
}

module "network_eu" {
  source    = "../../modules/network"
  providers = { aws = aws.eu }
  name      = "agentut-eu"
  cidr      = "10.20.0.0/16"
  zones     = ["eu-central-1a", "eu-central-1b"]
}

resource "aws_vpc_peering_connection" "eu" {
  vpc_id      = module.network.vpc_id
  peer_vpc_id = module.network_eu.vpc_id
  peer_region = "eu-central-1"
  tags        = { Name = "agentut-content-of-the-eu" }
}

resource "aws_vpc_peering_connection_accepter" "eu" {
  provider                  = aws.eu
  vpc_peering_connection_id = aws_vpc_peering_connection.eu.id
  auto_accept               = true
}

resource "aws_route" "to_eu" {
  count                     = length(local.zones) + 1
  route_table_id            = module.network.tables[count.index]
  destination_cidr_block    = module.network_eu.cidr
  vpc_peering_connection_id = aws_vpc_peering_connection_accepter.eu.id
}

resource "aws_route" "to_home" {
  provider                  = aws.eu
  route_table_id            = module.network_eu.tables[0]
  destination_cidr_block    = module.network.cidr
  vpc_peering_connection_id = aws_vpc_peering_connection_accepter.eu.id
}

resource "aws_service_discovery_private_dns_namespace" "this" {
  name = "agentut.internal"
  vpc  = module.network.vpc_id
}

# ---- keys

module "keys" {
  source  = "../../modules/keys"
  name    = "agentut"
  account = var.accounts.platform
}
module "keys_us_away" {
  source    = "../../modules/keys"
  providers = { aws = aws.us_away }
  name      = "agentut-us-away"
  account   = var.accounts.platform
}
module "keys_eu" {
  source    = "../../modules/keys"
  providers = { aws = aws.eu }
  name      = "agentut-eu"
  account   = var.accounts.platform
}
module "keys_eu_away" {
  source    = "../../modules/keys"
  providers = { aws = aws.eu_away }
  name      = "agentut-eu-away"
  account   = var.accounts.platform
}

# Every version of an agent carries two signatures: one after the check, one at the release. The keys never leave the
# hardware of KMS. "generation" makes new ones: see docs/runbooks/keys.md before changing it.
resource "aws_kms_key" "agents" {
  for_each                 = toset(["build", "release"])
  description              = "Signs versions of agents: ${each.key}, generation ${var.agent_keys_generation}"
  customer_master_key_spec = "ECC_NIST_EDWARDS25519"
  key_usage                = "SIGN_VERIFY"
  deletion_window_in_days  = 30
  lifecycle {
    create_before_destroy = true
    replace_triggered_by  = [terraform_data.agent_keys]
  }
}

resource "terraform_data" "agent_keys" {
  input = var.agent_keys_generation
}

locals {
  # Checking needs only the public halves. Signing after a check is done by the console and, for simple agents, by a
  # worker; signing at a release by the API; workers also sign requests to servers of suppliers.
  agent_signatures = {
    read    = { Effect = "Allow", Action = "kms:GetPublicKey", Resource = [for k in aws_kms_key.agents : k.arn] }
    build   = { Effect = "Allow", Action = "kms:Sign", Resource = aws_kms_key.agents["build"].arn }
    release = { Effect = "Allow", Action = "kms:Sign", Resource = aws_kms_key.agents["release"].arn }
  }
}

resource "aws_secretsmanager_secret" "this" {
  for_each    = toset(["api", "console", "worker", "migrate"])
  name        = "agentut/${each.key}"
  description = "Filled in by hand once and rotated by docs/runbooks/keys.md, never by Terraform"
  kms_key_id  = module.keys.arns.data
}

# ---- databases

locals {
  database_clients = { api = module.api.security_group, console = module.console_api.security_group, workers = module.workers.security_group, migrate = aws_security_group.migrate.id }
  own_groups       = { for id, m in module.own_workers : "own-${substr(id, 0, 8)}" => m.security_group }
  # A company may lock its data with a key of its own AWS account. The key of that account lets our roles in, and our
  # roles may use foreign keys only for that: every request names the company, and our own keys are not covered.
  company_keys = {
    Sid       = "KeysOfCompanies", Effect = "Allow", Action = ["kms:Encrypt", "kms:Decrypt"], Resource = "arn:aws:kms:*:*:key/*"
    Condition = { StringLike = { "kms:EncryptionContext:owner" = "org:*" }, StringNotEquals = { "aws:ResourceAccount" = var.accounts.platform } }
  }
}

module "database" {
  source     = "../../modules/database"
  name       = "agentut-main"
  vpc_id     = module.network.vpc_id
  subnets    = module.network.subnets.data
  key_arn    = module.keys.arns.data
  size       = var.sizes.database
  storage_gb = 200
  clients    = merge(local.database_clients, local.own_groups)
  backup_tag = "us"
}

module "content_us" {
  source     = "../../modules/database"
  name       = "agentut-content-us"
  vpc_id     = module.network.vpc_id
  subnets    = module.network.subnets.data
  key_arn    = module.keys.arns.data
  size       = var.sizes.content
  storage_gb = 200
  clients    = merge(local.database_clients, local.own_groups)
  backup_tag = "us"
}

module "content_eu" {
  source          = "../../modules/database"
  providers       = { aws = aws.eu }
  name            = "agentut-content-eu"
  vpc_id          = module.network_eu.vpc_id
  subnets         = module.network_eu.subnets.data
  key_arn         = module.keys_eu.arns.data
  size            = var.sizes.content
  storage_gb      = 200
  clients         = {}
  client_networks = [module.network.cidr]
  backup_tag      = "eu"
}

module "backup_us" {
  source       = "../../modules/backup"
  providers    = { aws = aws, aws.away = aws.us_away }
  name         = "agentut-us"
  side         = "us"
  databases    = { main = module.database.arn, content = module.content_us.arn }
  key          = module.keys.arns.backup
  away_key     = module.keys_us_away.arns.backup
  locked_vault = var.locked_vaults.us
  topic        = module.observe.topics.wake
}

resource "aws_sns_topic" "eu" {
  provider = aws.eu
  name     = "agentut-eu"
}

resource "aws_sns_topic_subscription" "eu" {
  provider  = aws.eu
  for_each  = var.people
  topic_arn = aws_sns_topic.eu.arn
  endpoint  = each.key
  protocol  = each.value
}

module "backup_eu" {
  source       = "../../modules/backup"
  providers    = { aws = aws.eu, aws.away = aws.eu_away }
  name         = "agentut-eu"
  side         = "eu"
  databases    = { content = module.content_eu.arn }
  key          = module.keys_eu.arns.backup
  away_key     = module.keys_eu_away.arns.backup
  locked_vault = var.locked_vaults.eu
  topic        = aws_sns_topic.eu.arn
}

# ---- entry

module "logs" {
  source = "../../modules/logs"
  name   = "agentut-entry-logs"
}

module "edge" {
  source      = "../../modules/edge"
  providers   = { aws = aws, aws.global = aws }
  name        = "agentut"
  vpc_id      = module.network.vpc_id
  subnets     = module.network.subnets.app
  hosts       = { (local.hosts.site) = var.zones.site, (local.hosts.www) = var.zones.site, (local.hosts.api) = var.zones.site, (var.content_domain) = var.zones.content }
  logs_bucket = module.logs.bucket
}

module "door" {
  source          = "../../modules/console"
  name            = "agentut-console"
  vpc_id          = module.network.vpc_id
  subnets         = module.network.subnets.console
  host            = local.hosts.console
  zone_id         = var.zones.site
  logs_bucket     = module.logs.bucket
  identity        = var.identity
  identity_secret = var.identity_secret
  staff_group     = var.staff_group
}

# The sites are built with these two names inside. They lead to the same balancers as people do, so a site and a
# person see the same version of the API while a rollout goes on.
locals {
  inside = {
    api         = { balancer = module.edge.balancer, group = module.edge.security_group, port = 4000, from = module.web.security_group }
    console-api = { balancer = module.door.balancer, group = module.door.security_group, port = 4001, from = module.admin.security_group }
  }
}

resource "aws_route53_record" "inside" {
  for_each = { api = module.edge.balancer, console-api = module.door.balancer }
  zone_id  = aws_service_discovery_private_dns_namespace.this.hosted_zone
  name     = "${each.key}.agentut.internal"
  type     = "A"
  alias {
    name                   = each.value.dns
    zone_id                = each.value.zone
    evaluate_target_health = false
  }
}

resource "aws_lb_listener" "inside" {
  for_each          = { api = { balancer = module.edge.balancer.arn, port = 4000 }, console-api = { balancer = module.door.balancer.arn, port = 4001 } }
  load_balancer_arn = each.value.balancer
  port              = each.value.port
  protocol          = "HTTP" # inside of a network where the cloud itself encrypts every connection
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      status_code  = "404"
    }
  }
}

resource "aws_vpc_security_group_ingress_rule" "inside" {
  for_each                     = local.inside
  security_group_id            = each.value.group
  referenced_security_group_id = each.value.from
  from_port                    = each.value.port
  to_port                      = each.value.port
  ip_protocol                  = "tcp"
  description                  = "Our own site"
}

# ---- parts

resource "aws_ecs_cluster" "this" {
  name = "agentut"
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

locals {
  part = {
    cluster     = aws_ecs_cluster.this
    region      = local.home
    vpc_id      = module.network.vpc_id
    alarm_topic = module.observe.topics.wake
    logs_key    = module.keys.arns.logs
    secrets_key = module.keys.arns.data
  }
}

module "web" {
  source       = "../../modules/service"
  name         = "agentut-web"
  cluster      = local.part.cluster
  region       = local.part.region
  vpc_id       = local.part.vpc_id
  subnets      = module.network.subnets.app
  image        = "${module.delivery.registries.web}:${var.first_version}"
  port         = 3000
  health       = "/robots.txt"
  cpu          = 1024
  memory       = 2048
  least        = var.sizes.web
  most         = var.sizes.web * 10
  environment  = merge(var.site_environment, { API_URL = "http://api.agentut.internal:4000", WS_ORIGIN = "wss://${local.hosts.api}", WEB_URL = "https://${local.hosts.site}", STATUS_URL = "https://status.${var.domain}", DESKTOP_FEED_URL = "https://${local.hosts.downloads}/desktop/feed.json", COUNTRY_HEADER = "cloudfront-viewer-country" })
  secrets      = {}
  statements   = []
  vault        = false
  clients      = { balancer = module.edge.security_group }
  listeners    = { people = { arn = module.edge.listener, priority = 30, hosts = [local.hosts.site, local.hosts.www] } }
  balancer     = module.edge.balancer.suffix
  alarm_topic  = local.part.alarm_topic
  slow_seconds = 1.5
  logs_key     = local.part.logs_key
  secrets_key  = local.part.secrets_key
}

module "api" {
  source      = "../../modules/service"
  name        = "agentut-api"
  cluster     = local.part.cluster
  region      = local.part.region
  vpc_id      = local.part.vpc_id
  subnets     = module.network.subnets.app
  image       = "${module.delivery.registries.api}:${var.first_version}"
  port        = 4000
  health      = "/readyz"
  cpu         = 2048
  memory      = 4096
  least       = var.sizes.api
  most        = var.sizes.api * 10
  environment = merge(local.server, { OTEL_SERVICE_NAME = "agentut-api" })
  secrets     = { for n in local.secret_names : n => "${aws_secretsmanager_secret.this["api"].arn}:${n}::" }
  statements  = [{ Effect = "Allow", Action = ["kms:Encrypt", "kms:Decrypt"], Resource = module.keys.arns.secrets }, local.company_keys, local.agent_signatures.read, local.agent_signatures.release]
  vault       = true
  clients     = { balancer = module.edge.security_group }
  listeners = {
    people = { arn = module.edge.listener, priority = 10, hosts = [local.hosts.api, var.content_domain] }
    site   = { arn = aws_lb_listener.inside["api"].arn, priority = 10, hosts = ["api.agentut.internal"] }
  }
  balancer     = module.edge.balancer.suffix
  alarm_topic  = local.part.alarm_topic
  slow_seconds = 0.3
  logs_key     = local.part.logs_key
  secrets_key  = local.part.secrets_key
}

module "admin" {
  source       = "../../modules/service"
  name         = "agentut-admin"
  cluster      = local.part.cluster
  region       = local.part.region
  vpc_id       = local.part.vpc_id
  subnets      = module.network.subnets.console
  image        = "${module.delivery.registries.admin}:${var.first_version}"
  port         = 3003
  health       = "/sign-in"
  cpu          = 512
  memory       = 1024
  least        = 2
  most         = 4
  environment  = { ADMIN_API_URL = "http://console-api.agentut.internal:4001" }
  secrets      = {}
  statements   = []
  vault        = false
  clients      = { balancer = module.door.security_group }
  listeners    = { people = { arn = module.door.listener, priority = 10, hosts = [local.hosts.console] } }
  balancer     = module.door.balancer.suffix
  alarm_topic  = local.part.alarm_topic
  slow_seconds = 2
  logs_key     = local.part.logs_key
  secrets_key  = local.part.secrets_key
}

module "console_api" {
  source       = "../../modules/service"
  name         = "agentut-console-api"
  cluster      = local.part.cluster
  region       = local.part.region
  vpc_id       = local.part.vpc_id
  subnets      = module.network.subnets.console
  image        = "${module.delivery.registries.api}:${var.first_version}"
  command      = ["node", "dist/main-admin.js"]
  port         = 4001
  health       = "/readyz"
  cpu          = 1024
  memory       = 2048
  least        = 2
  most         = 6
  environment  = merge(local.server, { OTEL_SERVICE_NAME = "agentut-console-api", HEALTH_PORT = "4001" })
  secrets      = { for n in local.secret_names : n => "${aws_secretsmanager_secret.this["console"].arn}:${n}::" if n != "ANTHROPIC_API_KEY" }
  statements   = [{ Effect = "Allow", Action = ["kms:Encrypt", "kms:Decrypt"], Resource = module.keys.arns.secrets }, local.company_keys, local.agent_signatures.read, local.agent_signatures.build, local.agent_signatures.release]
  vault        = true
  clients      = { balancer = module.door.security_group }
  listeners    = { site = { arn = aws_lb_listener.inside["console-api"].arn, priority = 10, hosts = ["console-api.agentut.internal"] } }
  balancer     = module.door.balancer.suffix
  alarm_topic  = local.part.alarm_topic
  slow_seconds = 2
  logs_key     = local.part.logs_key
  secrets_key  = local.part.secrets_key
}

module "workers" {
  source        = "../../modules/workers"
  name          = "agentut-worker"
  region        = local.home
  vpc_id        = module.network.vpc_id
  subnets       = module.network.subnets.workers
  type          = var.sizes.worker_type
  least         = var.sizes.workers
  most          = var.sizes.workers * 10
  runs_per_host = var.sizes.runs_per_worker
  secret_arn    = aws_secretsmanager_secret.this["worker"].arn
  secrets_key   = module.keys.arns.data
  vault_key     = module.keys.arns.secrets
  disk_key      = module.keys.arns.data
  logs_key      = module.keys.arns.logs
  releases      = module.delivery.releases
  journal       = { bucket = var.journal_bucket, region = "us-east-1" }
  environment   = merge(local.server, { WORKER_POOL = "common" })
  statements    = [local.company_keys, local.agent_signatures.read, local.agent_signatures.build, local.agent_signatures.release]
  alarms        = module.api.alarms
  alarm_topic   = local.part.alarm_topic
}

# Machines that work for one company only (ORG-8). They take nothing but the tasks of this company, and the common ones
# never take them. After they report, an employee switches the company to them in the console.
module "own_workers" {
  source        = "../../modules/workers"
  for_each      = var.dedicated
  name          = "agentut-own-${substr(each.key, 0, 8)}"
  region        = local.home
  vpc_id        = module.network.vpc_id
  subnets       = module.network.subnets.workers
  type          = coalesce(each.value.type, var.sizes.worker_type)
  least         = each.value.machines
  most          = each.value.machines * 2
  runs_per_host = coalesce(each.value.runs_per_machine, var.sizes.runs_per_worker)
  secret_arn    = aws_secretsmanager_secret.this["worker"].arn
  secrets_key   = module.keys.arns.data
  vault_key     = module.keys.arns.secrets
  disk_key      = module.keys.arns.data
  logs_key      = module.keys.arns.logs
  releases      = module.delivery.releases
  journal       = { bucket = var.journal_bucket, region = "us-east-1" }
  environment   = merge(local.server, { WORKER_POOL = "org:${each.key}" })
  statements    = [local.company_keys, local.agent_signatures.read, local.agent_signatures.build, local.agent_signatures.release]
  alarms        = module.api.alarms
  alarm_topic   = local.part.alarm_topic
}

# ---- preparation of the databases: one task before every rollout, with rights that no working part has

resource "aws_security_group" "migrate" {
  name_prefix = "agentut-migrate-"
  vpc_id      = module.network.vpc_id
  description = "Changes of the database schema"
  lifecycle { create_before_destroy = true }
}

resource "aws_vpc_security_group_egress_rule" "migrate" {
  for_each          = { https = { port = 443, to = "0.0.0.0/0" }, database = { port = 5432, to = module.network.cidr }, content = { port = 5432, to = module.network_eu.cidr } }
  security_group_id = aws_security_group.migrate.id
  cidr_ipv4         = each.value.to
  from_port         = each.value.port
  to_port           = each.value.port
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_egress_rule" "content_eu" {
  for_each          = merge({ api = module.api.security_group, console = module.console_api.security_group, workers = module.workers.security_group }, local.own_groups)
  security_group_id = each.value
  cidr_ipv4         = module.network_eu.cidr
  from_port         = 5432
  to_port           = 5432
  ip_protocol       = "tcp"
  description       = "Content of people from the EU"
}

resource "aws_cloudwatch_log_group" "migrate" {
  name              = "/agentut/migrate"
  retention_in_days = 400
  kms_key_id        = module.keys.arns.logs
}

resource "aws_iam_role" "migrate" {
  name               = "agentut-migrate"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}

resource "aws_iam_role_policy_attachment" "migrate" {
  role       = aws_iam_role.migrate.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "migrate" {
  role = aws_iam_role.migrate.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = aws_secretsmanager_secret.this["migrate"].arn },
    { Effect = "Allow", Action = "kms:Decrypt", Resource = module.keys.arns.data },
  ] })
}

resource "aws_ecs_task_definition" "migrate" {
  family                   = "agentut-migrate"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 2048
  execution_role_arn       = aws_iam_role.migrate.arn
  container_definitions = jsonencode([{
    name                   = "main"
    image                  = "${module.delivery.registries.api}:${var.first_version}"
    command                = ["node", "dist/scripts/db.js", "migrate"]
    essential              = true
    readonlyRootFilesystem = true
    secrets                = [for n in ["DATABASE_ADMIN_URL", "CONTENT_US_ADMIN_URL", "CONTENT_EU_ADMIN_URL", "DATABASE_URL", "DATABASE_SERVICE_URL", "DATABASE_VAULT_URL", "CONTENT_DB_US", "CONTENT_DB_EU"] : { name = n, valueFrom = "${aws_secretsmanager_secret.this["migrate"].arn}:${n}::" }]
    environment            = [for k, v in local.server : { name = k, value = v }]
    logConfiguration       = { logDriver = "awslogs", options = { "awslogs-group" = aws_cloudwatch_log_group.migrate.name, "awslogs-region" = local.home, "awslogs-stream-prefix" = "main" } }
  }])
}

# ---- antivirus for uploaded files

resource "aws_security_group" "antivirus" {
  name_prefix = "agentut-antivirus-"
  vpc_id      = module.network.vpc_id
  description = "ClamAV"
  lifecycle { create_before_destroy = true }
}

resource "aws_vpc_security_group_ingress_rule" "antivirus" {
  for_each                     = merge({ api = module.api.security_group, workers = module.workers.security_group }, local.own_groups)
  security_group_id            = aws_security_group.antivirus.id
  referenced_security_group_id = each.value
  from_port                    = 3310
  to_port                      = 3310
  ip_protocol                  = "tcp"
}

resource "aws_vpc_security_group_egress_rule" "antivirus" {
  for_each          = { signatures = { group = aws_security_group.antivirus.id, port = 443, to = "0.0.0.0/0" }, api = { group = module.api.security_group, port = 3310, to = module.network.cidr } }
  security_group_id = each.value.group
  cidr_ipv4         = each.value.to
  from_port         = each.value.port
  to_port           = each.value.port
  ip_protocol       = "tcp"
}

resource "aws_service_discovery_service" "antivirus" {
  name = "antivirus"
  dns_config {
    namespace_id = aws_service_discovery_private_dns_namespace.this.id
    dns_records {
      ttl  = 10
      type = "A"
    }
  }
}

resource "aws_cloudwatch_log_group" "antivirus" {
  name              = "/agentut/antivirus"
  retention_in_days = 30
  kms_key_id        = module.keys.arns.logs
}

resource "aws_ecs_task_definition" "antivirus" {
  family                   = "agentut-antivirus"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 4096
  execution_role_arn       = aws_iam_role.migrate.arn
  container_definitions = jsonencode([{
    name             = "main"
    image            = var.antivirus_image
    essential        = true
    portMappings     = [{ containerPort = 3310, protocol = "tcp" }]
    healthCheck      = { command = ["CMD-SHELL", "clamdcheck.sh"], interval = 60, startPeriod = 300, retries = 3 }
    logConfiguration = { logDriver = "awslogs", options = { "awslogs-group" = aws_cloudwatch_log_group.antivirus.name, "awslogs-region" = local.home, "awslogs-stream-prefix" = "main" } }
  }])
}

resource "aws_ecs_service" "antivirus" {
  name            = "agentut-antivirus"
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.antivirus.arn
  desired_count   = 2
  launch_type     = "FARGATE"
  network_configuration {
    subnets         = module.network.subnets.app
    security_groups = [aws_security_group.antivirus.id]
  }
  service_registries { registry_arn = aws_service_discovery_service.antivirus.arn }
}

# ---- measurements, log of the cloud, threats

module "observe" {
  source    = "../../modules/observe"
  name      = "agentut"
  region    = local.home
  vpc_id    = module.network.vpc_id
  subnets   = module.network.subnets.app
  cluster   = aws_ecs_cluster.this.id
  namespace = aws_service_discovery_private_dns_namespace.this.id
  image     = var.collector_image
  rules     = file("../../../observability/alerts.yml")
  collector = file("../../../observability/collector.aws.yml")
  senders   = merge({ api = module.api.security_group, console = module.console_api.security_group, workers = module.workers.security_group }, local.own_groups)
  logs_key  = module.keys.arns.logs
  people    = var.people
}

resource "aws_cloudtrail" "this" {
  name                          = "agentut"
  s3_bucket_name                = var.journal_bucket
  s3_key_prefix                 = "cloud"
  is_multi_region_trail         = true
  include_global_service_events = true
  enable_log_file_validation    = true
}

resource "aws_guardduty_detector" "home" { enable = true }
resource "aws_guardduty_detector" "eu" {
  provider = aws.eu
  enable   = true
}

resource "aws_cloudwatch_event_rule" "threat" {
  name          = "agentut-threat"
  event_pattern = jsonencode({ source = ["aws.guardduty"], detail = { severity = [{ numeric = [">=", 7] }] } })
}

resource "aws_cloudwatch_event_target" "threat" {
  rule = aws_cloudwatch_event_rule.threat.name
  arn  = module.observe.topics.wake
}

# A key that is about to be deleted, a trail that stops, a lock that is lifted: nobody does it without the others knowing.
resource "aws_cloudwatch_event_rule" "sabotage" {
  name = "agentut-sabotage"
  event_pattern = jsonencode({ "detail-type" = ["AWS API Call via CloudTrail"], detail = { eventName = [
    "ScheduleKeyDeletion", "DisableKey", "StopLogging", "DeleteTrail", "UpdateTrail", "DeleteDetector", "DeleteBackupVault", "DeleteRecoveryPoint", "DeleteDBInstanceAutomatedBackup",
  "DeleteFlowLogs", "ModifyVpcEncryptionControl"] } })
}

resource "aws_cloudwatch_event_target" "sabotage" {
  rule = aws_cloudwatch_event_rule.sabotage.name
  arn  = module.observe.topics.wake
}

# ---- delivery

resource "aws_acm_certificate" "downloads" {
  domain_name       = local.hosts.downloads
  validation_method = "DNS"
  lifecycle { create_before_destroy = true }
}

resource "aws_route53_record" "downloads" {
  for_each        = { for o in aws_acm_certificate.downloads.domain_validation_options : o.domain_name => o }
  zone_id         = var.zones.site
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  records         = [each.value.resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "downloads" {
  certificate_arn         = aws_acm_certificate.downloads.arn
  validation_record_fqdns = [for r in aws_route53_record.downloads : r.fqdn]
}

module "delivery" {
  source     = "../../modules/delivery"
  name       = "agentut"
  repository = var.repository
  stage      = var.stage
  images     = ["api", "web", "admin", "status"]
  downloads  = { host = local.hosts.downloads, zone_id = var.zones.site, certificate = aws_acm_certificate_validation.downloads.certificate_arn }
  statements = [
    { Effect = "Allow", Action = ["ecs:Describe*", "ecs:List*", "elasticloadbalancing:Describe*", "cloudwatch:DescribeAlarms", "autoscaling:Describe*", "application-autoscaling:Describe*", "ecr:DescribeImages"], Resource = "*" },
    { Effect = "Allow", Action = "ecs:RegisterTaskDefinition", Resource = "*" },
    { Effect = "Allow", Action = ["ecs:UpdateService"], Resource = "arn:aws:ecs:${local.home}:${var.accounts.platform}:service/agentut/*" },
    { Effect = "Allow", Action = "ecs:RunTask", Resource = "arn:aws:ecs:${local.home}:${var.accounts.platform}:task-definition/agentut-migrate:*" },
    { Effect = "Allow", Action = "iam:PassRole", Resource = "arn:aws:iam::${var.accounts.platform}:role/agentut-*", Condition = { StringEquals = { "iam:PassedToService" = "ecs-tasks.amazonaws.com" } } },
    { Effect = "Allow", Action = "elasticloadbalancing:ModifyRule", Resource = "arn:aws:elasticloadbalancing:${local.home}:${var.accounts.platform}:listener-rule/app/agentut*" },
    { Effect = "Allow", Action = "application-autoscaling:RegisterScalableTarget", Resource = "*" },
    { Effect = "Allow", Action = ["autoscaling:StartInstanceRefresh", "autoscaling:CancelInstanceRefresh"], Resource = [for n in ["agentut-worker", "agentut-own-*"] : "arn:aws:autoscaling:${local.home}:${var.accounts.platform}:autoScalingGroup:*:autoScalingGroupName/${n}"] },
    { Effect = "Allow", Action = ["ssm:PutParameter", "ssm:GetParameter"], Resource = [for n in ["agentut-worker", "agentut-own-*"] : "arn:aws:ssm:${local.home}:${var.accounts.platform}:parameter/${n}/release"] },
  ]
}

# What scripts/rollout.mjs needs to know. The pipeline keeps it as a file in the protected environment.
output "rollout" {
  value = jsonencode({
    region   = local.home, cluster = aws_ecs_cluster.this.name
    images   = module.delivery.registries, releases = module.delivery.releases.bucket, release_key = module.delivery.release_key
    services = { for name, image in { agentut-console-api = "api", agentut-admin = "admin", agentut-api = "api", agentut-web = "web" } : name => image }
    migrate  = { family = aws_ecs_task_definition.migrate.family, subnets = module.network.subnets.app, group = aws_security_group.migrate.id }
    workers  = { group = module.workers.group, parameter = module.workers.release_parameter, alarms = module.workers.alarms }
    own      = { for id, m in module.own_workers : id => { group = m.group, parameter = m.release_parameter, alarms = m.alarms } }
    site     = "https://${local.hosts.site}"
  })
}
# The desktop app is built with both.
output "agent_keys" { value = { for k, v in data.aws_kms_public_key.agents : k => replace(replace(v.public_key_pem, "/-----[A-Z ]+-----/", ""), "\n", "") } }
data "aws_kms_public_key" "agents" {
  for_each = aws_kms_key.agents
  key_id   = each.value.arn
}
output "roles" { value = module.delivery.roles }
output "boards" { value = module.observe.boards }
output "administrators" { value = { main = module.database.master_secret_arn, content_us = module.content_us.master_secret_arn, content_eu = module.content_eu.master_secret_arn } }
output "databases" { value = { main = module.database.address, content_us = module.content_us.address, content_eu = module.content_eu.address } }
