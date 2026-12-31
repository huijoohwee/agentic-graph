#!/usr/bin/env bash
# Wait for one job of this workflow run and succeed only if it completed with a pass. A failed, cancelled, skipped,
# missing, duplicated or unreadable result fails. Needs GH_TOKEN with read access to Actions.
set -euo pipefail
name="$1" result=missing
for _ in $(seq 120); do
  result="$(JOB_NAME="$name" gh api "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/jobs?filter=latest&per_page=100" \
    --jq '[.jobs[] | select(.name == env.JOB_NAME) | "\(.status) \(.conclusion)"] | join(",")')" || result=unavailable
  case "$result" in
    'completed success') echo "$name passed."; exit 0 ;;
    completed*) break ;;
  esac
  sleep 10
done
echo "::error::$name did not pass: ${result:-missing}"
exit 1
