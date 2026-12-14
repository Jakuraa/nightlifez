#!/usr/bin/env bash
# Vercel "Ignored Build Step" (vercel.json -> ignoreCommand).
#   exit 0 => skip the build (deployment shows as Ignored/Canceled)
#   exit 1 => build
# Vercel runs this from the project Root Directory (implementation/web), so the
# diff is anchored at the repository top level with the `:(top)` pathspec magic.
# Otherwise root package.json, package-lock.json and implementation/shared would
# fall outside `.` and be wrongly skipped.
#
# Fail-safe: any error, missing history or unexpected git exit code => build.
set -u

build() { echo "vercel-ignore: BUILD ($1)"; exit 1; }
skip()  { echo "vercel-ignore: SKIP ($1)"; exit 0; }

# district-app-research (demo.nightlifez.com) is linked to the same repo and only
# duplicated every build, so it never builds from Git. If VERCEL_PROJECT_ID is
# unset or anything else, fall through to the normal checks below.
if [ "${VERCEL_PROJECT_ID:-}" = "prj_RZceCJ5Oul0xKXXhkxw5HHht4dPR" ]; then
  skip "demo project builds disabled"
fi

git rev-parse --git-dir >/dev/null 2>&1 || build "no git metadata"

# Prefer the last successfully deployed commit for this branch (provided by Vercel
# to the ignored build step) so a push with several commits is judged as a whole.
# If it is set but not in the shallow clone (depth 10), build rather than guess.
# Without it, compare against the parent commit. With no parent (first commit /
# depth-1 clone), build.
if [ -n "${VERCEL_GIT_PREVIOUS_SHA:-}" ]; then
  git cat-file -e "${VERCEL_GIT_PREVIOUS_SHA}^{commit}" 2>/dev/null \
    || build "previous deployed sha ${VERCEL_GIT_PREVIOUS_SHA} not in clone"
  BASE="$VERCEL_GIT_PREVIOUS_SHA"
elif git rev-parse --verify --quiet 'HEAD^{commit}' >/dev/null \
  && git rev-parse --verify --quiet 'HEAD^' >/dev/null; then
  BASE="HEAD^"
else
  build "HEAD^ not available"
fi

# Everything in the repo counts as deployable EXCEPT these paths.
git diff --quiet "$BASE" HEAD -- \
  ':(top)' \
  ':(top,exclude)docs' \
  ':(top,exclude)e2e' \
  ':(top,exclude,glob)**/e2e/**' \
  ':(top,exclude)tests' \
  ':(top,exclude,glob)**/tests/**' \
  ':(top,exclude,glob)**/*.md' \
  ':(top,exclude).github'
rc=$?

case "$rc" in
  0) skip "only docs/e2e/tests/*.md/.github changed since $BASE" ;;
  1) build "deployable files changed since $BASE" ;;
  *) build "git diff exited $rc" ;;
esac
