#!/usr/bin/env bash
# Tests of bin/orch-relock: the core (with a toy adapter), the shared comparators, and the composer and npm adapters.
source "$(dirname "${BASH_SOURCE[0]}")/relock-lib.sh"

# ---------------------------------------------------------------------------------------------------------------------
# The core, through a toy adapter: toy.lock holds one package a line, '<name> <version>[,<version>...] [deps=a,b]
# [direct|indirect]'; toy.json and toy.toml are its manifests, *.pins its pin files, `toypm` its manager.

# toy_adapter [<edges> [<compare>]]: $RELOCK becomes a copy of orch-relock with relock.d/toy.py.
toy_adapter() {
  relock_with_adapter toy <<PY
"""Toy adapter of the core tests."""
from pathlib import Path

import _core

NAME = 'toy'
LOCKS = ['toy.lock']
MANIFESTS = ['toy.json', 'toy.toml']
PINS = ['*.pins']
COMPARE = '${2:-semver}'
EDGES = '${1:-full}'
NOTES = ['toy.lock is a made-up format', 'toypm is a fake']


def lock_missing(lockdir, lock):
    if Path('toy.lock.migrated').is_file():
        return f'toypm moved {lock} to toy.lock.migrated; commit the migration first'
    return None


def parse(text):
    entries = {}
    for line in text.splitlines():
        if not line.strip() or line.startswith('#'):
            continue
        name, versions, *rest = line.split()
        deps = direct = None
        for word in rest:
            if word.startswith('deps='):
                deps = set(filter(None, word[5:].split(',')))
            else:
                direct = word == 'direct'
        entries[name] = _core.Entry(set(versions.split(',')), direct, deps)
    return entries


def reconcile(pkgs, to_versions):
    return [['toypm', 'install'], ['toypm', 'up', *pkgs]]


def verify():
    return [['toypm', 'check']]


def pins(path, text, fix):
    report = _core.PinReport(text)
    lines = text.splitlines(keepends=True)
    for number, line in enumerate(lines, 1):
        if not line.startswith('pin '):
            continue
        report.checked += 1
        if 'BAD' in line:
            if fix:
                lines[number - 1] = line.replace('BAD', 'GOOD')
                report.fixed.append((number, 'BAD -> GOOD'))
            else:
                report.problems.append((number, 'BAD does not match GOOD'))
    report.text = ''.join(lines)
    return report
PY
}

# toy_fixture <base> <ours> <target> <after> [<edges> [<compare>]]: toy.lock texts for the three branches ('-' for no
# lock) and for what the fake toypm writes; every branch also holds toy.json and toy.toml. Merges target into ours.
toy_fixture() {
  local dir="$SANDBOX/fixture" sides=(base ours target) i
  for i in 0 1 2; do
    mkdir -p "$dir/${sides[i]}"
    printf '{"name": "app"}\n' >"$dir/${sides[i]}/toy.json"
    printf 'name = "app"\n' >"$dir/${sides[i]}/toy.toml"
  done
  [[ "$1" != - ]] && printf '%s\n' "$1" >"$dir/base/toy.lock"
  [[ "$2" != - ]] && printf '%s\n' "$2" >"$dir/ours/toy.lock"
  [[ "$3" != - ]] && printf '%s\n' "$3" >"$dir/target/toy.lock"
  printf '%s\n' "$4" >"$dir/after.lock"
  toy_adapter "${5:-full}" "${6:-semver}"
  relock_fixture "$dir"
  relock_merge
  fake_manager toypm "$dir/after.lock" toy.lock
  AFTER="$dir/after.lock"
}

lists_the_adapters_it_finds() {
  toy_adapter
  run_in "$SANDBOX" "$RELOCK" --list
  assert_status 0 '--list'
  assert_out 'toy ' 'names the toy adapter dropped into relock.d'
  assert_out 'locks: toy.lock' 'its lock patterns'
  assert_out 'manifests: toy.json toy.toml' 'its manifest patterns'
  assert_out 'pins: *.pins' 'its pin patterns'
  assert_out 'locks: composer.lock' 'the composer adapter'
  assert_out 'locks: package-lock.json npm-shrinkwrap.json' 'the npm adapter'
  [[ "$(grep -A2 '^toy ' <<<"$OUT" | tail -n +2)" == $'    note: toy.lock is a made-up format\n    note: toypm is a fake' ]] ||
    fail 'each of NOTES on its own line under the adapter, indented 4'
}

an_unknown_lock_exits_2_naming_the_supported_ones() {
  toy_fixture 'a 1.0.0' 'a 1.1.0' 'a 1.0.1' 'a 1.1.0'
  run_in "$REPO" "$RELOCK" mix.lock --take MERGE_HEAD --reapply base HEAD
  assert_status 2 'a lock no adapter knows'
  assert_out 'no adapter for mix.lock; supported:' 'the message'
  assert_out 'toy.lock' 'names the toy lock'
  assert_out 'composer.lock' 'names the composer lock'
  run_in "$REPO" "$RELOCK" toy.json --take MERGE_HEAD --reapply base HEAD
  assert_status 2 'a manifest'
  assert_out 'manifest-only' 'a manifest is not relocked'
  assert_out 'resolve by hand' 'it says what to do'
  assert_calls '' 'no manager ran'
}

an_unresolved_manifest_exits_1_and_leaves_the_lock() {
  toy_fixture 'a 1.0.0' 'a 1.1.0' 'a 1.0.1' 'a 1.1.0'
  cp "$REPO/toy.lock" "$SANDBOX/lock.before"
  printf '{\n<<<<<<< HEAD\n  "a": 1\n=======\n  "a": 2\n>>>>>>> target\n}\n' >"$REPO/toy.json"
  run_relock_merge toy.lock
  assert_status 1 'conflict markers in toy.json'
  assert_out 'manifest unresolved: toy.json' 'names the manifest'
  printf '{"name": }\n' >"$REPO/toy.json"
  run_relock_merge toy.lock
  assert_status 1 'toy.json is not valid JSON'
  assert_out 'manifest unresolved: toy.json' 'names the JSON manifest'
  printf '{"name": "app"}\n' >"$REPO/toy.json"
  printf 'name = \n' >"$REPO/toy.toml"
  run_relock_merge toy.lock
  assert_status 1 'toy.toml is not valid TOML'
  assert_out 'manifest unresolved: toy.toml' 'names the TOML manifest'
  assert_same_file "$REPO/toy.lock" "$SANDBOX/lock.before" 'the lock is untouched'
  assert_calls '' 'no manager ran'
}

