#!/usr/bin/env bash
# Tests of bin/orch-merge against a real git repo and a fake gh.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

MERGE="$ORCH_BIN/orch-merge"
export ORCH_MERGE_INTERVAL=0 ORCH_MERGE_SETTLE=0 ORCH_MERGE_NO_CHECKS_WAIT=0 ORCH_MERGE_TIMEOUT=30

# A ready PR #7 from feat/x onto main, head HEAD_SHA, with the checks in $1 (bucket<TAB>name lines).
ready_pr() {
  make_repo
  answer pr.headRefOid "$HEAD_SHA"
  answer pr.headRefName feat/x
  answer pr.baseRefName main
  answer pr.state OPEN
  answer pr.isDraft false
  answer pr.body "A body"
  answer repo.default main
  answer list.head ""
  printf '%b' "${1-pass\tbuild\n}" >"$FAKE_GH/checks"
}

merge_pr() { run_in "$SANDBOX/repo" "$MERGE" 7 "$@"; }

happy_path() {
  ready_pr 'pass\tbuild\nskipping\tdocs\n'
  merge_pr "${HEAD_SHA:0:12}"
  assert_status 0 'all checks green'
  assert_called "pr merge 7 --squash --match-head-commit $HEAD_SHA" 'squash merge pinned to the full head'
  assert_not_called 'pr comment' 'no comment unless asked'
  assert_not_called 'delete-branch' 'never deletes the branch (it would switch the test checkout)'
  assert_out 'orch-sweep:' 'the sweep ran after the merge'
  assert_out "merged #7 at ${HEAD_SHA:0:12}" 'says what it merged'
}

waits_for_pending_checks() {
  ready_pr
  printf 'pending\tbuild\npending\tlint\n' >"$FAKE_GH/checks.1"
  printf 'pass\tlint\npending\tbuild\n' >"$FAKE_GH/checks.2"
  printf 'pass\tlint\npass\tbuild\n' >"$FAKE_GH/checks.3"
  merge_pr "$HEAD_SHA"
  assert_status 0 'waits, then merges'
  polls=$(grep -c '^pr checks 7' "$FAKE_GH/calls.log")
  ((polls >= 3)) || fail "polled the checks $polls time(s), wanted at least 3"
  assert_out 'waiting for' 'reports what it waits for'
}

failed_check() {
  ready_pr 'pass\tlint\nfail\tbuild\npending\te2e\n'
  merge_pr --comment "$HEAD_SHA"
  assert_status 1 'a failed check'
  assert_out 'build' 'names the failed check'
  assert_not_called 'pr merge' 'no merge'
  assert_not_called 'pr comment' 'no comment'
}

cancelled_check_counts_as_failed() {
  ready_pr 'cancel\tbuild\n'
  merge_pr "$HEAD_SHA"
  assert_status 1 'a cancelled check'
  assert_not_called 'pr merge' 'no merge'
}

head_moved_before_start() {
  ready_pr
  merge_pr --comment "deadbee"
  assert_status 3 'the head is not the reviewed one'
  assert_out 'head moved' 'says the head moved'
  assert_not_called 'pr checks' 'does not wait'
  assert_not_called 'pr comment' 'no comment'
  assert_not_called 'pr merge' 'no merge'
}

head_moves_while_waiting() {
  ready_pr
  printf 'pending\tbuild\n' >"$FAKE_GH/checks"
  printf '%s\n' "$HEAD_SHA" >"$FAKE_GH/pr.headRefOid.1"
  printf '%s\n' "$HEAD_SHA" >"$FAKE_GH/pr.headRefOid.2"
  printf '%s\n' "0123456789abcdef0123456789abcdef01234567" >"$FAKE_GH/pr.headRefOid.3"
  merge_pr "$HEAD_SHA"
  assert_status 3 'the head moved during the wait'
  assert_not_called 'pr merge' 'no merge'
}

gate_hit_stops_the_merge() {
  ready_pr
  (
    cd "$SANDBOX/repo" || exit 1
    git switch -q feat/x
    git commit -q --allow-empty -m 'feat: third' -m 'Co-Authored-By: Someone <a@b.c>'
    git push -q origin feat/x
    git switch -q --detach main
  )
  HEAD_SHA="$(git -C "$SANDBOX/repo" rev-parse feat/x)"
  answer pr.headRefOid "$HEAD_SHA"
  merge_pr --comment "$HEAD_SHA"
  assert_status 1 'a trailer in a commit'
  assert_out 'trailer in' 'prints the gate hit'
  assert_not_called 'pr comment' 'no comment'
  assert_not_called 'pr merge' 'no merge'
}

