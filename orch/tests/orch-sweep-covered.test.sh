#!/usr/bin/env bash
# Tests of bin/orch-sweep for covered branches: a branch with no PR of its own whose name has "--" is covered by the PR
# of the part before the first "--" (group branches a--pkg, split branches a--pkg--area). Real git repo, fake gh.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

SWEEP="$ORCH_BIN/orch-sweep"
UP=chore/up
GROUP=chore/up--filament
SPLIT=chore/up--filament--resources
STEP='chore(deps): bump filament to v5'

# new_commit <dir> <subject>: a commit that touches a file of its own.
new_commit() {
  local file
  file="f-$(date +%s%N)-$RANDOM"
  echo "$2" >"$1/$file"
  git -C "$1" add "$file" >/dev/null
  git -C "$1" commit -q -m "$2"
}

# make_upgrade_repo: origin and repo (detached on main). chore/up has a batch commit, then the group branch
# chore/up--filament forks from it with one step commit, then chore/up moves on and lands that commit by cherry-pick,
# which gives it a new SHA and the same subject. Sets UP_SHA (the PR head) and GROUP_SHA.
make_upgrade_repo() {
  git init -q --bare -b main "$SANDBOX/origin.git"
  git clone -q "$SANDBOX/origin.git" "$SANDBOX/repo" 2>/dev/null
  (
    cd "$SANDBOX/repo" || exit 1
    git config user.name tester && git config user.email tester@example.com
    echo one >file && git add file && git commit -q -m 'chore: first'
    git push -q origin main
    git switch -q -c "$UP"
    new_commit . 'chore(deps): bump minors'
    git switch -q -c "$GROUP"
    new_commit . "$STEP"
    git switch -q "$UP"
    new_commit . 'chore(deps): bump livewire to v4'
    git cherry-pick "$GROUP" >/dev/null 2>&1
    git push -q origin "$UP"
    git switch -q --detach main
  )
  UP_SHA="$(git -C "$SANDBOX/repo" rev-parse "$UP")"
  GROUP_SHA="$(git -C "$SANDBOX/repo" rev-parse "$GROUP")"
  [[ "$(git -C "$SANDBOX/repo" log -1 --format=%s "$UP")" == "$STEP" && "$UP_SHA" != "$GROUP_SHA" ]] \
    || fail 'setup: the group commit should be landed on chore/up under a new SHA'
}

# add_worktree <branch>: a worktree of the branch under $SANDBOX/wt. Sets WT.
add_worktree() {
  WT="$SANDBOX/wt/${1//\//_}"
  git -C "$SANDBOX/repo" worktree add -q "$WT" "$1" >/dev/null 2>&1 || fail "setup: could not add a worktree for $1"
}

# split_branch: chore/up--filament--resources forks from the group's fork point (the batch commit) with a wip(deps) commit
# and an area commit that carries the group's step subject.
split_branch() {
  git -C "$SANDBOX/repo" branch "$SPLIT" "$GROUP~1"
  add_worktree "$SPLIT"
  new_commit "$WT" 'wip(deps): bump filament to v5'
  new_commit "$WT" "$STEP"
}

