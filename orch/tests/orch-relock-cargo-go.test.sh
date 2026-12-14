#!/usr/bin/env bash
# Tests of the cargo and go adapters of bin/orch-relock (bin/relock.d/cargo.py and gomod.py), with a fake cargo and go on
# PATH, plus opt-in live tests against the real tools: ORCH_LIVE=1 bash tests/orch-relock-cargo-go.test.sh (needs network;
# a tool that is not installed prints "skipped: <tool> not installed").
#
# The fixtures were made with the real tools (cargo 1.94.1, go 1.24.4), on 2026-12-06. Each has base, ours and target
# (what relock_fixture commits), merged (the manifests as merger resolves them by hand) and after (what the manager
# wrote when run on the target's lock and the merged manifests, with the argv the adapter builds).
#   cargo/  a package with bitflags 1 and 2 (two copies of one name, one renamed in Cargo.toml), itoa, either and
#           thiserror (-> thiserror-impl -> syn, quote, proc-macro2 -> unicode-ident).
#           ours   bumps bitflags 2 and thiserror in the lock only (which moves syn, quote and proc-macro2 too), adds
#                  cfg-if, removes either.
#           target bumps itoa in the lock only, adds smallvec, bumps the package's own version 0.1.0 -> 0.1.1.
#   go/     a module with uuid, errors, quote (-> sampler, x/text as // indirect, in a second require block).
#           ours   bumps uuid and x/text, adds pflag (and imports it).   target bumps errors and sampler.
source "$(dirname "${BASH_SOURCE[0]}")/relock-lib.sh"

assert_text() { # <got> <wanted> <what>
  [[ "$1" == "$2" ]] || fail "$3: got"$'\n'"$1"$'\n'"  wanted"$'\n'"$2"
}