comment_before_merge() {
  ready_pr
  merge_pr "$HEAD_SHA" --comment
  assert_status 0 'with --comment'
  assert_called "pr comment 7 --body Checked at ${HEAD_SHA:0:7}." 'comment text'
  local comment merge
  comment=$(grep -n '^pr comment' "$FAKE_GH/calls.log" | head -1 | cut -d: -f1)
  merge=$(grep -n '^pr merge' "$FAKE_GH/calls.log" | head -1 | cut -d: -f1)
  [[ -n "$comment" && -n "$merge" ]] && ((comment < merge)) || fail 'the comment comes before the merge'
}

comment_is_not_repeated() {
  ready_pr
  answer pr.comments "Checked at ${HEAD_SHA:0:7}."
  merge_pr "$HEAD_SHA" --comment
  assert_status 0 'a retry'
  assert_not_called 'pr comment' 'the same comment is not posted twice'
}

draft_is_refused() {
  ready_pr
  answer pr.isDraft true
  merge_pr "$HEAD_SHA"
  assert_status 1 'a draft'
  assert_out 'draft' 'says why'
  assert_not_called 'pr merge' 'no merge'
}

stacked_on_an_open_pr_is_refused() {
  ready_pr
  answer pr.baseRefName feat/below
  answer list.head 5
  merge_pr "$HEAD_SHA"
  assert_status 1 'the PR below is still open'
  assert_out '#5' 'names the PR it waits on'
  assert_not_called 'pr merge' 'no merge'
}

base_with_no_open_pr_is_fine() {
  ready_pr
  git -C "$SANDBOX/repo" push -q origin main:refs/heads/release
  answer pr.baseRefName release
  answer list.head ""
  merge_pr "$HEAD_SHA"
  assert_status 0 'a long-lived base branch that is no open PR'
}

no_checks_at_all_merges_after_the_grace_period() {
  ready_pr ''
  merge_pr "$HEAD_SHA"
  assert_status 0 'a repo without CI'
  assert_out 'no checks' 'says there were none'
}

no_checks_yet_waits() {
  ready_pr
  : >"$FAKE_GH/checks.1"
  printf 'pass\tbuild\n' >"$FAKE_GH/checks.2"
  ORCH_MERGE_NO_CHECKS_WAIT=60 merge_pr "$HEAD_SHA"
  assert_status 0 'checks that register late'
  assert_called 'pr merge' 'merged once they passed'
  local polls
  polls=$(grep -c '^pr checks 7' "$FAKE_GH/calls.log")
  ((polls >= 2)) || fail "polled $polls time(s), wanted at least 2"
}

required_flag_is_passed_on() {
  ready_pr
  merge_pr "$HEAD_SHA" --required
  assert_status 0 '--required'
  assert_called 'pr checks 7 --required' 'only the required checks'
}

merge_refused_with_the_head_unchanged() {
  ready_pr
  printf 'Pull request is not mergeable: the merge commit cannot be cleanly created\n' >"$FAKE_GH/merge.err"
  echo 1 >"$FAKE_GH/merge.exit"
  merge_pr "$HEAD_SHA"
  assert_status 1 'gh refuses the merge'
  assert_out 'not mergeable' 'passes gh message on'
  assert_no_out 'orch-sweep:' 'no sweep when nothing merged'
}

merge_refused_because_the_head_moved() {
  ready_pr
  printf 'Head branch was modified. Review and try the merge again.\n' >"$FAKE_GH/merge.err"
  echo 1 >"$FAKE_GH/merge.exit"
  printf '%s\n' "$HEAD_SHA" >"$FAKE_GH/pr.headRefOid.1"
  printf '%s\n' "$HEAD_SHA" >"$FAKE_GH/pr.headRefOid.2"
  printf '%s\n' "0123456789abcdef0123456789abcdef01234567" >"$FAKE_GH/pr.headRefOid.3"
  merge_pr "$HEAD_SHA"
  assert_status 3 'the head moved right at the merge'
}