# pr_rows <n> <state> <branch> <oid> [...]: what gh pr list prints, one row per PR.
pr_rows() {
  local rows="" n
  while (($# >= 4)); do
    n="$(printf '%s\t%s\t%s\t%s' "$1" "$2" "$3" "$4")"
    rows+="${rows:+$'\n'}$n"
    shift 4
  done
  answer list.all "$rows"
}

sweep() {
  run_in "$SANDBOX/repo" "$SWEEP" "$@"
}

branch_exists() { git -C "$SANDBOX/repo" show-ref -q --verify "refs/heads/$1"; }

parent_merged_all_subjects_present() {
  make_upgrade_repo
  add_worktree "$GROUP"
  pr_rows 12 MERGED "$UP" "$UP_SHA"
  sweep
  assert_status 0 'sweep'
  assert_out "removed worktree $WT ($GROUP): covered by #12" 'the covered worktree is removed'
  [[ ! -d "$WT" ]] || fail 'the worktree directory is still there'
  branch_exists "$GROUP" && fail 'the covered branch is still there'
  assert_out "removed branch $GROUP: covered by #12" 'the branch goes with its worktree'
  assert_no_out 'ask    ' 'nothing to ask about'
}

parent_closed_counts_like_merged() {
  make_upgrade_repo
  add_worktree "$GROUP"
  pr_rows 12 CLOSED "$UP" "$UP_SHA"
  sweep
  assert_out "removed worktree $WT ($GROUP): covered by #12" 'a closed parent covers too'
}

a_subject_is_missing() {
  make_upgrade_repo
  add_worktree "$GROUP"
  new_commit "$WT" 'refactor(filament): never landed'
  pr_rows 12 MERGED "$UP" "$UP_SHA"
  sweep
  assert_status 0 'sweep'
  assert_out "ask    worktree $WT ($GROUP): covered by #12, but it has commits the PR's head does not" 'asks'
  assert_out 'refactor(filament): never landed' 'names the subject that is missing'
  [[ -d "$WT" ]] || fail 'the worktree was removed'
  branch_exists "$GROUP" || fail 'the branch was deleted'
}

parent_is_open() {
  make_upgrade_repo
  add_worktree "$GROUP"
  pr_rows 12 OPEN "$UP" "$UP_SHA"
  sweep
  assert_status 0 'sweep'
  assert_out "kept   worktree $WT ($GROUP): covered by open PR #12" 'kept while the parent PR is open'
  [[ -d "$WT" ]] || fail 'the worktree was removed'
  branch_exists "$GROUP" || fail 'the branch was deleted'
}

an_uncommitted_file_asks() {
  make_upgrade_repo
  add_worktree "$GROUP"
  echo stray >"$WT/stray"
  pr_rows 12 MERGED "$UP" "$UP_SHA"
  sweep
  assert_out "ask    worktree $WT ($GROUP): covered by #12, but 1 uncommitted or untracked file(s)" 'asks about the file'
  [[ -d "$WT" ]] || fail 'the worktree was removed'
}

no_parent_pr_keeps_no_pr_found() {
  make_upgrade_repo
  git -C "$SANDBOX/repo" branch foo--bar "$GROUP"
  add_worktree foo--bar
  pr_rows 5 MERGED other "$UP_SHA"
  sweep
  assert_status 0 'sweep'
  assert_out "kept   worktree $WT (foo--bar): no PR found for the branch" 'no parent PR, no cover'
  [[ -d "$WT" ]] || fail 'the worktree was removed'
  branch_exists foo--bar || fail 'the branch was deleted'
}

covered_branch_without_a_worktree_is_deleted() {
  make_upgrade_repo
  pr_rows 12 MERGED "$UP" "$UP_SHA"
  sweep
  assert_out "removed branch $GROUP: covered by #12" 'the local branch is deleted'
  branch_exists "$GROUP" && fail 'the branch is still there'
  return 0
}

covered_branch_without_a_worktree_with_a_missing_subject_asks() {
  make_upgrade_repo
  git -C "$SANDBOX/repo" switch -q "$GROUP"
  new_commit "$SANDBOX/repo" 'refactor(filament): never landed'
  git -C "$SANDBOX/repo" switch -q --detach main
  pr_rows 12 MERGED "$UP" "$UP_SHA"
  sweep
  assert_out "ask    branch $GROUP: covered by #12, but it has commits the PR's head does not" 'asks'
  branch_exists "$GROUP" || fail 'the branch was deleted'
}

covered_branch_without_a_worktree_parent_open() {
  make_upgrade_repo
  pr_rows 12 OPEN "$UP" "$UP_SHA"
  sweep
  assert_out "kept   branch $GROUP: covered by open PR #12" 'kept while the parent PR is open'
  branch_exists "$GROUP" || fail 'the branch was deleted'
}

covered_branch_without_a_parent_pr_is_counted() {
  make_upgrade_repo
  pr_rows 5 MERGED other "$UP_SHA"
  sweep
  assert_out 'local branch(es) without any PR' 'counted as a branch without a PR'
  branch_exists "$GROUP" || fail 'the branch was deleted'
}

dry_run_changes_nothing() {
  make_upgrade_repo
  add_worktree "$GROUP"
  pr_rows 12 MERGED "$UP" "$UP_SHA"
  sweep --dry-run
  assert_status 0 'dry run'
  assert_out "would remove worktree $WT ($GROUP): covered by #12" 'says what it would do'
  assert_out 'orch-sweep (dry run)' 'the summary says dry run'
  [[ -d "$WT" ]] || fail 'the worktree was removed'
  branch_exists "$GROUP" || fail 'the branch was deleted'
  branch_exists "$UP" || fail 'the parent branch was deleted'
}

a_branch_with_its_own_pr_is_judged_by_it() {
  make_upgrade_repo
  add_worktree "$GROUP"
  pr_rows 12 MERGED "$UP" "$UP_SHA" 20 OPEN "$GROUP" "$GROUP_SHA"
  sweep
  assert_out "kept   worktree $WT ($GROUP): PR #20 is open" 'its own PR wins over the parent'
  [[ -d "$WT" ]] || fail 'the worktree was removed'
}

split_branch_maps_to_the_parent_pr() {
  make_upgrade_repo
  split_branch
  pr_rows 12 OPEN "$UP" "$UP_SHA"
  sweep
  assert_out "kept   worktree $WT ($SPLIT): covered by open PR #12" 'a--pkg--area is covered by the PR of a'
  pr_rows 12 MERGED "$UP" "$UP_SHA"
  sweep
  assert_out "removed worktree $WT ($SPLIT): covered by #12" 'removed once the PR of a is merged'
}

split_branch_does_not_look_for_the_group_pr() {
  make_upgrade_repo
  split_branch
  pr_rows 30 MERGED "$GROUP" "$GROUP_SHA"
  sweep
  assert_out "worktree $WT ($SPLIT): no PR found for the branch" 'only the part before the first -- counts'
  [[ -d "$WT" ]] || fail 'the worktree was removed'
}

split_branch_ignores_the_wip_commit() {
  make_upgrade_repo
  split_branch
  pr_rows 12 MERGED "$UP" "$UP_SHA"
  sweep
  assert_no_out 'wip(deps)' 'the wip(deps) subject does not block the removal'
  assert_out "removed worktree $WT ($SPLIT): covered by #12" 'removed although its wip(deps) commit is on no PR head'
  branch_exists "$SPLIT" && fail 'the branch is still there'
  return 0
}

split_branch_with_only_a_wip_commit_is_removed() {
  make_upgrade_repo
  git -C "$SANDBOX/repo" branch "$SPLIT" "$GROUP~1"
  add_worktree "$SPLIT"
  new_commit "$WT" 'wip(deps): bump filament to v5'
  pr_rows 12 MERGED "$UP" "$UP_SHA"
  sweep
  assert_out "removed worktree $WT ($SPLIT): covered by #12" 'a wip(deps) commit alone is nothing to lose'
}

split_branch_area_commits_pass_on_the_step_subject() {
  make_upgrade_repo
  git -C "$SANDBOX/repo" branch "$SPLIT" "$GROUP~1"
  add_worktree "$SPLIT"
  new_commit "$WT" 'wip(deps): bump filament to v5'
  new_commit "$WT" "$STEP"
  new_commit "$WT" "$STEP"
  [[ "$(git -C "$WT" rev-parse HEAD)" != "$GROUP_SHA" ]] || fail 'setup: the area commits should not be the group commit'
  pr_rows 12 MERGED "$UP" "$UP_SHA"
  sweep
  assert_out "removed worktree $WT ($SPLIT): covered by #12" 'area commits match the combined step commit by subject'
}

split_branch_with_a_commit_that_is_not_landed_asks() {
  make_upgrade_repo
  split_branch
  new_commit "$WT" 'refactor(filament): tables'
  pr_rows 12 MERGED "$UP" "$UP_SHA"
  sweep
  assert_out "ask    worktree $WT ($SPLIT): covered by #12, but it has commits the PR's head does not" 'asks'
  assert_out 'refactor(filament): tables' 'names the subject that is missing'
  assert_no_out 'wip(deps)' 'does not name the wip(deps) commit'
  [[ -d "$WT" ]] || fail 'the worktree was removed'
}

a_subject_only_on_main_does_not_count() {
  make_upgrade_repo
  git -C "$SANDBOX/repo" branch "$SPLIT" "$GROUP~1"
  add_worktree "$SPLIT"
  new_commit "$WT" 'chore: first'
  pr_rows 12 MERGED "$UP" "$UP_SHA"
  sweep
  assert_out "ask    worktree $WT ($SPLIT): covered by #12, but it has commits the PR's head does not" \
    'only commits the PR gained after the fork count as landed'
}

a_parent_head_that_is_not_here_asks() {
  make_upgrade_repo
  add_worktree "$GROUP"
  pr_rows 12 MERGED "$UP" 0123456789012345678901234567890123456789
  sweep
  assert_status 0 'sweep'
  assert_out "ask    worktree $WT ($GROUP): covered by #12, but" 'cannot judge without the PR head'
  [[ -d "$WT" ]] || fail 'the worktree was removed'
}

test_case 'merged parent, every subject present: worktree and branch removed' parent_merged_all_subjects_present
test_case 'a closed parent covers like a merged one' parent_closed_counts_like_merged
test_case 'a missing subject asks and keeps everything' a_subject_is_missing
test_case 'an open parent keeps the worktree' parent_is_open
test_case 'an uncommitted file asks' an_uncommitted_file_asks
test_case 'foo--bar without a parent PR keeps "no PR found"' no_parent_pr_keeps_no_pr_found
test_case 'a covered branch without a worktree is deleted' covered_branch_without_a_worktree_is_deleted
test_case 'a covered branch without a worktree asks about a missing subject' covered_branch_without_a_worktree_with_a_missing_subject_asks
test_case 'a covered branch without a worktree is kept for an open parent' covered_branch_without_a_worktree_parent_open
test_case 'a covered branch without a parent PR is counted' covered_branch_without_a_parent_pr_is_counted
test_case '--dry-run changes nothing' dry_run_changes_nothing
test_case 'a branch with its own PR is judged by that PR' a_branch_with_its_own_pr_is_judged_by_it
test_case 'a split branch a--pkg--area maps to the PR of a' split_branch_maps_to_the_parent_pr
test_case 'a split branch does not map to the PR of a--pkg' split_branch_does_not_look_for_the_group_pr
test_case 'a split branch ignores its wip(deps) commit' split_branch_ignores_the_wip_commit
test_case 'a split branch with only a wip(deps) commit is removed' split_branch_with_only_a_wip_commit_is_removed
test_case 'area commits pass on the combined step subject' split_branch_area_commits_pass_on_the_step_subject
test_case 'a split branch with a commit that is not landed asks' split_branch_with_a_commit_that_is_not_landed_asks
test_case 'a subject that only main has does not count as landed' a_subject_only_on_main_does_not_count
test_case 'a parent head that is not available asks' a_parent_head_that_is_not_here_asks
finish
