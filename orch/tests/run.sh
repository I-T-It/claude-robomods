#!/usr/bin/env bash
# Runs every tests/*.test.sh of the orch mod; exits 1 if any fails. Needs git, bash and a python3 of 3.11 or newer, as
# orch-relock does (gh and the package managers are faked). With an older python3 on PATH, the one uv picks goes first
# on PATH when uv is there; without one it stops at once, exit 2.
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
if ! python3 -I -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null && command -v uv >/dev/null; then
  python="$(uv run --no-project --python '>=3.11' python -I -c \
    'import sys; print(sys.executable if sys.version_info >= (3, 11) else "")' 2>/dev/null)"
  if [[ -n "$python" ]]; then
    base="${ORCH_TEST_TMP:-$HOME/.cache/orch-tests}"
    mkdir -p "$base"
    bin="$(mktemp -d "$base/python.XXXXXX")"
    trap 'rm -rf "$bin"' EXIT
    ln -s "$python" "$bin/python3"
    export PATH="$bin:$PATH"
  fi
fi
python3 -I -c 'import sys
if sys.version_info < (3, 11):
    sys.exit("orch tests: needs python3 3.11 or newer (found %d.%d.%d at %s)" % (*sys.version_info[:3], sys.executable))' ||
  exit 2
status=0
for file in "$dir"/*.test.sh; do
  printf '== %s\n' "$(basename "$file")"
  bash "$file" || status=1
done
exit "$status"
