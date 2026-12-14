#!/usr/bin/env bash
# Tests of the JavaScript adapters of bin/orch-relock: yarn classic (relock.d/yarn.py), yarn berry (relock.d/yarn_berry.py)
# and pnpm (relock.d/pnpm.py, lockfile v6 and v9). yarn and pnpm are not installed where these run: the managers are fakes
# (relock-lib.sh), and the fixtures are written from the documented lock formats (see each adapter's docstring).
source "$(dirname "${BASH_SOURCE[0]}")/relock-lib.sh"

# ---------------------------------------------------------------------------------------------------------------------
# The fixtures, one folder per lock format (fixtures/relock/yarn1, yarn-berry, pnpm/v9, pnpm/v6), all describing one
# scenario. base: lodash 4.17.20, mime-types, react 18.2.0, send (debug 2.6.9 with ms 2.0.0, and ms 2.1.3: two copies of
# ms) and underscore. ours adds axios (follow-redirects, form-data, asynckit, proxy-from-env, and a second range of
# mime-types) and the dev dependency @types/react (with @types/prop-types and csstype), bumps lodash to 4.17.21 in the
# lock only (package.json is untouched) and removes underscore. target bumps react to 18.3.1 and adds react-dom
# (with scheduler; react-dom has react as a peer). merged/ holds package.json as resolved by hand; after/ is the lock the
# manager would write. Our side's ten packages are re-applied; underscore is gone, so it is left to the install.

JS_PKGS='@types/prop-types @types/react asynckit axios csstype follow-redirects form-data lodash proxy-from-env'

# js_setup: sets what differs per format. JS_FORMAT is yarn1, berry, pnpm9 or pnpm6.
js_setup() {
  case "$JS_FORMAT" in
    yarn1)
      FX="$FIXTURES/yarn1" LOCK=yarn.lock MGR=yarn LABEL='yarn classic'
      CALLS_ALL="yarn install"$'\n'"yarn upgrade $JS_PKGS"
      CALLS_NONE='yarn install' ;;
    berry)
      FX="$FIXTURES/yarn-berry" LOCK=yarn.lock MGR=yarn LABEL='yarn berry'
      CALLS_ALL="yarn install --mode=update-lockfile"$'\n'"yarn up -R $JS_PKGS --mode=update-lockfile"
      CALLS_NONE='yarn install --mode=update-lockfile' ;;
    pnpm9)
      FX="$FIXTURES/pnpm/v9" LOCK=pnpm-lock.yaml MGR=pnpm LABEL=pnpm
      CALLS_ALL="pnpm install --lockfile-only"$'\n'"pnpm update $JS_PKGS --lockfile-only"
      CALLS_NONE='pnpm install --lockfile-only' ;;
    pnpm6)
      FX="$FIXTURES/pnpm/v6" LOCK=pnpm-lock.yaml MGR=pnpm LABEL=pnpm
      CALLS_ALL="pnpm install --lockfile-only"$'\n'"pnpm update $JS_PKGS --lockfile-only"
      CALLS_NONE='pnpm install --lockfile-only' ;;
  esac
}

# js_copy: FX becomes a copy of the fixture in the sandbox, to change before js_fixture.
js_copy() {
  cp -R "$FX" "$SANDBOX/fx"
  FX="$SANDBOX/fx"
}

# js_fixture: the merge of target into ours, and a fake manager that writes the after lock ($FAKE_MGR/<mgr>.after).
js_fixture() {
  relock_fixture "$FX"
  relock_merge
  fake_manager "$MGR" "$FX/after/$LOCK" "$LOCK"
}

# js_set_version <file> <name> <old> <new>: the lock text has <name> at <new> where it had <old> (a plain package name).
js_set_version() {
  local file="$1" name="$2" old="$3" new="$4"
  case "$JS_FORMAT" in
    yarn1) sed -i "/^\"\{0,1\}$name@/,/^\$/ s/^  version \"$old\"/  version \"$new\"/" "$file" ;;
    berry) sed -i "/^\"$name@/,/^\$/ s/^  version: $old\$/  version: $new/" "$file" ;;
    pnpm*) sed -i "s/\b$name@$old\b/$name@$new/g" "$file" ;;
  esac
}

