# Machines that do the jobs of the platform and run agents in Firecracker. They have no address for anyone to call:
# they take work from the queue in the database.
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
variable "type" {
  type        = string
  description = "An instance with KVM: a .metal size, or a type where nested virtualization is on"
}
variable "least" { type = number }
variable "most" { type = number }
variable "runs_per_host" { type = number }
variable "secret_arn" { type = string }
variable "secrets_key" { type = string }
variable "vault_key" { type = string }
variable "disk_key" { type = string }
variable "logs_key" { type = string }
variable "releases" { type = object({ bucket = string, arn = string }) }
variable "journal" { type = object({ bucket = string, region = string }) }
variable "environment" { type = map(string) }
variable "statements" {
  type        = any
  default     = []
  description = "More rights of the machines"
}
variable "alarms" {
  type        = list(string)
  description = "Alarms of the parts that depend on workers"
}
variable "alarm_topic" { type = string }

data "aws_ssm_parameter" "image" { name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64" }
data "aws_vpc" "this" { id = var.vpc_id }

# scripts/rollout.mjs writes here which build the machines take and its digest.
resource "aws_ssm_parameter" "release" {
  name  = "/${var.name}/release"
  type  = "String"
  value = jsonencode({ key = "none", sha256 = "none" })
  lifecycle { ignore_changes = [value] }
}

resource "aws_security_group" "this" {
  name_prefix = "${var.name}-"
  vpc_id      = var.vpc_id
  description = "Workers: nobody connects to them"
  lifecycle { create_before_destroy = true }
}

resource "aws_vpc_security_group_egress_rule" "https" {
  security_group_id = aws_security_group.this.id
  cidr_ipv4         = "0.0.0.0/0"
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
  description       = "Services that agents may use, models, payments. Agents themselves have no network."
}

resource "aws_vpc_security_group_egress_rule" "inside" {
  for_each          = { database = 5432, antivirus = 3310, measurements = 4318 }
  security_group_id = aws_security_group.this.id
  cidr_ipv4         = data.aws_vpc.this.cidr_block
  from_port         = each.value
  to_port           = each.value
  ip_protocol       = "tcp"
  description       = each.key
}

resource "aws_iam_role" "this" {
  name_prefix        = "${var.name}-"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "ec2.amazonaws.com" }, Action = "sts:AssumeRole" }] })
  tags               = { "agentut:vault" = "true" }
}