# A PR whose head moved to a merge of main: MERGE_SHA, pushed. $1 is the line the merge commit appends to the PR's file,
# when it changes the PR's own diff.
head_moved_by_a_merge_of_main() {
  ready_pr
  main_moves_on
  if [[ -n "${1:-}" ]]; then merge_main 'merge: main' file "$1"; else merge_main 'merge: main'; fi
  answer pr.headRefOid "$MERGE_SHA"
}

moved_head_with_the_same_patch_is_merged() {
  head_moved_by_a_merge_of_main
  merge_pr --comment "${HEAD_SHA:0:12}"
  assert_status 0 'the head moved, the PR diff did not'
  assert_called "pr merge 7 --squash --match-head-commit $MERGE_SHA" 'the merge is pinned to the new head'
  assert_called "pr comment 7 --body Checked at ${HEAD_SHA:0:7} (code unchanged at ${MERGE_SHA:0:7})." 'the comment names both heads'
  assert_out 'code unchanged' 'says why it went on'
  assert_out "merged #7 at ${MERGE_SHA:0:12}" 'says what it merged'
}

moved_head_with_a_changed_patch_exits_3() {
  head_moved_by_a_merge_of_main three
  merge_pr --comment "${HEAD_SHA:0:12}"
  assert_status 3 'the merge changed the PR diff'
  assert_out 'head moved' 'says the head moved'
  assert_out 'diff changed' 'says the PR diff changed'
  assert_not_called 'pr checks' 'does not wait'
  assert_not_called 'pr comment' 'no comment'
  assert_not_called 'pr merge' 'no merge'
}

moved_head_that_cannot_be_compared_exits_3() {
  head_moved_by_a_merge_of_main
  git -C "$SANDBOX/repo" push -q origin "$HEAD_SHA:refs/heads/feat/x" --force
  merge_pr "${HEAD_SHA:0:12}"
  assert_status 3 'the branch is no longer at the head gh reported'
  assert_out 'could not be compared' 'says it could not compare'
  assert_not_called 'pr merge' 'no merge'
}

head_moves_while_waiting_with_the_same_patch() {
  head_moved_by_a_merge_of_main
  printf 'pending\tbuild\n' >"$FAKE_GH/checks.1"
  printf 'pass\tbuild\n' >"$FAKE_GH/checks.2"
  printf '%s\n' "$HEAD_SHA" >"$FAKE_GH/pr.headRefOid.1"
  printf '%s\n' "$HEAD_SHA" >"$FAKE_GH/pr.headRefOid.2"
  printf '%s\n' "$MERGE_SHA" >"$FAKE_GH/pr.headRefOid.3"
  merge_pr --comment "$HEAD_SHA"
  assert_status 0 'the head moved during the wait, the PR diff did not'
  assert_called "pr merge 7 --squash --match-head-commit $MERGE_SHA" 'the merge is pinned to the new head'
  assert_called "Checked at ${HEAD_SHA:0:7} (code unchanged at ${MERGE_SHA:0:7})." 'the comment names both heads'
}

head_moves_while_waiting_with_a_changed_patch() {
  head_moved_by_a_merge_of_main three
  printf 'pending\tbuild\n' >"$FAKE_GH/checks"
  printf '%s\n' "$HEAD_SHA" >"$FAKE_GH/pr.headRefOid.1"
  printf '%s\n' "$HEAD_SHA" >"$FAKE_GH/pr.headRefOid.2"
  printf '%s\n' "$MERGE_SHA" >"$FAKE_GH/pr.headRefOid.3"
  merge_pr "$HEAD_SHA"
  assert_status 3 'the head moved during the wait and the PR diff changed'
  assert_not_called 'pr merge' 'no merge'
}

merge_refused_because_the_head_moved_with_the_same_patch() {
  head_moved_by_a_merge_of_main
  # The branch is still at the reviewed head until the merge is tried; then main is merged into it, as an agent's push would.
  git -C "$SANDBOX/repo" push -q --force origin "$HEAD_SHA:refs/heads/feat/x"
  printf 'git -C %q push -q --force origin %s:refs/heads/feat/x\n' "$SANDBOX/repo" "$MERGE_SHA" >"$FAKE_GH/merge.hook"
  printf 'Pull request is not mergeable\n' >"$FAKE_GH/merge.err"
  echo 1 >"$FAKE_GH/merge.exit"
  printf '%s\n' "$HEAD_SHA" >"$FAKE_GH/pr.headRefOid.1"
  printf '%s\n' "$HEAD_SHA" >"$FAKE_GH/pr.headRefOid.2"
  printf '%s\n' "$MERGE_SHA" >"$FAKE_GH/pr.headRefOid.3"
  merge_pr "$HEAD_SHA"
  assert_status 1 'gh keeps refusing at the new head'
  assert_called "pr merge 7 --squash --match-head-commit $HEAD_SHA" 'first pinned to the reviewed head'
  assert_called "pr merge 7 --squash --match-head-commit $MERGE_SHA" 'then to the new head, which started over'
  assert_out 'code unchanged' 'says it followed the new head'
  assert_out 'not mergeable' 'passes gh message on'
}

