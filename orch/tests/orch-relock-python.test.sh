#!/usr/bin/env bash
# Tests of the Python adapters of bin/orch-relock: uv, poetry, pip-tools, and plain requirements.txt (manifest-only).
# ORCH_LIVE=1 adds smoke tests that run the real uv, poetry and pip-compile (network); a tool that is missing or does not
# run prints "skipped: <tool> not installed".
source "$(dirname "${BASH_SOURCE[0]}")/relock-lib.sh"

# ---------------------------------------------------------------------------------------------------------------------
# Fixtures (fixtures/relock/{uv,poetry,piptools}) were made with the real tools (uv 0.7.13, poetry 2.5.2, pip-compile
# 7.7.0). The same story in each: the base locks packaging 23.2, click 8.1.7 and pytest 7.4.4 (iniconfig 2.0.0, pluggy
# 1.3.0). Our side adds rich (markdown-it-py, mdurl, pygments), removes click, and bumps packaging and pytest in the lock
# only (the manifest keeps its ranges). The target adds tqdm and bumps iniconfig, lock only. merged/ holds the manifest as
# merger resolves it by hand; after/ is the lock the manager writes when it runs on the target's lock and merged/.
# uv and poetry: pytest 9.2.0 needs pluggy 1.7.0, so pluggy is ours too: 8 packages re-applied (click removed, not passed to
# the manager). pip-compile keeps pluggy 1.3.0 on both sides, so pytest stays at 8.0.2: 7 re-applied, and nothing else
# moves.

# adapter_dump <adapter> <file>: what the adapter's parse() reads from a file, one line per package:
# "<name> <versions> direct=<True|False|None> deps=<a,b|None>". $OUT and $STATUS as run_in sets them.
adapter_dump() {
  OUT="$(python3 -I -c '
import sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import _core
adapter = next(a for a in _core.load_adapters() if a.name == sys.argv[2])
with open(sys.argv[3]) as f:
    entries = adapter.module.parse(f.read())
for name in sorted(entries):
    entry = entries[name]
    deps = "None" if entry.deps is None else ",".join(sorted(entry.deps))
    print(name, ",".join(sorted(entry.versions)), f"direct={entry.direct}", f"deps={deps}")
' "$ORCH_BIN/relock.d" "$1" "$2" 2>&1)"
  STATUS=$?
}

assert_line() { # <whole line> <what>
  grep -qxF -- "$1" <<<"$OUT" || fail "$2: no line '$1'"
}

python_adapters_are_listed() {
  run_in "$SANDBOX" "$RELOCK" --list
  assert_status 0 '--list'
  assert_out 'locks: uv.lock  manifests: pyproject.toml' 'uv'
  assert_out 'locks: poetry.lock  manifests: pyproject.toml' 'poetry'
  assert_out 'locks: *requirements*.txt requirements/*.txt  manifests: *.in pyproject.toml' 'pip-tools'
  assert_out 'locks: - (manifest-only)  manifests: *requirements*.txt requirements/*.txt' 'plain requirements files'
}

# ---------------------------------------------------------------------------------------------------------------------
# uv and poetry: the same story and the same checks, with $TOOL the one under test.

# lock_fixture <tool> [<fixture dir>]: the merge of target into ours, and a fake manager that writes the after lock
# ($FAKE_MGR/<tool>.after: edit it for a variant). The fake poetry says it is 2.5.2 (the hook edits for 1.x).
lock_fixture() {
  TOOL="$1"
  local dir="${2:-$FIXTURES/$1}"
  relock_fixture "$dir"
  relock_merge
  fake_manager "$TOOL" "$dir/after/$TOOL.lock" "$TOOL.lock"
  [[ "$TOOL" != poetry ]] || echo "echo 'Poetry (version 2.5.2)'" >"$FAKE_MGR/poetry.hook"
}

# lock_calls: what the manager is called with when our packages are re-applied.
lock_calls() {
  case "$TOOL" in
    uv) printf 'uv lock\nuv lock -P markdown-it-py -P mdurl -P packaging -P pluggy -P pygments -P pytest -P rich' ;;
    poetry) printf 'poetry --version\npoetry lock\npoetry update --lock markdown-it-py mdurl packaging pluggy pygments pytest rich' ;;
  esac
}

# lock_target_seen: the number of the call that finds the target's lock (poetry's first call is the version probe).
lock_target_seen() { [[ "$TOOL" == poetry ]] && echo 2 || echo 1; }

