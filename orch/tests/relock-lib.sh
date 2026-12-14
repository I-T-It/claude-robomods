#!/usr/bin/env bash
# Helpers for the orch-relock tests (tests/orch-relock*.test.sh). Source it instead of lib.sh: it sources lib.sh.
#
# Every adapter test follows one pattern:
#   relock_fixture <dir> [<subdir>]    a sandbox repo $REPO with three branches made from fixture folders: base
#                                      (<dir>/base), ours (<dir>/ours, from base) and target (<dir>/target, from base).
#                                      ours is checked out. Each branch's tracked files are exactly its folder's files;
#                                      with <subdir> they sit in that folder of the repo (a lock in a monorepo).
#                                      $LOCKDIR is the folder that holds them.
#   relock_merge                       `git merge --no-commit target` (MERGE_HEAD is set; the lock may conflict), then
#                                      copies <dir>/merged/* over $LOCKDIR: the manifests as merger resolves them by hand.
#   fake_manager <cmd> <after> <dest>  a fake package manager on PATH (see below).
#   run_relock_merge <lock> [args]     orch-relock <lock> --take MERGE_HEAD --reapply <merge-base> HEAD [args], in
#                                      $LOCKDIR; $OUT and $STATUS as run_in sets them.
#   assert_calls, assert_staged, assert_same_file, plus lib.sh's assert_status and assert_out.
#
# fake_manager <cmd> [<after-file> <dest>]: puts a fake <cmd> first on PATH. Each call of it:
#   1. appends "<cmd> <args...>" as one line to $MANAGER_LOG;
#   2. copies <dest> as it finds it to $FAKE_MGR/<cmd>.seen.<n> (n counts that command's calls from 1);
#   3. runs $FAKE_MGR/<cmd>.hook with bash, when it exists, in the caller's folder (to edit or delete files there);
#   4. prints $FAKE_MGR/<cmd>.err on stderr, when it exists;
#   5. exits with $FAKE_MGR/<cmd>.exit when it exists and is not 0; otherwise copies <after-file> to <dest> (relative
#      to the caller's folder) and exits 0.
# Without <after-file> and <dest> it writes nothing. Calling fake_manager again for the same <cmd> replaces both.
#
# Other helpers:
#   relock_with_adapter <name>         $RELOCK becomes a sandbox copy of orch-relock whose relock.d also holds
#                                      <name>.py, read from stdin: for tests of the core with a made-up ecosystem.
#   relock_compare <scheme> <a> <b>    prints <, = or > as _core.compare orders the two versions, ? when it can't.
#   assert_order <scheme> <a> <op> <b> fails unless relock_compare prints <op>.
#   json_edit <file> <python>          runs the Python statements with the parsed file as `d`, then writes it back:
#                                      variants of a fixture lock without a fixture file per variant.
#
# $RELOCK, $FAKE_MGR and $MANAGER_LOG are reset for every test case.

source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

FIXTURES="$(cd "$(dirname "${BASH_SOURCE[0]}")/fixtures/relock" 2>/dev/null && pwd -P)"

# new_sandbox from lib.sh, plus a fresh $RELOCK and fake-manager state for each test case. PATH holds this case's fakes
# only: a kept sandbox of a failed case must not lend its fakes to the next one.
RELOCK_BASE_PATH="$PATH"
eval "_lib_new_sandbox() $(declare -f new_sandbox | tail -n +2)"
new_sandbox() {
  _lib_new_sandbox
  export PATH="$SANDBOX/bin:$RELOCK_BASE_PATH"
  RELOCK="$ORCH_BIN/orch-relock"
  FAKE_MGR="$SANDBOX/manager"
  MANAGER_LOG="$FAKE_MGR/calls.log"
  mkdir -p "$FAKE_MGR"
  : >"$MANAGER_LOG"
  export FAKE_MGR MANAGER_LOG
}

relock_fixture() {
  FIXTURE="$1" FIXTURE_SUB="${2:-}"
  REPO="$SANDBOX/repo"
  LOCKDIR="$REPO${FIXTURE_SUB:+/$FIXTURE_SUB}"
  git init -q -b main "$REPO"
  git -C "$REPO" config user.name tester
  git -C "$REPO" config user.email tester@example.com
  _relock_side base
  git -C "$REPO" branch -q base
  git -C "$REPO" switch -q -c target base
  _relock_side target
  git -C "$REPO" switch -q -c ours base
  _relock_side ours
}