already_merged_only_sweeps() {
  ready_pr
  answer pr.state MERGED
  merge_pr "$HEAD_SHA"
  assert_status 0 'a PR that is already merged'
  assert_not_called 'pr merge' 'no second merge'
  assert_out 'already merged' 'says so'
  assert_out 'orch-sweep:' 'still sweeps'
}

closed_is_refused() {
  ready_pr
  answer pr.state CLOSED
  merge_pr "$HEAD_SHA"
  assert_status 1 'a closed PR'
  assert_not_called 'pr merge' 'no merge'
}

usage_errors() {
  ready_pr
  run_in "$SANDBOX/repo" "$MERGE"
  assert_status 2 'no arguments'
  run_in "$SANDBOX/repo" "$MERGE" seven "$HEAD_SHA"
  assert_status 2 'a PR that is no number'
  run_in "$SANDBOX/repo" "$MERGE" 7 xyz
  assert_status 2 'a sha that is no hex'
  run_in "$SANDBOX/repo" "$MERGE" 7 abc123
  assert_status 2 'a sha shorter than 7 characters'
  run_in "$SANDBOX/repo" "$MERGE" 7 "$HEAD_SHA" --nope
  assert_status 2 'an unknown option'
  run_in "$SANDBOX/repo" "$MERGE" --help
  assert_status 0 '--help'
  assert_out 'orch-merge <pr> <sha>' 'usage text'
}

# A GitHub stack: #5 (feat/below, one commit on main) and #7 (feat/x, one commit on feat/below), both open, with #7 on
# feat/below. Sets BELOW_SHA and HEAD_SHA; refs/pull/5/head is #5's head, as on GitHub.
stacked_pr() {
  git init -q --bare -b main "$SANDBOX/origin.git"
  git clone -q "$SANDBOX/origin.git" "$SANDBOX/repo" 2>/dev/null
  (
    cd "$SANDBOX/repo" || exit 1
    git config user.name tester && git config user.email tester@example.com
    echo one >file && git add file && git commit -q -m 'chore: first'
    git push -q origin main
    git switch -q -c feat/below
    echo below >below && git add below && git commit -q -m 'feat: below'
    git push -q origin feat/below feat/below:refs/pull/5/head
    git switch -q -c feat/x
    echo two >>file && git commit -q -am 'feat: second'
    git push -q origin feat/x
    git switch -q --detach main
  )
  BELOW_SHA="$(git -C "$SANDBOX/repo" rev-parse feat/below)"
  HEAD_SHA="$(git -C "$SANDBOX/repo" rev-parse feat/x)"
  answer pr.headRefOid "$HEAD_SHA"
  answer pr.headRefName feat/x
  answer pr.baseRefName feat/below
  answer pr.state OPEN
  answer pr.isDraft false
  answer pr.body "A body"
  answer repo.default main
  answer list.head 5
  printf 'pass\tbuild\n' >"$FAKE_GH/checks"
  printf '5\topen\t%s\n7\topen\t%s\n' "$BELOW_SHA" "$HEAD_SHA" >"$FAKE_GH/api.stacks"
}

# GitHub squash merges #5 into main, retargets #7 onto main and rebases it there. $1 is a line the rebased commit also
# appends to the PR's file, when it changes the PR's own diff. Sets REBASED_SHA.
below_merged_and_rebased() {
  (
    cd "$SANDBOX/repo" || exit 1
    git switch -q main
    git merge -q --squash feat/below >/dev/null && git commit -q -m 'feat: below (#5)'
    git push -q origin main
    git switch -q -c rebased
    git cherry-pick feat/x >/dev/null
    if [[ -n "${1:-}" ]]; then echo "$1" >>file && git commit -q --amend --no-edit -a; fi
    git push -q --force origin rebased:feat/x
    git switch -q --detach main
  )
  REBASED_SHA="$(git -C "$SANDBOX/repo" rev-parse rebased)"
  answer pr.baseRefName main
  answer pr.headRefOid "$REBASED_SHA"
  answer list.head ""
  printf '5\tclosed\t%s\n7\topen\t%s\n' "$BELOW_SHA" "$REBASED_SHA" >"$FAKE_GH/api.stacks"
}