lock_reapplies_our_packages_on_the_target_lock() {
  lock_fixture "$1"
  run_relock_merge "$TOOL.lock"
  assert_status 0 "a $TOOL relock"
  assert_calls "$(lock_calls)" 'lock, then our packages: a lock-only bump, three added, a dev package; click is not passed'
  assert_same_file "$FAKE_MGR/$TOOL.seen.$(lock_target_seen)" "$FIXTURES/$TOOL/target/$TOOL.lock" "$TOOL starts from the MERGE_HEAD lock"
  assert_staged "$TOOL.lock" "$FIXTURES/$TOOL/after/$TOOL.lock" 'the new lock is staged'
  assert_out "relocked $TOOL.lock ($TOOL): 8 re-applied, 0 dependencies moved" 'the summary line'
}

# lock_unchanged_fixture <tool>: lock_fixture, but our side changed nothing: the target alone decides the lock.
lock_unchanged_fixture() {
  cp -R "$FIXTURES/$1" "$SANDBOX/fx"
  rm -rf "$SANDBOX/fx/ours" "$SANDBOX/fx/merged"
  cp -R "$SANDBOX/fx/base" "$SANDBOX/fx/ours"
  cp "$SANDBOX/fx/target/$1.lock" "$SANDBOX/fx/after/$1.lock"
  lock_fixture "$1" "$SANDBOX/fx"
}

lock_with_nothing_to_reapply_runs_the_verify_command() {
  lock_unchanged_fixture "$1"
  run_relock_merge "$TOOL.lock"
  assert_status 0 'our side changed no package'
  assert_calls "$(lock_calls | head -n "$([[ $TOOL == poetry ]] && echo 2 || echo 1)")" 'only the lock command'
  assert_out "relocked $TOOL.lock ($TOOL): 0 re-applied" 'the summary line'
}

lock_downgrades_are_fatal() {
  lock_fixture "$1"
  sed -i 's/^version = "9.2.0"/version = "9.1.0"/' "$FAKE_MGR/$TOOL.after"
  run_relock_merge "$TOOL.lock"
  assert_status 1 'pytest below our side'
  assert_out 'downgrade: pytest 9.1.0 < 9.2.0 (HEAD)' 'names it'
  cp "$FIXTURES/$TOOL/after/$TOOL.lock" "$FAKE_MGR/$TOOL.after"
  sed -i 's/^version = "2.3.1"/version = "2.0.0"/' "$FAKE_MGR/$TOOL.after"
  run_relock_merge "$TOOL.lock"
  assert_status 1 'iniconfig below the target'
  assert_out 'downgrade: iniconfig 2.0.0 < 2.3.1 (MERGE_HEAD)' 'names it'
}

lock_moves_outside_the_closure_are_fatal() {
  lock_fixture "$1"
  sed -i 's/^version = "2.3.1"/version = "2.3.2"/' "$FAKE_MGR/$TOOL.after"
  run_relock_merge "$TOOL.lock"
  assert_status 0 'iniconfig is a dependency of pytest'
  assert_out '8 re-applied, 1 dependencies moved' 'counts the move'
  cp "$FIXTURES/$TOOL/after/$TOOL.lock" "$FAKE_MGR/$TOOL.after"
  sed -i 's/^version = "4.70.1"/version = "4.70.2"/' "$FAKE_MGR/$TOOL.after"
  run_relock_merge "$TOOL.lock"
  assert_status 1 'tqdm belongs to the target only'
  assert_out 'unrelated bump: tqdm 4.70.1 -> 4.70.2' 'names it'
}

lock_pyproject_edited_by_the_manager_is_fatal() {
  lock_fixture "$1"
  echo 'printf "\n" >>pyproject.toml' >>"$FAKE_MGR/$TOOL.hook"
  run_relock_merge "$TOOL.lock"
  assert_status 1 'pyproject.toml changed'
  assert_out 'manifest changed during the reconcile: pyproject.toml' 'names it'
}

lock_removed_package_left_in_the_lock_is_fatal() {
  lock_fixture "$1"
  printf '\n[[package]]\nname = "click"\nversion = "8.1.7"\n' >>"$FAKE_MGR/$TOOL.after"
  run_relock_merge "$TOOL.lock"
  assert_status 1 'click is still locked'
  assert_out 'dropped removal: click 8.1.7 is still in the lock' 'names it'
}

lock_unresolved_pyproject_exits_1() {
  lock_fixture "$1"
  printf '[project]\n<<<<<<< HEAD\nname = "a"\n=======\nname = "b"\n>>>>>>> target\n' >"$REPO/pyproject.toml"
  run_relock_merge "$TOOL.lock"
  assert_status 1 'conflict markers in pyproject.toml'
  assert_out 'manifest unresolved: pyproject.toml' 'names it'
  assert_calls '' 'no manager ran'
}

