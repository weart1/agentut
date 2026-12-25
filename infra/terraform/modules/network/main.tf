# One network of one region. Every zone of the specification has its own subnets, and what may talk to what is
# written in security groups, not in addresses.
terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

variable "name" { type = string }
variable "cidr" { type = string }
variable "zones" { type = list(string) }

locals {
  layers = { edge = 0, app = 1, workers = 2, data = 3, console = 4 }
  subnets = { for x in setproduct(keys(local.layers), range(length(var.zones))) :
    "${x[0]}-${x[1]}" => { layer = x[0], zone = var.zones[x[1]], cidr = cidrsubnet(var.cidr, 6, local.layers[x[0]] * 8 + x[1]) }
  }
}

resource "aws_vpc" "this" {
  cidr_block           = var.cidr
  enable_dns_hostnames = true
  enable_dns_support   = true
  tags                 = { Name = var.name }
}

# The cloud refuses every connection inside of this network that is not encrypted on the way. Only the doors to the
# internet are left out: there TLS does the work.
resource "aws_vpc_encryption_control" "this" {
  vpc_id                     = aws_vpc.this.id
  mode                       = "enforce"
  internet_gateway_exclusion = "enable"
  nat_gateway_exclusion      = "enable"
  vpc_peering_exclusion      = "enable"
}

# Nobody uses the default group: it stays without rules.
resource "aws_default_security_group" "this" {
  vpc_id = aws_vpc.this.id
}

resource "aws_subnet" "this" {
  for_each                = local.subnets
  vpc_id                  = aws_vpc.this.id
  cidr_block              = each.value.cidr
  availability_zone       = each.value.zone
  map_public_ip_on_launch = false
  tags                    = { Name = "${var.name}-${each.key}", Layer = each.value.layer }
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = var.name }
}

resource "aws_eip" "nat" {
  for_each = toset(var.zones)
  domain   = "vpc"
  tags     = { Name = "${var.name}-${each.key}" }
}

resource "aws_nat_gateway" "this" {
  for_each      = { for i, z in var.zones : z => i }
  allocation_id = aws_eip.nat[each.key].id
  subnet_id     = aws_subnet.this["edge-${each.value}"].id
  tags          = { Name = "${var.name}-${each.key}" }
  depends_on    = [aws_internet_gateway.this]
}

resource "aws_route_table" "edge" {
  vpc_id = aws_vpc.this.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.this.id
  }
  tags = { Name = "${var.name}-edge" }
}

resource "aws_route_table" "private" {
  for_each = toset(var.zones)
  vpc_id   = aws_vpc.this.id
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.this[each.key].id
  }
  tags = { Name = "${var.name}-private-${each.key}" }
}

# The databases have no way out at all.
resource "aws_route_table" "data" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = "${var.name}-data" }
}

resource "aws_route_table_association" "this" {
  for_each       = local.subnets
  subnet_id      = aws_subnet.this[each.key].id
  route_table_id = each.value.layer == "edge" ? aws_route_table.edge.id : each.value.layer == "data" ? aws_route_table.data.id : aws_route_table.private[each.value.zone].id
}

resource "aws_flow_log" "this" {
  vpc_id                   = aws_vpc.this.id
  traffic_type             = "ALL"
  log_destination          = aws_cloudwatch_log_group.flow.arn
  iam_role_arn             = aws_iam_role.flow.arn
  max_aggregation_interval = 60
}

resource "aws_cloudwatch_log_group" "flow" {
  name              = "/agentut/${var.name}/network"
  retention_in_days = 90
}

resource "aws_iam_role" "flow" {
  name_prefix        = "${var.name}-flow-"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Principal = { Service = "vpc-flow-logs.amazonaws.com" }, Action = "sts:AssumeRole" }] })
}

resource "aws_iam_role_policy" "flow" {
  role   = aws_iam_role.flow.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{ Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents", "logs:DescribeLogGroups", "logs:DescribeLogStreams"], Resource = "${aws_cloudwatch_log_group.flow.arn}:*" }] })
}

output "tables" { value = concat([aws_route_table.data.id], [for t in aws_route_table.private : t.id]) }
output "vpc_id" { value = aws_vpc.this.id }
output "cidr" { value = var.cidr }
output "subnets" { value = { for layer in keys(local.layers) : layer => [for i in range(length(var.zones)) : aws_subnet.this["${layer}-${i}"].id] } }
output "nat_addresses" { value = [for e in aws_eip.nat : e.public_ip] }
output "encryption" { value = aws_vpc_encryption_control.this.mode }
