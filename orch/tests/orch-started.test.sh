#!/usr/bin/env bash
# Tests of bin/orch-started against real processes (sleeps) in a real git repo with two agent worktrees.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

STARTED_BIN="$ORCH_BIN/orch-started"
export CLAUDE_CODE_SESSION_ID=this-session

# The repo root and two agent worktrees, $WT and $OTHER_WT.
fixture() {
  make_repo
  ROOT="$SANDBOX/repo"
  WT="$ROOT/.claude/worktrees/agent-a1"
  OTHER_WT="$ROOT/.claude/worktrees/agent-a2"
  git -C "$ROOT" worktree add -q --detach "$WT" main
  git -C "$ROOT" worktree add -q --detach "$OTHER_WT" main
  PIDS=()
}

# start <dir> <session id, or empty for none> [<command...>]: starts a process of its own group there and sets $PID.
start() {
  local dir="$1" session="$2"
  shift 2
  (($#)) || set -- sleep 300
  local set=(-u CLAUDE_CODE_SESSION_ID)
  [[ -z "$session" ]] || set=("CLAUDE_CODE_SESSION_ID=$session")
  (cd "$dir" && exec env "${set[@]}" setsid "$@") >/dev/null 2>&1 &
  PID=$!
  PIDS+=("$PID")
  # Until the command itself runs, its environment is still the shell's.
  for _ in {1..50}; do
    [[ "$(tr '\0' ' ' <"/proc/$PID/cmdline" 2>/dev/null)" == "$1"* ]] && break
    sleep 0.05
  done
}

stop_all() {
  local pid
  for pid in "${PIDS[@]}"; do kill -- "-$pid" "$pid" 2>/dev/null; done
}

assert_listed() { grep -q "^$1"$'\t' <<<"$OUT" || fail "$2: $1 is not listed"; }
assert_not_listed() { ! grep -q "^$1"$'\t' <<<"$OUT" || fail "$2: $1 is listed"; }

lists_what_the_agent_started_in_its_worktree() {
  fixture
  mkdir "$WT/app"
  start "$WT" this-session; local top="$PID"
  start "$WT/app" this-session; local sub="$PID"
  run_in "$ROOT" "$STARTED_BIN" "$WT"
  assert_status 0 'a worktree with two processes'
  assert_listed "$top" 'started in the worktree'
  assert_listed "$sub" 'started in a folder of it'
  assert_out 'sleep 300' 'the command is on the line'
  kill -0 "$top" 2>/dev/null || fail 'it was stopped: the script only lists'
  stop_all
}

leaves_out_what_the_agent_did_not_start() {
  fixture
  start "$WT" ''; local users="$PID"
  start "$WT" another-session; local other_session="$PID"
  start "$OTHER_WT" this-session; local other_agent="$PID"
  start "$ROOT" this-session; local app="$PID"
  run_in "$ROOT" "$STARTED_BIN" "$WT"
  assert_status 0 'nothing of the agent runs'
  assert_not_listed "$users" 'the user started it in the worktree'
  assert_not_listed "$other_session" 'another session started it in the worktree'
  assert_not_listed "$other_agent" 'another agent of this session started it'
  assert_not_listed "$app" 'it runs from the main checkout'
  assert_out 'nothing runs' 'says so'
  stop_all
}

a_worktree_whose_name_starts_the_same_is_another_one() {
  fixture
  git -C "$ROOT" worktree add -q --detach "$WT-b" main
  start "$WT-b" this-session
  run_in "$ROOT" "$STARTED_BIN" "$WT"
  assert_not_listed "$PID" 'it runs in agent-a1-b, not agent-a1'
  stop_all
}

a_worktree_that_went_with_its_agent_still_counts() {
  fixture
  mkdir "$WT/app"
  start "$WT" this-session; local top="$PID"
  start "$WT/app" this-session; local sub="$PID"
  start "$WT" ''; local users="$PID"
  git -C "$ROOT" worktree remove --force "$WT"
  run_in "$ROOT" "$STARTED_BIN" "$WT"
  assert_status 0 'a removed worktree'
  assert_listed "$top" 'started in the worktree'
  assert_listed "$sub" 'started in a folder of it'
  assert_not_listed "$users" 'the user started it there'
  stop_all
}

a_pid_lists_its_process_group() {
  fixture
  start "$ROOT" this-session bash -c 'sleep 301 & sleep 302'; local group="$PID"
  local child=''
  for _ in {1..50}; do child="$(pgrep -g "$group" -f '^sleep 301$')" && break; sleep 0.05; done
  start "$ROOT" this-session; local app="$PID"
  run_in "$ROOT" "$STARTED_BIN" "$group"
  assert_status 0 'a PID'
  assert_listed "$group" 'the PID itself'
  assert_listed "$child" 'a child in its group'
  assert_not_listed "$app" 'another process of this session'

  # The leader is gone, its group still runs.
  kill "$group"
  for _ in {1..50}; do kill -0 "$group" 2>/dev/null || break; sleep 0.05; done
  run_in "$ROOT" "$STARTED_BIN" "$group"
  assert_listed "$child" 'what is left of the group'
  stop_all
}

a_pid_of_someone_else_is_not_listed() {
  fixture
  start "$ROOT" ''; local users="$PID"
  start "$ROOT" another-session; local other_session="$PID"
  run_in "$ROOT" "$STARTED_BIN" "$users" "$other_session" 4194304
  assert_status 0 'PIDs that are not ours, and one that does not exist'
  assert_not_listed "$users" 'a reused PID that is the user'"'"'s'
  assert_not_listed "$other_session" 'a PID of another session'
  stop_all
}

refuses_the_main_checkout_and_other_folders() {
  fixture
  start "$ROOT" this-session
  run_in "$ROOT" "$STARTED_BIN" "$ROOT"
  assert_status 2 'the main checkout'
  assert_out 'main checkout' 'says why'
  assert_not_listed "$PID" 'nothing is listed'
  run_in "$ROOT" "$STARTED_BIN" "$WT" "$SANDBOX"
  assert_status 2 'a folder in no repository'
  stop_all
}

usage_errors() {
  fixture
  run_in "$ROOT" "$STARTED_BIN"
  assert_status 2 'no arguments'
  run_in "$ROOT" env -u CLAUDE_CODE_SESSION_ID "$STARTED_BIN" "$WT"
  assert_status 2 'no session id'
  assert_out 'CLAUDE_CODE_SESSION_ID' 'says what is missing'
  run_in "$ROOT" "$STARTED_BIN" --help
  assert_status 0 '--help'
  assert_out 'orch-started <worktree|pid>...' 'usage text'
}

test_case 'lists what this session started in the worktree, and stops nothing' lists_what_the_agent_started_in_its_worktree
test_case 'leaves out the user, another session, another agent and the main checkout' leaves_out_what_the_agent_did_not_start
test_case 'a worktree whose name starts the same is another one' a_worktree_whose_name_starts_the_same_is_another_one
test_case 'a worktree that was removed with its agent still counts' a_worktree_that_went_with_its_agent_still_counts
test_case 'a PID stands for its process group, also once the leader is gone' a_pid_lists_its_process_group
test_case 'a PID that is not of this session is not listed' a_pid_of_someone_else_is_not_listed
test_case 'the main checkout and a folder that is no worktree are refused' refuses_the_main_checkout_and_other_folders
test_case 'usage errors exit 2' usage_errors
finish