uv_reapplies_our_packages_on_the_target_lock() { lock_reapplies_our_packages_on_the_target_lock uv; }
uv_with_nothing_to_reapply_runs_uv_lock_only() { lock_with_nothing_to_reapply_runs_the_verify_command uv; }
uv_downgrades_are_fatal() { lock_downgrades_are_fatal uv; }
uv_moves_outside_the_closure_are_fatal() { lock_moves_outside_the_closure_are_fatal uv; }
uv_pyproject_edited_by_uv_is_fatal() { lock_pyproject_edited_by_the_manager_is_fatal uv; }
uv_removed_package_left_in_the_lock_is_fatal() { lock_removed_package_left_in_the_lock_is_fatal uv; }
uv_unresolved_pyproject_exits_1() { lock_unresolved_pyproject_exits_1 uv; }
poetry_reapplies_our_packages_on_the_target_lock() { lock_reapplies_our_packages_on_the_target_lock poetry; }
poetry_with_nothing_to_reapply_runs_poetry_lock_only() { lock_with_nothing_to_reapply_runs_the_verify_command poetry; }
poetry_downgrades_are_fatal() { lock_downgrades_are_fatal poetry; }
poetry_moves_outside_the_closure_are_fatal() { lock_moves_outside_the_closure_are_fatal poetry; }
poetry_pyproject_edited_by_poetry_is_fatal() { lock_pyproject_edited_by_the_manager_is_fatal poetry; }
poetry_removed_package_left_in_the_lock_is_fatal() { lock_removed_package_left_in_the_lock_is_fatal poetry; }
poetry_unresolved_pyproject_exits_1() { lock_unresolved_pyproject_exits_1 poetry; }

uv_workspace_members_are_manifests_too() {
  lock_fixture uv
  mkdir -p "$REPO/lib"
  printf '[project]\nname = "lib"\nversion = "0.1.0"\n' >"$REPO/lib/pyproject.toml"
  printf '\n[tool.uv.workspace]\nmembers = ["lib"]\n' >>"$REPO/pyproject.toml"
  run_relock_merge uv.lock
  assert_status 0 'a workspace with a resolved member'
  printf '[project]\n<<<<<<< HEAD\nname = "lib"\n=======\nname = "lib2"\n>>>>>>> target\n' >"$REPO/lib/pyproject.toml"
  run_relock_merge uv.lock
  assert_status 1 'conflict markers in a member'
  assert_out 'manifest unresolved: lib/pyproject.toml' 'names the member'
}

uv_reads_groups_forks_git_sources_and_members() {
  cat >"$SANDBOX/uv.lock" <<'LOCK'
version = 1
revision = 2
requires-python = ">=3.11"
resolution-markers = [
    "python_full_version < '3.12'",
    "python_full_version >= '3.12'",
]

[manifest]
members = ["app", "lib"]

[[package]]
name = "app"
version = "0.1.0"
source = { virtual = "." }
dependencies = [
    { name = "lib" },
    { name = "Requests" },
    { name = "numpy", marker = "python_full_version < '3.12'" },
]

[package.optional-dependencies]
extra = [{ name = "gitdep" }]

[package.dev-dependencies]
dev = [{ name = "pytest" }]

[[package]]
name = "lib"
version = "0.2.0"
source = { editable = "lib" }
dependencies = [{ name = "typing-extensions" }]

[[package]]
name = "numpy"
version = "1.26.4"
source = { registry = "https://pypi.org/simple" }
resolution-markers = ["python_full_version < '3.12'"]

[[package]]
name = "numpy"
version = "2.1.0"
source = { registry = "https://pypi.org/simple" }
resolution-markers = ["python_full_version >= '3.12'"]

[[package]]
name = "requests"
version = "2.32.0"
source = { registry = "https://pypi.org/simple" }
dependencies = [{ name = "urllib3" }]

[package.optional-dependencies]
socks = [{ name = "pysocks" }]

[[package]]
name = "gitdep"
version = "1.0.0"
source = { git = "https://github.com/acme/gitdep?rev=v1.0.0#0123456789abcdef0123456789abcdef01234567" }

[[package]]
name = "typing-extensions"
version = "4.12.0"
source = { registry = "https://pypi.org/simple" }
LOCK
  adapter_dump uv "$SANDBOX/uv.lock"
  assert_status 0 'parse'
  assert_line 'gitdep 1.0.0#0123456789abcdef0123456789abcdef01234567 direct=True deps=' 'a git source: the commit is part of the version; an extra of the project is direct'
  assert_line 'numpy 1.26.4,2.1.0 direct=True deps=' 'a forked package keeps both versions'
  assert_line 'requests 2.32.0 direct=True deps=pysocks,urllib3' 'names are normalized; dependencies and extras are edges'
  assert_line 'typing-extensions 4.12.0 direct=True deps=' 'a workspace member'"'"'s dependency is direct'
  assert_no_out 'app ' 'the virtual root is not a package'
  assert_no_out 'lib ' 'an editable member is not a package'
}

