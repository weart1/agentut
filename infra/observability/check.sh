#!/usr/bin/env bash
# Checks the alarm rules and that the boards are the ones boards.mjs writes. Needs promtool.
set -euo pipefail
cd "$(dirname "$0")"
promtool check rules alerts.yml
promtool test rules alerts.test.yml
before=$(cat dashboards/*.json | sha256sum); node boards.mjs
[ "$before" = "$(cat dashboards/*.json | sha256sum)" ] || { echo "The boards were changed by hand: change boards.mjs instead"; exit 1; }
