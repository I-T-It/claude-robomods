#!/usr/bin/env bash
# The "take over an existing PR worktree" fallback of agents/worker.md: the agent stands in the repo root (EnterWorktree
# refused) and works in the PR's worktree by absolute paths and `git -C`. Runs the recipe's commands as written there.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

GATE="$ORCH_BIN/orch-gate"

# The repo root on a detached test checkout (main), and the PR's old, locked agent worktree on feat/x.
takeover_fixture() {
  make_repo
  ROOT="$SANDBOX/repo"
  WT="$ROOT/.claude/worktrees/agent-old"
  git -C "$ROOT" worktree add -q "$WT" feat/x
  git -C "$ROOT" worktree lock --reason 'claude agent agent-old (pid 1)' "$WT"
  answer pr.baseRefName main
  answer pr.body 'A body'
}

finds_the_worktree_by_branch() {
  takeover_fixture
  run_in "$ROOT" bash -c "git worktree list --porcelain | awk -v b='refs/heads/feat/x' '/^worktree /{p=substr(\$0,10)} \$0==\"branch \" b {print p}'"
  assert_status 0 'listing the worktrees'
  [[ "$OUT" == "$WT" ]] || fail "found '$OUT', wanted $WT"
}

works_in_the_worktree_from_the_root() {
  takeover_fixture
  # Another agent (a merger) pushed to the branch meanwhile; the takeover starts by pulling it.
  git clone -q "$SANDBOX/origin.git" "$SANDBOX/other" 2>/dev/null
  git -C "$SANDBOX/other" config user.name other && git -C "$SANDBOX/other" config user.email other@example.com
  git -C "$SANDBOX/other" switch -q feat/x
  git -C "$SANDBOX/other" commit -q --allow-empty -m 'chore: merge main'
  git -C "$SANDBOX/other" push -q origin feat/x
  run_in "$ROOT" git -C "$WT" pull --ff-only origin feat/x
  assert_status 0 'git -C <worktree> pull --ff-only origin <branch>'
  [[ "$(git -C "$WT" log -1 --format=%s)" == 'chore: merge main' ]] || fail 'the worktree has the pushed commit'

  # Edit by absolute path, commit and gate and push with -C / --head, all from the root.
  echo three >>"$WT/file"
  run_in "$ROOT" git -C "$WT" commit -q -am 'feat: third'
  assert_status 0 'git -C <worktree> commit'
  run_in "$ROOT" "$GATE" --base main --head "$(git -C "$WT" rev-parse HEAD)"
  assert_status 0 'the gate, pointed at the worktree head'
  assert_out 'gate clean' 'clean gate'
  assert_out '3 commit(s)' 'checks the worktree commits, not the root HEAD'
  run_in "$ROOT" git -C "$WT" push -q origin HEAD:feat/x
  assert_status 0 'git -C <worktree> push origin HEAD:<branch>'
  [[ "$(git -C "$SANDBOX/origin.git" rev-parse feat/x)" == "$(git -C "$WT" rev-parse HEAD)" ]] || fail 'origin has the new head'
  run_in "$ROOT" "$GATE" --base main --head "origin/feat/x"
  assert_status 0 'the gate after the push'
}

gate_sees_a_trailer_in_the_worktree() {
  takeover_fixture
  echo three >>"$WT/file"
  git -C "$WT" commit -q -am 'feat: third' -m 'Co-Authored-By: Someone <a@b.c>'
  run_in "$ROOT" "$GATE" --base main --head "$(git -C "$WT" rev-parse HEAD)"
  assert_status 1 'the gate, pointed at a worktree head with a trailer'
  assert_out 'trailer in' 'prints the hit'
  # Without --head the gate looks at the root's own HEAD (the test checkout) and misses it: the recipe must pass --head.
  run_in "$ROOT" "$GATE" --base main
  assert_status 0 'the gate without --head reads the root HEAD (why the recipe passes --head)'
}

the_root_is_left_alone() {
  takeover_fixture
  local head_before status_before
  head_before="$(git -C "$ROOT" rev-parse HEAD)"
  echo three >>"$WT/file"
  run_in "$ROOT" git -C "$WT" commit -q -am 'feat: third'
  run_in "$ROOT" git -C "$WT" push -q origin HEAD:feat/x
  status_before="$(git -C "$ROOT" status --porcelain --untracked-files=no)"
  [[ "$(git -C "$ROOT" rev-parse HEAD)" == "$head_before" ]] || fail 'the root HEAD did not move'
  [[ -z "$status_before" ]] || fail "the root has changes: $status_before"
  [[ "$(git -C "$ROOT" symbolic-ref -q HEAD || echo detached)" == detached ]] || fail 'the root is still detached'
}

test_case 'the worktree of a PR branch is found from git worktree list' finds_the_worktree_by_branch
test_case 'pull, edit, commit, gate and push work in the worktree from the root' works_in_the_worktree_from_the_root
test_case 'the gate needs --head to see a worktree commit from the root' gate_sees_a_trailer_in_the_worktree
test_case 'none of it touches the root checkout' the_root_is_left_alone
finish
