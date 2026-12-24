#!/usr/bin/env bash
# Tests of bin/orch-gate against a real git repo.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

GATE="$ORCH_BIN/orch-gate"
OWN='Signed-off-by: tester <tester@example.com>'

requires_sign_off() {
  mkdir -p "$SANDBOX/repo/.claude"
  printf '# Rules\n\nCommits are signed off: yes\n' >"$SANDBOX/repo/.claude/orch-project.md"
}

# commit_with <body>: one more commit on feat/x, pushed.
commit_with() {
  git_quiet -C "$SANDBOX/repo" switch feat/x
  git_quiet -C "$SANDBOX/repo" commit --allow-empty -m "feat: third

$1"
  git_quiet -C "$SANDBOX/repo" push origin feat/x
}

gate() { run_in "${1:-$SANDBOX/repo}" "$GATE" --base main --head origin/feat/x; }

one_line_commits_are_clean() {
  make_repo
  gate
  assert_status 0 'one-line commits'
  assert_out 'gate clean' 'one-line commits'
}

a_sign_off_is_a_hit_without_the_line() {
  make_repo
  commit_with "$OWN"
  gate
  assert_status 1 'a sign-off in a repo that does not ask for it'
  assert_out 'No push' 'a sign-off in a repo that does not ask for it'
}

the_own_sign_off_is_clean_where_required() {
  make_repo
  requires_sign_off
  commit_with "$OWN"
  gate
  assert_status 0 'the sign-off of the author'
  assert_out 'gate clean' 'the sign-off of the author'
}

a_worktree_uses_the_line_of_the_main_checkout() {
  make_repo
  requires_sign_off
  commit_with "$OWN"
  git_quiet -C "$SANDBOX/repo" worktree add --detach "$SANDBOX/tree" main
  gate "$SANDBOX/tree"
  assert_status 0 'from a worktree'
}

everything_else_is_still_a_hit() {
  local body
  for body in 'Signed-off-by: Somebody Else <else@example.com>' "$OWN

Co-Authored-By: X <x@example.com>" "Some explanation.

$OWN" "$OWN and more"; do
    new_sandbox
    make_repo
    requires_sign_off
    commit_with "$body"
    gate
    assert_status 1 "body: $body"
  done
}

test_case 'one-line commits are clean' one_line_commits_are_clean
test_case 'a sign-off is a hit in a repo that does not require it' a_sign_off_is_a_hit_without_the_line
test_case 'the own sign-off is clean in a repo that requires it' the_own_sign_off_is_clean_where_required
test_case 'a worktree goes by the main checkout' a_worktree_uses_the_line_of_the_main_checkout
test_case 'another trailer, a body and a sign-off of somebody else are still hits' everything_else_is_still_a_hit
finish