# js_keep_underscore <file>: the lock text still holds underscore 1.13.6, which our side removed.
js_keep_underscore() {
  local file="$1" entry="$SANDBOX/underscore.entry"
  case "$JS_FORMAT" in
    yarn1) printf '\nunderscore@^1.13.0:\n  version "1.13.6"\n' >>"$file" ;;
    berry) printf '\n"underscore@npm:^1.13.0":\n  version: 1.13.6\n  resolution: "underscore@npm:1.13.6"\n' >>"$file" ;;
    pnpm9)
      printf '\n  underscore@1.13.6:\n    resolution: {integrity: sha512-x}\n' >"$entry"
      sed -i "/^packages:/r $entry" "$file" ;;
    pnpm6)
      printf '\n  /underscore@1.13.6:\n    resolution: {integrity: sha512-x}\n    dev: false\n' >"$entry"
      sed -i "/^packages:/r $entry" "$file" ;;
  esac
}

# js_depend_on_underscore <file>: the lock text says the project itself (not another package) depends on underscore.
js_depend_on_underscore() {
  case "$JS_FORMAT" in
    berry) sed -i '/^"app@workspace:\.":/,/^$/ s|^  languageName: unknown|    underscore: "npm:^1.13.0"\n  languageName: unknown|' "$1" ;;
    pnpm9) sed -i '0,/^    dependencies:$/ s//    dependencies:\n      underscore:\n        specifier: ^1.13.0\n        version: 1.13.6/' "$1" ;;
    pnpm6) sed -i 's/^dependencies:$/dependencies:\n  underscore:\n    specifier: ^1.13.0\n    version: 1.13.6/' "$1" ;;
  esac
}

js_reapplies_our_packages() {
  js_fixture
  run_relock_merge "$LOCK"
  assert_status 0 "$LABEL relock"
  assert_calls "$CALLS_ALL" 'the install, then our packages (underscore, which we removed, is left to the install)'
  assert_same_file "$FAKE_MGR/$MGR.seen.1" "$FX/target/$LOCK" 'the manager starts from the MERGE_HEAD lock'
  assert_staged "$LOCK" "$FX/after/$LOCK" 'the new lock is staged'
  assert_out "relocked $LOCK ($LABEL): 10 re-applied, 0 dependencies moved" 'the summary line names the right adapter'
}

js_with_nothing_to_reapply_only_installs() {
  js_copy
  rm -rf "$FX/ours" "$FX/merged"
  cp -R "$FX/base" "$FX/ours"
  cp "$FX/target/$LOCK" "$FX/after/$LOCK"
  js_fixture
  run_relock_merge "$LOCK"
  assert_status 0 'our side changed no package'
  assert_calls "$CALLS_NONE" 'only the install'
  assert_out '0 re-applied' 'the summary line'
}

js_downgrades_are_fatal() {
  js_fixture
  js_set_version "$FAKE_MGR/$MGR.after" lodash 4.17.21 4.17.19
  run_relock_merge "$LOCK"
  assert_status 1 'lodash below our side'
  assert_out 'downgrade: lodash 4.17.19 < 4.17.21 (HEAD)' 'names it'
  cp "$FX/after/$LOCK" "$FAKE_MGR/$MGR.after"
  js_set_version "$FAKE_MGR/$MGR.after" react 18.3.1 18.3.0
  run_relock_merge "$LOCK"
  assert_status 1 'react below the target'
  assert_out 'downgrade: react 18.3.0 < 18.3.1 (MERGE_HEAD)' 'names it'
}

