#!/usr/bin/env bash
# agents/tester.md: the tester locks its detached worktree while it runs and unlocks and removes it at the end, so
# orch-sweep keeps it quietly instead of listing it as "ask". Runs the commands as written there.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

SWEEP="$ORCH_BIN/orch-sweep"

tester_fixture() {
  make_repo
  ROOT="$SANDBOX/repo"
  WT="$ROOT/.claude/worktrees/agent-tester"
  git -C "$ROOT" worktree add -q --detach "$WT" origin/feat/x
  : >"$FAKE_GH/list.all"
}

# The recipe of tester.md, "Your worktree": run from inside the tester's worktree.
lock_recipe() {
  run_in "$WT" bash -c 'git worktree lock --reason "orch:tester is running here" "$(git rev-parse --show-toplevel)" 2>/dev/null || true'
}
end_recipe() {
  run_in "$WT" bash -c 'wt="$(git rev-parse --show-toplevel)"; root="$(git worktree list --porcelain | sed -n "1s/^worktree //p")"; git -C "$root" worktree unlock "$wt" 2>/dev/null; git -C "$root" worktree remove --force "$wt"'
}

unlocked_tester_worktree_is_asked_about() {
  tester_fixture
  run_in "$ROOT" "$SWEEP" --dry-run
  assert_out 'ask    worktree' 'without the lock the sweep asks (the problem)'
  assert_out 'detached HEAD' 'about the detached head'
}

locked_tester_worktree_is_kept_quietly() {
  tester_fixture
  lock_recipe
  assert_status 0 'locking'
  run_in "$ROOT" "$SWEEP" --dry-run
  assert_out 'kept   worktree' 'the sweep keeps it'
  assert_out 'locked, an agent may still be running' 'because it is locked'
  assert_no_out 'ask    ' 'and does not ask'
  assert_out '0 to ask about' 'summary'
}

lock_when_the_harness_already_locked_it() {
  tester_fixture
  git -C "$ROOT" worktree lock --reason 'claude agent agent-tester (pid 1)' "$WT"
  lock_recipe
  assert_status 0 'a second lock is tolerated'
  [[ "$(git -C "$ROOT" worktree list --porcelain | grep -c '^locked')" == 1 ]] || fail 'the worktree is locked'
  end_recipe
  assert_status 0 'the end recipe unlocks and removes a harness lock too'
  [[ ! -e "$WT" ]] || fail 'the worktree directory is gone'
}

end_removes_a_dirty_worktree_from_inside() {
  tester_fixture
  lock_recipe
  mkdir -p "$WT/target" && echo build >"$WT/target/out"
  git -C "$WT" -c user.name=t -c user.email=t@example.com merge -q --no-edit origin/main 2>/dev/null
  end_recipe
  assert_status 0 'unlock and remove, with untracked build output, standing inside it'
  [[ ! -e "$WT" ]] || fail 'the worktree directory is gone'
  [[ "$(git -C "$ROOT" worktree list --porcelain | grep -c '^worktree ')" == 1 ]] || fail 'only the root is left'
  run_in "$ROOT" "$SWEEP" --dry-run
  assert_no_out 'ask    ' 'nothing left for the sweep to ask about'
}

test_case 'without a lock the sweep asks about the tester worktree' unlocked_tester_worktree_is_asked_about
test_case 'with the lock the sweep keeps it and does not ask' locked_tester_worktree_is_kept_quietly
test_case 'locking an already locked worktree is harmless, and the end still removes it' lock_when_the_harness_already_locked_it
test_case 'the end unlocks and removes the worktree, build output and all' end_removes_a_dirty_worktree_from_inside
finish