pr_in_a_stack_merges_with_gh_stack() {
  ready_pr
  printf '7\topen\t%s\n8\topen\t%s\n' "$HEAD_SHA" 0123456789abcdef0123456789abcdef01234567 >"$FAKE_GH/api.stacks"
  merge_pr "${HEAD_SHA:0:12}"
  assert_status 0 'the bottom PR of a GitHub stack'
  assert_called 'stack merge 7 --yes --squash' 'merged with gh stack merge, squashed'
  assert_not_called 'pr merge' 'gh pr merge refuses a PR in a stack'
  assert_out "merged #7 at ${HEAD_SHA:0:12}" 'says what it merged'
  assert_out 'orch-sweep:' 'the sweep ran after the merge'
}

pr_in_a_stack_whose_head_moved_right_before_the_merge() {
  ready_pr
  printf '7\topen\t%s\n8\topen\tabcd\n' "$HEAD_SHA" >"$FAKE_GH/api.stacks"
  printf '%s\n' "$HEAD_SHA" >"$FAKE_GH/pr.headRefOid.1"
  printf '%s\n' "$HEAD_SHA" >"$FAKE_GH/pr.headRefOid.2"
  printf '%s\n' "0123456789abcdef0123456789abcdef01234567" >"$FAKE_GH/pr.headRefOid.3"
  merge_pr "$HEAD_SHA"
  assert_status 3 'gh stack merge pins no head, so it is read just before'
  assert_not_called 'stack merge' 'no merge'
}

pr_refused_as_part_of_a_stack_merges_with_gh_stack() {
  ready_pr
  printf 'pull request #7 is part of a stack; merge the stack instead\n' >"$FAKE_GH/merge.err"
  echo 1 >"$FAKE_GH/merge.exit"
  merge_pr "$HEAD_SHA"
  assert_status 0 'a stack gh could not be asked about'
  assert_called "pr merge 7 --squash --match-head-commit $HEAD_SHA" 'tried gh pr merge first'
  assert_called 'stack merge 7 --yes --squash' 'then gh stack merge'
}

stack_flag_merges_the_open_prs_below_along() {
  stacked_pr
  merge_pr --stack "$HEAD_SHA"
  assert_status 0 '--stack on a PR whose base PR is open in its stack'
  assert_out '#5' 'names the PR below it'
  assert_called 'stack merge 7 --yes --squash' 'one gh stack merge takes #5 along'
}

stacked_on_an_open_pr_of_its_stack_without_the_flag_is_refused() {
  stacked_pr
  merge_pr "$HEAD_SHA"
  assert_status 1 'the PR below is still open'
  assert_out '#5' 'names the PR it waits on'
  assert_not_called 'stack merge' 'no merge'
}

stack_flag_refuses_a_pr_below_outside_its_stack() {
  stacked_pr
  printf '7\topen\t%s\n' "$HEAD_SHA" >"$FAKE_GH/api.stacks"
  merge_pr --stack "$HEAD_SHA"
  assert_status 1 'the PR below is not in the stack'
  assert_not_called 'stack merge' 'no merge'
}

stack_flag_and_a_pr_below_that_moved_exits_3() {
  stacked_pr
  cp "$FAKE_GH/api.stacks" "$FAKE_GH/api.stacks.1"
  printf '5\topen\t%s\n7\topen\t%s\n' 0123456789abcdef0123456789abcdef01234567 "$HEAD_SHA" >"$FAKE_GH/api.stacks.2"
  merge_pr --stack "$HEAD_SHA"
  assert_status 3 'a push to #5 during the wait'
  assert_out '#5' 'names the PR below that moved'
  assert_not_called 'stack merge' 'no merge'
}

rebased_onto_main_after_the_pr_below_merged_keeps_the_review() {
  stacked_pr
  below_merged_and_rebased
  merge_pr --comment "${HEAD_SHA:0:12}"
  assert_status 0 'the PR diff counted from #5 at review is the one counted from main now'
  assert_out 'code unchanged' 'says why it went on'
  assert_called "Checked at ${HEAD_SHA:0:7} (code unchanged at ${REBASED_SHA:0:7})." 'the comment names both heads'
  assert_called 'stack merge 7 --yes --squash' 'merged'
}