relocks_the_target_lock_with_our_packages() {
  toy_fixture $'a 1.0.0\nb 1.0.0' $'a 1.1.0\nb 1.0.0' $'a 1.0.0\nb 1.2.0' $'a 1.1.0\nb 1.2.0'
  run_relock_merge toy.lock
  assert_status 0 'a relock'
  assert_calls $'toypm install\ntoypm up a' 'the manager gets exactly our side'"'"'s package'
  assert_same_file "$FAKE_MGR/toypm.seen.1" <(printf 'a 1.0.0\nb 1.2.0\n') 'the manager starts from the target lock'
  assert_staged toy.lock "$AFTER" 'the new lock is staged'
  assert_out 'relocked toy.lock (toy): 1 re-applied, 0 dependencies moved' 'the summary line'
}

runs_in_the_lock_s_own_folder() {
  local dir="$SANDBOX/fixture"
  toy_fixture $'a 1.0.0' $'a 1.1.0' $'a 1.0.0\nb 1.0.0' $'a 1.1.0\nb 1.0.0'
  rm -rf "$REPO"
  relock_fixture "$dir" app
  relock_merge
  run_in "$REPO" "$RELOCK" app/toy.lock --take MERGE_HEAD --reapply base HEAD
  assert_status 0 'a lock in a subfolder, named from the repo root'
  assert_staged toy.lock "$AFTER" 'the lock in app/ is relocked'
  [[ ! -e "$REPO/toy.lock" ]] || fail 'the manager ran in the repo root'
}

an_empty_list_runs_only_the_verify_command() {
  toy_fixture 'a 1.0.0' 'a 1.0.0' 'a 1.0.1' 'a 1.0.1'
  run_relock_merge toy.lock
  assert_status 0 'nothing to re-apply'
  assert_calls 'toypm check' 'only the verify command'
  assert_out 'relocked toy.lock (toy): 0 re-applied' 'the summary line'
}

a_lock_missing_at_from_lists_every_package() {
  toy_fixture - $'a 1.0.0\nb 1.0.0' $'a 1.0.0\nc 1.0.0' $'a 1.0.0\nb 1.0.0\nc 1.0.0'
  run_relock_merge toy.lock
  assert_status 0 'both sides added the lock'
  assert_calls $'toypm install\ntoypm up a b' 'every package of our lock is re-applied'
}

a_target_without_the_lock_exits_2() {
  toy_fixture 'a 1.0.0' 'a 1.1.0' - 'a 1.1.0'
  run_relock_merge toy.lock
  assert_status 2 'the target deleted the lock'
  assert_out 'toy.lock is not in MERGE_HEAD' 'the message'
  assert_calls '' 'no manager ran'
}

bad_refs_exit_2() {
  toy_fixture 'a 1.0.0' 'a 1.1.0' 'a 1.0.1' 'a 1.1.0'
  run_in "$REPO" "$RELOCK" toy.lock --take MERGE_HEAD --reapply nope HEAD
  assert_status 2 'an unknown from-ref'
  assert_out 'bad ref nope' 'names the ref'
  run_in "$REPO" "$RELOCK" toy.lock --take nope2 --reapply base HEAD
  assert_status 2 'an unknown target'
  assert_out 'bad ref nope2' 'names the target'
  run_in "$REPO" "$RELOCK" toy.lock --take MERGE_HEAD
  assert_status 2 'no --reapply'
  assert_calls '' 'no manager ran'
}

a_missing_manager_exits_2() {
  toy_fixture 'a 1.0.0' 'a 1.1.0' 'a 1.0.1' 'a 1.1.0'
  cp "$REPO/toy.lock" "$SANDBOX/lock.before"
  rm "$SANDBOX/bin/toypm"
  run_relock_merge toy.lock
  assert_status 2 'toypm is not on PATH'
  assert_out 'toypm not found; pass --run' 'the message'
  assert_same_file "$REPO/toy.lock" "$SANDBOX/lock.before" 'the lock is untouched'
  run_relock_merge toy.lock --run 'no-such-runner -x'
  assert_status 2 'the --run command is not on PATH'
  assert_out 'no-such-runner not found' 'names the runner'
}

run_prefixes_every_call() {
  toy_fixture 'a 1.0.0' 'a 1.1.0' 'a 1.0.1' 'a 1.1.0'
  fake_manager wrap "$AFTER" toy.lock
  rm "$SANDBOX/bin/toypm"
  run_relock_merge toy.lock --run 'wrap -u sail -w /var/www/app'
  assert_status 0 'a relock through a runner'
  assert_calls $'wrap -u sail -w /var/www/app toypm install\nwrap -u sail -w /var/www/app toypm up a' 'every call is prefixed'
}

a_failing_manager_exits_1() {
  toy_fixture 'a 1.0.0' 'a 1.1.0' 'a 1.0.1' 'a 1.1.0'
  printf 'Resolving packages\nERROR: no version of a matches 1.1.0\nsee the log\n' >"$FAKE_MGR/toypm.err"
  echo 3 >"$FAKE_MGR/toypm.exit"
  run_relock_merge toy.lock
  assert_status 1 'the manager failed'
  assert_out 'reconcile failed: ERROR: no version of a matches 1.1.0' 'the first error line'
}

a_manager_that_deletes_the_lock_exits_1() {
  toy_fixture 'a 1.0.0' 'a 1.1.0' 'a 1.0.1' 'a 1.1.0'
  fake_manager toypm
  echo 'rm -f toy.lock' >"$FAKE_MGR/toypm.hook"
  run_relock_merge toy.lock
  assert_status 1 'the lock is gone'
  assert_out 'toy.lock is missing after the reconcile' 'the message'
  echo 'mv toy.lock toy.lock.migrated' >"$FAKE_MGR/toypm.hook"
  run_relock_merge toy.lock
  assert_status 1 'the lock moved away'
  assert_out 'orch-relock: toypm moved toy.lock to toy.lock.migrated; commit the migration first' 'lock_missing() words it'
  assert_no_out 'missing after the reconcile' 'instead of the generic message'
}

