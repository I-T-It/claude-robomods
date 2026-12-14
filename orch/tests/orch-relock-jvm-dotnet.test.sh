#!/usr/bin/env bash
# Tests of the gradle, nuget and maven adapters of bin/orch-relock. Gradle and Maven are fake-only (gradle is not
# installed here; Maven has no lock). NuGet also has an opt-in live case with the real dotnet: ORCH_LIVE=1 (needs network).
source "$(dirname "${BASH_SOURCE[0]}")/relock-lib.sh"

# ---------------------------------------------------------------------------------------------------------------------
# gradle (fixtures/relock/gradle). Our side bumps commons-lang3 and adds okhttp (with okio, okio-jvm, kotlin-stdlib);
# the target bumps guava and slf4j-api. build.gradle conflicts, so merged/build.gradle holds both sides' lines. Every
# side has a gradlew stand-in: it records its folder and argv[0], then calls `fake-gradle`, the manager the tests script.

gradle_dependencies_line='fake-gradle dependencies --update-locks com.squareup.okhttp3:okhttp,com.squareup.okio:okio,com.squareup.okio:okio-jvm,org.apache.commons:commons-lang3,org.jetbrains.kotlin:kotlin-stdlib'

# gradle_fixture [<fixture dir> [<after lock> [<lock path in the build root>]]]: the merge of target into ours, and a fake
# gradle that writes the after lock at <lock path> (relative to the folder gradlew runs in: the build root).
gradle_fixture() {
  local dir="${1:-$FIXTURES/gradle}" after="${2:-}" lock="${3:-gradle.lockfile}"
  [[ -n "$after" ]] || after="$dir/after/gradle.lockfile"
  relock_fixture "$dir"
  relock_merge
  fake_manager fake-gradle "$after" "$lock"
}

gradle_copy() {
  cp -R "$FIXTURES/gradle" "$SANDBOX/fx"
}

# gradle_subproject_copy: build.gradle and gradle.lockfile move into the subproject app/ of every side.
gradle_subproject_copy() {
  gradle_copy
  local side
  for side in base ours target merged after; do
    mkdir -p "$SANDBOX/fx/$side/app"
    [[ -f "$SANDBOX/fx/$side/build.gradle" ]] && mv "$SANDBOX/fx/$side/build.gradle" "$SANDBOX/fx/$side/app/"
    [[ -f "$SANDBOX/fx/$side/gradle.lockfile" ]] && mv "$SANDBOX/fx/$side/gradle.lockfile" "$SANDBOX/fx/$side/app/"
  done
  for side in base ours target; do printf "include 'app'\n" >>"$SANDBOX/fx/$side/settings.gradle"; done
}

# gradle_legacy_copy: the lock is gradle/dependency-locks/compileClasspath.lockfile, in the legacy one-line-per-module
# format (no configurations, no empty= line).
gradle_legacy_copy() {
  gradle_copy
  local side
  for side in base ours target after; do
    mkdir -p "$SANDBOX/fx/$side/gradle/dependency-locks"
    sed -E 's/=.*//; /^empty$/d' "$SANDBOX/fx/$side/gradle.lockfile" >"$SANDBOX/fx/$side/gradle/dependency-locks/compileClasspath.lockfile"
    rm "$SANDBOX/fx/$side/gradle.lockfile"
  done
}

assert_gradlew_ran_in() { # <dir> <what>
  local want got argv0
  want="$(cd "$1" && pwd -P)"
  got="$(sort -u "$FAKE_MGR/gradlew.cwd" 2>/dev/null)"
  [[ "$got" == "$want" ]] || fail "$2: gradlew ran in '$got', wanted '$want'"
  argv0="$(sort -u "$FAKE_MGR/gradlew.argv0" 2>/dev/null)"
  [[ "$argv0" == ./gradlew ]] || fail "$2: gradlew was called as '$argv0', wanted ./gradlew"
}

