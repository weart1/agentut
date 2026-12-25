#!/usr/bin/env bash
# merge_config.sh only warns when a setting did not survive. Here it is an error.
set -euo pipefail
config=$1; bad=0
while read -r l; do
  case $l in
    '# CONFIG_'*' is not set') k=${l#\# }; k=${k% is not set}; if grep -q "^$k=" "$config"; then echo "$k is on"; bad=1; fi ;;
    CONFIG_*) if ! grep -qx "$l" "$config"; then echo "$l is missing"; bad=1; fi ;;
  esac
done < "$(dirname "$0")/config.agentut"
exit $bad