rebased_onto_main_with_a_changed_diff_exits_3() {
  stacked_pr
  below_merged_and_rebased three
  merge_pr "${HEAD_SHA:0:12}"
  assert_status 3 'the rebase changed the PR diff'
  assert_out 'diff changed' 'says the PR diff changed'
  assert_not_called 'stack merge' 'no merge'
}

timeout_while_waiting() {
  ready_pr 'pending\tbuild\n'
  ORCH_MERGE_TIMEOUT=0 merge_pr "$HEAD_SHA"
  assert_status 2 'checks that never finish'
  assert_out 'timed out' 'says so'
  assert_not_called 'pr merge' 'no merge'
}

test_case 'merges a green PR, pinned to its head, then sweeps' happy_path
test_case 'waits while checks are pending' waits_for_pending_checks
test_case 'a failed check stops it, naming the check' failed_check
test_case 'a cancelled check counts as failed' cancelled_check_counts_as_failed
test_case 'a head that is not the reviewed one exits 3 before waiting' head_moved_before_start
test_case 'a head that moves while waiting exits 3' head_moves_while_waiting
test_case 'a gate hit stops it' gate_hit_stops_the_merge
test_case '--comment posts "Checked at <sha7>." before the merge' comment_before_merge
test_case 'the comment is not posted twice' comment_is_not_repeated
test_case 'a draft is refused' draft_is_refused
test_case 'a PR stacked on an open PR is refused' stacked_on_an_open_pr_is_refused
test_case 'a base that is no open PR is fine' base_with_no_open_pr_is_fine
test_case 'no checks at all merges after the grace period' no_checks_at_all_merges_after_the_grace_period
test_case 'checks that register late are waited for' no_checks_yet_waits
test_case '--required is passed to gh pr checks' required_flag_is_passed_on
test_case 'a refused merge exits 1 and does not sweep' merge_refused_with_the_head_unchanged
test_case 'a refused merge on a moved head exits 3' merge_refused_because_the_head_moved
test_case 'a moved head with the same PR diff is merged at the new head' moved_head_with_the_same_patch_is_merged
test_case 'a moved head with a changed PR diff exits 3' moved_head_with_a_changed_patch_exits_3
test_case 'a moved head that cannot be compared exits 3' moved_head_that_cannot_be_compared_exits_3
test_case 'a head that moves while waiting with the same PR diff is followed' head_moves_while_waiting_with_the_same_patch
test_case 'a head that moves while waiting with a changed PR diff exits 3' head_moves_while_waiting_with_a_changed_patch
test_case 'a merge refused at a moved head with the same PR diff starts over at the new head' merge_refused_because_the_head_moved_with_the_same_patch
test_case 'an already merged PR only sweeps' already_merged_only_sweeps
test_case 'a closed PR is refused' closed_is_refused
test_case 'usage errors exit 2' usage_errors
test_case 'a wait that runs out exits 2' timeout_while_waiting
test_case 'a PR in a GitHub stack merges with gh stack merge' pr_in_a_stack_merges_with_gh_stack
test_case 'a PR in a GitHub stack whose head moved right before the merge exits 3' pr_in_a_stack_whose_head_moved_right_before_the_merge
test_case 'a PR gh pr merge refuses as part of a stack merges with gh stack merge' pr_refused_as_part_of_a_stack_merges_with_gh_stack
test_case '--stack merges the open PRs below it in its stack along' stack_flag_merges_the_open_prs_below_along
test_case 'without --stack a PR on an open PR of its stack is refused' stacked_on_an_open_pr_of_its_stack_without_the_flag_is_refused
test_case '--stack refuses a PR below that is not in its stack' stack_flag_refuses_a_pr_below_outside_its_stack
test_case '--stack exits 3 when a PR below moved during the wait' stack_flag_and_a_pr_below_that_moved_exits_3
test_case 'a PR GitHub rebased onto main after the PR below merged keeps its review' rebased_onto_main_after_the_pr_below_merged_keeps_the_review
test_case 'a PR rebased onto main with a changed diff exits 3' rebased_onto_main_with_a_changed_diff_exits_3
finish