gradle_updates_our_modules_on_the_target_lock() {
  gradle_fixture
  run_relock_merge gradle.lockfile
  assert_status 0 'a gradle relock'
  assert_calls "$gradle_dependencies_line" \
    'dependencies --update-locks gets our modules: a bump, an added module and its dependencies'
  assert_same_file "$FAKE_MGR/fake-gradle.seen.1" "$FIXTURES/gradle/target/gradle.lockfile" 'gradle starts from the MERGE_HEAD lock'
  assert_staged gradle.lockfile "$FIXTURES/gradle/after/gradle.lockfile" 'the new lock is staged'
  assert_gradlew_ran_in "$REPO" 'gradlew runs in the build root'
  assert_out 'relocked gradle.lockfile (gradle): 5 re-applied, 0 dependencies moved' 'the summary line'
}

gradle_with_nothing_to_reapply_only_resolves() {
  gradle_copy
  rm -rf "$SANDBOX/fx/ours" "$SANDBOX/fx/merged"
  cp -R "$SANDBOX/fx/base" "$SANDBOX/fx/ours"
  cp "$SANDBOX/fx/target/gradle.lockfile" "$SANDBOX/fx/after/gradle.lockfile"
  gradle_fixture "$SANDBOX/fx"
  run_relock_merge gradle.lockfile
  assert_status 0 'our side changed no module'
  assert_calls 'fake-gradle dependencies' 'only the dependencies task, to check the lock'
  assert_out 'relocked gradle.lockfile (gradle): 0 re-applied' 'the summary line'
}

gradle_a_module_our_side_removed_is_listed_too() {
  gradle_copy
  sed -i '/commons-lang3/d' "$SANDBOX/fx/ours/gradle.lockfile" "$SANDBOX/fx/ours/build.gradle" \
    "$SANDBOX/fx/merged/build.gradle" "$SANDBOX/fx/after/gradle.lockfile"
  gradle_fixture "$SANDBOX/fx"
  run_relock_merge gradle.lockfile
  assert_status 0 'our side removed commons-lang3'
  assert_calls "$gradle_dependencies_line" 'the removed module is let go of too, so the target lock stops asking for it'
  assert_out '5 re-applied' 'the removal counts as re-applied'
}

gradle_unlisted_moves_are_printed_not_fatal() {
  gradle_fixture
  sed -i 's/failureaccess:1.0.1/failureaccess:1.0.2/' "$FAKE_MGR/fake-gradle.after"
  run_relock_merge gradle.lockfile
  assert_status 0 'gradle moved a module nobody listed'
  assert_out 'moved without a known cause: com.google.guava:failureaccess 1.0.1 -> 1.0.2' 'it says what moved'
  assert_out '5 re-applied, 1 dependencies moved' 'the move is counted'
  sed -i 's/slf4j-api:2.0.9=compileClasspath,runtimeClasspath,testCompileClasspath,testRuntimeClasspath/&\norg.slf4j:slf4j-api:1.7.36=testRuntimeClasspath/' \
    "$FAKE_MGR/fake-gradle.after"
  run_relock_merge gradle.lockfile
  assert_status 0 'a module locked at two versions'
  assert_out 'org.slf4j:slf4j-api 2.0.9 -> 1.7.36,2.0.9' 'both versions are shown'
}

gradle_downgrades_are_fatal() {
  gradle_fixture
  sed -i 's/commons-lang3:3.14.0/commons-lang3:3.13.0/' "$FAKE_MGR/fake-gradle.after"
  run_relock_merge gradle.lockfile
  assert_status 1 'commons-lang3 below our side'
  assert_out 'downgrade: org.apache.commons:commons-lang3 3.13.0 < 3.14.0 (HEAD)' 'names it'
  cp "$FIXTURES/gradle/after/gradle.lockfile" "$FAKE_MGR/fake-gradle.after"
  sed -i 's/guava:32.1.3-jre/guava:32.1.2-jre/' "$FAKE_MGR/fake-gradle.after"
  run_relock_merge gradle.lockfile
  assert_status 1 'guava below the target'
  assert_out 'downgrade: com.google.guava:guava 32.1.2-jre < 32.1.3-jre (MERGE_HEAD)' 'names it'
  cp "$FIXTURES/gradle/after/gradle.lockfile" "$FAKE_MGR/fake-gradle.after"
  sed -i 's/kotlin-stdlib:1.9.10/kotlin-stdlib:1.9.10-RC/' "$FAKE_MGR/fake-gradle.after"
  run_relock_merge gradle.lockfile
  assert_status 1 'a release candidate is below the release (Maven ordering)'
  assert_out 'downgrade: org.jetbrains.kotlin:kotlin-stdlib 1.9.10-RC < 1.9.10 (HEAD)' 'names it'
}