a_manager_that_edits_a_manifest_exits_1() {
  toy_fixture 'a 1.0.0' 'a 1.1.0' 'a 1.0.1' 'a 1.1.0'
  echo 'echo "extra = 1" >>toy.toml' >"$FAKE_MGR/toypm.hook"
  run_relock_merge toy.lock
  assert_status 1 'toy.toml changed'
  assert_out 'manifest changed during the reconcile: toy.toml' 'the message'
}

downgrades_are_fatal() {
  toy_fixture $'a 1.0.0\nb 1.0.0' $'a 1.1.0\nb 1.0.0' $'a 1.0.0\nb 1.2.0' $'a 1.0.5\nb 1.2.0'
  run_relock_merge toy.lock
  assert_status 1 'a listed package below our side'
  assert_out 'downgrade: a 1.0.5 < 1.1.0 (HEAD)' 'names the package and versions'
  printf 'a 1.1.0\nb 1.1.0\n' >"$FAKE_MGR/toypm.after"
  run_relock_merge toy.lock
  assert_status 1 'an unlisted package below the target'
  assert_out 'downgrade: b 1.1.0 < 1.2.0 (MERGE_HEAD)' 'names the package and versions'
}

multi_version_sets_compare_the_highest() {
  toy_fixture $'a 1.0.0,2.0.0' $'a 1.0.0,2.1.0' $'a 1.0.0,2.0.0\nb 1.0.0' $'a 2.1.0\nb 1.0.0'
  run_relock_merge toy.lock
  assert_status 0 'the highest is kept, an older copy went'
  assert_calls $'toypm install\ntoypm up a' 'a changed its version set'
  printf 'a 1.0.0,2.0.5\nb 1.0.0\n' >"$FAKE_MGR/toypm.after"
  run_relock_merge toy.lock
  assert_status 1 'the highest went down'
  assert_out 'downgrade: a 2.0.5 < 2.1.0 (HEAD)' 'compares the highest of each set'
}

a_dropped_package_or_removal_is_fatal() {
  toy_fixture $'a 1.0.0\ny 1.0.0' $'a 1.0.0\nc 1.0.0' $'a 1.0.0\ny 1.0.0' $'a 1.0.0\ny 1.0.0'
  run_relock_merge toy.lock
  assert_status 1 'our added c is missing and our removed y is still there'
  assert_out 'dropped: c 1.0.0 (HEAD) is not in the new lock' 'the added package'
  assert_out 'dropped removal: y 1.0.0 is still in the lock' 'the removed package'
}

edge_full_allows_the_closure_only() {
  toy_fixture $'a 1.0.0 deps=x\nx 1.0.0\ny 1.0.0' $'a 1.1.0 deps=x\nx 1.0.0\ny 1.0.0' \
    $'a 1.0.0 deps=x\nx 1.0.0\ny 1.0.0' $'a 1.1.0 deps=x\nx 1.0.1\ny 1.0.0' full
  run_relock_merge toy.lock
  assert_status 0 'x is a dependency of a'
  assert_out '1 re-applied, 1 dependencies moved' 'counts the transitive move'
  printf 'a 1.1.0 deps=x\nx 1.0.0\ny 1.0.1\n' >"$FAKE_MGR/toypm.after"
  run_relock_merge toy.lock
  assert_status 1 'y is no dependency of a'
  assert_out 'unrelated bump: y 1.0.0 -> 1.0.1' 'names the unrelated move'
}

edge_marker_allows_transitive_moves_only() {
  toy_fixture $'a 1.0.0 direct\nd 1.0.0 direct\nx 1.0.0 indirect' $'a 1.1.0 direct\nd 1.0.0 direct\nx 1.0.0 indirect' \
    $'a 1.0.0 direct\nd 1.0.0 direct\nx 1.0.0 indirect' $'a 1.1.0 direct\nd 1.0.0 direct\nx 1.0.1 indirect' marker
  run_relock_merge toy.lock
  assert_status 0 'a transitive move'
  assert_out '1 re-applied, 1 dependencies moved' 'counts it'
  printf 'a 1.1.0 direct\nd 1.0.1 direct\nx 1.0.0 indirect\n' >"$FAKE_MGR/toypm.after"
  run_relock_merge toy.lock
  assert_status 1 'a direct dependency we did not touch moved'
  assert_out 'unrelated bump: d 1.0.0 -> 1.0.1' 'names it'
}

edge_none_prints_moves_without_failing() {
  toy_fixture $'a 1.0.0\ny 1.0.0' $'a 1.1.0\ny 1.0.0' $'a 1.0.0\ny 1.0.0' $'a 1.1.0\ny 1.0.1' none
  run_relock_merge toy.lock
  assert_status 0 'no edges known'
  assert_out 'moved without a known cause: y 1.0.0 -> 1.0.1' 'prints the move'
  assert_out '1 re-applied, 1 dependencies moved' 'counts it'
}

the_landing_form_reapplies_one_commit() {
  REPO="$SANDBOX/repo" LOCKDIR="$SANDBOX/repo" FIXTURE_SUB=""
  toy_adapter
  git init -q -b main "$REPO"
  git -C "$REPO" config user.name tester && git -C "$REPO" config user.email tester@example.com
  (
    cd "$REPO" || exit 1
    printf '{"name": "app"}\n' >toy.json && printf 'name = "app"\n' >toy.toml
    printf 'a 1.0.0\nb 1.0.0\nc 1.0.0\n' >toy.lock && git add -A && git commit -q -m base
    git switch -q -c up--group
    printf 'a 1.1.0\nb 1.0.0\nc 1.0.0\n' >toy.lock && git commit -q -am 'chore(deps): a'
    printf 'a 1.1.0\nb 1.1.0\nc 1.0.0\n' >toy.lock && git commit -q -am 'chore(deps): b'
    git switch -q -c up main
    printf 'a 1.0.0\nb 1.0.0\nc 1.1.0\n' >toy.lock && git commit -q -am 'chore(deps): c'
    git cherry-pick --no-commit up--group >/dev/null 2>&1
    true
  )
  printf 'a 1.0.0\nb 1.1.0\nc 1.1.0\n' >"$SANDBOX/after.lock"
  fake_manager toypm "$SANDBOX/after.lock" toy.lock
  run_in "$REPO" "$RELOCK" toy.lock --take HEAD --reapply up--group^ up--group
  assert_status 0 'landing the group commit'
  assert_calls $'toypm install\ntoypm up b' 'only the commit'"'"'s own package'
  assert_staged toy.lock "$SANDBOX/after.lock" 'the new lock is staged'
}