# poetry 1.x: `poetry lock` re-resolves everything unless it gets --no-update.
poetry_1x_locks_with_no_update() {
  lock_fixture poetry
  echo "echo 'Poetry (version 1.8.3)'" >"$FAKE_MGR/poetry.hook"
  run_relock_merge poetry.lock
  assert_status 0 'a poetry 1.x relock'
  assert_calls $'poetry --version\npoetry lock --no-update\npoetry update --lock markdown-it-py mdurl packaging pluggy pygments pytest rich' \
    '1.x gets --no-update'
}

poetry_1x_with_nothing_to_reapply_refreshes_without_updating() {
  lock_unchanged_fixture poetry
  echo "echo 'Poetry (version 1.8.3)'" >"$FAKE_MGR/poetry.hook"
  run_relock_merge poetry.lock
  assert_status 0 'a poetry 1.x relock, nothing to re-apply'
  assert_calls $'poetry --version\npoetry lock --no-update' 'the verify command is poetry lock --no-update too'
}

poetry_that_does_not_say_its_version_is_taken_as_current() {
  lock_fixture poetry
  rm "$FAKE_MGR/poetry.hook"
  run_relock_merge poetry.lock
  assert_status 0 'a poetry that prints nothing for --version'
  assert_calls "$(lock_calls)" 'plain poetry lock, the 2.x behavior'
}

poetry_version_probe_goes_through_the_run_prefix() {
  lock_fixture poetry
  printf '#!/usr/bin/env bash\necho "wrap $*" >>"$FAKE_MGR/calls.log"\nexec "$@"\n' >"$SANDBOX/bin/wrap"
  chmod +x "$SANDBOX/bin/wrap"
  run_relock_merge poetry.lock --run wrap
  assert_status 0 'poetry through a prefix'
  assert_calls $'wrap poetry --version\npoetry --version\nwrap poetry lock\npoetry lock\nwrap poetry update --lock markdown-it-py mdurl packaging pluggy pygments pytest rich\npoetry update --lock markdown-it-py mdurl packaging pluggy pygments pytest rich' \
    'every poetry call, the probe too, goes through the prefix'
}

# no_tools_path: PATH holds the fakes and git and python3 only, so a manager the fakes don't cover is "not found".
no_tools_path() {
  mkdir -p "$SANDBOX/tools"
  ln -sf "$(command -v git)" "$SANDBOX/tools/git"
  # sys.executable, not `command -v`: a pyenv or asdf shim is a bash script that needs a fuller PATH than this one.
  ln -sf "$(python3 -c 'import sys; print(sys.executable)')" "$SANDBOX/tools/python3"
  echo "$SANDBOX/bin:$SANDBOX/tools"
}

poetry_missing_exits_2_and_says_pass_run() {
  lock_fixture poetry
  rm "$SANDBOX/bin/poetry"
  PATH="$(no_tools_path)" run_relock_merge poetry.lock
  assert_status 2 'no poetry on PATH'
  assert_out 'poetry not found; pass --run' 'the version probe is the first call'
}

poetry_reads_groups_multiple_versions_and_git_sources() {
  cat >"$SANDBOX/poetry.lock" <<'LOCK'
# This file is automatically @generated by Poetry 2.1.1 and should not be changed by hand.

[[package]]
name = "Django"
version = "5.1"
description = "A high-level Python web framework"
optional = false
python-versions = ">=3.10"
groups = ["main"]
files = []

[package.dependencies]
asgiref = ">=3.8.1,<4"
tzdata = {version = "*", markers = "sys_platform == \"win32\""}

[package.extras]
argon2 = ["argon2-cffi (>=19.1.0)"]

[[package]]
name = "asgiref"
version = "3.8.1"
optional = false
python-versions = ">=3.8"
groups = ["main", "dev"]
files = []

[[package]]
name = "numpy"
version = "1.26.4"
optional = false
python-versions = ">=3.9"
groups = ["main"]
markers = "python_version < \"3.12\""
files = []

[[package]]
name = "numpy"
version = "2.1.0"
optional = false
python-versions = ">=3.10"
groups = ["main"]
markers = "python_version >= \"3.12\""
files = []

[[package]]
name = "typing_extensions"
version = "4.12.0"
optional = true
python-versions = ">=3.8"
groups = ["main"]
files = []

[[package]]
name = "mylib"
version = "1.0"
optional = false
python-versions = "*"
groups = ["dev"]
files = []

[package.source]
type = "git"
url = "https://github.com/acme/mylib.git"
reference = "main"
resolved_reference = "0123456789abcdef0123456789abcdef01234567"

[metadata]
lock-version = "2.1"
python-versions = "^3.11"
content-hash = "abc"
LOCK
  adapter_dump poetry "$SANDBOX/poetry.lock"
  assert_status 0 'parse'
  assert_line 'django 5.1 direct=None deps=asgiref,tzdata' 'names are normalized; the lock does not say what is direct'
  assert_line 'numpy 1.26.4,2.1.0 direct=None deps=' 'two copies by marker keep both versions'
  assert_line 'typing-extensions 4.12.0 direct=None deps=' 'an underscore name'
  assert_line 'mylib 1.0#0123456789abcdef0123456789abcdef01234567 direct=None deps=' 'a git source: the resolved commit is part of the version'
  printf 'not a lock' >"$SANDBOX/poetry.lock"
  adapter_dump poetry "$SANDBOX/poetry.lock"
  assert_status 1 'garbage is not a poetry.lock'
}