gradle_manifests_are_guarded() {
  gradle_fixture
  echo 'printf "\n" >>build.gradle' >"$FAKE_MGR/fake-gradle.hook"
  run_relock_merge gradle.lockfile
  assert_status 1 'build.gradle changed during the run'
  assert_out 'manifest changed during the reconcile: build.gradle' 'names it'
  rm "$FAKE_MGR/fake-gradle.hook"
  printf 'dependencies {\n<<<<<<< HEAD\n=======\n>>>>>>> target\n}\n' >"$REPO/build.gradle"
  run_relock_merge gradle.lockfile
  assert_status 1 'conflict markers in build.gradle'
  assert_out 'manifest unresolved: build.gradle' 'names it'
  cp "$FIXTURES/gradle/merged/build.gradle" "$REPO/build.gradle"
  printf '[versions\n' >"$REPO/gradle/libs.versions.toml"
  run_relock_merge gradle.lockfile
  assert_status 1 'the version catalog is not valid TOML'
  assert_out 'manifest unresolved: gradle/libs.versions.toml' 'names it'
}

gradle_in_a_subproject_runs_from_the_root_with_p() {
  gradle_subproject_copy
  gradle_fixture "$SANDBOX/fx" "$SANDBOX/fx/after/app/gradle.lockfile" app/gradle.lockfile
  run_relock_merge app/gradle.lockfile
  assert_status 0 'a subproject lock'
  assert_calls "${gradle_dependencies_line/dependencies/-p app dependencies}" 'the subproject is selected with -p'
  assert_gradlew_ran_in "$REPO" 'gradlew runs in the build root, above the subproject'
  assert_staged app/gradle.lockfile "$SANDBOX/fx/after/app/gradle.lockfile" 'the subproject lock is staged'
  assert_out 'relocked app/gradle.lockfile (gradle): 5 re-applied' 'the summary line'
  printf '[versions\n' >"$REPO/gradle/libs.versions.toml"
  run_relock_merge app/gradle.lockfile
  assert_status 1 'the root version catalog is a manifest of the subproject'
  assert_out 'manifest unresolved: ../gradle/libs.versions.toml' 'names it'
}

gradle_legacy_lock_runs_from_the_build_root() {
  gradle_legacy_copy
  local lock=gradle/dependency-locks/compileClasspath.lockfile
  gradle_fixture "$SANDBOX/fx" "$SANDBOX/fx/after/$lock" "$lock"
  run_relock_merge "$lock"
  assert_status 0 'a legacy lock'
  assert_calls "$gradle_dependencies_line" 'the same command, run from the project, not from the lock folder'
  assert_gradlew_ran_in "$REPO" 'gradlew runs in the build root, two levels above the lock'
  assert_staged "$lock" "$SANDBOX/fx/after/$lock" 'the legacy lock is staged'
  assert_out "relocked $lock (gradle): 5 re-applied, 0 dependencies moved" 'the summary line'
  printf 'dependencies {\n<<<<<<< HEAD\n=======\n>>>>>>> target\n}\n' >"$REPO/build.gradle"
  run_relock_merge "$lock"
  assert_status 1 'the project'"'"'s build.gradle is a manifest of the legacy lock'
  assert_out 'manifest unresolved: ../../build.gradle' 'names it'
}

gradle_reads_the_settings_lock_and_only_its_own_names() {
  gradle_copy
  local side
  for side in base ours target after; do mv "$SANDBOX/fx/$side/gradle.lockfile" "$SANDBOX/fx/$side/settings-gradle.lockfile"; done
  gradle_fixture "$SANDBOX/fx" "$SANDBOX/fx/after/settings-gradle.lockfile" settings-gradle.lockfile
  run_relock_merge settings-gradle.lockfile
  assert_status 0 'settings-gradle.lockfile'
  assert_out 'relocked settings-gradle.lockfile (gradle): 5 re-applied' 'the summary line'
  run_in "$REPO" "$RELOCK" other.lockfile --take MERGE_HEAD --reapply base HEAD
  assert_status 2 'a lockfile with another name'
  assert_out 'no adapter for other.lockfile; supported:' 'the message'
  assert_out 'gradle/dependency-locks/*.lockfile' 'names the legacy pattern'
}