versions_from_reads_another_file() {
  relock_with_adapter toysum <<'PY'
"""Toy adapter whose lock (toy.sum) holds no versions: they are in toy.mod, which the manager rewrites, as go does."""
import _core

LOCKS = ['toy.sum']
MANIFESTS = ['toy.mod']
VERSIONS_FROM = 'toy.mod'
EDGES = 'none'


def parse(text):
    return {line.split()[0]: _core.Entry({line.split()[1]}) for line in text.splitlines() if line.strip()}


def reconcile(pkgs, to_versions):
    return [['toypm', 'tidy']]


def verify():
    return [['toypm', 'tidy']]
PY
  local dir="$SANDBOX/fixture" side
  for side in base ours target merged; do mkdir -p "$dir/$side"; done
  printf 'a 1.0.0\n' >"$dir/base/toy.mod" && printf 'a h0\n' >"$dir/base/toy.sum"
  printf 'a 1.1.0\n' >"$dir/ours/toy.mod" && printf 'a h1\n' >"$dir/ours/toy.sum"
  printf 'a 1.0.0\nb 1.0.0\n' >"$dir/target/toy.mod" && printf 'a h0\nb h0\n' >"$dir/target/toy.sum"
  printf 'a 1.1.0\nb 1.0.0\n' >"$dir/merged/toy.mod"
  printf 'a h1\nb h0\n' >"$SANDBOX/after.sum"
  relock_fixture "$dir"
  relock_merge
  fake_manager toypm "$SANDBOX/after.sum" toy.sum
  echo 'printf "c 1.0.0\n" >>toy.mod' >"$FAKE_MGR/toypm.hook"
  run_relock_merge toy.sum
  assert_status 0 'toy.mod may change, the versions come from it'
  assert_calls 'toypm tidy' 'a re-applied a'
  assert_out 'relocked toy.sum (toysum): 1 re-applied, 1 dependencies moved' 'a re-applied, c added by the tidy'
  assert_staged toy.sum "$SANDBOX/after.sum" 'the lock is staged'
  echo 'printf "a 1.0.0\nb 1.0.0\n" >toy.mod' >"$FAKE_MGR/toypm.hook"
  run_relock_merge toy.sum
  assert_status 1 'the tidy undid our bump'
  assert_out 'downgrade: a 1.0.0 < 1.1.0 (HEAD)' 'read from toy.mod after the run'
}

workdir_moves_the_commands_only() {
  relock_with_adapter toyw <<'PY'
"""Toy adapter whose manager runs one folder above the lock, as gradlew runs at the build root."""
import _core

LOCKS = ['toyw.lock']
MANIFESTS = ['toy.json']
EDGES = 'none'


def parse(text):
    return {line.split()[0]: _core.Entry({line.split()[1]}) for line in text.splitlines() if line.strip()}


def workdir(lockdir):
    return lockdir.parent


def reconcile(pkgs, to_versions):
    probe = _core.run(['./toyw', '--version'])
    return [['./toyw', 'up', *pkgs]] if probe.returncode == 0 else []


def verify():
    return [['./toyw', 'check']]
PY
  local dir="$SANDBOX/fixture" side
  for side in base ours target; do mkdir -p "$dir/$side" && printf '{"name": "app"}\n' >"$dir/$side/toy.json"; done
  printf 'a 1.0.0\n' >"$dir/base/toyw.lock"
  printf 'a 1.1.0\n' >"$dir/ours/toyw.lock"
  printf 'a 1.0.0\nb 1.0.0\n' >"$dir/target/toyw.lock"
  printf 'a 1.1.0\nb 1.0.0\n' >"$SANDBOX/after.lock"
  relock_fixture "$dir" app/locks
  relock_merge
  run_relock_merge toyw.lock
  assert_status 2 'no ./toyw in the work folder'
  assert_out './toyw not found; pass --run' 'the message'
  fake_manager toyw "$SANDBOX/after.lock" locks/toyw.lock
  mv "$SANDBOX/bin/toyw" "$REPO/app/toyw"
  echo 'pwd >>"$FAKE_MGR/cwd"' >"$FAKE_MGR/toyw.hook"
  run_relock_merge toyw.lock
  assert_status 0 'the commands run in app/, the lock is in app/locks/'
  assert_calls $'toyw --version\ntoyw up a' 'run() and the reconcile both find ./toyw'
  [[ "$(sort -u "$FAKE_MGR/cwd")" == "$REPO/app" ]] || fail "the commands ran in $(sort -u "$FAKE_MGR/cwd")"
  assert_staged toyw.lock "$SANDBOX/after.lock" 'the lock in app/locks is relocked and staged'
}

pins_dispatch_to_the_adapter() {
  toy_adapter
  mkdir -p "$SANDBOX/p" && git init -q "$SANDBOX/p"
  printf 'pin a GOOD\npin b GOOD\n' >"$SANDBOX/p/ok.pins"
  printf 'pin a GOOD\npin b BAD\n' >"$SANDBOX/p/bad.pins"
  printf 'nothing\n' >"$SANDBOX/p/README.md"
  run_in "$SANDBOX/p" "$RELOCK" --pins ok.pins README.md
  assert_status 0 'good pins'
  assert_out 'README.md: no pins checked' 'a file no adapter checks'
  assert_out 'pins ok' 'the summary'
  run_in "$SANDBOX/p" "$RELOCK" --pins ok.pins bad.pins
  assert_status 1 'a bad pin'
  assert_out 'bad.pins:2: BAD does not match GOOD' 'names file and line'
  assert_no_out 'pins ok' 'no ok line'
  run_in "$SANDBOX/p" "$RELOCK" --pins bad.pins --fix
  assert_status 0 'fixed'
  assert_out 'bad.pins:2: fixed BAD -> GOOD' 'names the fix'
  assert_same_file "$SANDBOX/p/bad.pins" <(printf 'pin a GOOD\npin b GOOD\n') 'the file is rewritten'
}

usage_errors_exit_2() {
  run_in "$SANDBOX" "$RELOCK"
  assert_status 2 'no arguments'
  run_in "$SANDBOX" "$RELOCK" --help
  assert_status 0 '--help'
  assert_out 'orch-relock <lockfile> --take <target-ref> --reapply <from-ref> <to-ref>' 'the usage text'
}

