"""gradle: dependency locking lockfiles (gradle.lockfile, settings-gradle.lockfile, buildscript-gradle.lockfile and the
legacy gradle/dependency-locks/<configuration>.lockfile), with build.gradle(.kts) and the version catalog libs.versions.toml as the
manifests.

Versions come from the `group:artifact:version=<configurations>` lines. Comment lines and `empty=<configurations>` are
skipped, and so is everything after the `=`, so the legacy format (one `group:artifact:version` per line, no
configurations) reads the same. A module locked at several versions in one file is one entry with several versions.
The lock does not say which modules are direct or what they depend on: EDGES is none, so unlisted moves are printed as
"moved without a known cause" and are not fatal. Versions order by Maven's rules (COMPARE maven).

Where the commands run: gradlew sits at the build root, not next to the lock. workdir() returns the nearest folder
(from the project of the lock upward, up to the git root) that holds a gradlew. The project of a lock is its folder, or,
for gradle/dependency-locks/x.lockfile, the folder above gradle/. A project below the build root is selected with -p, so
`./gradlew -p app dependencies` runs the dependencies task of app, as it would when run from app/. With no gradlew
anywhere above, workdir() is the project and ./gradlew is not found (exit 2 "./gradlew not found; pass --run").
manifest_files() takes build.gradle(.kts), libs.versions.toml and gradle/libs.versions.toml from the project and from
the build root.

Commands, checked against the Gradle docs (docs.gradle.org/current/userguide, 2026-12-06):
  reconcile  ./gradlew [-p <project>] dependencies --update-locks <group:name>,<group:name>,...
             dependency_locking.html, "Updating lock state entries selectively": the flag "takes a comma (,) separated
             list of module notations. In this mode, the existing lock state is still used as input to resolution,
             filtering out the modules targeted by the update". command_line_interface.html: it "implies
             --write-locks", which persists the lock state of every resolved lockable configuration. Run on the target's
             lock, it lets our modules (bumped, added or removed ones: a removed module must be let go of too, or the
             target's lock still asks for it) resolve again and keeps the rest of the lock. Gradle may move other
             modules as its resolution rules dictate: the checks print those.
  verify     ./gradlew [-p <project>] dependencies
             dependency_locking.html, "Running a build with lock state present": resolving a locked configuration
             fails on a version mismatch, a missing module or an extra one, so with nothing to re-apply the task checks
             that the target's lock still fits the merged build files.
  buildscript-gradle.lockfile: the same two commands with the buildEnvironment task in place of dependencies.
             dependency_locking.html: "The exception is the lockfile for the buildscript itself, which is named
             buildscript-gradle.lockfile" (it holds the locked `buildscript { classpath }` of the project, so it sits in
             the project's folder like gradle.lockfile). upgrading_version_9.html names the way to lock it:
             "build script classpaths (`buildEnvironment --write-locks`)"; --update-locks implies --write-locks, so it
             goes with that task as with any other.
  -p         command_line_interface.html: `-p, --project-dir` "Specifies the start directory for Gradle". A bare
             `dependencies` only runs on one project (dependency_locking.html: "executed only on one project, typically
             the root project"), hence -p for a subproject.
Limits:
  - settings-gradle.lockfile is UNVERIFIED (see NOTES, which --list prints). It gets the same commands as
    gradle.lockfile; the docs do not say which task persists the settings classpath's lock.
  - Since Gradle 6.4 writing lock state migrates a legacy lockfile into gradle.lockfile and deletes the legacy file
    (dependency_locking.html, "Migrating your legacy lockfile"; deprecated in Gradle 9, upgrading_version_9.html). When the
    legacy lock is gone after the run and gradle.lockfile is there, lock_missing() says so: "gradle migrated the legacy
    lock to gradle.lockfile; commit the migration first". Commit the migration (the new gradle.lockfile) on either side,
    then relock gradle.lockfile.
"""
from pathlib import Path

import _core

NAME = 'gradle'
LOCKS = ['gradle.lockfile', 'settings-gradle.lockfile', 'buildscript-gradle.lockfile', 'gradle/dependency-locks/*.lockfile']
MANIFESTS = ['build.gradle', 'build.gradle.kts', 'libs.versions.toml']
PINS = []
COMPARE = 'maven'
EDGES = 'none'
NOTES = ['settings-gradle.lockfile is unverified: the Gradle docs do not say which task persists its lock; it gets the '
         'same commands as gradle.lockfile']

_CATALOG = 'gradle/libs.versions.toml'


def parse(text):
    entries = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        coordinates = line.split('=', 1)[0].strip()
        if coordinates == 'empty':
            continue
        parts = coordinates.split(':')
        if len(parts) != 3 or not all(parts):
            raise ValueError(f'not a group:artifact:version line: {line}')
        _core.add_entry(entries, f'{parts[0]}:{parts[1]}', parts[2])
    return entries


def _project(lockdir):
    """The project a lock belongs to: its folder, or the folder above gradle/ for a legacy lockfile."""
    lockdir = Path(lockdir)
    if lockdir.name == 'dependency-locks' and lockdir.parent.name == 'gradle':
        return lockdir.parent.parent
    return lockdir


def _build_root(project):
    """The nearest folder from the project upward (up to the git root) that holds a gradlew; the project if none."""
    for folder in (project, *project.parents):
        if (folder / 'gradlew').is_file():
            return folder
        if (folder / '.git').exists():
            break
    return project


def workdir(lockdir):
    return _build_root(_project(lockdir))


def manifest_files(lockdir):
    project = _project(lockdir)
    found = []
    for folder in (project, _build_root(project)):
        for name in (*MANIFESTS, _CATALOG):
            path = folder / name
            if path.is_file() and path not in found:
                found.append(path)
    return found


def lock_missing(lockdir, lock):
    project = _project(lockdir)
    if Path(lockdir) != project and (project / 'gradle.lockfile').is_file():
        return 'gradle migrated the legacy lock to gradle.lockfile; commit the migration first'
    return None


def _gradlew(task):
    """./gradlew [-p <project>] <task>: the project below the build root is picked with -p."""
    project = _project(_core.CONTEXT.lockdir)
    root = _build_root(project)
    argv = ['./gradlew']
    if project != root:
        argv += ['-p', project.relative_to(root).as_posix()]
    return [*argv, task]


def _task():
    return 'buildEnvironment' if _core.CONTEXT.lock == 'buildscript-gradle.lockfile' else 'dependencies'


def reconcile(pkgs, to_versions):
    return [[*_gradlew(_task()), '--update-locks', ','.join(pkgs)]]


def verify():
    return [_gradlew(_task())]