# ---------------------------------------------------------------------------------------------------------------------
# pip-tools. The lock is any requirements file with a pip-compile header; the header's command says how to compile it, and
# its source files are the manifests.

# piptools_fixture [<fixture dir> [<subdir>]]: the merge of target into ours, and a fake pip-compile that writes the after
# lock ($FAKE_MGR/pip-compile.after). With <subdir> the files sit in that folder, and pip-compile writes where its header
# says (the header names the folder, as when it was run from the repo root).
piptools_fixture() {
  local dir="${1:-$FIXTURES/piptools}" sub="${2:-}"
  relock_fixture "$dir" "$sub"
  relock_merge
  fake_manager pip-compile "$dir/after/requirements.txt" "${sub:+$sub/}requirements.txt"
}

PIPTOOLS_P='-P markdown-it-py -P mdurl -P packaging -P pygments -P pytest -P rich'

piptools_compiles_with_the_header_command_and_upgrades_our_packages() {
  piptools_fixture
  run_relock_merge requirements.txt
  assert_status 0 'a pip-tools relock'
  assert_calls $'pip-compile --strip-extras requirements.in\npip-compile '"$PIPTOOLS_P"' --strip-extras requirements.in' \
    'the header'"'"'s command, then -P for our packages; click is not passed'
  assert_same_file "$FAKE_MGR/pip-compile.seen.1" "$FIXTURES/piptools/target/requirements.txt" 'pip-compile starts from the MERGE_HEAD lock'
  assert_staged requirements.txt "$FIXTURES/piptools/after/requirements.txt" 'the new lock is staged'
  assert_out 'relocked requirements.txt (pip-tools): 7 re-applied, 0 dependencies moved' 'the summary line'
}

piptools_with_nothing_to_reapply_compiles_only() {
  cp -R "$FIXTURES/piptools" "$SANDBOX/fx"
  rm -rf "$SANDBOX/fx/ours" "$SANDBOX/fx/merged"
  cp -R "$SANDBOX/fx/base" "$SANDBOX/fx/ours"
  cp "$SANDBOX/fx/target/requirements.txt" "$SANDBOX/fx/after/requirements.txt"
  piptools_fixture "$SANDBOX/fx"
  run_relock_merge requirements.txt
  assert_status 0 'our side changed no package'
  assert_calls 'pip-compile --strip-extras requirements.in' 'only the compile'
}

# piptools_folder_fixture: the lock and its source in requirements/, with a header that was written from the repo root.
piptools_folder_fixture() {
  cp -R "$FIXTURES/piptools" "$SANDBOX/fx"
  local file
  for file in "$SANDBOX"/fx/{base,ours,target,after}/requirements.txt; do
    sed -i 's|^#    pip-compile --strip-extras requirements.in|#    pip-compile --output-file=requirements/requirements.txt --strip-extras requirements/requirements.in|;
            s|-r requirements.in|-r requirements/requirements.in|' "$file"
  done
  piptools_fixture "$SANDBOX/fx" requirements
}

piptools_compiles_from_the_folder_its_header_was_run_in() {
  piptools_folder_fixture
  run_relock_merge requirements.txt
  assert_status 0 'a lock in requirements/, compiled from the repo root'
  assert_calls $'pip-compile --output-file=requirements/requirements.txt --strip-extras requirements/requirements.in\npip-compile '"$PIPTOOLS_P"' --output-file=requirements/requirements.txt --strip-extras requirements/requirements.in' \
    'run from the folder above, with the header'"'"'s own paths'
  assert_staged requirements.txt "$SANDBOX/fx/after/requirements.txt" 'the new lock is staged'
}

piptools_missing_exits_2_and_says_pass_run_also_from_the_folder_above() {
  piptools_folder_fixture
  rm "$SANDBOX/bin/pip-compile"
  PATH="$(no_tools_path)" run_relock_merge requirements.txt
  assert_status 2 'no pip-compile on PATH'
  assert_out 'pip-compile not found; pass --run' 'checked before sh runs it'
}

piptools_header_without_a_pip_compile_command_exits_2() {
  cp -R "$FIXTURES/piptools" "$SANDBOX/fx"
  local file
  for file in "$SANDBOX"/fx/{base,ours,target,after}/requirements.txt; do
    sed -i 's|^#    pip-compile --strip-extras requirements.in|#    make requirements|' "$file"
  done
  piptools_fixture "$SANDBOX/fx"
  run_relock_merge requirements.txt
  assert_status 2 'a header that names make'
  assert_out 'no pip-compile command in the header of requirements.txt' 'says what is missing'
  assert_calls '' 'no manager ran'
}