# old_python3: a python3 first on PATH that says it is 3.10.14. It runs the real one ($REAL_PYTHON3) with a sitecustomize
# that sets sys.version_info, and drops a leading -I, which would skip that.
old_python3() {
  mkdir -p "$SANDBOX/old-python"
  printf 'import sys\nsys.version_info = (3, 10, 14, "final", 0)\n' >"$SANDBOX/old-python/sitecustomize.py"
  cat >"$SANDBOX/bin/python3" <<FAKE
#!/usr/bin/env bash
[[ "\$1" == -I ]] && shift
PYTHONPATH="$SANDBOX/old-python" exec "$REAL_PYTHON3" "\$@"
FAKE
  chmod +x "$SANDBOX/bin/python3"
}

# fake_uv [fails]: a uv first on PATH that logs its calls to $SANDBOX/uv.log and runs `uv run --no-project --python
# >=3.11 python <args>` as $REAL_PYTHON3 <args>; with "fails" it exits 2 like a uv that finds no python.
fake_uv() {
  local fails=""
  [[ "${1:-}" == fails ]] && fails="echo 'error: No interpreter found for Python >=3.11' >&2; exit 2"
  cat >"$SANDBOX/bin/uv" <<FAKE
#!/usr/bin/env bash
echo "uv \$*" >>"$SANDBOX/uv.log"
$fails
exec "$REAL_PYTHON3" "\${@:6}"
FAKE
  chmod +x "$SANDBOX/bin/uv"
}

# no_uv_path: the fakes in $SANDBOX/bin and bash, dirname and basename: no uv.
no_uv_path() {
  mkdir -p "$SANDBOX/minimal"
  local tool
  for tool in bash dirname basename; do ln -sf "$(command -v "$tool")" "$SANDBOX/minimal/$tool"; done
  echo "$SANDBOX/bin:$SANDBOX/minimal"
}

assert_old_python3_stop() { # <name> <what>: the one line and exit 2
  assert_status 2 "$2"
  [[ "$OUT" == "$1: needs python3 3.11 or newer (found 3.10.14 at $REAL_PYTHON3)" ]] ||
    fail "$2: wanted one line, $1: needs python3 3.11 or newer (found 3.10.14 at $REAL_PYTHON3)"
}

old_python3_reruns_on_the_python3_uv_picks_or_stops() {
  REAL_PYTHON3="$(python3 -c 'import sys; print(sys.executable)')"
  fake_uv
  run_in "$SANDBOX" "$RELOCK" --list
  assert_status 0 'a python3 of 3.11 or newer'
  [[ ! -s "$SANDBOX/uv.log" ]] || fail 'uv is not asked when python3 is new enough'
  old_python3
  run_in "$SANDBOX" "$RELOCK" --list
  assert_status 0 'uv picks a python3'
  assert_out 'composer      locks: composer.lock' 'orch-relock runs on it'
  grep -qsF 'uv run --no-project --python >=3.11 python -I -c ' "$SANDBOX/uv.log" || fail 'asks uv for a python3 of 3.11 or newer'
  fake_uv fails
  run_in "$SANDBOX" "$RELOCK" --list
  assert_old_python3_stop orch-relock 'uv finds no python3'
  rm "$SANDBOX/bin/uv"
  run_in "$SANDBOX" env PATH="$(no_uv_path)" "$RELOCK" --list
  assert_old_python3_stop orch-relock 'no uv on PATH'
}

# pinned_python3: a python3 first on PATH that acts like a pyenv shim: in a folder with a .python-version it stops, as pyenv
# does for a version that is not installed; anywhere else it runs the real one ($REAL_PYTHON3).
pinned_python3() {
  REAL_PYTHON3="$(python3 -c 'import sys; print(sys.executable)')"
  cat >"$SANDBOX/bin/python3" <<FAKE
#!/usr/bin/env bash
if [[ -f .python-version ]]; then
  echo "pyenv: version '\$(<.python-version)' is not installed (set by \$PWD/.python-version)" >&2
  exit 1
fi
exec "$REAL_PYTHON3" "\$@"
FAKE
  chmod +x "$SANDBOX/bin/python3"
}

a_repo_python_version_does_not_pick_the_python3_of_orch_relock() {
  pinned_python3
  REPO="$SANDBOX/repo"
  mkdir -p "$REPO"
  git init -q "$REPO"
  echo 3.99.9 >"$REPO/.python-version"
  echo 20.11.1 >"$REPO/.nvmrc"
  run_in "$REPO" python3 -c 'print(1)'
  assert_status 1 'the fake python3 stops in a folder with a .python-version'
  run_in "$REPO" "$RELOCK" --pins .nvmrc
  assert_status 0 'a version that is not installed is the repo'"'"'s pin, not the interpreter of orch-relock'
  assert_out '.nvmrc: no pins checked' 'the file is found in the folder orch-relock was started in'
  assert_out 'pins ok (0 checked)' 'the summary'
}

# run.sh runs from a copy whose one test file prints whether its python3 is new enough, so it never runs this file again.
run_sh_takes_the_python3_uv_picks_or_stops() {
  REAL_PYTHON3="$(python3 -c 'import sys; print(sys.executable)')"
  mkdir -p "$SANDBOX/orch/tests" "$SANDBOX/tmp"
  ln -s "$ORCH_BIN" "$SANDBOX/orch/bin"
  cp "$ORCH_BIN/../tests/run.sh" "$SANDBOX/orch/tests/"
  echo 'python3 -c "import sys; print(\"a test file ran, python3 3.11 or newer:\", sys.version_info >= (3, 11))"' \
    >"$SANDBOX/orch/tests/a.test.sh"
  fake_uv
  run_in "$SANDBOX" env ORCH_TEST_TMP="$SANDBOX/tmp" bash "$SANDBOX/orch/tests/run.sh"
  assert_status 0 'a python3 of 3.11 or newer'
  assert_out 'a test file ran, python3 3.11 or newer: True' 'the test files run'
  [[ ! -s "$SANDBOX/uv.log" ]] || fail 'uv is not asked when python3 is new enough'
  old_python3
  run_in "$SANDBOX" env ORCH_TEST_TMP="$SANDBOX/tmp" bash "$SANDBOX/orch/tests/run.sh"
  assert_status 0 'uv picks a python3'
  assert_out 'a test file ran, python3 3.11 or newer: True' 'the test files run on it'
  [[ -z "$(ls -A "$SANDBOX/tmp")" ]] || fail 'the folder that put it on PATH is removed'
  fake_uv fails
  run_in "$SANDBOX" bash "$SANDBOX/orch/tests/run.sh"
  assert_old_python3_stop 'orch tests' 'uv finds no python3: stops before the first test file'
  rm "$SANDBOX/bin/uv"
  run_in "$SANDBOX" env PATH="$(no_uv_path)" bash "$SANDBOX/orch/tests/run.sh"
  assert_old_python3_stop 'orch tests' 'no uv on PATH: stops before the first test file'
}

