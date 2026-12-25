# One web service in two colours. A new version starts in the idle colour, and scripts/rollout.mjs moves people to it:
# 5%, 25%, 100%, with a way back at every step. Terraform sets up both colours and never touches what the script changes.
terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

variable "name" { type = string }
variable "cluster" { type = object({ id = string, name = string }) }
variable "region" { type = string }
variable "vpc_id" { type = string }
variable "subnets" { type = list(string) }
variable "image" { type = string }
variable "command" {
  type    = list(string)
  default = null
}
variable "port" { type = number }
variable "health" { type = string }
variable "cpu" { type = number }
variable "memory" { type = number }
variable "least" { type = number }
variable "most" { type = number }
variable "environment" { type = map(string) }
variable "secrets" {
  type        = map(string)
  description = "Name of a variable and where its value is kept"
}
variable "statements" {
  type        = any
  description = "What this service may do in the cloud"
}
variable "vault" {
  type        = bool
  description = "May open secrets of people and companies"
}
variable "clients" {
  type        = map(string)
  description = "Security groups that may connect"
}
variable "listeners" {
  type        = map(object({ arn = string, priority = number, hosts = list(string) }))
  description = "Which addresses lead here: from people, and from our own sites"
}
variable "balancer" {
  type        = string
  description = "The arn_suffix of the load balancer, for the alarms"
}
variable "alarm_topic" { type = string }
variable "slow_seconds" {
  type        = number
  description = "95% of answers must come faster"
}
variable "logs_key" { type = string }
variable "secrets_key" { type = string }

locals { colours = toset(["blue", "green"]) }

resource "aws_security_group" "this" {
  name_prefix = "${var.name}-"
  vpc_id      = var.vpc_id
  description = var.name
  lifecycle { create_before_destroy = true }
}

resource "aws_vpc_security_group_ingress_rule" "this" {
  for_each                     = var.clients
  security_group_id            = aws_security_group.this.id
  referenced_security_group_id = each.value
  from_port                    = var.port
  to_port                      = var.port
  ip_protocol                  = "tcp"
  description                  = each.key
}

resource "aws_vpc_security_group_egress_rule" "https" {
  security_group_id = aws_security_group.this.id
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
  description       = "Services of the cloud, payments, models"
}

resource "aws_vpc_security_group_egress_rule" "inside" {
  for_each          = toset(["4000", "4001", "4318", "5432"])
  security_group_id = aws_security_group.this.id
  cidr_ipv4         = data.aws_vpc.this.cidr_block
  from_port         = tonumber(each.key)
  to_port           = tonumber(each.key)
  ip_protocol       = "tcp"
  description       = "Our own parts"
}

data "aws_vpc" "this" { id = var.vpc_id }

resource "aws_cloudwatch_log_group" "this" {
  name              = "/agentut/${var.name}"
  retention_in_days = 90
  kms_key_id        = var.logs_key
}

resource "aws_iam_role" "start" {
  name_prefix        = "${var.name}-start-"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}

resource "aws_iam_role_policy_attachment" "start" {
  role       = aws_iam_role.start.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "start" {
  count = length(var.secrets) > 0 ? 1 : 0
  role  = aws_iam_role.start.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = distinct([for s in values(var.secrets) : join(":", slice(split(":", s), 0, 7))]) },
    { Effect = "Allow", Action = "kms:Decrypt", Resource = var.secrets_key },
  ] })
}

resource "aws_iam_role" "work" {
  name_prefix        = "${var.name}-work-"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }] })
  tags               = var.vault ? { "agentut:vault" = "true" } : {}
}

resource "aws_iam_role_policy" "work" {
  count  = length(var.statements) > 0 ? 1 : 0
  role   = aws_iam_role.work.id
  policy = jsonencode({ Version = "2012-10-17", Statement = var.statements })
}

resource "aws_ecs_task_definition" "this" {
  family                   = var.name
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.cpu
  memory                   = var.memory
  execution_role_arn       = aws_iam_role.start.arn
  task_role_arn            = aws_iam_role.work.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }
  volume { name = "tmp" }
  container_definitions = jsonencode([{
    name                   = "main"
    image                  = var.image
    command                = var.command
    essential              = true
    readonlyRootFilesystem = true
    user                   = "1000:1000"
    linuxParameters        = { capabilities = { drop = ["ALL"] }, initProcessEnabled = true }
    mountPoints            = [{ sourceVolume = "tmp", containerPath = "/tmp" }]
    portMappings           = [{ containerPort = var.port, protocol = "tcp" }]
    environment            = [for k, v in var.environment : { name = k, value = v }]
    secrets                = [for k, v in var.secrets : { name = k, valueFrom = v }]
    stopTimeout            = 60
    logConfiguration       = { logDriver = "awslogs", options = { "awslogs-group" = aws_cloudwatch_log_group.this.name, "awslogs-region" = var.region, "awslogs-stream-prefix" = "main" } }
  }])
}

