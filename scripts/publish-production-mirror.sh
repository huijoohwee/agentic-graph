#!/usr/bin/env bash
set -euo pipefail
: "${RELEASE_SHA:?}" "${PRODUCTION_CANDIDATE_DIGEST:?}" "${HUIJOOHWEE_PUSH_TOKEN:?}"
: "${GITHUB_REPOSITORY:?}" "${GITHUB_RUN_ID:?}" "${GITHUB_RUN_ATTEMPT:?}" "${GITHUB_SERVER_URL:?}" "${GITHUB_OUTPUT:?}" "${RUNNER_TEMP:?}"
printf '%s\n' publication > "$RUNNER_TEMP/release-stage.txt"
git config user.name 'agentic-graph-release[bot]'
git config user.email 'agentic-graph-release[bot]@users.noreply.github.com'
git add -A
if git diff --cached --quiet; then
  echo 'The production mirror has no new source bytes; no Git Pages deployment can be attributed to this release.' >&2
  exit 1
fi
export GH_TOKEN="$HUIJOOHWEE_PUSH_TOKEN"
branch="release/agentic-graph-${RELEASE_SHA:0:12}-${GITHUB_RUN_ID}"
title="chore(release): promote agentic-graph ${RELEASE_SHA:0:12}"
body_file="$RUNNER_TEMP/production-mirror-pr-body.md"
printf '%s\n' "Promote the generated agentic-graph production mirror for \`$RELEASE_SHA\`." '' "- Source revision: \`$RELEASE_SHA\`" "- Candidate digest: \`$PRODUCTION_CANDIDATE_DIGEST\`" "- Release run: \`${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}\`" > "$body_file"
git commit -m "chore(release): promote agentic-graph ${RELEASE_SHA:0:12}"
mirror_head_sha="$(git rev-parse HEAD)"
git push origin "HEAD:refs/heads/$branch"
url="$(gh pr create --repo huijoohwee/huijoohwee --base main --head "$branch" --title "$title" --body-file "$body_file")"
mirror_check_name="Runtime Readiness Gate"
for attempt in $(seq 1 60); do
  check_count="$(gh pr view "$url" --repo huijoohwee/huijoohwee --json statusCheckRollup --jq '[.statusCheckRollup[]? | select(.name == "Runtime Readiness Gate")] | length')"
  if [ "$check_count" -eq 1 ]; then break; fi
  if [ "$attempt" -eq 60 ]; then echo "Mirror PR did not report required check: $mirror_check_name" >&2; exit 1; fi
  sleep 2
done
timeout --foreground --kill-after=30s 25m gh pr checks "$url" --repo huijoohwee/huijoohwee --required --watch --interval 5
review_decision=''
for attempt in $(seq 1 180); do
  review_state="$(gh pr view "$url" --repo huijoohwee/huijoohwee --json reviewDecision,headRefOid --jq '[.reviewDecision // "", .headRefOid] | @tsv')"
  IFS=$'\t' read -r review_decision reviewed_head_sha <<< "$review_state"
  if [ "$reviewed_head_sha" != "$mirror_head_sha" ]; then
    echo 'Mirror PR head changed while awaiting its required review.' >&2
    exit 1
  fi
  if [ "$review_decision" = 'APPROVED' ]; then break; fi
  if [ "$attempt" -eq 180 ]; then
    echo 'Mirror PR did not receive an approving review within 30 minutes.' >&2
    exit 1
  fi
  sleep 10
done
test "$review_decision" = 'APPROVED'
npm --prefix ../agentic-graph run --silent release:main-authority:check -- --source-sha "$RELEASE_SHA"
npm --prefix ../agentic-graph run --silent release:candidate:authorization -- verify --candidate "$RUNNER_TEMP/production-authorization/production-release-candidate.json" --local-review "$RUNNER_TEMP/production-authorization/local-review-candidate.json" --readiness "$GITHUB_WORKSPACE/huijoohwee/.well-known/runtime-readiness.json" --source-sha "$RELEASE_SHA" --source-tree "$(git -C ../agentic-graph rev-parse HEAD^{tree})" --docs-sha "$DOCS_REVISION" --docs-root "$GITHUB_WORKSPACE/agentic-os" --candidate-digest "$PRODUCTION_CANDIDATE_DIGEST"
pages_attempt_identity="github-actions:${GITHUB_REPOSITORY}:${GITHUB_RUN_ID}:${GITHUB_RUN_ATTEMPT}:pages"
pages_attempt_started_at="$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"
echo 'publication_attempted=true' >> "$GITHUB_OUTPUT"
gh pr merge "$url" --repo huijoohwee/huijoohwee --squash --delete-branch --match-head-commit "$mirror_head_sha" --subject "$pages_attempt_identity" --body ''
echo 'publication_committed=true' >> "$GITHUB_OUTPUT"
git fetch origin main
git checkout --detach origin/main
publication_revision="$(git rev-parse HEAD)"
test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$publication_revision"
{
  echo "revision=$publication_revision"
  echo "run_identity=$pages_attempt_identity"
  echo "started_at=$pages_attempt_started_at"
} >> "$GITHUB_OUTPUT"