# ---------------------------------------------------------------------------------------------------------------------
# The comparators of _core, shared by every adapter.

comparators_order_versions() {
  assert_order semver 1.0.0-beta '<' 1.0.0
  assert_order semver 1.0.0-alpha '<' 1.0.0-beta
  assert_order semver 1.0.0-beta.2 '<' 1.0.0-beta.11
  assert_order semver 1.0.0-RC1 '<' 1.0.0
  assert_order semver 1.2.10 '>' 1.2.9
  assert_order semver v1.2.3 '=' 1.2.3
  assert_order semver 1.0 '=' 1.0.0
  assert_order semver 1.0.0+build.5 '=' 1.0.0
  assert_order semver v0.0.0-20190101000000-aaaaaaaaaaaa '<' v0.0.0-20200101000000-bbbbbbbbbbbb
  assert_order semver v1.2.3 '<' v1.2.4-0.20200101000000-abcdefabcdef
  assert_order semver v1.2.4-0.20200101000000-abcdefabcdef '<' v1.2.4
  assert_order semver v2.0.0+incompatible '=' v2.0.0
  assert_order pep440 1.0rc1 '<' 1.0
  assert_order pep440 1.0 '<' 1.0.post1
  assert_order pep440 1.0.dev1 '<' 1.0a1
  assert_order pep440 1.0a1 '<' 1.0b2
  assert_order pep440 1!0.1 '>' 2.0
  assert_order pep440 1.0 '=' 1.0.0
  assert_order pep440 1.0-1 '=' 1.0.post1
  assert_order pep440 1.0+local.1 '>' 1.0
  assert_order maven 1.0-SNAPSHOT '<' 1.0
  assert_order maven 1.0 '<' 1.0-sp1
  assert_order maven 1.0-alpha-1 '<' 1.0-beta-1
  assert_order maven 1.0-beta-1 '<' 1.0-rc-1
  assert_order maven 1.0-rc-1 '<' 1.0
  assert_order maven 1.0 '=' 1.0.0
  assert_order maven 1.10 '>' 1.9
  assert_order gem 1.0.pre '<' 1.0
  assert_order gem 1.0.0.rc1 '<' 1.0.0
  assert_order gem 1.10 '>' 1.9
  assert_order gem 1.0 '=' 1.0.0
  assert_order natural alpine3.18 '<' alpine3.19
  assert_order natural 1.9 '<' 1.10
  assert_order semver dev-main '=' dev-main
  assert_order semver dev-main '?' 1.0.0
  assert_order semver dev-main '?' dev-develop
  assert_order pep440 not-a-version '?' 1.0
}

# ---------------------------------------------------------------------------------------------------------------------
# composer (fixtures/relock/composer). Our side bumps monolog/monolog within its range (the lock only), adds
# guzzlehttp/guzzle (with guzzlehttp/promises), removes symfony/yaml (with symfony/polyfill-ctype) and bumps
# phpunit/phpunit in packages-dev. The target adds nesbot/carbon, which locks psr/clock at 1.0.0. merged/ holds
# composer.json as resolved by hand; after/composer.lock is what composer would write.

# composer_fixture [<fixture dir>]: the merge of target into ours, and a fake composer that writes the after lock
# ($FAKE_MGR/composer.after: edit it for a variant).
composer_fixture() {
  local dir="${1:-$FIXTURES/composer}"
  relock_fixture "$dir"
  relock_merge
  fake_manager composer "$dir/after/composer.lock" composer.lock
}

# composer_copy: a copy of the composer fixture at $SANDBOX/fx, to change before composer_fixture "$SANDBOX/fx".
composer_copy() {
  cp -R "$FIXTURES/composer" "$SANDBOX/fx"
}

composer_reapplies_our_packages_on_the_target_lock() {
  composer_fixture
  run_relock_merge composer.lock
  assert_status 0 'a composer relock'
  assert_calls 'composer update guzzlehttp/guzzle guzzlehttp/promises monolog/monolog phpunit/phpunit symfony/polyfill-ctype symfony/yaml --with-all-dependencies --no-interaction' \
    'our packages: an in-range bump, two added, two removed, a dev package'
  assert_same_file "$FAKE_MGR/composer.seen.1" "$FIXTURES/composer/target/composer.lock" 'composer starts from the MERGE_HEAD lock'
  git -C "$REPO" show :composer.lock | grep -A1 '"name": "psr/clock"' | grep -qF '"version": "1.0.0"' ||
    fail 'the target'"'"'s transitive pin psr/clock 1.0.0 is kept'
  assert_staged composer.lock "$FIXTURES/composer/after/composer.lock" 'the new lock is staged'
  assert_out 'relocked composer.lock (composer): 6 re-applied, 0 dependencies moved' 'the summary line'
}

composer_with_nothing_to_reapply_refreshes_the_lock_only() {
  composer_copy
  rm -rf "$SANDBOX/fx/ours" "$SANDBOX/fx/merged"
  cp -R "$SANDBOX/fx/base" "$SANDBOX/fx/ours"
  cp "$SANDBOX/fx/target/composer.lock" "$SANDBOX/fx/after/composer.lock"
  composer_fixture "$SANDBOX/fx"
  run_relock_merge composer.lock
  assert_status 0 'our side changed no package'
  assert_calls 'composer update --lock --no-interaction' 'only the lock hash is refreshed'
  assert_out 'relocked composer.lock (composer): 0 re-applied, 0 dependencies moved' 'the summary line'
}