resource "aws_lb_target_group" "this" {
  for_each             = local.colours
  name                 = "${var.name}-${each.key}"
  vpc_id               = var.vpc_id
  port                 = var.port
  protocol             = "HTTP"
  target_type          = "ip"
  deregistration_delay = 60
  health_check {
    path                = var.health
    interval            = 10
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

# A person stays with one version while both are open: the cookie keeps the colour for an hour.
resource "aws_lb_listener_rule" "this" {
  for_each     = var.listeners
  listener_arn = each.value.arn
  priority     = each.value.priority
  condition {
    host_header { values = each.value.hosts }
  }
  action {
    type = "forward"
    forward {
      dynamic "target_group" {
        for_each = aws_lb_target_group.this
        content {
          arn    = target_group.value.arn
          weight = target_group.key == "blue" ? 100 : 0
        }
      }
      stickiness {
        enabled  = true
        duration = 3600
      }
    }
  }
  tags = { Service = var.name }
  lifecycle { ignore_changes = [action] }
}

resource "aws_ecs_service" "this" {
  for_each               = local.colours
  name                   = "${var.name}-${each.key}"
  cluster                = var.cluster.id
  task_definition        = aws_ecs_task_definition.this.arn
  desired_count          = each.key == "blue" ? var.least : 0
  launch_type            = "FARGATE"
  platform_version       = "1.4.0"
  enable_execute_command = false # nobody opens a shell inside of a working part
  propagate_tags         = "SERVICE"
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  network_configuration {
    subnets         = var.subnets
    security_groups = [aws_security_group.this.id]
  }
  load_balancer {
    target_group_arn = aws_lb_target_group.this[each.key].arn
    container_name   = "main"
    container_port   = var.port
  }
  lifecycle { ignore_changes = [task_definition, desired_count] }
  depends_on = [aws_lb_listener_rule.this]
}

resource "aws_appautoscaling_target" "this" {
  for_each           = local.colours
  service_namespace  = "ecs"
  resource_id        = "service/${var.cluster.name}/${aws_ecs_service.this[each.key].name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = each.key == "blue" ? var.least : 0
  max_capacity       = var.most
  lifecycle { ignore_changes = [min_capacity] }
}

resource "aws_appautoscaling_policy" "this" {
  for_each           = local.colours
  name               = "cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = "ecs"
  resource_id        = aws_appautoscaling_target.this[each.key].resource_id
  scalable_dimension = "ecs:service:DesiredCount"
  target_tracking_scaling_policy_configuration {
    target_value       = 55
    scale_in_cooldown  = 300
    scale_out_cooldown = 30
    predefined_metric_specification { predefined_metric_type = "ECSServiceAverageCPUUtilization" }
  }
}

# scripts/rollout.mjs looks at these two while it moves people to a new version, and goes back when one of them sounds.
resource "aws_cloudwatch_metric_alarm" "errors" {
  for_each            = local.colours
  alarm_name          = "${var.name}-${each.key}-errors"
  alarm_description   = "More than 1% of answers of ${var.name} (${each.key}) are errors"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 2
  threshold           = 1
  treat_missing_data  = "notBreaching"
  alarm_actions       = [var.alarm_topic]
  metric_query {
    id          = "share"
    expression  = "IF(all > 20, 100 * bad / all, 0)"
    label       = "Share of errors"
    return_data = true
  }
  dynamic "metric_query" {
    for_each = { all = "RequestCount", bad = "HTTPCode_Target_5XX_Count" }
    content {
      id = metric_query.key
      metric {
        namespace   = "AWS/ApplicationELB"
        metric_name = metric_query.value
        period      = 60
        stat        = "Sum"
        dimensions  = { LoadBalancer = var.balancer, TargetGroup = aws_lb_target_group.this[each.key].arn_suffix }
      }
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "slow" {
  for_each            = local.colours
  alarm_name          = "${var.name}-${each.key}-slow"
  alarm_description   = "95% of answers of ${var.name} (${each.key}) take longer than ${var.slow_seconds} s"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 5
  threshold           = var.slow_seconds
  treat_missing_data  = "notBreaching"
  alarm_actions       = [var.alarm_topic]
  namespace           = "AWS/ApplicationELB"
  metric_name         = "TargetResponseTime"
  extended_statistic  = "p95"
  period              = 60
  dimensions          = { LoadBalancer = var.balancer, TargetGroup = aws_lb_target_group.this[each.key].arn_suffix }
}

output "security_group" { value = aws_security_group.this.id }
output "work_role" { value = aws_iam_role.work.arn }
output "alarms" { value = [for a in aws_cloudwatch_metric_alarm.errors : a.alarm_name] }
output "vault" { value = contains(keys(aws_iam_role.work.tags), "agentut:vault") }
