#!/usr/bin/env bash
# Tests of bin/orch-app against real processes (sleeps) in a real git repo with two agent worktrees.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

APP_BIN="$ORCH_BIN/orch-app"
export CLAUDE_CODE_SESSION_ID=this-session

# The repo root and two agent worktrees, $WT and $OTHER_WT; the records of orch-app stay in the sandbox.
fixture() {
  make_repo
  export XDG_CACHE_HOME="$SANDBOX/cache"
  ROOT="$SANDBOX/repo"
  WT="$ROOT/.claude/worktrees/agent-a1"
  OTHER_WT="$ROOT/.claude/worktrees/agent-a2"
  git -C "$ROOT" worktree add -q --detach "$WT" main
  git -C "$ROOT" worktree add -q --detach "$OTHER_WT" main
  PIDS=()
}

# start_app <dir> [<command...>]: what an agent does there; sets $PID and $LOG.
start_app() {
  local dir="$1"
  shift
  (($#)) || set -- sleep 300
  run_in "$dir" "$APP_BIN" start "$@"
  PID="$(sed -n 's/^started \([0-9]*\), log .*/\1/p' <<<"$OUT")"
  LOG="$(sed -n 's/^started [0-9]*, log //p' <<<"$OUT")"
  [[ -n "$PID" ]] || { fail "orch-app start $* gave no PID"; return; }
  PIDS+=("$PID")
}

# start_other <dir> [<command...>]: something that carries this session's id but did not go through orch-app; sets $PID.
start_other() {
  local dir="$1"
  shift
  (($#)) || set -- sleep 300
  (cd "$dir" && exec setsid "$@") >/dev/null 2>&1 &
  PID=$!
  PIDS+=("$PID")
  until_runs "$PID" "$1"
}

until_runs() { # <pid> <start of its command>
  for _ in {1..100}; do [[ "$(command_of "$1")" == "$2"* ]] && return; sleep 0.05; done
}
command_of() { tr '\0' ' ' 2>/dev/null <"/proc/$1/cmdline"; }

# child_of <pid> <pattern>: the process below it whose command matches; waits for it.
child_of() {
  local pid
  for _ in {1..100}; do
    for pid in $(pgrep -f "$2"); do
      [[ "$pid" != "$1" && " $(ancestors_of "$pid") " == *" $1 "* ]] && { echo "$pid"; return; }
    done
    sleep 0.05
  done
}
ancestors_of() {
  local pid="$1"
  while pid="$(ps -o ppid= -p "$pid" | tr -d ' ')" && [[ -n "$pid" && "$pid" != 0 ]]; do printf '%s ' "$pid"; done
}

stop_all() {
  local pid
  for pid in "${PIDS[@]}"; do kill -- "-$pid" "$pid" 2>/dev/null; done
}

runs() { [[ "$(ps -o stat= -p "$1" 2>/dev/null)" == [!Z]* ]]; }
assert_runs() { runs "$1" || fail "$2: $1 was ended"; }
assert_ended() { ! runs "$1" || fail "$2: $1 still runs"; }
assert_left() { grep -q "^left $1: .*$2" <<<"$OUT" || fail "$3: no 'left $1: … $2'"; }

starts_an_app_detached() {
  fixture
  mkdir "$WT/app"
  start_app "$WT/app" bash -c 'pwd; echo ready; exec sleep 300'
  assert_status 0 'start'
  assert_runs "$PID" 'it runs on after orch-app'
  [[ "$(ps -o sid= -p "$PID" | tr -d ' ')" == "$PID" ]] || fail 'it has no session of its own'
  until_runs "$PID" 'sleep 300'
  [[ "$(<"$LOG")" == "$WT/app"$'\n'ready ]] || fail "the log holds '$(<"$LOG")'"
  run_in "$ROOT" "$APP_BIN" list
  assert_status 0 'list'
  assert_out "$PID"$'\t'"$WT"$'\t''sleep 300' 'the app is listed with its worktree'
  stop_all
}

a_command_that_does_not_start_is_an_error() {
  fixture
  run_in "$WT" "$APP_BIN" start no-such-command
  assert_status 2 'a command that is not there'
  mkdir "$SANDBOX/plain"
  run_in "$SANDBOX/plain" "$APP_BIN" start sleep 300
  assert_status 2 'outside a repository'
  run_in "$WT" "$APP_BIN" start bash -c 'echo port taken; exit 3'
  assert_status 1 'a command that ends at once'
  assert_out 'log ' 'names the log'
  run_in "$ROOT" "$APP_BIN" list
  assert_no_out "$WT" 'neither is listed'
}

ends_the_app_with_all_it_started() {
  fixture
  start_app "$WT" bash -c 'bash -c "sleep 301; :" & setsid sleep 302 & bash -c "sleep 311 &"; wait'; local app="$PID"
  local child other_session orphan
  child="$(child_of "$app" '^sleep 301$')"
  other_session="$(child_of "$app" '^sleep 302$')"
  orphan="$(pgrep -s "$app" -fx 'sleep 311')"
  [[ -n "$child" && -n "$other_session" && -n "$orphan" ]] || fail 'the fixture did not come up'
  start_app "$WT"; local second="$PID"
  start_app "$OTHER_WT"; local other_agent="$PID"
  start_app "$ROOT"; local clicker="$PID"
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  assert_status 0 'everything of the worktree ended'
  assert_ended "$app" 'the app'
  assert_ended "$child" 'a child of a child'
  assert_ended "$other_session" 'a child in a session of its own'
  assert_ended "$orphan" 'a process whose parent is gone'
  assert_ended "$second" 'the second app of the worktree'
  assert_out "ended $app: " 'says what it ended'
  assert_runs "$other_agent" "another agent's app"
  assert_runs "$clicker" 'an app from the test checkout'

  run_in "$ROOT" "$APP_BIN" stop "$clicker"
  assert_status 0 'an app by its PID'
  assert_ended "$clicker" 'the app from the test checkout'
  assert_runs "$other_agent" "still another agent's app"
  run_in "$ROOT" "$APP_BIN" stop "$WT" "$clicker"
  assert_status 0 'nothing runs any more'
  assert_out 'nothing runs' 'says so'
  stop_all
}

a_worktree_that_went_with_its_agent_still_counts() {
  fixture
  start_app "$WT"
  git -C "$ROOT" worktree remove --force "$WT"
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  assert_status 0 'a removed worktree'
  assert_ended "$PID" 'its app'
  stop_all
}

one_bad_argument_ends_nothing() {
  fixture
  mkdir "$WT/app" "$SANDBOX/plain"
  start_app "$WT"; local app="$PID"
  start_app "$ROOT"; local clicker="$PID"
  start_other "$ROOT"; local users="$PID"
  local bad
  for bad in '' . .. / // /home '.claude/worktrees/agent-a1' "$ROOT" "$ROOT/" "$WT/../../.." "$SANDBOX/nonexist/.." \
    "$SANDBOX/nonexist" "$ROOT/.claude/worktrees" "$ROOT/.claude/worktrees/nonexist" "$ROOT/.claude/worktrees/agent-" \
    "$SANDBOX/plain" "$SANDBOX/plain/.claude/worktrees/agent-a9" "$WT/app" "$WT/../agent-a1" "$users" "$$" 0 -1 1 4194304; do
    for order in after before; do
      if [[ "$order" == after ]]; then run_in "$ROOT" "$APP_BIN" stop "$WT" "$clicker" "$bad"; else run_in "$ROOT" "$APP_BIN" stop "$bad" "$WT"; fi
      assert_status 2 "'$bad' $order a good argument"
      [[ "$(wc -l <<<"$OUT")" == 1 && "$OUT" == orch-app:* ]] || fail "'$bad' $order a good argument: it lists something"
      assert_runs "$app" "'$bad' $order a good argument"
      assert_runs "$clicker" "'$bad' $order a good argument"
      assert_runs "$users" "'$bad' $order a good argument"
    done
  done
  stop_all
}

what_was_not_started_through_it_is_only_named() {
  fixture
  mkdir "$WT/app"
  start_other "$WT/app"; local unclear="$PID"
  start_other "$ROOT"; local app_open="$PID"
  start_other "$WT" env -u CLAUDE_CODE_SESSION_ID sleep 300; local users="$PID"
  start_app "$WT"; local app="$PID"
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  assert_status 1 'something was left'
  assert_ended "$app" 'the app of the agent'
  assert_runs "$unclear" 'something in the worktree nobody recorded'
  assert_left "$unclear" 'nothing proves' 'it is named for the handover'
  assert_runs "$app_open" 'the app opened for the user'
  assert_no_out "$app_open" 'the app opened for the user'
  assert_runs "$users" 'what the user runs in the worktree'
  assert_no_out "$users" 'what the user runs in the worktree'
  stop_all
}

what_does_not_end_or_lost_its_app_is_named() {
  fixture
  start_app "$WT" bash -c 'trap "" TERM; echo set; while :; do sleep 0.2; done'; local stubborn="$PID"
  start_app "$WT" bash -c 'sleep 310 & sleep 1'; local ended="$PID"
  local orphan; orphan="$(child_of "$ended" '^sleep 310$')"
  for _ in {1..100}; do runs "$ended" || break; sleep 0.05; done
  run_in "$ROOT" env ORCH_APP_END_SECONDS=1 "$APP_BIN" stop "$WT"
  assert_status 1 'something was left'
  assert_runs "$stubborn" 'an app that ignores SIGTERM'
  assert_left "$stubborn" 'SIGTERM' 'says why'
  assert_runs "$orphan" 'what is left of an app that ended by itself'
  assert_left "$orphan" 'nothing proves' 'says why'
  run_in "$ROOT" "$APP_BIN" stop "$ended"
  assert_status 1 'by the PID of the app that ended'
  assert_left "$orphan" 'nothing proves' 'by the PID of the app that ended'
  kill -9 "$stubborn"
  stop_all
}

another_sessions_app_is_out_of_reach() {
  fixture
  export CLAUDE_CODE_SESSION_ID=another-session
  start_app "$WT"
  export CLAUDE_CODE_SESSION_ID=this-session
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  assert_status 0 'the worktree of an agent of another session'
  assert_runs "$PID" 'by its worktree'
  run_in "$ROOT" "$APP_BIN" stop "$PID"
  assert_status 2 'the PID of another session'
  assert_runs "$PID" 'by its PID'
  stop_all
}

# A display of the sandbox, $DISPLAY_SOCKET: what a program with a window is connected to. `connect` is such a program's code.
start_display() {
  DISPLAY_SOCKET="$SANDBOX/.X11-unix/X77"
  mkdir -p "$SANDBOX/.X11-unix"
  setsid perl -MIO::Socket::UNIX -e 'my $s = IO::Socket::UNIX->new(Local => $ARGV[0], Listen => 9) or die $!; my @all; while (my $c = $s->accept) { push @all, $c }' \
    "$DISPLAY_SOCKET" >/dev/null 2>&1 &
  PIDS+=("$!")
  for _ in {1..100}; do [[ -S "$DISPLAY_SOCKET" ]] && break; sleep 0.05; done
}
CONNECT='$| = 1; my $c = IO::Socket::UNIX->new(Peer => $ARGV[0]) or die $!; print "$ARGV[1] is up\n"; sleep 304'
until_up() { for _ in {1..100}; do grep -q "$1 is up" "$LOG" && return; sleep 0.05; done; fail "$1 did not come up"; }

an_app_with_a_window_that_is_not_its_own_is_left() {
  fixture
  start_display
  # An editor opened from a link in the app, and what runs below it.
  cp "$(command -v perl)" "$SANDBOX/kate"
  start_app "$WT" bash -c '"$1" -MIO::Socket::UNIX -e "$2" "$3" editor & sleep 303; :' _ "$SANDBOX/kate" "$CONNECT" "$DISPLAY_SOCKET"; local app="$PID"
  until_up editor
  local editor; editor="$(child_of "$app" '/kate .*304')"
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  assert_status 1 'something was left'
  assert_runs "$app" 'the app'
  assert_runs "$editor" 'the editor'
  assert_left "$app" "window.*$editor kate" 'names the editor'
  assert_no_out 'ended ' 'nothing was ended'
  kill "$editor"
  for _ in {1..100}; do runs "$editor" || break; sleep 0.05; done
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  assert_status 0 'once the editor is closed'
  assert_ended "$app" 'the app, once the editor is closed'
  stop_all
}

an_app_with_a_window_of_its_own_is_ended() {
  fixture
  start_display
  mkdir "$WT/target"
  cp "$(command -v perl)" "$WT/target/app"
  start_app "$WT" bash -c 'target/app -MIO::Socket::UNIX -e "$1" "$2" built & wait' _ "$CONNECT" "$DISPLAY_SOCKET"; local built="$PID"
  until_up built
  local window; window="$(child_of "$built" 'target/app .*304')"
  start_app "$WT" perl -MIO::Socket::UNIX -e "$CONNECT" "$DISPLAY_SOCKET" recorded; local recorded="$PID"
  until_up recorded
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  assert_status 0 'nothing was left'
  assert_ended "$built" 'the command'
  assert_ended "$window" 'a program built in the worktree'
  assert_ended "$recorded" 'the recorded process itself'
  stop_all
}

a_window_that_would_not_show_counts() {
  fixture
  # A program that loaded a display library, as a web engine's helper does without a connection of its own.
  local library; library="$(ldconfig -p | sed -n 's/.* => \(.*\/libm\.so\.6\)$/\1/p' | head -n1)"
  [[ -n "$library" ]] || return 0
  cp "$library" "$SANDBOX/libX11.so.6"
  local graphical="LD_PRELOAD='$SANDBOX/libX11.so.6' sleep 304 & wait"
  start_app "$WT" bash -c "DISPLAY=:77 $graphical"; local app="$PID"
  child_of "$app" '^sleep 304$' >/dev/null
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  assert_status 0 'connected to nothing'
  assert_ended "$app" 'connected to nothing'

  start_app "$WT" bash -c "DISPLAY=elsewhere:10.0 $graphical"; app="$PID"
  child_of "$app" '^sleep 304$' >/dev/null
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  assert_left "$app" 'window' 'a display over the network'
  assert_runs "$app" 'a display over the network'

  printf '#!/bin/sh\nexit 1\n' >"$SANDBOX/bin/ss"
  chmod +x "$SANDBOX/bin/ss"
  start_app "$OTHER_WT" bash -c "DISPLAY=:77 $graphical"; app="$PID"
  child_of "$app" '^sleep 304$' >/dev/null
  run_in "$ROOT" "$APP_BIN" stop "$OTHER_WT"
  assert_left "$app" 'window' 'no ss to see the connections'
  assert_runs "$app" 'no ss to see the connections'
  stop_all
}

an_app_with_a_terminal_is_left() {
  fixture
  start_app "$WT" bash -c 'script -qfc "sleep 303" /dev/null >/dev/null; :'; local with_shell="$PID"
  local shell; shell="$(child_of "$with_shell" '^sleep 303$')"
  # One that opened a terminal without being started in it.
  start_app "$WT" bash -c 'python3 -c "import pty, time; pty.openpty(); time.sleep(304)"; :'; local with_terminal="$PID"
  local holder; holder="$(child_of "$with_terminal" '^python3 -c')"
  for _ in {1..100}; do ls -l "/proc/$holder/fd" | grep -q /dev/pts/ && break; sleep 0.05; done
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  assert_status 1 'something was left'
  assert_runs "$with_shell" 'the app with a shell in it'
  assert_runs "$shell" 'the shell'
  assert_left "$with_shell" 'terminal' 'says why'
  assert_runs "$with_terminal" 'the app with an open terminal'
  assert_left "$with_terminal" "terminal.*$holder python3" 'names what holds it'
  assert_no_out 'ended ' 'nothing was ended'
  kill "$shell" 2>/dev/null
  stop_all
}

an_app_in_a_scope_of_its_own_is_ended() {
  # An agent caps the memory of what it starts with a systemd scope; without a user systemd there is none to test.
  systemd-run --user --scope -q true 2>/dev/null || return 0
  fixture
  start_app "$WT" bash -c 'systemd-run --user --scope -q sleep 306 | tee log; echo done'; local app="$PID"
  local scoped; scoped="$(child_of "$app" '^/?[^ ]*sleep 306$')"
  [[ -n "$scoped" ]] || fail 'the fixture did not come up'
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  assert_status 0 'nothing was left'
  assert_ended "$app" 'the app'
  assert_ended "$scoped" 'what runs in the scope'
  stop_all
}

# A program whose open files nobody can read, as one with file capabilities is, such as the kwin_wayland of a headless display:
# HIDE makes the process undumpable, so its /proc/<pid>/fd is not for its own user either.
HIDE='import ctypes; ctypes.CDLL(None).prctl(4, 0)'
# read_stat <pid>: sets TERMINAL, the controlling terminal of the process (0 for none).
read_stat() {
  local stat='' fields
  { IFS= read -rd '' stat <"/proc/$1/stat"; } 2>/dev/null
  read -ra fields <<<"${stat##*) }"
  TERMINAL="${fields[4]:-0}"
}
until_hidden() { for _ in {1..100}; do [[ -r "/proc/$1/fd" ]] || return 0; sleep 0.05; done; fail "$1 did not hide its files"; }

a_headless_display_it_started_is_ended_and_none_it_did_not() {
  fixture
  start_app "$WT" python3 -c "$HIDE; import time; time.sleep(305)"; local display="$PID"
  until_hidden "$display"
  start_other "$WT" python3 -c "$HIDE; import time; time.sleep(306)"; local unrecorded="$PID"
  until_hidden "$unrecorded"
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  assert_status 0 'nothing was left'
  assert_ended "$display" 'the display of the agent'
  assert_out "ended $display: " 'says so'
  assert_runs "$unrecorded" 'a display nobody recorded'
  stop_all
}

an_app_that_hides_its_files_is_left_with_a_terminal_open() {
  fixture
  start_app "$WT" python3 -c "$HIDE; import os, pty, time; _, slave = pty.openpty(); os.open(os.ttyname(slave), os.O_RDWR); time.sleep(307)"
  local app="$PID"
  until_hidden "$app"
  for _ in {1..100}; do read_stat "$app" && [[ "$TERMINAL" != 0 ]] && break; sleep 0.05; done
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  assert_status 1 'something was left'
  assert_runs "$app" 'the app with a terminal of its own'
  assert_left "$app" 'terminal' 'says why'
  stop_all
}

never_ends_what_it_runs_in() {
  fixture
  # A session can be started from an app: then the app is above orch-app itself.
  start_app "$WT" bash -c '"$1" stop "$$" >"$2/out" 2>&1; echo "$?" >"$2/status"; exec sleep 307' _ "$APP_BIN" "$SANDBOX"
  for _ in {1..200}; do [[ -s "$SANDBOX/status" ]] && break; sleep 0.05; done
  OUT="$(cat "$SANDBOX/out")" STATUS="$(cat "$SANDBOX/status")"
  assert_status 1 'something was left'
  assert_left "$PID" 'this session' 'says why'
  assert_runs "$PID" 'the app around the session'
  stop_all
}

another_process_with_the_same_pid_is_left() {
  fixture
  start_app "$WT"; local record; record="$(find "$XDG_CACHE_HOME" -type f -name "$PID")"
  [[ -f "$record" ]] || { fail 'no record of the app'; stop_all; return; }
  # As if the app ended and its PID went to a process that started later.
  sed -i '1s/[0-9]*$/12345/' "$record"
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  assert_runs "$PID" 'by its worktree'
  assert_no_out "ended $PID" 'by its worktree'
  run_in "$ROOT" "$APP_BIN" stop "$PID"
  assert_runs "$PID" 'by its PID'
  run_in "$ROOT" "$APP_BIN" list
  assert_no_out "$PID"$'\t' 'nor is it listed'
  stop_all
}

# at_scan_of <pid> <commands>: a BASH_ENV file, $SANDBOX/at-scan, that makes orch-app run the commands as it starts to scan that
# app: after it found the app's record to run, before it read /proc.
at_scan_of() {
  cat >"$SANDBOX/at-scan" <<HOOK
set -T
trap '[[ "\${FUNCNAME[0]:-} \${1:-}" != "scan $1" ]] || { trap - DEBUG; $2; }' DEBUG
HOOK
}
# Two apps with a child each, in $FIRST and $SECOND by the order stop takes them in; $CHILD is the child of the first.
start_two_apps() {
  start_app "$WT" bash -c 'sleep 320 & wait'; FIRST="$PID"
  start_app "$WT" bash -c 'sleep 320 & wait'; SECOND="$PID"
  [[ "$FIRST" < "$SECOND" ]] || { FIRST="$SECOND" SECOND="$FIRST"; }
  CHILD="$(child_of "$FIRST" '^sleep 320$')"
  child_of "$SECOND" '^sleep 320$' >/dev/null
  [[ -n "$CHILD" ]] || fail 'the fixture did not come up'
}

an_app_that_ends_while_it_is_read_does_not_break_off_stop() {
  fixture
  start_two_apps
  at_scan_of "$FIRST" "kill $FIRST; while [[ \$(ps -o stat= -p $FIRST) == [!Z]* ]]; do sleep 0.05; done"
  run_in "$ROOT" env BASH_ENV="$SANDBOX/at-scan" "$APP_BIN" stop "$WT"
  assert_status 0 'nothing was left'
  assert_out "ended $FIRST: " 'the app that ended'
  assert_ended "$CHILD" 'what it left in its session'
  assert_ended "$SECOND" 'the app after it'
  stop_all
}

a_pid_that_went_to_another_process_while_it_is_read_is_left() {
  fixture
  start_two_apps
  # As if the app's process now is a later one than its record tells of.
  at_scan_of "$FIRST" 'set -- "$1" 12345'
  run_in "$ROOT" env BASH_ENV="$SANDBOX/at-scan" "$APP_BIN" stop "$WT"
  assert_status 1 'something was left'
  assert_runs "$FIRST" 'the other process'
  assert_runs "$CHILD" 'what runs below it'
  assert_left "$FIRST" 'nothing proves' 'it is named'
  assert_left "$CHILD" 'nothing proves' 'what runs below it is named'
  assert_ended "$SECOND" 'the app after it'
  stop_all
}

a_command_line_cannot_forge_a_line() {
  fixture
  start_other "$ROOT"; local users="$PID"
  local forged=$'\n'"ended $users: x"$'\n'"left $users: x"$'\n'"$users"$'\t'"$WT"$'\t''x\r\033[2J'
  start_app "$WT" bash -c "sleep 308; : $forged"; local app="$PID"
  start_other "$WT" bash -c "sleep 309; : $forged"; local unclear="$PID"
  run_in "$ROOT" "$APP_BIN" list
  [[ "$(wc -l <<<"$OUT")" == 1 && "$OUT" == "$app"$'\t'* ]] || fail 'list: more than the one line of the app'
  run_in "$ROOT" "$APP_BIN" stop "$WT"
  ! grep -vE "^(ended ($app|[0-9]+)|left $unclear|left [0-9]+): " <<<"$OUT" || fail 'stop: a line that is no entry'
  ! grep -qE "^(ended|left) $users:" <<<"$OUT" || fail 'stop: a forged entry'
  ! grep -q '[[:cntrl:]]' <<<"$OUT" || fail 'stop: control characters'
  assert_ended "$app" 'the app'
  assert_runs "$users" 'the process it names'
  stop_all
}

usage_errors() {
  fixture
  run_in "$ROOT" "$APP_BIN"
  assert_status 2 'no arguments'
  run_in "$ROOT" "$APP_BIN" stop
  assert_status 2 'stop without a target'
  run_in "$ROOT" "$APP_BIN" start
  assert_status 2 'start without a command'
  run_in "$ROOT" "$APP_BIN" end "$WT"
  assert_status 2 'an unknown verb'
  local id
  for id in '' .. a/b; do
    run_in "$ROOT" env CLAUDE_CODE_SESSION_ID="$id" "$APP_BIN" list
    assert_status 2 "session id '$id'"
    assert_out 'CLAUDE_CODE_SESSION_ID' 'says what is missing'
  done
  run_in "$ROOT" "$APP_BIN" --help
  assert_status 0 '--help'
  assert_out 'orch-app stop <worktree|pid>...' 'usage text'
}

test_case 'start runs a command detached, with a record and a log' starts_an_app_detached
test_case 'a command that does not start, or ends at once, is an error' a_command_that_does_not_start_is_an_error
test_case 'stop ends the apps of a worktree or a PID with all they started, and no other agent'"'"'s' ends_the_app_with_all_it_started
test_case 'a worktree that was removed with its agent still counts' a_worktree_that_went_with_its_agent_still_counts
test_case 'one bad argument: exit 2, nothing ended and nothing listed' one_bad_argument_ends_nothing
test_case 'what was not started through orch-app is named, never ended' what_was_not_started_through_it_is_only_named
test_case 'what ignores SIGTERM, or outlived its app, is named' what_does_not_end_or_lost_its_app_is_named
test_case 'the app of another session is out of reach' another_sessions_app_is_out_of_reach
test_case 'an app with a window that is not its own is left whole, until that closes' an_app_with_a_window_that_is_not_its_own_is_left
test_case 'an app with a window of its own is ended' an_app_with_a_window_of_its_own_is_ended
test_case 'a window that would not show counts' a_window_that_would_not_show_counts
test_case 'an app with a terminal in it is left whole' an_app_with_a_terminal_is_left
test_case 'a scope the start command made is part of the app' an_app_in_a_scope_of_its_own_is_ended
test_case 'a headless display it started is ended, one it did not start is not' a_headless_display_it_started_is_ended_and_none_it_did_not
test_case 'an app that hides its files is left with a terminal open' an_app_that_hides_its_files_is_left_with_a_terminal_open
test_case 'the app this session itself runs in is left' never_ends_what_it_runs_in
test_case 'a later process with the PID of an app is left' another_process_with_the_same_pid_is_left
test_case 'an app that ends while stop reads it does not break it off' an_app_that_ends_while_it_is_read_does_not_break_off_stop
test_case 'a PID that went to another process while stop reads it is left, and named' a_pid_that_went_to_another_process_while_it_is_read_is_left
test_case 'a command line cannot forge a line of the output' a_command_line_cannot_forge_a_line
test_case 'usage errors exit 2' usage_errors
finish
