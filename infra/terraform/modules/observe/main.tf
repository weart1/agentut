# Measurements: every part sends them to a collector inside of the network, the collector keeps them in Prometheus and
# X-Ray of Amazon. Boards and alarm rules come from infra/observability, the same files as on a developer's computer.
terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

variable "name" { type = string }
variable "region" { type = string }
variable "vpc_id" { type = string }
variable "subnets" { type = list(string) }
variable "cluster" { type = string }
variable "namespace" { type = string }
variable "image" { type = string }
variable "rules" { type = string }
variable "collector" { type = string }
variable "senders" { type = map(string) }
variable "logs_key" { type = string }
variable "people" {
  type        = map(string)
  description = "Who is woken up: address and protocol (email, https)"
}

resource "aws_sns_topic" "this" {
  for_each = toset(["wake", "tell"]) # incidents of level 1 and 2 wake a person, the rest waits for the morning
  name     = "${var.name}-${each.key}"
}

resource "aws_sns_topic_subscription" "this" {
  for_each  = { for x in setproduct(["wake", "tell"], keys(var.people)) : join(" ", x) => { topic = x[0], to = x[1] } }
  topic_arn = aws_sns_topic.this[each.value.topic].arn
  endpoint  = each.value.to
  protocol  = var.people[each.value.to]
}

resource "aws_sns_topic_policy" "this" {
  for_each = aws_sns_topic.this
  arn      = each.value.arn
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Principal = { Service = ["aps.amazonaws.com", "cloudwatch.amazonaws.com", "events.amazonaws.com"] }, Action = "sns:Publish", Resource = each.value.arn, Condition = { StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.this.account_id } } },
  ] })
}

data "aws_caller_identity" "this" {}

resource "aws_prometheus_workspace" "this" {
  alias = var.name
}

resource "aws_prometheus_rule_group_namespace" "this" {
  name         = "agentut"
  workspace_id = aws_prometheus_workspace.this.id
  data         = var.rules
}

resource "aws_prometheus_alert_manager_definition" "this" {
  workspace_id = aws_prometheus_workspace.this.id
  definition = yamlencode({
    alertmanager_config = yamlencode({
      route = {
        receiver = "tell", group_by = ["alertname"], group_wait = "10s", group_interval = "5m", repeat_interval = "4h"
        routes   = [{ matchers = ["level=~\"1|2\""], receiver = "wake", repeat_interval = "30m" }]
      }
      receivers = [for t in ["wake", "tell"] : { name = t, sns_configs = [{ topic_arn = aws_sns_topic.this[t].arn, sigv4 = { region = var.region }, send_resolved = true }] }]
    })
  })
}

resource "aws_security_group" "this" {
  name_prefix = "${var.name}-collector-"
  vpc_id      = var.vpc_id
  description = "Collector of measurements"
  lifecycle { create_before_destroy = true }
}

resource "aws_vpc_security_group_ingress_rule" "this" {
  for_each                     = var.senders
  security_group_id            = aws_security_group.this.id
  referenced_security_group_id = each.value
  from_port                    = 4318
  to_port                      = 4318
  ip_protocol                  = "tcp"
  description                  = each.key
}

resource "aws_vpc_security_group_egress_rule" "this" {
  security_group_id = aws_security_group.this.id
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

resource "aws_cloudwatch_log_group" "this" {
  name              = "/agentut/${var.name}/collector"
  retention_in_days = 30
  kms_key_id        = var.logs_key
}

resource "aws_iam_role" "start" {
  name_prefix        = "${var.name}-col-start-"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}

resource "aws_iam_role_policy_attachment" "start" {
  role       = aws_iam_role.start.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role" "work" {
  name_prefix        = "${var.name}-col-work-"
  assume_role_policy = aws_iam_role.start.assume_role_policy
}

resource "aws_iam_role_policy" "work" {
  role = aws_iam_role.work.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = "aps:RemoteWrite", Resource = aws_prometheus_workspace.this.arn },
    { Effect = "Allow", Action = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"], Resource = "*" },
  ] })
}

resource "aws_ecs_task_definition" "this" {
  family                   = "${var.name}-collector"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.start.arn
  task_role_arn            = aws_iam_role.work.arn
  container_definitions = jsonencode([{
    name                   = "main"
    image                  = var.image
    essential              = true
    readonlyRootFilesystem = true
    portMappings           = [{ containerPort = 4318, protocol = "tcp" }]
    environment = [
      { name = "AOT_CONFIG_CONTENT", value = var.collector },
      { name = "METRICS_URL", value = "${aws_prometheus_workspace.this.prometheus_endpoint}api/v1/remote_write" },
      { name = "REGION", value = var.region },
    ]
    logConfiguration = { logDriver = "awslogs", options = { "awslogs-group" = aws_cloudwatch_log_group.this.name, "awslogs-region" = var.region, "awslogs-stream-prefix" = "main" } }
  }])
}

resource "aws_service_discovery_service" "this" {
  name = "collector"
  dns_config {
    namespace_id = var.namespace
    dns_records {
      ttl  = 10
      type = "A"
    }
  }
}

resource "aws_ecs_service" "this" {
  name            = "${var.name}-collector"
  cluster         = var.cluster
  task_definition = aws_ecs_task_definition.this.arn
  desired_count   = 2
  launch_type     = "FARGATE"
  network_configuration {
    subnets         = var.subnets
    security_groups = [aws_security_group.this.id]
  }
  service_registries { registry_arn = aws_service_discovery_service.this.arn }
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
}

resource "aws_iam_role" "boards" {
  name_prefix        = "${var.name}-boards-"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "grafana.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}

resource "aws_iam_role_policy" "boards" {
  role = aws_iam_role.boards.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = ["aps:QueryMetrics", "aps:GetLabels", "aps:GetSeries", "aps:GetMetricMetadata", "aps:ListWorkspaces", "aps:DescribeWorkspace", "aps:ListRules", "aps:ListAlerts"], Resource = "*" },
    { Effect = "Allow", Action = ["xray:BatchGetTraces", "xray:GetTraceSummaries", "xray:GetTraceGraph", "xray:GetServiceGraph", "xray:GetGroups"], Resource = "*" },
  ] })
}

resource "aws_grafana_workspace" "this" {
  name                     = var.name
  account_access_type      = "CURRENT_ACCOUNT"
  authentication_providers = ["AWS_SSO"]
  permission_type          = "CUSTOMER_MANAGED"
  role_arn                 = aws_iam_role.boards.arn
  data_sources             = ["PROMETHEUS", "XRAY"]
}

output "endpoint" { value = "http://collector.agentut.internal:4318" }
output "topics" { value = { for k, t in aws_sns_topic.this : k => t.arn } }
output "metrics_url" { value = aws_prometheus_workspace.this.prometheus_endpoint }
output "boards" { value = aws_grafana_workspace.this.endpoint }