js_copies_of_a_name_compare_their_highest() {
  js_fixture
  js_set_version "$FAKE_MGR/$MGR.after" ms 2.1.3 2.1.2
  run_relock_merge "$LOCK"
  assert_status 1 'the ms 2.1.3 copy went back'
  assert_out 'downgrade: ms 2.1.2 < 2.1.3 (MERGE_HEAD)' 'the highest of the ms copies, 2.0.0 does not hide it'
}

js_closure_follows_the_dependencies() {
  js_fixture
  js_set_version "$FAKE_MGR/$MGR.after" mime-db 1.52.0 1.53.0
  run_relock_merge "$LOCK"
  assert_status 0 'mime-db hangs off form-data through mime-types'
  assert_out '10 re-applied, 1 dependencies moved' 'counts the move'
  cp "$FX/after/$LOCK" "$FAKE_MGR/$MGR.after"
  js_set_version "$FAKE_MGR/$MGR.after" loose-envify 1.4.0 1.4.1
  run_relock_merge "$LOCK"
  assert_status 1 'loose-envify hangs off react, which is the target'"'"'s'
  assert_out 'unrelated bump: loose-envify 1.4.0 -> 1.4.1' 'names it'
}

js_manifest_edited_by_the_manager_is_fatal() {
  js_fixture
  echo 'printf "\n" >>package.json' >"$FAKE_MGR/$MGR.hook"
  run_relock_merge "$LOCK"
  assert_status 1 'package.json changed'
  assert_out 'manifest changed during the reconcile: package.json' 'names it'
}

js_a_removed_package_left_in_the_lock_is_fatal() {
  js_fixture
  js_keep_underscore "$FAKE_MGR/$MGR.after"
  run_relock_merge "$LOCK"
  assert_status 1 'underscore is still locked and nothing needs it'
  assert_out 'dropped removal: underscore 1.13.6 is still in the lock' 'names it'
}

js_a_removed_package_the_project_still_asks_for_stays() {
  js_fixture
  js_keep_underscore "$FAKE_MGR/$MGR.after"
  js_depend_on_underscore "$FAKE_MGR/$MGR.after"
  run_relock_merge "$LOCK"
  assert_status 0 'the lock says the project depends on underscore itself'
  assert_out '10 re-applied, 0 dependencies moved' 'the summary line'
}

# js_test <format> <description> <function>: a test case that runs the function for one lock format.
js_test() {
  local wrapper="run_$1_$3"
  eval "$wrapper() { JS_FORMAT=$1; js_setup; $3; }"
  test_case "$1: $2" "$wrapper"
}

# ---------------------------------------------------------------------------------------------------------------------
# What is special to one format.

lists_the_js_adapters() {
  run_in "$SANDBOX" "$RELOCK" --list
  assert_status 0 '--list'
  assert_out 'yarn classic' 'the yarn classic adapter'
  assert_out 'yarn berry' 'the yarn berry adapter'
  assert_out 'locks: yarn.lock' 'their lock'
  assert_out 'locks: pnpm-lock.yaml  manifests: package.json pnpm-workspace.yaml' 'the pnpm adapter'
}

pnpm_reads_the_last_document_of_a_two_document_lock() {
  JS_FORMAT=pnpm9
  js_setup
  js_copy
  printf '%s\n' '---' "lockfileVersion: '9.0'" '' 'importers:' '' '  .:' '    configDependencies: {}' \
    '    packageManagerDependencies:' '      pnpm:' '        specifier: 12.3.4' '        version: 12.3.4' '' 'packages:' '' \
    '  pnpm@12.3.4:' '    resolution: {integrity: sha512-x}' '' 'snapshots:' '' '  pnpm@12.3.4: {}' '---' >"$SANDBOX/boot.yaml"
  local side
  for side in base ours target after; do
    cat "$SANDBOX/boot.yaml" "$FX/$side/$LOCK" >"$SANDBOX/lock.new"
    mv "$SANDBOX/lock.new" "$FX/$side/$LOCK"
  done
  js_fixture
  run_relock_merge "$LOCK"
  assert_status 0 'a lock with a boot document in front'
  assert_out 'relocked pnpm-lock.yaml (pnpm): 10 re-applied, 0 dependencies moved' 'the boot document'"'"'s pnpm is no package'
  assert_staged "$LOCK" "$FX/after/$LOCK" 'the new lock is staged whole'
}