composer_downgrades_are_fatal() {
  composer_fixture
  sed -i 's/"version": "3.6.0"/"version": "3.5.0"/' "$FAKE_MGR/composer.after"
  run_relock_merge composer.lock
  assert_status 1 'monolog below our side'
  assert_out 'downgrade: monolog/monolog 3.5.0 < 3.6.0 (HEAD)' 'names it'
  cp "$FIXTURES/composer/after/composer.lock" "$FAKE_MGR/composer.after"
  sed -i 's/"version": "3.1.0"/"version": "3.0.4"/' "$FAKE_MGR/composer.after"
  run_relock_merge composer.lock
  assert_status 1 'carbon below the target'
  assert_out 'downgrade: nesbot/carbon 3.0.4 < 3.1.0 (MERGE_HEAD)' 'names it'
}

composer_moves_outside_the_closure_are_fatal() {
  composer_fixture
  sed -i 's/"version": "3.0.2"/"version": "3.0.3"/' "$FAKE_MGR/composer.after"
  run_relock_merge composer.lock
  assert_status 0 'psr/log is a dependency of monolog'
  assert_out '6 re-applied, 1 dependencies moved' 'counts the move'
  cp "$FIXTURES/composer/after/composer.lock" "$FAKE_MGR/composer.after"
  sed -i 's/"version": "1.0.0"/"version": "1.1.0"/' "$FAKE_MGR/composer.after"
  run_relock_merge composer.lock
  assert_status 1 'psr/clock belongs to the target'"'"'s carbon only'
  assert_out 'unrelated bump: psr/clock 1.0.0 -> 1.1.0' 'names it'
}

composer_json_edited_by_composer_is_fatal() {
  composer_fixture
  echo 'printf "\n" >>composer.json' >"$FAKE_MGR/composer.hook"
  run_relock_merge composer.lock
  assert_status 1 'composer.json changed'
  assert_out 'manifest changed during the reconcile: composer.json' 'names it'
}

composer_removed_package_left_in_the_lock_is_fatal() {
  composer_fixture
  json_edit "$FAKE_MGR/composer.after" '
d["packages"].append({"name": "symfony/yaml", "version": "v7.0.0", "require": {"symfony/polyfill-ctype": "^1.8"}})
d["packages"].append({"name": "symfony/polyfill-ctype", "version": "v1.28.0"})'
  run_relock_merge composer.lock
  assert_status 1 'symfony/yaml is still locked'
  assert_out 'dropped removal: symfony/yaml v7.0.0 is still in the lock' 'names it'
  assert_no_out 'dropped removal: symfony/polyfill-ctype' 'yaml still needs polyfill-ctype'
}

composer_branch_versions_compare_by_reference() {
  composer_copy
  local side ref
  for side in base:aaaa target:aaaa ours:bbbb after:bbbb; do
    ref="${side#*:}" side="${side%%:*}"
    json_edit "$SANDBOX/fx/$side/composer.lock" "
p = next(p for p in d['packages-dev'] if p['name'] == 'phpunit/phpunit')
p['version'] = 'dev-main'
p['source']['reference'] = '$ref'"
  done
  composer_fixture "$SANDBOX/fx"
  run_relock_merge composer.lock
  assert_status 0 'phpunit on dev-main, moved to another commit'
  assert_out '6 re-applied' 'the moved branch is re-applied'
  json_edit "$FAKE_MGR/composer.after" "
p = next(p for p in d['packages-dev'] if p['name'] == 'phpunit/phpunit')
p['source']['reference'] = 'cccc'"
  run_relock_merge composer.lock
  assert_status 0 'a branch at another commit is no downgrade'
}

# ---------------------------------------------------------------------------------------------------------------------
# npm (fixtures/relock/npm, lockfileVersion 3). Our side adds axios (with follow-redirects, whose optional peer is
# debug), bumps lodash within its range (the lock only) and bumps the nested node_modules/vite/node_modules/esbuild copy
# (another esbuild sits at the top). The target bumps react and adds react-dom (with scheduler).

# npm_fixture [<fixture dir> [<lock name>]]: the merge of target into ours, and a fake npm that writes the after lock.
npm_fixture() {
  local dir="${1:-$FIXTURES/npm}" lock="${2:-package-lock.json}"
  relock_fixture "$dir"
  relock_merge
  fake_manager npm "$dir/after/$lock" "$lock"
}

npm_copy() {
  cp -R "$FIXTURES/npm" "$SANDBOX/fx"
}

npm_installs_then_updates_our_packages() {
  npm_fixture
  run_relock_merge package-lock.json
  assert_status 0 'an npm relock'
  assert_calls $'npm install\nnpm update axios esbuild follow-redirects lodash' \
    'npm install, then npm update with our packages: added, bumped in range, a nested copy'
  assert_same_file "$FAKE_MGR/npm.seen.1" "$FIXTURES/npm/target/package-lock.json" 'npm starts from the MERGE_HEAD lock'
  assert_staged package-lock.json "$FIXTURES/npm/after/package-lock.json" 'the new lock is staged'
  assert_out 'relocked package-lock.json (npm): 4 re-applied, 0 dependencies moved' 'the summary line'
}

npm_with_nothing_to_reapply_only_installs() {
  npm_copy
  rm -rf "$SANDBOX/fx/ours" "$SANDBOX/fx/merged"
  cp -R "$SANDBOX/fx/base" "$SANDBOX/fx/ours"
  cp "$SANDBOX/fx/target/package-lock.json" "$SANDBOX/fx/after/package-lock.json"
  npm_fixture "$SANDBOX/fx"
  run_relock_merge package-lock.json
  assert_status 0 'our side changed no package'
  assert_calls 'npm install' 'only npm install'
}

npm_leaves_removed_packages_to_npm_install() {
  npm_copy
  local file
  for file in ours/package-lock.json after/package-lock.json; do
    json_edit "$SANDBOX/fx/$file" 'del d["packages"]["node_modules/lodash"]; del d["packages"][""]["dependencies"]["lodash"]'
  done
  for file in ours/package.json merged/package.json; do
    json_edit "$SANDBOX/fx/$file" 'del d["dependencies"]["lodash"]'
  done
  npm_fixture "$SANDBOX/fx"
  run_relock_merge package-lock.json
  assert_status 0 'our side removed lodash'
  assert_calls $'npm install\nnpm update axios esbuild follow-redirects' 'lodash is not passed to npm update'
  assert_out '4 re-applied' 'the removal counts as re-applied'
}