# gradle_rename_lock_copy <name>: gradle_copy, with the lock called <name> on every side.
gradle_rename_lock_copy() {
  gradle_copy
  local side
  for side in base ours target after; do mv "$SANDBOX/fx/$side/gradle.lockfile" "$SANDBOX/fx/$side/$1"; done
}

gradle_buildscript_lock_resolves_the_build_environment() {
  gradle_rename_lock_copy buildscript-gradle.lockfile
  gradle_fixture "$SANDBOX/fx" "$SANDBOX/fx/after/buildscript-gradle.lockfile" buildscript-gradle.lockfile
  run_relock_merge buildscript-gradle.lockfile
  assert_status 0 'buildscript-gradle.lockfile'
  assert_calls "${gradle_dependencies_line/dependencies/buildEnvironment}" 'the buildEnvironment task resolves the build script classpath'
  assert_out 'relocked buildscript-gradle.lockfile (gradle): 5 re-applied' 'the summary line'
}

gradle_buildscript_lock_with_nothing_to_reapply_only_resolves() {
  gradle_rename_lock_copy buildscript-gradle.lockfile
  rm -rf "$SANDBOX/fx/ours" "$SANDBOX/fx/merged"
  cp -R "$SANDBOX/fx/base" "$SANDBOX/fx/ours"
  cp "$SANDBOX/fx/target/buildscript-gradle.lockfile" "$SANDBOX/fx/after/buildscript-gradle.lockfile"
  gradle_fixture "$SANDBOX/fx" "$SANDBOX/fx/after/buildscript-gradle.lockfile" buildscript-gradle.lockfile
  run_relock_merge buildscript-gradle.lockfile
  assert_status 0 'our side changed no module'
  assert_calls 'fake-gradle buildEnvironment' 'only the buildEnvironment task, to check the lock'
}

gradle_migrating_a_legacy_lock_says_so() {
  gradle_legacy_copy
  local lock=gradle/dependency-locks/compileClasspath.lockfile
  relock_fixture "$SANDBOX/fx"
  relock_merge
  fake_manager fake-gradle
  cat >"$FAKE_MGR/fake-gradle.hook" <<'HOOK'
rm gradle/dependency-locks/compileClasspath.lockfile
printf 'org.slf4j:slf4j-api:2.0.9=compileClasspath\n' >gradle.lockfile
HOOK
  run_relock_merge "$lock"
  assert_status 1 'gradle moved the legacy lock into gradle.lockfile'
  assert_out 'gradle migrated the legacy lock to gradle.lockfile; commit the migration first' 'it says what happened'
  assert_no_out 'is missing after the reconcile' 'not the generic message'
  rm "$REPO/gradle.lockfile"
  echo 'rm gradle/dependency-locks/compileClasspath.lockfile' >"$FAKE_MGR/fake-gradle.hook"
  run_relock_merge "$lock"
  assert_status 1 'the lock is gone and nothing replaced it'
  assert_out 'gradle/dependency-locks/compileClasspath.lockfile is missing after the reconcile' 'the generic message'
}

gradle_marks_the_settings_lock_as_unverified() {
  run_in "$SANDBOX" "$RELOCK" --list
  assert_status 0 '--list'
  assert_out '    note: settings-gradle.lockfile is unverified' 'the note under the gradle line'
}

gradle_without_a_wrapper_exits_2_and_run_prefixes_it() {
  gradle_copy
  local side
  for side in base ours target; do rm "$SANDBOX/fx/$side/gradlew"; done
  gradle_fixture "$SANDBOX/fx"
  run_relock_merge gradle.lockfile
  assert_status 2 'no gradlew anywhere above the lock'
  assert_out './gradlew not found; pass --run' 'it says what to do'
  assert_calls '' 'gradle did not run'
  cp "$FIXTURES/gradle/ours/gradlew" "$REPO/gradlew"
  run_relock_merge gradle.lockfile --run 'env GRADLE_OPTS=-Xmx1g'
  assert_status 0 'the wrapper and a --run prefix'
  assert_calls "$gradle_dependencies_line" 'the prefix goes in front of ./gradlew'
}