piptools_header_naming_another_folder_exits_2() {
  cp -R "$FIXTURES/piptools" "$SANDBOX/fx"
  local file
  for file in "$SANDBOX"/fx/{base,ours,target,after}/requirements.txt; do
    sed -i 's|^#    pip-compile --strip-extras requirements.in|#    pip-compile --output-file=deps/requirements.txt requirements.in|' "$file"
  done
  piptools_fixture "$SANDBOX/fx"
  run_relock_merge requirements.txt
  assert_status 2 'a header whose output is in deps/'
  assert_out 'compiles to deps/requirements.txt' 'says where the header expects the lock'
}

piptools_downgrades_are_fatal() {
  piptools_fixture
  sed -i 's/^pytest==8.0.2/pytest==8.0.1/' "$FAKE_MGR/pip-compile.after"
  run_relock_merge requirements.txt
  assert_status 1 'pytest below our side'
  assert_out 'downgrade: pytest 8.0.1 < 8.0.2 (HEAD)' 'names it'
  cp "$FIXTURES/piptools/after/requirements.txt" "$FAKE_MGR/pip-compile.after"
  sed -i 's/^iniconfig==2.3.1/iniconfig==2.0.0/' "$FAKE_MGR/pip-compile.after"
  run_relock_merge requirements.txt
  assert_status 1 'iniconfig below the target'
  assert_out 'downgrade: iniconfig 2.0.0 < 2.3.1 (MERGE_HEAD)' 'names it'
}

piptools_moves_outside_the_closure_are_fatal() {
  piptools_fixture
  sed -i 's/^iniconfig==2.3.1/iniconfig==2.3.2/' "$FAKE_MGR/pip-compile.after"
  run_relock_merge requirements.txt
  assert_status 0 'iniconfig is a dependency of pytest (# via pytest)'
  assert_out '7 re-applied, 1 dependencies moved' 'counts the move'
  cp "$FIXTURES/piptools/after/requirements.txt" "$FAKE_MGR/pip-compile.after"
  sed -i 's/^tqdm==4.70.1/tqdm==4.70.2/' "$FAKE_MGR/pip-compile.after"
  run_relock_merge requirements.txt
  assert_status 1 'tqdm belongs to the target only'
  assert_out 'unrelated bump: tqdm 4.70.1 -> 4.70.2' 'names it'
}

piptools_source_file_edited_by_the_manager_is_fatal() {
  piptools_fixture
  echo 'printf "\n" >>requirements.in' >"$FAKE_MGR/pip-compile.hook"
  run_relock_merge requirements.txt
  assert_status 1 'requirements.in changed'
  assert_out 'manifest changed during the reconcile: requirements.in' 'names it'
}

piptools_unresolved_source_file_exits_1() {
  piptools_fixture
  printf '<<<<<<< HEAD\nrich>=13\n=======\ntqdm>=4\n>>>>>>> target\n' >"$REPO/requirements.in"
  run_relock_merge requirements.txt
  assert_status 1 'conflict markers in requirements.in'
  assert_out 'manifest unresolved: requirements.in' 'names it'
  assert_calls '' 'no manager ran'
}

piptools_removed_package_left_in_the_lock_is_fatal() {
  piptools_fixture
  printf 'click==8.1.7\n' >>"$FAKE_MGR/pip-compile.after"
  run_relock_merge requirements.txt
  assert_status 1 'click is still pinned'
  assert_out 'dropped removal: click 8.1.7 is still in the lock' 'names it'
}

