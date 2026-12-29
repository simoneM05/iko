#!/usr/bin/env bash
# Finds the run of release.yml that already built the Linux packages from
# exactly the files checked out here (a push to release/**, same git tree) and
# writes its id to $GITHUB_OUTPUT as `run`. Waits for a build still going.
# Without a usable run it writes nothing and the caller builds the packages.
#
# Env: GH_TOKEN, GITHUB_REPOSITORY, VERSION, GITHUB_OUTPUT.
set -euo pipefail

TREE=$(git rev-parse 'HEAD^{tree}')
RUNS="repos/${GITHUB_REPOSITORY}/actions/workflows/release.yml/runs?event=push&per_page=50"

# Newest first; a finished build wins over one still going.
RUN=$(gh api "$RUNS" | jq -r --arg tree "$TREE" '
  [.workflow_runs[] | select(.head_commit.tree_id == $tree)]
  | (map(select(.conclusion == "success")) + map(select(.status != "completed")))
  | first | .id // empty') || RUN=""
if [ -z "$RUN" ]; then
  echo "no build of tree ${TREE}: the packages are built in this run"
  exit 0
fi

echo "run ${RUN} was made from the same files"
CONCLUSION=""
for _ in $(seq 1 "${POLL_ATTEMPTS:-150}"); do
  # A failed request counts as "still going": the next round asks again.
  STATE=$(gh api "repos/${GITHUB_REPOSITORY}/actions/runs/${RUN}" \
    --jq '.status + " " + (.conclusion // "")') || STATE=""
  case "$STATE" in
    completed\ *) CONCLUSION="${STATE#completed }"; break ;;
  esac
  sleep "${POLL_SECONDS:-10}"
done
if [ "$CONCLUSION" != success ]; then
  echo "::warning::run ${RUN} did not finish well (${CONCLUSION:-timed out}): the packages are built in this run"
  exit 0
fi

# A run can succeed without packages (version already released) or lose them
# with time (artifact retention).
WANTED=(appimage-x86_64 deb-x86_64)
case "$VERSION" in *-*) ;; *) WANTED+=(rpm-x86_64 pacman-x86_64) ;; esac
FOUND=$(gh api "repos/${GITHUB_REPOSITORY}/actions/runs/${RUN}/artifacts" \
  --jq '.artifacts[] | select(.expired | not) | .name') || FOUND=""
for name in "${WANTED[@]}"; do
  if ! grep -qxF "$name" <<< "$FOUND"; then
    echo "::warning::run ${RUN} has no ${name}: the packages are built in this run"
    exit 0
  fi
done

echo "::notice::publishing the packages built by run ${RUN}"
echo "run=${RUN}" >> "$GITHUB_OUTPUT"
