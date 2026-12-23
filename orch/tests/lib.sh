#!/usr/bin/env bash
# Helpers for the shell tests of the orch mod's bin scripts and agent recipes. Source it; run tests/run.sh.
#
# Each test works in its own temp dir (under $ORCH_TEST_TMP, else ~/.cache), never /tmp: on many machines that is a RAM disk.
# A fake `gh` answers from files in $FAKE_GH, so no test touches GitHub:
#   pr view N --json F -q .F   prints $FAKE_GH/pr.F (or pr.F.1, pr.F.2 ... one per call, the last repeating)
#   pr checks N ...            prints $FAKE_GH/checks (or checks.1 ...), exits with $FAKE_GH/checks.exit (default 0)
#   pr list ... --head B       prints $FAKE_GH/list.head; any other pr list prints $FAKE_GH/list.all
#   repo view ...              prints $FAKE_GH/repo.default
#   pr comment / pr merge      are logged; merge runs $FAKE_GH/merge.hook (a bash script) if there is one, exits with
#                              $FAKE_GH/merge.exit and prints $FAKE_GH/merge.err
#   api .../stacks?...         prints $FAKE_GH/api.stacks (or api.stacks.1 ...): what -q makes of the PR's GitHub stack
#   api graphql ...            prints $FAKE_GH/api.graphql
#   stack merge                is logged; exits with $FAKE_GH/stack-merge.exit and prints $FAKE_GH/stack-merge.err
# Every call is appended to $FAKE_GH/calls.log.

set -uo pipefail

ORCH_BIN="$(cd "$(dirname "${BASH_SOURCE[0]}")/../bin" && pwd -P)"
TESTS_RUN=0 TESTS_FAILED=0

new_sandbox() {
  local base="${ORCH_TEST_TMP:-$HOME/.cache/orch-tests}"
  mkdir -p "$base"
  SANDBOX="$(mktemp -d "$base/t.XXXXXX")"
  FAKE_GH="$SANDBOX/gh-state"
  mkdir -p "$FAKE_GH" "$SANDBOX/bin"
  : >"$FAKE_GH/calls.log"
  cat >"$SANDBOX/bin/gh" <<'GH'
#!/usr/bin/env bash
d="$FAKE_GH"
echo "$*" >>"$d/calls.log"
# answer <name>: the next of <name>.1, <name>.2 ... (the last repeats), else <name>
answer() {
  local n=0 last=""
  while [[ -f "$d/$1.$((n + 1))" ]]; do n=$((n + 1)); done
  if ((n == 0)); then [[ -f "$d/$1" ]] && cat "$d/$1"; return 0; fi
  local c=0
  [[ -f "$d/$1.count" ]] && c=$(<"$d/$1.count")
  c=$((c + 1))
  echo "$c" >"$d/$1.count"
  ((c > n)) && c=$n
  cat "$d/$1.$c"
}
field=""
for ((i = 1; i <= $#; i++)); do
  if [[ "${!i}" == --json ]]; then j=$((i + 1)); field="${!j}"; fi
done
case "$1 $2" in
  "pr view")
    if [[ "$field" == comments ]]; then answer pr.comments; exit 0; fi
    if [[ ! -f "$d/pr.$field" && ! -f "$d/pr.$field.1" ]]; then echo "fake gh: no answer for pr view --json $field" >&2; exit 1; fi
    answer "pr.$field" ;;
  "pr checks")
    answer checks
    [[ -f "$d/checks.exit" ]] && exit "$(<"$d/checks.exit")"
    exit 0 ;;
  "pr list")
    if [[ " $* " == *" --head "* ]]; then answer list.head; else answer list.all; fi ;;
  "repo view") answer repo.default ;;
  "pr comment") ;;
  "pr merge")
    [[ -f "$d/merge.hook" ]] && bash "$d/merge.hook"
    [[ -f "$d/merge.err" ]] && cat "$d/merge.err" >&2
    [[ -f "$d/merge.exit" ]] && exit "$(<"$d/merge.exit")"
    exit 0 ;;
  "api "*stacks*) answer api.stacks ;;
  "api graphql") answer api.graphql ;;
  "stack merge")
    [[ -f "$d/stack-merge.err" ]] && cat "$d/stack-merge.err" >&2
    [[ -f "$d/stack-merge.exit" ]] && exit "$(<"$d/stack-merge.exit")"
    exit 0 ;;
  *) echo "fake gh: unexpected call: $*" >&2; exit 1 ;;