piptools_reads_hashes_via_blocks_markers_extras_and_urls() {
  cat >"$SANDBOX/requirements.txt" <<'LOCK'
#
# This file is autogenerated by pip-compile with Python 3.12
# by the following command:
#
#    pip-compile --generate-hashes requirements.in
#
--index-url https://pypi.org/simple
-e file:///work/lib
click==8.1.7 \
    --hash=sha256:aaa \
    --hash=sha256:bbb
    # via -r requirements.in
colorama==0.4.6 ; sys_platform == "win32" \
    --hash=sha256:ccc
    # via click
requests[security]==2.31.0 \
    --hash=sha256:ddd
    # via
    #   -r requirements.in
    #   other
urllib3==1.26.18 ; python_version < "3.10" \
    --hash=sha256:eee
    # via requests
urllib3==2.2.1 ; python_version >= "3.10" \
    --hash=sha256:fff
    # via requests
mylib @ git+https://github.com/acme/mylib@0123456
    # via -r requirements.in
Pillow-SIMD==9.5.0.post1
    # via x (pyproject.toml)

# The following packages are considered to be unsafe in a requirements file:
setuptools==69.0.0
    # via -r requirements.in
LOCK
  adapter_dump pip-tools "$SANDBOX/requirements.txt"
  assert_status 0 'parse'
  assert_line 'click 8.1.7 direct=True deps=colorama' 'a hashed pin: the hash lines are skipped'
  assert_line 'colorama 0.4.6 direct=False deps=' 'a marker after the pin'
  assert_line 'requests 2.31.0 direct=True deps=urllib3' 'an extra is not part of the name; a # via block; -r makes it direct'
  assert_line 'urllib3 1.26.18,2.2.1 direct=False deps=' 'two pins by marker keep both versions'
  assert_line 'mylib git+https://github.com/acme/mylib@0123456 direct=True deps=' 'a direct reference: its URL is the version'
  assert_line 'pillow-simd 9.5.0.post1 direct=True deps=' 'a pyproject.toml source: "name (file)" is a root'
  assert_line 'setuptools 69.0.0 direct=True deps=' 'an unsafe package pinned with --allow-unsafe'
  grep -v '^ *# via' "$SANDBOX/requirements.txt" >"$SANDBOX/no-annotate.txt"
  adapter_dump pip-tools "$SANDBOX/no-annotate.txt"
  assert_line 'click 8.1.7 direct=None deps=None' 'a lock made with --no-annotate says nothing about edges'
}

# The name decides what a requirements file is: only a pip-compile header makes it a lock.
a_plain_requirements_file_is_manifest_only() {
  REPO="$SANDBOX/repo"
  git init -q -b main "$REPO"
  git -C "$REPO" config user.name tester
  git -C "$REPO" config user.email tester@example.com
  printf 'click==8.1.7\nrequests>=2\n' >"$REPO/requirements.txt"
  printf '# This file was autogenerated by uv via the following command:\n#    uv pip compile requirements.in\nclick==8.1.7\n' >"$REPO/requirements-uv.txt"
  git -C "$REPO" add -A
  git -C "$REPO" commit -q -m first
  run_in "$REPO" "$RELOCK" requirements.txt --take HEAD --reapply HEAD HEAD
  assert_status 2 'a plain requirements.txt'
  assert_out 'requirements.txt is manifest-only (requirements): resolve by hand' 'says what to do'
  run_in "$REPO" "$RELOCK" requirements-uv.txt --take HEAD --reapply HEAD HEAD
  assert_status 2 'the output of uv pip compile is not read'
  assert_out 'resolve by hand' 'says what to do'
  assert_calls '' 'no manager ran'
}

# ---------------------------------------------------------------------------------------------------------------------
# ORCH_LIVE=1: the real tools on the same fixtures (network). Each checks what the tool itself says about the new lock.

# live_unavailable <cmd> [<probe args>]: succeeds, after saying why, when the tool is missing or does not run.
live_unavailable() {
  local cmd="$1"
  shift
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "  skipped: $cmd not installed"
    return 0
  fi
  if ! "$cmd" "${@:---version}" >/dev/null 2>&1; then
    echo "  skipped: $cmd not installed (it does not run)"
    return 0
  fi
  return 1
}

live_uv() {
  live_unavailable uv && return 0
  relock_fixture "$FIXTURES/uv"
  relock_merge
  run_relock_merge uv.lock
  assert_status 0 'a real uv relock'
  assert_out 'relocked uv.lock (uv): 8 re-applied' 'the summary line'
  run_in "$LOCKDIR" uv lock --check
  assert_status 0 'uv finds the new lock up to date with pyproject.toml'
  assert_staged uv.lock "$LOCKDIR/uv.lock" 'the lock on disk is the staged one'
}

live_poetry() {
  live_unavailable poetry && return 0
  relock_fixture "$FIXTURES/poetry"
  relock_merge
  run_relock_merge poetry.lock
  assert_status 0 'a real poetry relock'
  assert_out 'relocked poetry.lock (poetry): 8 re-applied' 'the summary line'
  run_in "$LOCKDIR" poetry check --lock
  assert_status 0 'poetry finds the new lock consistent with pyproject.toml'
  assert_staged poetry.lock "$LOCKDIR/poetry.lock" 'the lock on disk is the staged one'
}

live_pip_compile() {
  live_unavailable pip-compile && return 0
  relock_fixture "$FIXTURES/piptools"
  relock_merge
  run_relock_merge requirements.txt
  assert_status 0 'a real pip-compile relock'
  assert_out 'relocked requirements.txt (pip-tools): 7 re-applied' 'the summary line'
  cp "$LOCKDIR/requirements.txt" "$SANDBOX/relocked.txt"
  run_in "$LOCKDIR" pip-compile --quiet --strip-extras requirements.in
  assert_same_file "$LOCKDIR/requirements.txt" "$SANDBOX/relocked.txt" 'compiling again changes nothing'
}

