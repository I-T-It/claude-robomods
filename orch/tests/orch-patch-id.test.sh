#!/usr/bin/env bash
# Tests of bin/orch-patch-id against a real git repo.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

PATCH_ID="$ORCH_BIN/orch-patch-id"

prints_the_patch_id() {
  make_repo
  run_in "$SANDBOX/repo" "$PATCH_ID" origin/main "$HEAD_SHA"
  assert_status 0 'a PR with a diff'
  [[ "$OUT" =~ ^[0-9a-f]{40}$ ]] || fail "prints one 40 hex patch-id, not '$OUT'"
}

a_clean_merge_of_main_keeps_the_patch_id() {
  make_repo
  run_in "$SANDBOX/repo" "$PATCH_ID" origin/main "$HEAD_SHA"
  local before="$OUT"
  main_moves_on
  merge_main 'merge: main'
  git -C "$SANDBOX/repo" fetch -q origin
  run_in "$SANDBOX/repo" "$PATCH_ID" origin/main "$MERGE_SHA"
  assert_status 0 'the head after the merge'
  [[ "$OUT" == "$before" ]] || fail "the patch-id changed from $before to $OUT after a clean merge of main"
}

a_merge_that_changes_the_pr_diff_changes_the_patch_id() {
  make_repo
  run_in "$SANDBOX/repo" "$PATCH_ID" origin/main "$HEAD_SHA"
  local before="$OUT"
  main_moves_on
  merge_main 'merge: main, and a changed line' file three
  git -C "$SANDBOX/repo" fetch -q origin
  run_in "$SANDBOX/repo" "$PATCH_ID" origin/main "$MERGE_SHA"
  assert_status 0 'the head after the merge'
  [[ "$OUT" != "$before" ]] || fail 'the patch-id is the same though the merge changed the PR diff'
}

a_new_commit_changes_the_patch_id() {
  make_repo
  run_in "$SANDBOX/repo" "$PATCH_ID" origin/main "$HEAD_SHA"
  local before="$OUT"
  git -C "$SANDBOX/repo" switch -q feat/x
  echo three >>"$SANDBOX/repo/file"
  git -C "$SANDBOX/repo" commit -q -am 'feat: third'
  local third
  third="$(git -C "$SANDBOX/repo" rev-parse HEAD)"
  git -C "$SANDBOX/repo" switch -q --detach main
  run_in "$SANDBOX/repo" "$PATCH_ID" origin/main "$third"
  [[ "$OUT" != "$before" ]] || fail 'the patch-id is the same though the PR got a new change'
}

cannot_say_exits_1_with_nothing_on_stdout() {
  make_repo
  run_in "$SANDBOX/repo" "$PATCH_ID" origin/main deadbeefdeadbeefdeadbeefdeadbeefdeadbeef
  assert_status 1 'a commit this checkout does not have'
  [[ "$(cd "$SANDBOX/repo" && "$PATCH_ID" origin/main deadbeefdeadbeefdeadbeefdeadbeefdeadbeef 2>/dev/null)" == "" ]] || fail 'prints nothing on stdout'
  run_in "$SANDBOX/repo" "$PATCH_ID" origin/nope "$HEAD_SHA"
  assert_status 1 'a base that does not exist'
  run_in "$SANDBOX/repo" "$PATCH_ID" origin/main origin/main
  assert_status 1 'a PR with no diff has no patch-id'
}

usage_errors() {
  make_repo
  run_in "$SANDBOX/repo" "$PATCH_ID"
  assert_status 2 'no arguments'
  run_in "$SANDBOX/repo" "$PATCH_ID" origin/main
  assert_status 2 'one argument'
  run_in "$SANDBOX/repo" "$PATCH_ID" --help
  assert_status 0 '--help'
  assert_out 'orch-patch-id <base> <rev>' 'usage text'
}

test_case 'prints the stable patch-id of the PR diff' prints_the_patch_id
test_case 'a clean merge of main into the PR keeps the patch-id' a_clean_merge_of_main_keeps_the_patch_id
test_case 'a merge that changes the PR diff changes the patch-id' a_merge_that_changes_the_pr_diff_changes_the_patch_id
test_case 'a new commit changes the patch-id' a_new_commit_changes_the_patch_id
test_case 'what it cannot work out exits 1 with nothing on stdout' cannot_say_exits_1_with_nothing_on_stdout
test_case 'usage errors exit 2' usage_errors
finish