pnpm_next_to_a_workspace_file_updates_recursively() {
  JS_FORMAT=pnpm9
  js_setup
  js_copy
  local side
  for side in base ours target; do
    printf "packages:\n  - 'packages/*'\n" >"$FX/$side/pnpm-workspace.yaml"
  done
  js_fixture
  run_relock_merge "$LOCK"
  assert_status 0 'a pnpm workspace root'
  assert_calls "pnpm install --lockfile-only"$'\n'"pnpm update -r $JS_PKGS --lockfile-only" \
    'pnpm update runs in every workspace project, so a package only a member depends on moves too'
}

pnpm_older_lockfile_versions_exit_2() {
  JS_FORMAT=pnpm9
  js_setup
  js_copy
  local side
  for side in base ours target after; do
    sed -i "1s/.*/lockfileVersion: '5.4'/" "$FX/$side/$LOCK"
  done
  js_fixture
  run_relock_merge "$LOCK"
  assert_status 2 'lockfileVersion 5.4'
  assert_out 'lockfileVersion 5.4' 'says which version it does not read'
  assert_calls '' 'no manager ran'
}

# parse_lock <adapter file>: the lock text on stdin; $OUT gets one line per package: "<name> <versions> <direct> <deps>".
parse_lock() {
  OUT="$(python3 -I -c '
import importlib.util, sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
spec = importlib.util.spec_from_file_location("adapter", f"{sys.argv[1]}/{sys.argv[2]}.py")
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)
shown = {True: "direct", False: "indirect", None: "?"}
for name, entry in sorted(adapter.parse(sys.stdin.read()).items()):
    deps = "?" if entry.deps is None else ",".join(sorted(entry.deps)) or "-"
    print(name, ",".join(sorted(entry.versions)), shown[entry.direct], deps)
' "$ORCH_BIN/relock.d" "$1" 2>&1)"
  STATUS=$?
}

assert_parsed() { # <expected lines> <what>
  [[ "$OUT" == "$1" ]] || fail "$2: parse gave the lines above, wanted"$'\n'"$(sed 's/^/    /' <<<"$1")"
}

yarn_classic_parses_its_lock() {
  parse_lock yarn <<'LOCK'
# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.
# yarn lockfile v1


"@scope/a@^1.0.0", "@scope/a@^1.2.0":
  version "1.2.3"
  resolved "https://registry.yarnpkg.com/@scope/a/-/a-1.2.3.tgz#abc"
  integrity sha512-xyz
  dependencies:
    "@scope/b" "^2.0.0"
    c "1.x"
  optionalDependencies:
    fsevents "~2.3.2"

bar@^1.0.0, "foo@npm:bar@^1.0.0":
  version "1.0.0"
  resolved "https://registry.yarnpkg.com/bar/-/bar-1.0.0.tgz#abc"

c@1.x:
  version "1.5.0"

c@^2.0.0:
  version "2.1.0"
  dependencies:
    foo "npm:bar@^1.0.0"
LOCK
  assert_status 0 'parse'
  assert_parsed $'@scope/a 1.2.3 ? @scope/b,c,fsevents\nbar 1.0.0 ? -\nc 1.5.0,2.1.0 ? bar' \
    'scoped and multi-descriptor keys, optionalDependencies, an alias read as the package it names, two copies of c'
}

