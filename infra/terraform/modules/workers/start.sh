#!/usr/bin/env bash
# First start of a worker: takes the build that is written in the parameter, checks its digest and hands over to
# infra/sandbox/host/install.sh from that build. Values in dollar braces are filled in by Terraform.
# shellcheck disable=SC2154
set -euo pipefail
exec > >(tee /var/log/agentut-start.log) 2>&1
trap 'echo "The start failed, the group will replace this machine"; shutdown -h +5' ERR
dnf install -y --quiet amazon-cloudwatch-agent iproute jq nftables

read -r key sum < <(aws ssm get-parameter --region "${region}" --name "/${name}/release" --query Parameter.Value --output text | jq -r '[.key, .sha256] | @tsv')
work=$(mktemp -d)
aws s3 cp --region "${region}" --only-show-errors "s3://${bucket}/$key" "$work/worker.tar.gz"
echo "$sum  $work/worker.tar.gz" | sha256sum --check --strict -
tar xzf "$work/worker.tar.gz" -C "$work"
rm -rf /opt/agentut/worker && mkdir -p /opt/agentut && mv "$work/worker" /opt/agentut/worker
"$work/sandbox/host/install.sh" "$work/sandbox/out"
install -m 0755 "$work/bin/node" /opt/agentut/bin/node
install -m 0444 "$work/ssl/rds.pem" /etc/ssl/rds.pem

# The secrets are read at every start and live in memory only.
mkdir -p /etc/agentut
cat > /etc/agentut/worker.env <<'VALUES'
${environment}
VALUES
cat > /etc/agentut/cloud.conf <<'VALUES'
REGION=${region}
SECRET=${secret}
VALUES
install -m 0755 "$work/sandbox/host/environment.sh" /opt/agentut/bin/agentut-environment
install -m 0644 "$work/sandbox/host/agentut-environment.service" /etc/systemd/system/

cat > /opt/aws/amazon-cloudwatch-agent/etc/agentut.json <<'VALUES'
{ "logs": { "logs_collected": { "files": { "collect_list": [
  { "file_path": "/var/log/agentut/worker.log", "log_group_name": "${logs}", "log_stream_name": "{instance_id}" },
  { "file_path": "/var/log/agentut-start.log", "log_group_name": "${logs}", "log_stream_name": "{instance_id}-start" } ] } } } }
VALUES
/opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s -c file:/opt/aws/amazon-cloudwatch-agent/etc/agentut.json
systemctl daemon-reload
systemctl enable --now agentut-environment.service agentut-worker.service
rm -rf "$work"
trap - ERR