# adapter_py <module> <python> [<arg>...]: runs the statements with the adapter module as `m` (and _core imported), the
# arguments as sys.argv[4:]. $OUT holds what they print.
adapter_py() {
  OUT="$(python3 -I -c '
import importlib.util, sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import _core
spec = importlib.util.spec_from_file_location("adapter", sys.argv[1] + "/" + sys.argv[2] + ".py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
exec(sys.argv[3])
' "$ORCH_BIN/relock.d" "$@" 2>&1)"
}

# live_case <name> <tool> <function>: a test that runs only with ORCH_LIVE=1 and the tool installed.
live_case() {
  if [[ "${ORCH_LIVE:-}" != 1 ]]; then return 0; fi
  if ! command -v "$2" >/dev/null 2>&1; then
    printf 'skipped: %s not installed (%s)\n' "$2" "$1"
    return 0
  fi
  test_case "$1" "$3"
}

# ---------------------------------------------------------------------------------------------------------------------
# cargo (fixtures/relock/cargo)

# cargo_fixture [<fixture dir> [<subfolder>]]: the merge of target into ours, and a fake cargo that writes the after lock.
cargo_fixture() {
  local dir="${1:-$FIXTURES/cargo}"
  relock_fixture "$dir" ${2:+"$2"}
  relock_merge
  fake_manager cargo "$dir/after/Cargo.lock" Cargo.lock
}

cargo_copy() {
  cp -R "$FIXTURES/cargo" "$SANDBOX/fx"
}

lists_cargo_and_go() {
  run_in "$SANDBOX" "$RELOCK" --list
  assert_status 0 '--list'
  assert_out 'locks: Cargo.lock' 'the cargo lock'
  assert_out 'manifests: Cargo.toml' 'the cargo manifest'
  assert_out 'locks: go.sum' 'the go lock'
  assert_out 'manifests: go.mod' 'the go manifest'
  assert_out 'same pin on both sides: take the higher' 'go.mod takes the higher version'
}

cargo_reapplies_our_packages_on_the_target_lock() {
  cargo_fixture
  run_relock_merge Cargo.lock
  assert_status 0 'a cargo relock'
  assert_calls $'cargo update --workspace\ncargo update -p bitflags@1\ncargo update -p bitflags@2\ncargo update -p cfg-if@1
cargo update -p proc-macro2@1\ncargo update -p quote@1\ncargo update -p syn@2\ncargo update -p thiserror@1
cargo update -p thiserror-impl@1' \
    'the workspace first, then every copy of every package of our side that still exists (either was removed)'
  assert_same_file "$FAKE_MGR/cargo.seen.1" "$FIXTURES/cargo/target/Cargo.lock" 'cargo starts from the MERGE_HEAD lock'
  assert_staged Cargo.lock "$FIXTURES/cargo/after/Cargo.lock" 'the new lock is staged'
  assert_out 'relocked Cargo.lock (cargo): 8 re-applied, 0 dependencies moved' 'the summary line'
}

cargo_with_nothing_to_reapply_only_updates_the_workspace() {
  cargo_copy
  rm -rf "$SANDBOX/fx/ours" "$SANDBOX/fx/merged"
  cp -R "$SANDBOX/fx/base" "$SANDBOX/fx/ours"
  cp -R "$SANDBOX/fx/target" "$SANDBOX/fx/merged"
  rm -rf "$SANDBOX/fx/merged/src" "$SANDBOX/fx/merged/Cargo.lock"
  cp "$SANDBOX/fx/target/Cargo.lock" "$SANDBOX/fx/after/Cargo.lock"
  cargo_fixture "$SANDBOX/fx"
  run_relock_merge Cargo.lock
  assert_status 0 'our side changed no package'
  assert_calls 'cargo update --workspace' 'only the workspace is brought in line with the manifest'
  assert_out 'relocked Cargo.lock (cargo): 0 re-applied, 0 dependencies moved' 'the summary line'
}

cargo_names_the_compatible_range_of_each_copy() {
  adapter_py cargo '
pkgs = ["a", "b", "c", "d", "e"]
versions = {"a": {"1.2.3"}, "b": {"0.3.5", "2.0.0-rc.1"}, "c": {"0.0.7"}, "d": set(), "e": {"1.0.0+git.abc1234"}}
for argv in m.reconcile(pkgs, versions):
    print(" ".join(argv))
print(" ".join(m.verify()[0]))'
  assert_text "$OUT" $'cargo update --workspace\ncargo update -p a@1\ncargo update -p b@0.3\ncargo update -p b@2.0.0-rc.1
cargo update -p c@0.0.7\ncargo update -p e@1\ncargo update --workspace' \
    'a spec per copy: the major (0.minor before 1.0, the whole version before 0.1), a pre-release in full, none for a removed package'
}

cargo_parses_copies_edges_and_direct_dependencies() {
  adapter_py cargo '
for name, entry in sorted(m.parse(open(sys.argv[4]).read()).items()):
    print(name, ",".join(sorted(entry.versions)), "direct=%s" % entry.direct, "deps=" + ",".join(sorted(entry.deps)))' \
    "$FIXTURES/cargo/ours/Cargo.lock"
  assert_text "$OUT" 'bitflags 1.3.2,2.6.0 direct=True deps=
cfg-if 1.0.0 direct=True deps=
itoa 1.0.9 direct=True deps=
proc-macro2 1.0.107 direct=False deps=unicode-ident
quote 1.0.47 direct=False deps=proc-macro2
syn 2.0.119 direct=False deps=proc-macro2,quote,unicode-ident
thiserror 1.0.60 direct=True deps=thiserror-impl
thiserror-impl 1.0.60 direct=False deps=proc-macro2,quote,syn
unicode-ident 1.0.12 direct=False deps=' \
    'the package itself is no entry, what it lists is direct, two copies of bitflags are one entry'
}

cargo_parses_old_formats_and_git_sources() {
  adapter_py cargo '
text = """version = 3

[[package]]
name = "app"
version = "0.1.0"
dependencies = [
 "git-dep",
 "old-dep 1.0.0 (registry+https://github.com/rust-lang/crates.io-index)",
]

[[package]]
name = "git-dep"
version = "0.2.0"
source = "git+https://github.com/example/git-dep?branch=main#0123456789abcdef0123456789abcdef01234567"

[[package]]
name = "old-dep"
version = "1.0.0"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "x"
dependencies = [
 "git-dep 0.2.0 (git+https://github.com/example/git-dep?branch=main#0123456789abcdef0123456789abcdef01234567)",
]
"""
for name, entry in sorted(m.parse(text).items()):
    print(name, ",".join(sorted(entry.versions)), "direct=%s" % entry.direct, "deps=" + ",".join(sorted(entry.deps)))
for bad in ("[[package]\n", "x = 1\n"):
    try:
        m.parse(bad)
    except ValueError:
        print("ValueError")'
  assert_text "$OUT" 'git-dep 0.2.0+git.0123456 direct=True deps=
old-dep 1.0.0 direct=True deps=git-dep
ValueError
ValueError' \
    'a git source carries its commit in the version, "name version (source)" edges name the package, a non-lock is a ValueError'
}

cargo_downgrades_are_fatal() {
  cargo_fixture
  sed -i '/name = "bitflags"/{n;s/2.13.2/2.5.0/}' "$FAKE_MGR/cargo.after"
  run_relock_merge Cargo.lock
  assert_status 1 'bitflags below our side'
  assert_out 'downgrade: bitflags 2.5.0 < 2.6.0 (HEAD)' 'names it'
  cp "$FIXTURES/cargo/after/Cargo.lock" "$FAKE_MGR/cargo.after"
  sed -i '/name = "itoa"/{n;s/1.0.11/1.0.9/}' "$FAKE_MGR/cargo.after"
  run_relock_merge Cargo.lock
  assert_status 1 'itoa below the target'
  assert_out 'downgrade: itoa 1.0.9 < 1.0.11 (MERGE_HEAD)' 'names it'
}

cargo_moves_outside_the_closure_are_fatal() {
  cargo_fixture
  sed -i '/name = "unicode-ident"/{n;s/1.0.12/1.0.13/}' "$FAKE_MGR/cargo.after"
  run_relock_merge Cargo.lock
  assert_status 0 'unicode-ident is a dependency of proc-macro2'
  assert_out '8 re-applied, 1 dependencies moved' 'counts the move'
  cp "$FIXTURES/cargo/after/Cargo.lock" "$FAKE_MGR/cargo.after"
  sed -i '/name = "itoa"/{n;s/1.0.11/1.0.12/}' "$FAKE_MGR/cargo.after"
  run_relock_merge Cargo.lock
  assert_status 1 'itoa belongs to the target only'
  assert_out 'unrelated bump: itoa 1.0.11 -> 1.0.12' 'names it'
}

cargo_toml_edited_by_cargo_is_fatal() {
  cargo_fixture
  echo 'printf "\n" >>Cargo.toml' >"$FAKE_MGR/cargo.hook"
  run_relock_merge Cargo.lock
  assert_status 1 'Cargo.toml changed'
  assert_out 'manifest changed during the reconcile: Cargo.toml' 'names it'
}

cargo_removed_package_left_in_the_lock_is_fatal() {
  cargo_fixture
  cat >>"$FAKE_MGR/cargo.after" <<'LOCK'

[[package]]
name = "either"
version = "1.9.0"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "a26ae43d7bcc3b814de94796a5e736d4029efb0ee900c12e2d54c993ad1a1e07"
LOCK
  run_relock_merge Cargo.lock
  assert_status 1 'either is still locked'
  assert_out 'dropped removal: either 1.9.0 is still in the lock' 'names it'
}

cargo_unreadable_manifest_exits_1() {
  cargo_fixture
  printf '[package]\nname = "relock-demo"\n<<<<<<< HEAD\nversion = "0.1.0"\n=======\nversion = "0.1.1"\n>>>>>>> target\n' >"$REPO/Cargo.toml"
  run_relock_merge Cargo.lock
  assert_status 1 'conflict markers in Cargo.toml'
  assert_out 'manifest unresolved: Cargo.toml' 'names it'
  printf '[package\n' >"$REPO/Cargo.toml"
  run_relock_merge Cargo.lock
  assert_status 1 'Cargo.toml is not valid TOML'
  assert_out 'manifest unresolved: Cargo.toml' 'names it'
  assert_calls '' 'cargo did not run'
}

cargo_lock_in_a_subfolder() {
  cargo_fixture "$FIXTURES/cargo" rust/app
  run_relock_merge Cargo.lock
  assert_status 0 'a cargo lock in a monorepo'
  assert_out 'relocked Cargo.lock (cargo): 8 re-applied' 'the summary line'
  assert_staged Cargo.lock "$FIXTURES/cargo/after/Cargo.lock" 'the new lock is staged'
}

# Live: the real cargo. The lock of the target gets our side's packages, at whatever the registry has by now (never
# below ours), so the new lock is checked by what it must hold, not byte by byte.
lock_versions() { # <Cargo.lock>: one "name version" line per package
  python3 -I -c '
import sys, tomllib
with open(sys.argv[1], "rb") as f:
    for package in tomllib.load(f)["package"]:
        print(package["name"], package["version"])
' "$1"
}

at_least() { # <version> <minimum>
  [[ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" == "$2" ]]
}

live_cargo_relocks_with_the_real_cargo() {
  relock_fixture "$FIXTURES/cargo"
  relock_merge
  run_relock_merge Cargo.lock
  assert_status 0 'the real cargo'
  assert_out 'relocked Cargo.lock (cargo): 8 re-applied,' 'the list comes from the fixture locks'
  assert_staged Cargo.lock "$LOCKDIR/Cargo.lock" 'the new lock is staged'
  local versions bitflags thiserror
  versions="$(lock_versions "$LOCKDIR/Cargo.lock")"
  grep -qx 'itoa 1.0.11' <<<"$versions" || fail "the target's itoa bump is lost: $(grep '^itoa ' <<<"$versions")"
  grep -qx 'smallvec 1.13.0' <<<"$versions" || fail "the target's smallvec is not at its pin"
  grep -qx 'relock-demo 0.1.1' <<<"$versions" || fail "the package's own version is not the merged one"
  grep -qx 'bitflags 1.3.2' <<<"$versions" || fail 'the bitflags 1 copy is gone'
  grep -q '^cfg-if ' <<<"$versions" || fail 'our cfg-if is not in the lock'
  ! grep -q '^either ' <<<"$versions" || fail 'either, removed by our side, is still in the lock'
  bitflags="$(grep '^bitflags 2' <<<"$versions" | cut -d' ' -f2)"
  at_least "$bitflags" 2.6.0 || fail "bitflags $bitflags is below our 2.6.0"
  thiserror="$(grep '^thiserror ' <<<"$versions" | cut -d' ' -f2)"
  at_least "$thiserror" 1.0.60 || fail "thiserror $thiserror is below our 1.0.60"
}

# ---------------------------------------------------------------------------------------------------------------------
# go (fixtures/relock/go): go.sum is the lock, go.mod holds the versions and is rewritten by go mod tidy.

# go_fixture [<fixture dir> [<subfolder>]]: the merge of target into ours, and a fake go whose `mod tidy` writes the
# after go.sum and go.mod.
go_fixture() {
  local dir="${1:-$FIXTURES/go}"
  relock_fixture "$dir" ${2:+"$2"}
  relock_merge
  fake_manager go "$dir/after/go.sum" go.sum
  echo "cp '$dir/after/go.mod' go.mod" >"$FAKE_MGR/go.hook"
}

go_tidies_the_target_go_sum() {
  go_fixture
  run_relock_merge go.sum
  assert_status 0 'a go relock'
  assert_calls 'go mod tidy' 'go mod tidy, nothing else: the list is for the checks'
  assert_same_file "$FAKE_MGR/go.seen.1" "$FIXTURES/go/target/go.sum" 'go starts from the MERGE_HEAD go.sum'
  assert_staged go.sum "$FIXTURES/go/after/go.sum" 'the new go.sum is staged'
  assert_out 'relocked go.sum (go): 3 re-applied, 0 dependencies moved' 'uuid, x/text and pflag are re-applied'
}

go_with_nothing_to_reapply_still_tidies() {
  cp -R "$FIXTURES/go" "$SANDBOX/fx"
  rm -rf "$SANDBOX/fx/ours" "$SANDBOX/fx/merged"
  cp -R "$SANDBOX/fx/base" "$SANDBOX/fx/ours"
  cp -R "$SANDBOX/fx/target" "$SANDBOX/fx/merged"
  rm "$SANDBOX/fx/merged/go.sum"
  cp "$SANDBOX/fx/target/go.sum" "$SANDBOX/fx/after/go.sum"
  cp "$SANDBOX/fx/target/go.mod" "$SANDBOX/fx/after/go.mod"
  go_fixture "$SANDBOX/fx"
  run_relock_merge go.sum
  assert_status 0 'our side changed no module'
  assert_calls 'go mod tidy' 'the verify command is go mod tidy too'
  assert_out 'relocked go.sum (go): 0 re-applied, 0 dependencies moved' 'the summary line'
}

go_parses_require_blocks_and_indirect_markers() {
  adapter_py gomod '
text = """module example.com/app

go 1.24

require github.com/single/line v1.0.0

require (
	// direct dependencies
	github.com/a/b v1.2.3
	"github.com/quoted/mod" v0.1.0 // indirect
	github.com/inc/ompat v2.0.0+incompatible
	golang.org/x/text v0.0.0-20170915032832-14c0d48ead0c // indirect
)

replace github.com/a/b v1.2.3 => ../b

replace (
	github.com/c/d => github.com/e/f v1.0.0
)

exclude github.com/bad/mod v1.0.0

tool (
	golang.org/x/tools/cmd/stringer
)
"""
for name, entry in sorted(m.parse(text).items()):
    print(name, ",".join(sorted(entry.versions)), entry.direct, entry.deps)
try:
    m.parse("require github.com/a/b v1.0.0\n")
except ValueError:
    print("ValueError")'
  assert_text "$OUT" 'github.com/a/b v1.2.3 True None
github.com/inc/ompat v2.0.0+incompatible True None
github.com/quoted/mod v0.1.0 False None
github.com/single/line v1.0.0 True None
golang.org/x/text v0.0.0-20170915032832-14c0d48ead0c False None
ValueError' \
    'require lines of every form give a version and an indirect marker; replace, exclude and tool lines do not; a file without a module line is a ValueError'
}

go_direct_moves_are_fatal() {
  go_fixture
  echo "sed -i 's#rsc.io/quote v1.5.2#rsc.io/quote v1.5.3-pre1#' go.mod" >"$FAKE_MGR/go.hook"
  run_relock_merge go.sum
  assert_status 1 'tidy moved a direct dependency of the target'
  assert_out 'unrelated bump: rsc.io/quote v1.5.2 -> v1.5.3-pre1' 'names it'
}

go_indirect_moves_and_additions_are_allowed_and_counted() {
  go_fixture
  echo "cp '$FIXTURES/go/after/go.mod' go.mod; sed -i 's#rsc.io/sampler v1.3.1#rsc.io/sampler v1.99.99#' go.mod
printf 'require example.org/new v1.0.0 // indirect\n' >>go.mod" >"$FAKE_MGR/go.hook"
  run_relock_merge go.sum
  assert_status 0 'tidy moved an indirect dependency and added one'
  assert_out '3 re-applied, 2 dependencies moved' 'counts both'
}

go_downgrades_compare_pseudo_versions() {
  cp -R "$FIXTURES/go" "$SANDBOX/fx"
  local file
  for file in ours merged after; do
    sed -i 's#golang.org/x/text v0.3.8#golang.org/x/text v0.0.0-20180208041248-4e4a3210bb54#' "$SANDBOX/fx/$file/go.mod"
  done
  go_fixture "$SANDBOX/fx"
  echo "sed -i 's#golang.org/x/text v0.0.0-20180208041248-4e4a3210bb54#golang.org/x/text v0.0.0-20170915032832-14c0d48ead0c#' go.mod" >"$FAKE_MGR/go.hook"
  run_relock_merge go.sum
  assert_status 1 'the older pseudo-version of x/text'
  assert_out 'downgrade: golang.org/x/text v0.0.0-20170915032832-14c0d48ead0c < v0.0.0-20180208041248-4e4a3210bb54 (HEAD)' \
    'pseudo-versions order by their timestamp'
  echo "cp '$SANDBOX/fx/after/go.mod' go.mod; sed -i 's#golang.org/x/text v0.0.0-20180208041248-4e4a3210bb54#golang.org/x/text v0.3.8#' go.mod" \
    >"$FAKE_MGR/go.hook"
  run_relock_merge go.sum
  assert_status 0 'a release after the pseudo-version'
}

go_tidy_may_rewrite_go_mod_but_not_drop_our_module() {
  go_fixture
  echo "sed -i '/pflag/d' go.mod" >"$FAKE_MGR/go.hook"
  run_relock_merge go.sum
  assert_status 1 'tidy dropped pflag, which our side added'
  assert_out 'dropped: github.com/spf13/pflag v1.0.5 (HEAD) is not in the new lock' 'names it'
  assert_no_out 'manifest changed' 'go.mod is rewritten by tidy, so it is not guarded'
}

go_unresolved_go_mod_exits_1() {
  go_fixture
  printf 'module example.com/relock-demo\n<<<<<<< HEAD\ngo 1.24\n=======\ngo 1.23\n>>>>>>> target\n' >"$REPO/go.mod"
  run_relock_merge go.sum
  assert_status 1 'conflict markers in go.mod'
  assert_out 'manifest unresolved: go.mod' 'names it'
  assert_calls '' 'go did not run'
}

go_lock_in_a_subfolder() {
  go_fixture "$FIXTURES/go" services/api
  run_relock_merge go.sum
  assert_status 0 'a go module in a monorepo'
  assert_out 'relocked go.sum (go): 3 re-applied' 'versions are read from the go.mod next to the go.sum'
  assert_staged go.sum "$FIXTURES/go/after/go.sum" 'the new go.sum is staged'
}

live_go_relocks_with_the_real_go() {
  relock_fixture "$FIXTURES/go"
  relock_merge
  run_relock_merge go.sum
  assert_status 0 'the real go'
  assert_out 'relocked go.sum (go): 3 re-applied, 0 dependencies moved' 'the summary line'
  assert_staged go.sum "$FIXTURES/go/after/go.sum" 'go mod tidy writes the fixture go.sum'
  assert_same_file "$LOCKDIR/go.mod" "$FIXTURES/go/after/go.mod" 'and leaves the merged go.mod as it was'
}

test_case '--list names the cargo and go adapters and go.mod'"'"'s rule' lists_cargo_and_go
test_case 'cargo: update --workspace, then a spec per copy of our packages, on the MERGE_HEAD lock' cargo_reapplies_our_packages_on_the_target_lock
test_case 'cargo: nothing to re-apply runs update --workspace only' cargo_with_nothing_to_reapply_only_updates_the_workspace
test_case 'cargo: a spec names the compatible range of each copy' cargo_names_the_compatible_range_of_each_copy
test_case 'cargo: parses duplicate names, edges and direct dependencies' cargo_parses_copies_edges_and_direct_dependencies
test_case 'cargo: old lock formats and git sources' cargo_parses_old_formats_and_git_sources
test_case 'cargo: downgrades against HEAD and MERGE_HEAD are fatal' cargo_downgrades_are_fatal
test_case 'cargo: a move outside our packages'"'"' closure is fatal' cargo_moves_outside_the_closure_are_fatal
test_case 'cargo: a Cargo.toml edit during the run is fatal' cargo_toml_edited_by_cargo_is_fatal
test_case 'cargo: a removed package left in the lock is fatal' cargo_removed_package_left_in_the_lock_is_fatal
test_case 'cargo: an unresolved or invalid Cargo.toml exits 1' cargo_unreadable_manifest_exits_1
test_case 'cargo: a lock in a subfolder' cargo_lock_in_a_subfolder
test_case 'go: go mod tidy on the MERGE_HEAD go.sum, versions from go.mod' go_tidies_the_target_go_sum
test_case 'go: nothing to re-apply still runs go mod tidy' go_with_nothing_to_reapply_still_tidies
test_case 'go: parses require blocks, single lines and // indirect' go_parses_require_blocks_and_indirect_markers
test_case 'go: a direct dependency moved by tidy is fatal' go_direct_moves_are_fatal
test_case 'go: indirect moves and additions pass and are counted' go_indirect_moves_and_additions_are_allowed_and_counted
test_case 'go: pseudo-version downgrades are fatal' go_downgrades_compare_pseudo_versions
test_case 'go: go.mod may be rewritten, a dropped module of ours is fatal' go_tidy_may_rewrite_go_mod_but_not_drop_our_module
test_case 'go: an unresolved go.mod exits 1' go_unresolved_go_mod_exits_1
test_case 'go: a go.sum in a subfolder' go_lock_in_a_subfolder
if [[ "${ORCH_LIVE:-}" != 1 ]]; then
  echo 'skipped: the live cargo and go tests (ORCH_LIVE=1 runs them, with network)'
fi
live_case 'live: cargo relocks the fixture with the real cargo' cargo live_cargo_relocks_with_the_real_cargo
live_case 'live: go relocks the fixture with the real go' go live_go_relocks_with_the_real_go
finish