yarn_berry_parses_its_lock() {
  parse_lock yarn_berry <<'LOCK'
# This file is generated by running "yarn install" inside your project.
# Manual changes might be lost - proceed with caution!

__metadata:
  version: 8
  cacheKey: 10c0

"@scope/a@npm:^1.0.0, @scope/a@npm:^1.2.0":
  version: 1.2.3
  resolution: "@scope/a@npm:1.2.3"
  dependencies:
    "@scope/b": "npm:^2.0.0"
    c: "npm:1.x"
  peerDependencies:
    react: ^18.0.0
  peerDependenciesMeta:
    react:
      optional: true
  checksum: 10c0/abc
  languageName: node
  linkType: hard

"app@workspace:.":
  version: 0.0.0-use.local
  resolution: "app@workspace:."
  dependencies:
    "@scope/a": "npm:^1.0.0"
    typescript: "patch:typescript@npm%3A^5.3.3#optional!builtin<compat/typescript>"
  languageName: unknown
  linkType: soft

"c@npm:1.x":
  version: 1.5.0
  resolution: "c@npm:1.5.0"
  languageName: node
  linkType: hard

"foo@npm:bar@^1.0.0":
  version: "1.0"
  resolution: "bar@npm:1.0"
  languageName: node
  linkType: hard

"lib@workspace:packages/lib":
  version: 0.0.0-use.local
  resolution: "lib@workspace:packages/lib"
  dependencies:
    c: "npm:1.x"
  languageName: unknown
  linkType: soft

"typescript@npm:^5.3.3":
  version: 5.3.3
  resolution: "typescript@npm:5.3.3"
  bin:
    tsc: bin/tsc
  languageName: node
  linkType: hard

"typescript@patch:typescript@npm%3A^5.3.3#optional!builtin<compat/typescript>":
  version: 5.3.3
  resolution: "typescript@patch:typescript@npm%3A5.3.3#optional!builtin<compat/typescript>::version=5.3.3&hash=e012d7"
  bin:
    tsc: bin/tsc
  languageName: node
  linkType: hard
LOCK
  assert_status 0 'parse'
  assert_parsed $'@scope/a 1.2.3 direct @scope/b,c,react\nbar 1.0 indirect -\nc 1.5.0 direct -\ntypescript 5.3.3 direct -' \
    'peers are edges, the workspaces say what is direct and are no packages, the npm: and patch: entries of typescript are one, an alias is the package it names, a quoted version'
}

pnpm_v9_parses_its_lock() {
  parse_lock pnpm <<'LOCK'
---
lockfileVersion: '9.0'

importers:

  .:
    configDependencies: {}
    packageManagerDependencies:
      pnpm:
        specifier: 12.3.4
        version: 12.3.4

packages:

  pnpm@12.3.4:
    resolution: {integrity: sha512-aaa}

snapshots:

  pnpm@12.3.4: {}
---
lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      '@scope/a':
        specifier: ^1.0.0
        version: 1.2.3(host@5.0.0)
      alias:
        specifier: npm:bar@^1.0.0
        version: bar@1.0.0
      lib:
        specifier: workspace:*
        version: link:packages/lib
    devDependencies:
      host:
        specifier: ^5.0.0
        version: 5.0.0

  packages/lib:
    dependencies:
      c:
        specifier: ^2.0.0
        version: 2.1.0

packages:

  '@scope/a@1.2.3':
    resolution: {integrity: sha512-bbb}
    peerDependencies:
      host: '>=4'

  bar@1.0.0:
    resolution: {integrity: sha512-ccc}

  c@2.1.0:
    resolution: {integrity: sha512-ddd}

  host@5.0.0:
    resolution: {integrity: sha512-eee}

snapshots:

  '@scope/a@1.2.3(host@5.0.0)':
    dependencies:
      alias: bar@1.0.0
      c: 2.1.0
      host: 5.0.0
    optionalDependencies:
      fsevents: 2.3.3

  bar@1.0.0: {}

  c@2.1.0: {}

  host@5.0.0: {}
LOCK
  assert_status 0 'parse'
  assert_parsed $'@scope/a 1.2.3 direct bar,c,fsevents,host\nbar 1.0.0 direct -\nc 2.1.0 direct -\nhost 5.0.0 direct -' \
    'the project document only, versions from packages, edges from the snapshots, aliases and the importers of every project'
}