# _relock_side <side>: makes the tracked files equal $FIXTURE/<side> and commits them as "<side>".
_relock_side() {
  git -C "$REPO" rm -rqf --ignore-unmatch . >/dev/null
  mkdir -p "$LOCKDIR"
  cp -R "$FIXTURE/$1/." "$LOCKDIR/"
  git -C "$REPO" add -A
  git -C "$REPO" commit -q --allow-empty -m "$1"
}

relock_merge() {
  git -C "$REPO" merge -q --no-ff --no-commit target >/dev/null 2>&1
  if [[ -d "$FIXTURE/merged" ]]; then cp -R "$FIXTURE/merged/." "$LOCKDIR/"; fi
  return 0
}

run_relock_merge() {
  local lock="$1"
  shift
  run_in "$LOCKDIR" "$RELOCK" "$lock" --take MERGE_HEAD --reapply "$(git -C "$REPO" merge-base HEAD MERGE_HEAD)" HEAD "$@"
}

fake_manager() {
  local cmd="$1"
  rm -f "$FAKE_MGR/$cmd.after" "$FAKE_MGR/$cmd.dest"
  if (($# >= 3)); then
    cp "$2" "$FAKE_MGR/$cmd.after"
    printf '%s\n' "$3" >"$FAKE_MGR/$cmd.dest"
  fi
  cat >"$SANDBOX/bin/$cmd" <<'FAKE'
#!/usr/bin/env bash
cmd="$(basename "$0")" d="$FAKE_MGR"
echo "$cmd $*" >>"$d/calls.log"
n=1
[[ -f "$d/$cmd.count" ]] && n=$(($(<"$d/$cmd.count") + 1))
echo "$n" >"$d/$cmd.count"
dest=""
[[ -f "$d/$cmd.dest" ]] && dest="$(<"$d/$cmd.dest")"
[[ -n "$dest" && -f "$dest" ]] && cp "$dest" "$d/$cmd.seen.$n"
[[ -f "$d/$cmd.hook" ]] && bash "$d/$cmd.hook"
[[ -f "$d/$cmd.err" ]] && cat "$d/$cmd.err" >&2
code=0
[[ -f "$d/$cmd.exit" ]] && code="$(<"$d/$cmd.exit")"
((code != 0)) && exit "$code"
[[ -n "$dest" ]] && cp "$d/$cmd.after" "$dest"
exit 0
FAKE
  chmod +x "$SANDBOX/bin/$cmd"
}

relock_with_adapter() {
  local bin="$SANDBOX/relock-bin"
  if [[ ! -d "$bin" ]]; then
    mkdir -p "$bin"
    cp "$ORCH_BIN/orch-relock" "$bin/"
    cp -R "$ORCH_BIN/relock.d" "$bin/"
  fi
  cat >"$bin/relock.d/$1.py"
  RELOCK="$bin/orch-relock"
}

relock_compare() {
  python3 -I -c '
import sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import _core
order = _core.compare(sys.argv[2], sys.argv[3], sys.argv[4])
print("?" if order is None else "<=>"[order + 1])
' "$ORCH_BIN/relock.d" "$@" 2>&1
}

json_edit() {
  python3 -I -c '
import json, sys
path, code = sys.argv[1], sys.argv[2]
with open(path) as f:
    d = json.load(f)
exec(code, {"d": d})
with open(path, "w") as f:
    json.dump(d, f, indent=4)
    f.write("\n")
' "$1" "$2"
}

assert_calls() { # <expected lines> <what>
  local got
  got="$(cat "$MANAGER_LOG")"
  [[ "$got" == "$1" ]] || fail "$2: the manager calls were"$'\n'"$got"$'\n'"  wanted"$'\n'"$1"
}

assert_staged() { # <path in $LOCKDIR> <expected file> <what>
  local rel="${FIXTURE_SUB:+$FIXTURE_SUB/}$1"
  [[ -z "$(git -C "$REPO" ls-files -u -- "$rel")" ]] || fail "$3: $rel is still unmerged in the index"
  cmp -s <(git -C "$REPO" show ":$rel" 2>/dev/null) "$2" || fail "$3: the staged $rel is not $2"
}

assert_same_file() { # <file> <expected file> <what>
  cmp -s "$1" "$2" || fail "$3: $1 is not $2"
}

assert_order() { # <scheme> <a> <op> <b>
  local got
  got="$(relock_compare "$1" "$2" "$4")"
  [[ "$got" == "$3" ]] || fail "$1: got '$2 $got $4', wanted '$2 $3 $4'"
}