# ---------------------------------------------------------------------------------------------------------------------
# nuget (fixtures/relock/nuget), generated with dotnet 9: App (net9.0, lock version 2) refers to Lib, which uses Polly;
# Directory.Packages.props (central package management with transitive pinning) sits one folder above App. The lock holds
# a Direct, Transitive, Project and two CentralTransitive entries. Our side bumps Newtonsoft.Json and adds Dapper; the
# target bumps Polly (and so Polly.Core) and the Serilog pin. Both add lines at the end of Directory.Packages.props, so
# it conflicts and merged/ holds the hand-merged one.

# nuget_repo [<fixture dir>]: the merge of target into ours; $LOCKDIR (and $FIXTURE_SUB) then name the App folder.
nuget_repo() {
  relock_fixture "${1:-$FIXTURES/nuget}"
  relock_merge
  FIXTURE_SUB=App LOCKDIR="$REPO/App"
}

# nuget_fixture [<fixture dir>]: nuget_repo, and a fake dotnet that writes the after lock.
nuget_fixture() {
  local dir="${1:-$FIXTURES/nuget}"
  nuget_repo "$dir"
  fake_manager dotnet "$dir/after/App/packages.lock.json" packages.lock.json
}

nuget_copy() {
  cp -R "$FIXTURES/nuget" "$SANDBOX/fx"
}

nuget_restores_with_force_evaluate_and_checks_our_packages() {
  nuget_fixture
  run_relock_merge packages.lock.json
  assert_status 0 'a nuget relock'
  assert_calls 'dotnet restore --force-evaluate -p:RestoreLockedMode=false' \
    'one restore that re-evaluates, with locked mode off; the list is for the checks'
  assert_same_file "$FAKE_MGR/dotnet.seen.1" "$FIXTURES/nuget/target/App/packages.lock.json" 'dotnet starts from the MERGE_HEAD lock'
  assert_staged packages.lock.json "$FIXTURES/nuget/after/App/packages.lock.json" 'the new lock is staged'
  assert_out 'relocked packages.lock.json (nuget): 2 re-applied, 0 dependencies moved' 'a bump and an addition'
}

nuget_with_nothing_to_reapply_runs_a_plain_restore() {
  nuget_copy
  rm -rf "$SANDBOX/fx/ours" "$SANDBOX/fx/merged"
  cp -R "$SANDBOX/fx/base" "$SANDBOX/fx/ours"
  cp "$SANDBOX/fx/target/App/packages.lock.json" "$SANDBOX/fx/after/App/packages.lock.json"
  nuget_fixture "$SANDBOX/fx"
  run_relock_merge packages.lock.json
  assert_status 0 'our side changed no package'
  assert_calls 'dotnet restore' 'a plain restore, which keeps the repo'"'"'s own locked mode'
  assert_out 'relocked packages.lock.json (nuget): 0 re-applied, 0 dependencies moved' 'the summary line'
}

nuget_downgrades_are_fatal() {
  nuget_fixture
  json_edit "$FAKE_MGR/dotnet.after" 'd["dependencies"]["net9.0"]["Newtonsoft.Json"]["resolved"] = "13.0.1"'
  run_relock_merge packages.lock.json
  assert_status 1 'Newtonsoft.Json below our side'
  assert_out 'downgrade: Newtonsoft.Json 13.0.1 < 13.0.3 (HEAD)' 'names it'
  cp "$FIXTURES/nuget/after/App/packages.lock.json" "$FAKE_MGR/dotnet.after"
  json_edit "$FAKE_MGR/dotnet.after" 'd["dependencies"]["net9.0"]["Serilog"]["resolved"] = "2.12.0"'
  run_relock_merge packages.lock.json
  assert_status 1 'the central Serilog pin below the target'
  assert_out 'downgrade: Serilog 2.12.0 < 3.0.1 (MERGE_HEAD)' 'names it'
}