resource "aws_iam_role_policy" "this" {
  role = aws_iam_role.this.id
  policy = jsonencode({ Version = "2012-10-17", Statement = concat(var.statements, [
    { Sid = "OwnSecret", Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = var.secret_arn },
    { Sid = "OpenOwnSecret", Effect = "Allow", Action = "kms:Decrypt", Resource = var.secrets_key },
    { Sid = "Vault", Effect = "Allow", Action = ["kms:Encrypt", "kms:Decrypt"], Resource = var.vault_key },
    { Sid = "Release", Effect = "Allow", Action = "s3:GetObject", Resource = "${var.releases.arn}/worker/*" },
    { Sid = "WhichRelease", Effect = "Allow", Action = "ssm:GetParameter", Resource = aws_ssm_parameter.release.arn },
    { Sid = "Journal", Effect = "Allow", Action = "s3:PutObject", Resource = "arn:aws:s3:::${var.journal.bucket}/*" },
    { Sid = "Logs", Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents", "logs:DescribeLogStreams"], Resource = "${aws_cloudwatch_log_group.this.arn}:*" },
  ]) })
}

resource "aws_iam_instance_profile" "this" {
  name_prefix = "${var.name}-"
  role        = aws_iam_role.this.name
}

resource "aws_cloudwatch_log_group" "this" {
  name              = "/agentut/${var.name}"
  retention_in_days = 90
  kms_key_id        = var.logs_key
}

# scripts/rollout.mjs looks at this one while new machines come, and returns the old build when it sounds.
resource "aws_cloudwatch_log_metric_filter" "errors" {
  name           = "${var.name}-errors"
  log_group_name = aws_cloudwatch_log_group.this.name
  pattern        = "?\"run attempt failed\" ?\"worker error\""
  metric_transformation {
    name          = "Errors"
    namespace     = "Agentut/${var.name}"
    value         = "1"
    default_value = "0"
  }
}

resource "aws_cloudwatch_metric_alarm" "errors" {
  alarm_name          = "${var.name}-errors"
  alarm_description   = "Tasks of agents break because of the workers"
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 2
  threshold           = 10
  treat_missing_data  = "notBreaching"
  alarm_actions       = [var.alarm_topic]
  namespace           = "Agentut/${var.name}"
  metric_name         = "Errors"
  statistic           = "Sum"
  period              = 60
}

resource "aws_launch_template" "this" {
  name_prefix            = "${var.name}-"
  image_id               = data.aws_ssm_parameter.image.value
  instance_type          = var.type
  update_default_version = true
  vpc_security_group_ids = [aws_security_group.this.id]
  user_data = base64encode(templatefile("${path.module}/start.sh", {
    name        = var.name, region = var.region, bucket = var.releases.bucket, secret = var.secret_arn, logs = aws_cloudwatch_log_group.this.name,
    environment = join("\n", [for k, v in merge(var.environment, { RUN_WORKERS = tostring(var.runs_per_host), AUDIT_BUCKET = var.journal.bucket, AUDIT_REGION = var.journal.region }) : "${k}=${v}"])
  }))
  iam_instance_profile { arn = aws_iam_instance_profile.this.arn }
  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
    http_endpoint               = "enabled"
  }
  monitoring { enabled = true }
  block_device_mappings {
    device_name = "/dev/xvda"
    ebs {
      volume_size           = 200
      volume_type           = "gp3"
      encrypted             = true
      kms_key_id            = var.disk_key
      delete_on_termination = true
    }
  }
  tag_specifications {
    resource_type = "instance"
    tags          = { Name = var.name }
  }
}

resource "aws_autoscaling_group" "this" {
  name                      = var.name
  min_size                  = var.least
  max_size                  = var.most
  vpc_zone_identifier       = var.subnets
  health_check_type         = "EC2"
  health_check_grace_period = 900
  default_instance_warmup   = 300
  max_instance_lifetime     = 1209600 # two weeks: a machine never gets old, and updates of the system come by themselves
  launch_template {
    id      = aws_launch_template.this.id
    version = aws_launch_template.this.latest_version
  }
  # The same steps as for the sites: 5%, 25%, all. An alarm on the way brings the old machines back.
  instance_refresh {
    strategy = "Rolling"
    preferences {
      min_healthy_percentage = 100
      max_healthy_percentage = 125
      checkpoint_percentages = [5, 25, 100]
      checkpoint_delay       = 900
      auto_rollback          = true
      alarm_specification { alarms = concat(var.alarms, [aws_cloudwatch_metric_alarm.errors.alarm_name]) }
    }
  }
  # A stopping machine finishes the tasks it has taken.
  initial_lifecycle_hook {
    name                 = "finish-work"
    lifecycle_transition = "autoscaling:EC2_INSTANCE_TERMINATING"
    heartbeat_timeout    = 180
    default_result       = "CONTINUE"
  }
  tag {
    key                 = "Name"
    value               = var.name
    propagate_at_launch = true
  }
}

resource "aws_autoscaling_policy" "cpu" {
  name                   = "cpu"
  autoscaling_group_name = aws_autoscaling_group.this.name
  policy_type            = "TargetTrackingScaling"
  target_tracking_configuration {
    target_value = 50
    predefined_metric_specification { predefined_metric_type = "ASGAverageCPUUtilization" }
  }
}

output "security_group" { value = aws_security_group.this.id }
output "pool" { value = var.environment.WORKER_POOL }
output "role" { value = aws_iam_role.this.arn }
output "group" { value = aws_autoscaling_group.this.name }
output "alarms" { value = [aws_cloudwatch_metric_alarm.errors.alarm_name] }
output "release_parameter" { value = aws_ssm_parameter.release.name }
# Counted in the text of this module: a rule that lets somebody in must not appear here.
output "listens_to" { value = length(regexall("resource \"aws_vpc_security_group_ingress_rule\"|\n +ingress \\{", file("${path.module}/main.tf"))) }
