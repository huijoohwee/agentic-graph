#!/usr/bin/env bash
# Print this runner's cgroup memory figures for one named phase of the integration gate.
set -euo pipefail
cgroup_path="$(awk -F: '$1 == "0" { print $3; exit }' /proc/self/cgroup)"
cgroup_dir="/sys/fs/cgroup${cgroup_path}"
if [[ "$cgroup_path" != /* || "$cgroup_path" == *..* || ! -d "$cgroup_dir" ]]; then cgroup_dir=/sys/fs/cgroup; fi
printf 'phase=%s\nrun=%s attempt=%s sha=%s source=%s\ncgroup_path=%s\ncgroup_dir=%s\n' "$1" "$GITHUB_RUN_ID" \
  "$GITHUB_RUN_ATTEMPT" "$GITHUB_SHA" "$AGENTIC_OS_SOURCE_REVISION" "$cgroup_path" "$cgroup_dir"
for entry in memory.current memory.max memory.peak memory.events; do
  value="$(cat "$cgroup_dir/$entry" 2>/dev/null || printf unavailable)"
  printf '%s=%s\n' "$entry" "$value"
done