nuget_target_frameworks_compare_their_highest() {
  nuget_fixture
  json_edit "$FAKE_MGR/dotnet.after" '
import copy
d["dependencies"]["net8.0"] = copy.deepcopy(d["dependencies"]["net9.0"])
d["dependencies"]["net8.0"]["Newtonsoft.Json"]["resolved"] = "13.0.1"'
  run_relock_merge packages.lock.json
  assert_status 0 'one framework still resolves 13.0.3'
  assert_out '2 re-applied' 'the highest version of the two frameworks counts'
  json_edit "$FAKE_MGR/dotnet.after" 'd["dependencies"]["net9.0"]["Newtonsoft.Json"]["resolved"] = "13.0.2"'
  run_relock_merge packages.lock.json
  assert_status 1 'both frameworks below our side'
  assert_out 'downgrade: Newtonsoft.Json 13.0.2 < 13.0.3 (HEAD)' 'the highest of the two'
}

nuget_unrelated_bumps_are_fatal_outside_the_closure() {
  nuget_fixture
  json_edit "$FAKE_MGR/dotnet.after" 'd["dependencies"]["net9.0"]["Serilog.Sinks.File"]["resolved"] = "5.0.1"'
  run_relock_merge packages.lock.json
  assert_status 1 'Serilog.Sinks.File is no dependency of Dapper or Newtonsoft.Json'
  assert_out 'unrelated bump: Serilog.Sinks.File 5.0.0 -> 5.0.1' 'names it'
  cp "$FIXTURES/nuget/after/App/packages.lock.json" "$FAKE_MGR/dotnet.after"
  json_edit "$FAKE_MGR/dotnet.after" '
d["dependencies"]["net9.0"]["Polly.Core"]["resolved"] = "8.4.1"
d["dependencies"]["net9.0"]["Dapper"]["dependencies"] = {"polly.core": "8.4.0"}'
  run_relock_merge packages.lock.json
  assert_status 0 'Polly.Core is a dependency of Dapper, named in another case'
  assert_out '2 re-applied, 1 dependencies moved' 'counts the move'
}

nuget_a_package_left_in_the_lock_is_dropped_removal_unless_something_needs_it() {
  nuget_copy
  json_edit "$SANDBOX/fx/ours/App/packages.lock.json" '
del d["dependencies"]["net9.0"]["Newtonsoft.Json"]
for name in ("Polly", "Polly.Core"):
    del d["dependencies"]["net9.0"][name]
d["dependencies"]["net9.0"]["lib"]["dependencies"] = {}'
  nuget_fixture "$SANDBOX/fx"
  json_edit "$FAKE_MGR/dotnet.after" '
d["dependencies"]["net9.0"]["Newtonsoft.Json"]["type"] = "Transitive"
del d["dependencies"]["net9.0"]["Newtonsoft.Json"]["requested"]'
  run_relock_merge packages.lock.json
  assert_status 1 'Newtonsoft.Json is still locked and nothing needs it'
  assert_out 'dropped removal: Newtonsoft.Json 13.0.3 is still in the lock' 'names it'
  assert_no_out 'dropped removal: Polly' 'the Lib project still asks for Polly, and Polly for Polly.Core'
}

nuget_manifests_include_the_nearest_directory_packages_props() {
  nuget_fixture
  printf '<Project>\n<<<<<<< HEAD\n=======\n>>>>>>> target\n</Project>\n' >"$REPO/Directory.Packages.props"
  run_relock_merge packages.lock.json
  assert_status 1 'conflict markers one folder above the lock'
  assert_out 'manifest unresolved: ../Directory.Packages.props' 'names it'
  cp "$FIXTURES/nuget/merged/Directory.Packages.props" "$REPO/Directory.Packages.props"
  printf '<Project>\n<<<<<<< HEAD\n</Project>\n' >"$REPO/App/App.csproj"
  run_relock_merge packages.lock.json
  assert_status 1 'conflict markers in the project file'
  assert_out 'manifest unresolved: App.csproj' 'names it'
  cp "$FIXTURES/nuget/ours/App/App.csproj" "$REPO/App/App.csproj"
  echo 'printf "\n" >>../Directory.Packages.props' >"$FAKE_MGR/dotnet.hook"
  run_relock_merge packages.lock.json
  assert_status 1 'dotnet edited Directory.Packages.props'
  assert_out 'manifest changed during the reconcile: ../Directory.Packages.props' 'names it'
  echo 'printf "\n" >>App.csproj' >"$FAKE_MGR/dotnet.hook"
  run_relock_merge packages.lock.json
  assert_status 1 'dotnet edited the project file'
  assert_out 'manifest changed during the reconcile: App.csproj' 'names it'
}

