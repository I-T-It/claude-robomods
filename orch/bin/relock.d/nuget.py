"""nuget: packages.lock.json (lock file format versions 1 and 2), with the project file (*.csproj) and the nearest
Directory.Packages.props as the manifests.

Versions come from "resolved", per target framework: every framework of the lock is one more copy of a package, so a
package locked at 8.0.1 for net8.0 and 8.0.2 for net9.0 is one entry with two versions. Entry types, as dotnet writes them:
  Direct             a PackageReference of the project: direct.
  Transitive         pulled in by another package: not direct.
  CentralTransitive  a transitive package pinned in Directory.Packages.props (central package management with
                     CentralPackageTransitivePinningEnabled): not direct.
  Project            a ProjectReference: no version of its own, so it is no entry; the packages it asks for count as
                     direct, as something in the solution still needs them.
The "dependencies" of an entry are its edges (EDGES full). Package ids are case-insensitive and a dependency may name a
package in another case than the entry does: a dependency is matched to its entry's spelling. Versions order as semver
(COMPARE semver), which reads NuGet's four-part versions too.

manifest_files() takes the *.csproj files of the lock's folder and the nearest Directory.Packages.props, from the lock's
folder upward up to the git root: that is the one MSBuild uses.

Commands, checked against the NuGet docs (learn.microsoft.com/nuget, 2026-12-06):
  reconcile  dotnet restore --force-evaluate -p:RestoreLockedMode=false
             consume-packages/package-references-in-project-files, "Lock file extensibility": `--force-evaluate`
             (RestoreForceEvaluate) re-evaluates the dependencies instead of keeping the lock; the restore then writes
             the lock again. Run on the target's lock with the merged project files, it locks what they ask for: our
             packages and the target's. There is no per-package form, so our packages are the checks only (nothing may
             end below its version, and no unrelated package may move). RestoreLockedMode is turned off for this restore
             with an MSBuild property on the command line (`-p:Name=value`, as errors-and-warnings/nu1512 writes it),
             which overrides the project file's: locked mode and force-evaluate contradict each other (nu1005: "should
             not be used ... in the same command"; the .NET 11 SDK's nu1512 warning says force-evaluate wins), and a
             repo that turns locked mode on for CI restores still has to be relocked. (Tried on SDK 9.0.321: there
             --force-evaluate alone already wins over a project's RestoreLockedMode; the override is for the SDKs that
             raise NU1005.)
  verify     dotnet restore
             A plain restore, so the repo's own locked mode applies: with RestoreLockedMode on, the restore fails (NU1004)
             when the target's lock does not fit the merged project files, which is what a check should do. Without it,
             the restore uses the lock that is there. consume-packages/package-references-in-project-files: "Once a
             project has packages.lock.json file in its root directory, the lock file is always used with restore".
Only packages.lock.json is read; the project-specific packages.<project>.lock.json is not.
"""
import json
from pathlib import Path

import _core

NAME = 'nuget'
LOCKS = ['packages.lock.json']
MANIFESTS = ['*.csproj', 'Directory.Packages.props']
PINS = []
COMPARE = 'semver'
EDGES = 'full'


def parse(text):
    data = json.loads(text)
    frameworks = data.get('dependencies') if isinstance(data, dict) else None
    if not isinstance(frameworks, dict):
        raise ValueError('no "dependencies" object')
    spelling = {}
    for packages in frameworks.values():
        for name in packages:
            spelling.setdefault(name.lower(), name)

    def named(dependencies):
        return {spelling.get(name.lower(), name) for name in dependencies or {}}

    entries = {}
    asked_by_projects = set()
    for packages in frameworks.values():
        for name, meta in packages.items():
            if meta.get('type') == 'Project':
                asked_by_projects |= named(meta.get('dependencies'))
            elif 'resolved' in meta:
                _core.add_entry(entries, name, meta['resolved'], direct=meta.get('type') == 'Direct',
                                deps=named(meta.get('dependencies')))
    for name in asked_by_projects & set(entries):
        entries[name].direct = True
    return entries


def manifest_files(lockdir):
    lockdir = Path(lockdir)
    found = sorted(path for path in lockdir.glob('*.csproj') if path.is_file())
    for folder in (lockdir, *lockdir.parents):
        props = folder / 'Directory.Packages.props'
        if props.is_file():
            found.append(props)
            break
        if (folder / '.git').exists():
            break
    return found


def reconcile(pkgs, to_versions):
    return [['dotnet', 'restore', '--force-evaluate', '-p:RestoreLockedMode=false']]


def verify():
    return [['dotnet', 'restore']]