npm_nested_copies_compare_their_highest() {
  npm_fixture
  json_edit "$FAKE_MGR/npm.after" 'd["packages"]["node_modules/vite/node_modules/esbuild"]["version"] = "0.19.5"'
  run_relock_merge package-lock.json
  assert_status 1 'the nested esbuild went back'
  assert_out 'downgrade: esbuild 0.19.5 < 0.19.8 (HEAD)' 'the highest of the esbuild copies'
}

npm_closure_follows_dependencies_and_peer_dependencies() {
  npm_fixture
  json_edit "$FAKE_MGR/npm.after" '
d["packages"]["node_modules/debug"]["version"] = "4.3.5"
d["packages"]["node_modules/debug"]["dependencies"]["ms"] = "2.1.3"
d["packages"]["node_modules/ms"]["version"] = "2.1.3"'
  run_relock_merge package-lock.json
  assert_status 0 'debug is a peer of follow-redirects, ms a dependency of debug'
  assert_out '4 re-applied, 2 dependencies moved' 'counts both moves'
  cp "$FIXTURES/npm/after/package-lock.json" "$FAKE_MGR/npm.after"
  json_edit "$FAKE_MGR/npm.after" 'd["packages"]["node_modules/js-tokens"]["version"] = "4.0.1"'
  run_relock_merge package-lock.json
  assert_status 1 'js-tokens hangs off react only'
  assert_out 'unrelated bump: js-tokens 4.0.0 -> 4.0.1' 'names it'
}

npm_reads_a_shrinkwrap_too() {
  npm_copy
  local side
  for side in base ours target after; do
    mv "$SANDBOX/fx/$side/package-lock.json" "$SANDBOX/fx/$side/npm-shrinkwrap.json"
  done
  npm_fixture "$SANDBOX/fx" npm-shrinkwrap.json
  run_relock_merge npm-shrinkwrap.json
  assert_status 0 'an npm-shrinkwrap.json'
  assert_out 'relocked npm-shrinkwrap.json (npm): 4 re-applied' 'the summary line'
}

test_case '--list names every adapter in relock.d with its patterns' lists_the_adapters_it_finds
test_case 'an unknown lock or a manifest exits 2' an_unknown_lock_exits_2_naming_the_supported_ones
test_case 'an unresolved manifest exits 1 and leaves the lock alone' an_unresolved_manifest_exits_1_and_leaves_the_lock
test_case 'relocks from the target lock with our packages, and stages it' relocks_the_target_lock_with_our_packages
test_case 'runs in the lock'"'"'s own folder' runs_in_the_lock_s_own_folder
test_case 'an empty package list runs only the verify command' an_empty_list_runs_only_the_verify_command
test_case 'a lock missing at the from-ref lists every package' a_lock_missing_at_from_lists_every_package
test_case 'a target without the lock exits 2' a_target_without_the_lock_exits_2
test_case 'bad refs exit 2' bad_refs_exit_2
test_case 'a missing manager exits 2 and says pass --run' a_missing_manager_exits_2
test_case '--run prefixes every manager call' run_prefixes_every_call
test_case 'a failing manager exits 1 with its first error line' a_failing_manager_exits_1
test_case 'a manager that deletes the lock exits 1' a_manager_that_deletes_the_lock_exits_1
test_case 'a manager that edits a manifest exits 1' a_manager_that_edits_a_manifest_exits_1
test_case 'downgrades against our side and against the target are fatal' downgrades_are_fatal
test_case 'multi-version sets compare their highest version' multi_version_sets_compare_the_highest
test_case 'a dropped addition or removal is fatal' a_dropped_package_or_removal_is_fatal
test_case 'edges full: closure moves pass, unrelated ones are fatal' edge_full_allows_the_closure_only
test_case 'edges marker: transitive moves pass, direct ones are fatal' edge_marker_allows_transitive_moves_only
test_case 'edges none: moves are printed, not fatal' edge_none_prints_moves_without_failing
test_case 'the landing form --take HEAD --reapply C^ C re-applies C only' the_landing_form_reapplies_one_commit
test_case 'VERSIONS_FROM: versions come from another file, which the manager may rewrite' versions_from_reads_another_file
test_case 'workdir(): the commands run there, the lock stays in its own folder' workdir_moves_the_commands_only
test_case '--pins dispatches to the adapter: ok, mismatch, --fix' pins_dispatch_to_the_adapter
test_case 'usage errors exit 2, --help prints the usage' usage_errors_exit_2
test_case 'a python3 older than 3.11: orch-relock runs again on the one uv picks, else one line and exit 2' \
  old_python3_reruns_on_the_python3_uv_picks_or_stops
test_case 'a python3 older than 3.11: run.sh puts the one uv picks on PATH, else one line and exit 2' \
  run_sh_takes_the_python3_uv_picks_or_stops
test_case 'a .python-version in the repo does not pick the python3 of orch-relock' \
  a_repo_python_version_does_not_pick_the_python3_of_orch_relock
test_case 'the comparators: semver, go pseudo-versions, pep440, maven, gem, natural, equality only' comparators_order_versions
test_case 'composer: re-applies exactly our packages on the MERGE_HEAD lock' composer_reapplies_our_packages_on_the_target_lock
test_case 'composer: nothing to re-apply runs composer update --lock' composer_with_nothing_to_reapply_refreshes_the_lock_only
test_case 'composer: downgrades against HEAD and MERGE_HEAD are fatal' composer_downgrades_are_fatal
test_case 'composer: a move outside our packages'"'"' closure is fatal' composer_moves_outside_the_closure_are_fatal
test_case 'composer: a composer.json edit during the run is fatal' composer_json_edited_by_composer_is_fatal
test_case 'composer: a removed package left in the lock is fatal' composer_removed_package_left_in_the_lock_is_fatal
test_case 'composer: branch versions compare by their reference' composer_branch_versions_compare_by_reference
test_case 'npm: npm install, then npm update with our packages' npm_installs_then_updates_our_packages
test_case 'npm: nothing to re-apply runs npm install only' npm_with_nothing_to_reapply_only_installs
test_case 'npm: a package our side removed is left to npm install' npm_leaves_removed_packages_to_npm_install
test_case 'npm: nested copies of a name compare their highest version' npm_nested_copies_compare_their_highest
test_case 'npm: the closure follows dependencies and peerDependencies' npm_closure_follows_dependencies_and_peer_dependencies
test_case 'npm: npm-shrinkwrap.json is read like package-lock.json' npm_reads_a_shrinkwrap_too
finish