nuget_is_listed_with_its_patterns() {
  run_in "$SANDBOX" "$RELOCK" --list
  assert_status 0 '--list'
  assert_out 'locks: packages.lock.json  manifests: *.csproj Directory.Packages.props' 'the nuget adapter'
  assert_out 'locks: gradle.lockfile settings-gradle.lockfile buildscript-gradle.lockfile gradle/dependency-locks/*.lockfile' 'the gradle adapter'
  assert_out 'manifests: build.gradle build.gradle.kts libs.versions.toml' 'the gradle manifests'
}

# ORCH_LIVE=1: the real dotnet restores the target lock, and the result is the lock the fixture was generated with.
nuget_live_restore_gives_the_fixture_lock() {
  nuget_repo
  export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
  run_relock_merge packages.lock.json
  assert_status 0 'a relock with the real dotnet'
  assert_out 'relocked packages.lock.json (nuget): 2 re-applied, 0 dependencies moved' 'the summary line'
  git -C "$REPO" show :App/packages.lock.json >"$SANDBOX/staged.lock.json"
  python3 -I -c '
import json, sys
sys.exit(json.load(open(sys.argv[1])) != json.load(open(sys.argv[2])))
' "$SANDBOX/staged.lock.json" "$FIXTURES/nuget/after/App/packages.lock.json" ||
    fail 'the staged lock is not the fixture after lock'
}

# nuget_locked_mode_copy: the fixture with RestoreLockedMode on in every App.csproj, as a repo that locks CI restores has.
nuget_locked_mode_copy() {
  nuget_copy
  local side
  for side in base ours target; do
    sed -i 's|<RestorePackagesWithLockFile>true</RestorePackagesWithLockFile>|&\n    <RestoreLockedMode>true</RestoreLockedMode>|' \
      "$SANDBOX/fx/$side/App/App.csproj"
  done
  export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
}

# ORCH_LIVE=1: a repo with RestoreLockedMode on can be relocked, since reconcile turns it off for its own restore.
nuget_live_relocks_a_locked_mode_repo() {
  nuget_locked_mode_copy
  nuget_repo "$SANDBOX/fx"
  run_relock_merge packages.lock.json
  assert_status 0 'a relock in a repo with RestoreLockedMode'
  git -C "$REPO" show :App/packages.lock.json >"$SANDBOX/staged.lock.json"
  python3 -I -c '
import json, sys
sys.exit(json.load(open(sys.argv[1])) != json.load(open(sys.argv[2])))
' "$SANDBOX/staged.lock.json" "$FIXTURES/nuget/after/App/packages.lock.json" ||
    fail 'the staged lock is not the fixture after lock'
}

# ORCH_LIVE=1: with nothing to re-apply the restore is plain, so locked mode still fails a lock that does not fit.
nuget_live_verify_keeps_locked_mode() {
  nuget_locked_mode_copy
  rm -rf "$SANDBOX/fx/ours" "$SANDBOX/fx/merged"
  cp -R "$SANDBOX/fx/base" "$SANDBOX/fx/ours"
  cp "$SANDBOX/fx/base/App/packages.lock.json" "$SANDBOX/fx/target/App/packages.lock.json"
  nuget_repo "$SANDBOX/fx"
  run_relock_merge packages.lock.json
  assert_status 1 'the target lock is stale for the target props'
  assert_out 'NU1004' 'locked mode rejects it'
}

# ---------------------------------------------------------------------------------------------------------------------
# maven: pom.xml only. orch-relock lists it and refuses to relock it.