pnpm_v6_parses_its_lock() {
  parse_lock pnpm <<'LOCK'
lockfileVersion: '6.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

dependencies:
  '@scope/a':
    specifier: ^1.0.0
    version: 1.2.3(host@5.0.0)
  alias:
    specifier: npm:bar@^1.0.0
    version: /bar@1.0.0

devDependencies:
  host:
    specifier: ^5.0.0
    version: 5.0.0

packages:

  /@scope/a@1.2.3(host@4.0.0):
    resolution: {integrity: sha512-bbb}
    dependencies:
      host: 4.0.0
    dev: false

  /@scope/a@1.2.3(host@5.0.0):
    resolution: {integrity: sha512-bbb}
    peerDependencies:
      host: '>=4'
    dependencies:
      alias: /bar@1.0.0
      c: 2.1.0
      host: 5.0.0
    optionalDependencies:
      fsevents: 2.3.3
    dev: false

  /bar@1.0.0:
    resolution: {integrity: sha512-ccc}
    dev: false

  /c@2.1.0:
    resolution: {integrity: sha512-ddd}
    dev: false

  /host@4.0.0:
    resolution: {integrity: sha512-fff}
    dev: false

  /host@5.0.0:
    resolution: {integrity: sha512-eee}
    dev: true
LOCK
  assert_status 0 'parse'
  assert_parsed $'@scope/a 1.2.3 direct bar,c,fsevents,host\nbar 1.0.0 direct -\nc 2.1.0 indirect -\nhost 4.0.0,5.0.0 direct -' \
    'keys with a leading slash, peer suffixes folded into one version, two copies of host'
}

# ---------------------------------------------------------------------------------------------------------------------

for format in yarn1 berry pnpm9 pnpm6; do
  js_test "$format" 're-applies our packages on the MERGE_HEAD lock, after an install' js_reapplies_our_packages
  js_test "$format" 'nothing to re-apply runs the install only' js_with_nothing_to_reapply_only_installs
  js_test "$format" 'downgrades against HEAD and MERGE_HEAD are fatal' js_downgrades_are_fatal
  js_test "$format" 'copies of one name compare their highest version' js_copies_of_a_name_compare_their_highest
  js_test "$format" 'a move in the closure of our packages passes, an unrelated one is fatal' js_closure_follows_the_dependencies
  js_test "$format" 'a package.json edit during the run is fatal' js_manifest_edited_by_the_manager_is_fatal
  js_test "$format" 'a removed package left in the lock is fatal' js_a_removed_package_left_in_the_lock_is_fatal
done
for format in berry pnpm9 pnpm6; do
  js_test "$format" 'a removed package the project itself still depends on is not dropped' js_a_removed_package_the_project_still_asks_for_stays
done
test_case '--list names the yarn classic, yarn berry and pnpm adapters' lists_the_js_adapters
test_case 'pnpm: the project document is the last one of a two-document lock' pnpm_reads_the_last_document_of_a_two_document_lock
test_case 'pnpm: next to a pnpm-workspace.yaml the update is recursive' pnpm_next_to_a_workspace_file_updates_recursively
test_case 'pnpm: a lockfileVersion older than 6 exits 2' pnpm_older_lockfile_versions_exit_2
test_case 'yarn classic: parses keys, optionalDependencies and aliases' yarn_classic_parses_its_lock
test_case 'yarn berry: parses entries, workspaces, patches and peers' yarn_berry_parses_its_lock
test_case 'pnpm v9: parses packages, snapshots, importers and two documents' pnpm_v9_parses_its_lock
test_case 'pnpm v6: parses slash keys and peer suffixes' pnpm_v6_parses_its_lock
finish
