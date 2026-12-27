#!/usr/bin/env bash
set -euo pipefail
: "${RELEASE_SHA:?}" "${PRODUCTION_CANDIDATE_DIGEST:?}" "${HUIJOOHWEE_PUSH_TOKEN:?}" "${MIRROR_PR_AUTHOR_TOKEN:?}" "${MIRROR_PR_AUTHOR:?}"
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
# GitHub refuses a review by the author. The bot opens the pull request so the repository owner can give it.
url="$(GH_TOKEN="$MIRROR_PR_AUTHOR_TOKEN" gh pr create --repo huijoohwee/huijoohwee --base main --head "$branch" --title "$title" --body-file "$body_file")"
test "$(gh pr view "$url" --repo huijoohwee/huijoohwee --json author --jq .author.login)" = "app/$MIRROR_PR_AUTHOR"
echo "Mirror PR awaiting its required human review: $url"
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
mirror_pr_state="$(gh pr view "$url" --repo huijoohwee/huijoohwee --json baseRefName,baseRefOid,headRefOid,state --jq '[.baseRefName // "", .baseRefOid // "", .headRefOid // "", .state // ""] | @tsv')"
IFS=$'\t' read -r mirror_base_ref mirror_base_sha mirror_verified_head_sha mirror_pr_state_value <<< "$mirror_pr_state"
if [ "$mirror_base_ref" != 'main' ]; then
  echo 'Mirror PR base changed away from protected main before merge.' >&2
  exit 1
fi
if [ "$mirror_verified_head_sha" != "$mirror_head_sha" ]; then
  echo 'Mirror PR head changed after its required review.' >&2
  exit 1
fi
main_head_before_merge="$(git ls-remote origin refs/heads/main | cut -f1)"
if [ -z "$main_head_before_merge" ] || [ "$mirror_base_sha" != "$main_head_before_merge" ]; then
  echo 'Mirror PR base is not the current protected main revision.' >&2
  exit 1
fi
if [ "$mirror_pr_state_value" != 'OPEN' ]; then
  echo 'Mirror PR is no longer open before merge.' >&2
  exit 1
fi
pages_attempt_identity="github-actions:${GITHUB_REPOSITORY}:${GITHUB_RUN_ID}:${GITHUB_RUN_ATTEMPT}:pages"
pages_attempt_started_at="$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"
echo 'publication_attempted=true' >> "$GITHUB_OUTPUT"
gh pr merge "$url" --repo huijoohwee/huijoohwee --squash --delete-branch --match-head-commit "$mirror_head_sha" --subject "$pages_attempt_identity" --body ''
merged_pr_state="$(gh pr view "$url" --repo huijoohwee/huijoohwee --json baseRefName,headRefOid,mergeCommit,state --jq '[.baseRefName // "", .headRefOid // "", .mergeCommit.oid // "", .state // ""] | @tsv')"
IFS=$'\t' read -r merged_base_ref merged_head_sha mirror_merge_commit_sha merged_pr_state_value <<< "$merged_pr_state"
if [ "$merged_pr_state_value" != 'MERGED' ] || [ "$merged_base_ref" != 'main' ] || [ "$merged_head_sha" != "$mirror_head_sha" ]; then
  echo 'Mirror PR did not merge its reviewed head into protected main.' >&2
  exit 1
fi
if [[ ! "$mirror_merge_commit_sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Mirror PR did not report an exact merge commit.' >&2
  exit 1
fi
git fetch origin main
if ! git merge-base --is-ancestor "$mirror_merge_commit_sha" origin/main; then
  echo 'Protected main does not contain the exact mirror PR merge commit.' >&2
  exit 1
fi
publication_revision="$mirror_merge_commit_sha"
if [ "$(git ls-remote origin refs/heads/main | cut -f1)" != "$publication_revision" ]; then
  echo 'Protected main advanced beyond the exact reviewed mirror PR merge commit.' >&2
  exit 1
fi
git checkout --detach "$publication_revision"
test "$(git rev-parse HEAD)" = "$publication_revision"
echo 'publication_committed=true' >> "$GITHUB_OUTPUT"
{
  echo "revision=$publication_revision"
  echo "run_identity=$pages_attempt_identity"
  echo "started_at=$pages_attempt_started_at"
} >> "$GITHUB_OUTPUT"