maven_is_manifest_only() {
  local side
  for side in base ours target; do
    mkdir -p "$SANDBOX/fx/$side"
    printf '<project>\n  <version>%s</version>\n</project>\n' "$side" >"$SANDBOX/fx/$side/pom.xml"
  done
  relock_fixture "$SANDBOX/fx"
  run_in "$REPO" "$RELOCK" --list
  assert_status 0 '--list'
  assert_out 'locks: - (manifest-only)  manifests: pom.xml' 'the maven adapter is manifest-only'
  run_in "$REPO" "$RELOCK" pom.xml --take target --reapply base ours
  assert_status 2 'relocking a pom.xml'
  assert_out 'pom.xml is manifest-only (maven): resolve by hand' 'it says what to do'
  assert_calls '' 'no manager ran'
}

test_case 'gradle: --update-locks with our modules on the MERGE_HEAD lock, run from the build root' gradle_updates_our_modules_on_the_target_lock
test_case 'gradle: nothing to re-apply runs the dependencies task only' gradle_with_nothing_to_reapply_only_resolves
test_case 'gradle: a module our side removed is listed too' gradle_a_module_our_side_removed_is_listed_too
test_case 'gradle: unlisted moves are printed, not fatal' gradle_unlisted_moves_are_printed_not_fatal
test_case 'gradle: downgrades by Maven ordering are fatal' gradle_downgrades_are_fatal
test_case 'gradle: manifests are checked and guarded' gradle_manifests_are_guarded
test_case 'gradle: a subproject lock runs from the root with -p' gradle_in_a_subproject_runs_from_the_root_with_p
test_case 'gradle: a legacy gradle/dependency-locks lock runs from the build root' gradle_legacy_lock_runs_from_the_build_root
test_case 'gradle: settings-gradle.lockfile is read, other lockfile names are not' gradle_reads_the_settings_lock_and_only_its_own_names
test_case 'gradle: buildscript-gradle.lockfile resolves buildEnvironment' gradle_buildscript_lock_resolves_the_build_environment
test_case 'gradle: buildscript-gradle.lockfile with nothing to re-apply' gradle_buildscript_lock_with_nothing_to_reapply_only_resolves
test_case 'gradle: a legacy lock that gradle migrated gets a clear message' gradle_migrating_a_legacy_lock_says_so
test_case 'gradle: --list marks settings-gradle.lockfile as unverified' gradle_marks_the_settings_lock_as_unverified
test_case 'gradle: no wrapper exits 2, and --run prefixes ./gradlew' gradle_without_a_wrapper_exits_2_and_run_prefixes_it
test_case 'nuget: dotnet restore --force-evaluate with locked mode off, our packages as the checks' nuget_restores_with_force_evaluate_and_checks_our_packages
test_case 'nuget: nothing to re-apply runs a plain restore' nuget_with_nothing_to_reapply_runs_a_plain_restore
test_case 'nuget: downgrades against HEAD and MERGE_HEAD are fatal' nuget_downgrades_are_fatal
test_case 'nuget: target frameworks compare their highest version' nuget_target_frameworks_compare_their_highest
test_case 'nuget: a move outside our packages'"'"' closure is fatal' nuget_unrelated_bumps_are_fatal_outside_the_closure
test_case 'nuget: a removal left in the lock is fatal, unless a project reference needs it' nuget_a_package_left_in_the_lock_is_dropped_removal_unless_something_needs_it
test_case 'nuget: project files and the nearest Directory.Packages.props are manifests' nuget_manifests_include_the_nearest_directory_packages_props
test_case '--list shows the nuget and gradle patterns' nuget_is_listed_with_its_patterns
test_case 'maven: manifest-only, listed and refused' maven_is_manifest_only
if [[ "${ORCH_LIVE:-}" == 1 ]]; then
  if command -v dotnet >/dev/null 2>&1; then
    test_case 'live nuget: the real dotnet restore gives the fixture lock' nuget_live_restore_gives_the_fixture_lock
    test_case 'live nuget: a repo with RestoreLockedMode on can be relocked' nuget_live_relocks_a_locked_mode_repo
    test_case 'live nuget: with nothing to re-apply, locked mode still applies' nuget_live_verify_keeps_locked_mode
  else
    echo 'skipped: dotnet not installed'
  fi
fi
finish