esac
GH
  chmod +x "$SANDBOX/bin/gh"
  export FAKE_GH SANDBOX
  export PATH="$SANDBOX/bin:$PATH"
}

# answer <name> <text>: what the fake gh prints for <name> (see the header).
answer() { printf '%s\n' "$2" >"$FAKE_GH/$1"; }

git_quiet() { git "$@" >/dev/null 2>&1; }

# make_repo: $SANDBOX/origin.git and $SANDBOX/repo (a clone on main); a feature branch feat/x one commit ahead, pushed.
# Sets MAIN_SHA and HEAD_SHA.
make_repo() {
  git init -q --bare -b main "$SANDBOX/origin.git"
  git clone -q "$SANDBOX/origin.git" "$SANDBOX/repo" 2>/dev/null
  (
    cd "$SANDBOX/repo" || exit 1
    git config user.name tester && git config user.email tester@example.com
    echo one >file && git add file && git commit -q -m 'chore: first'
    git push -q origin main
    git switch -q -c feat/x
    echo two >>file && git commit -q -am 'feat: second'
    git push -q origin feat/x
    git switch -q --detach main
  )
  MAIN_SHA="$(git -C "$SANDBOX/repo" rev-parse main)"
  HEAD_SHA="$(git -C "$SANDBOX/repo" rev-parse feat/x)"
}

# make_repo's feat/x, then main moves on in a file the PR does not touch. Sets MAIN2_SHA.
main_moves_on() {
  (
    cd "$SANDBOX/repo" || exit 1
    git switch -q main
    echo other >other && git add other && git commit -q -m 'chore: other'
    git push -q origin main
  )
  MAIN2_SHA="$(git -C "$SANDBOX/repo" rev-parse main)"
}

# merge_main <message> [<file> <line>]: merges main into feat/x, optionally appending a line to a file in the merge commit,
# pushes it and sets MERGE_SHA.
merge_main() {
  (
    cd "$SANDBOX/repo" || exit 1
    git switch -q feat/x
    git merge -q --no-ff --no-commit main >/dev/null 2>&1
    [[ -n "${2:-}" ]] && echo "$3" >>"$2" && git add "$2"
    git commit -q -m "$1"
    git push -q origin feat/x
    git switch -q --detach main
  )
  MERGE_SHA="$(git -C "$SANDBOX/repo" rev-parse feat/x)"
}

# run_in <dir> <cmd...>: runs a command, keeps its output in $OUT and its exit status in $STATUS.
run_in() {
  local dir="$1"
  shift
  OUT="$(cd "$dir" && "$@" 2>&1)"
  STATUS=$?
}

pass() { :; }
fail() {
  TESTS_FAILED=$((TESTS_FAILED + 1))
  printf '  FAIL: %s\n' "$*"
  [[ -n "${OUT:-}" ]] && printf '  output was:\n%s\n' "$(sed 's/^/    /' <<<"$OUT")"
  return 0
}

assert_status() { # <want> <what>
  [[ "$STATUS" == "$1" ]] || fail "$2: exit status $STATUS, wanted $1"
}
assert_out() { # <fixed text> <what>
  grep -qF -- "$1" <<<"$OUT" || fail "$2: output lacks '$1'"
}
assert_no_out() {
  ! grep -qF -- "$1" <<<"$OUT" || fail "$2: output has '$1'"
}
assert_called() { # <fixed text> <what>
  grep -qF -- "$1" "$FAKE_GH/calls.log" || fail "$2: gh was not called with '$1'"
}
assert_not_called() {
  ! grep -qF -- "$1" "$FAKE_GH/calls.log" || fail "$2: gh was called with '$1'"
}

# test <name> <function>: runs the function in a fresh sandbox and counts it.
test_case() {
  local name="$1" fn="$2" before=$TESTS_FAILED
  TESTS_RUN=$((TESTS_RUN + 1))
  OUT=""
  new_sandbox
  "$fn"
  if ((TESTS_FAILED == before)); then
    printf 'ok    %s\n' "$name"
    rm -rf "$SANDBOX"
  else
    printf 'FAILED %s (kept %s)\n' "$name" "$SANDBOX"
  fi
}

finish() {
  printf '%d test(s), %d failure(s)\n' "$TESTS_RUN" "$TESTS_FAILED"
  ((TESTS_FAILED == 0))
}
