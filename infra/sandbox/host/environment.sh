#!/usr/bin/env bash
# Puts settings and secrets of the worker into memory. The file is readable for root only: systemd reads it before it
# gives the process to the user agentut-worker.
set -euo pipefail
. /etc/agentut/cloud.conf
umask 077
mkdir -p /run/agentut
{ cat /etc/agentut/worker.env; aws secretsmanager get-secret-value --region "$REGION" --secret-id "$SECRET" --query SecretString --output text | jq -r 'to_entries[] | "\(.key)=\(.value | tostring | @json)"'; } > /run/agentut/worker.env.new
mv /run/agentut/worker.env.new /run/agentut/worker.env