test_case '--list names uv, poetry, pip-tools and the plain requirements files' python_adapters_are_listed
test_case 'uv: re-applies exactly our packages on the MERGE_HEAD lock' uv_reapplies_our_packages_on_the_target_lock
test_case 'uv: nothing to re-apply runs uv lock only' uv_with_nothing_to_reapply_runs_uv_lock_only
test_case 'uv: downgrades against HEAD and MERGE_HEAD are fatal' uv_downgrades_are_fatal
test_case 'uv: a move outside our packages'"'"' closure is fatal' uv_moves_outside_the_closure_are_fatal
test_case 'uv: a pyproject.toml edit during the run is fatal' uv_pyproject_edited_by_uv_is_fatal
test_case 'uv: a removed package left in the lock is fatal' uv_removed_package_left_in_the_lock_is_fatal
test_case 'uv: an unresolved pyproject.toml exits 1' uv_unresolved_pyproject_exits_1
test_case 'uv: workspace members'"'"' pyproject.toml are manifests too' uv_workspace_members_are_manifests_too
test_case 'uv: parse reads groups, forks, git sources and workspace members' uv_reads_groups_forks_git_sources_and_members
test_case 'poetry: poetry lock, then poetry update --lock with our packages' poetry_reapplies_our_packages_on_the_target_lock
test_case 'poetry: nothing to re-apply runs poetry lock only' poetry_with_nothing_to_reapply_runs_poetry_lock_only
test_case 'poetry: 1.x gets --no-update' poetry_1x_locks_with_no_update
test_case 'poetry: 1.x with nothing to re-apply refreshes with --no-update' poetry_1x_with_nothing_to_reapply_refreshes_without_updating
test_case 'poetry: a version it does not say is taken as current' poetry_that_does_not_say_its_version_is_taken_as_current
test_case 'poetry: the version probe goes through --run' poetry_version_probe_goes_through_the_run_prefix
test_case 'poetry: a missing poetry exits 2 and says pass --run' poetry_missing_exits_2_and_says_pass_run
test_case 'poetry: downgrades against HEAD and MERGE_HEAD are fatal' poetry_downgrades_are_fatal
test_case 'poetry: a move outside our packages'"'"' closure is fatal' poetry_moves_outside_the_closure_are_fatal
test_case 'poetry: a pyproject.toml edit during the run is fatal' poetry_pyproject_edited_by_poetry_is_fatal
test_case 'poetry: a removed package left in the lock is fatal' poetry_removed_package_left_in_the_lock_is_fatal
test_case 'poetry: an unresolved pyproject.toml exits 1' poetry_unresolved_pyproject_exits_1
test_case 'poetry: parse reads multiple versions, underscores and git sources' poetry_reads_groups_multiple_versions_and_git_sources
test_case 'pip-tools: compiles with the header command, then -P for our packages' piptools_compiles_with_the_header_command_and_upgrades_our_packages
test_case 'pip-tools: nothing to re-apply compiles only' piptools_with_nothing_to_reapply_compiles_only
test_case 'pip-tools: a header run from the repo root is compiled from there' piptools_compiles_from_the_folder_its_header_was_run_in
test_case 'pip-tools: a missing pip-compile exits 2, also when run from the folder above' piptools_missing_exits_2_and_says_pass_run_also_from_the_folder_above
test_case 'pip-tools: a header with no pip-compile command exits 2' piptools_header_without_a_pip_compile_command_exits_2
test_case 'pip-tools: a header that names another folder exits 2' piptools_header_naming_another_folder_exits_2
test_case 'pip-tools: downgrades against HEAD and MERGE_HEAD are fatal' piptools_downgrades_are_fatal
test_case 'pip-tools: the # via closure allows its moves, others are fatal' piptools_moves_outside_the_closure_are_fatal
test_case 'pip-tools: a source file edit during the run is fatal' piptools_source_file_edited_by_the_manager_is_fatal
test_case 'pip-tools: an unresolved source file exits 1' piptools_unresolved_source_file_exits_1
test_case 'pip-tools: a removed package left in the lock is fatal' piptools_removed_package_left_in_the_lock_is_fatal
test_case 'pip-tools: parse reads hashes, # via blocks, markers, extras and URLs' piptools_reads_hashes_via_blocks_markers_extras_and_urls
test_case 'requirements: a file without a pip-compile header is manifest-only' a_plain_requirements_file_is_manifest_only
if [[ "${ORCH_LIVE:-}" == 1 ]]; then
  test_case 'live: uv relocks the fixture and finds the lock up to date' live_uv
  test_case 'live: poetry relocks the fixture and finds the lock consistent' live_poetry
  test_case 'live: pip-compile relocks the fixture and compiles to the same lock' live_pip_compile
fi
finish
