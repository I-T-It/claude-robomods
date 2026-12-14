"""Cargo: Cargo.lock (any format version), with Cargo.toml as its manifest.

Versions come from the [[package]] entries that have a source. Two copies of one name (bitflags 1.3.2 and 2.6.0) are one
entry with two versions. A package from a git source carries its commit in the version ("0.2.0+git.0123456"), so a dependency
moved to another commit counts as a change and is never a downgrade (build metadata does not order). The packages without
a source are the workspace's own crates and path dependencies: they are no entries, and what they list is direct. Edges are
full: "dependencies" lists names, as "name", "name version" or "name version (source)"; only the name is kept.

Commands, checked against the cargo book (doc/book/src/commands/cargo-update.md and reference/pkgid-spec.md, 2026-12-06;
https://doc.rust-lang.org/cargo/commands/cargo-update.html, https://doc.rust-lang.org/cargo/reference/pkgid-spec.html):
  reconcile  cargo update --workspace
             "-w, --workspace: Attempt to update only packages defined in the workspace. Other packages are updated only
             if they don't already exist in the lockfile. This option is useful for updating Cargo.lock after you've
             changed version numbers in Cargo.toml." It resolves what the merged Cargo.toml asks for and the target's lock
             lacks (a package our side added, a requirement raised), keeps every locked version, and drops what nothing
             needs. Packages our side removed are therefore not passed on below.
             cargo update -p <name>@<range>   one command per copy of each package of our side that still exists
             "If packages are specified with spec, then a conservative update of the lockfile will be performed. This means
             that only the dependency specified by SPEC will be updated. Its transitive dependencies will be updated only if
             SPEC cannot be updated without updating dependencies. All other dependencies will remain locked at their
             currently recorded versions." That re-applies our side's lock-only bumps, which the target's lock lacks. It
             moves the package to the latest compatible version, as npm update and composer update do, not to ours:
             --precise would pin ours and quietly lower a package that the target bumped further.
             The spec is the compatible range of our version, not the version: a partial version matches every release in it
             ("regex@1.4" is 1.4.*), and the target's lock holds another release of the package ("bitflags@2.6.0" matches
             nothing when the lock has 2.4.0). A bare name is ambiguous when the lock holds two copies of it (cargo asks for
             name@version). The range follows semver: 1.2.3 is "1", 0.3.5 is "0.3", 0.0.7 is "0.0.7". A pre-release is in no
             range ("futures-core@0.2" does not match 0.2.0-beta, checked with cargo 1.94), so it is named in full. Packages
             are updated in name order; a copy that exists only once another listed package has pulled it in (a new major of
             a dependency), or a pre-release that the target's lock holds at another version, makes cargo say "did not match
             any packages", which becomes the reconcile error.
  verify     cargo update --workspace
"""
import tomllib

import _core

NAME = 'cargo'
LOCKS = ['Cargo.lock']
MANIFESTS = ['Cargo.toml']
PINS = []
COMPARE = 'semver'
EDGES = 'full'


def _dependency_name(dependency):
    return dependency.split(' ', 1)[0]


def parse(text):
    data = tomllib.loads(text)
    packages = data.get('package')
    if packages is None and not isinstance(data.get('version'), int):
        raise ValueError('no [[package]] entries')
    packages = packages or []
    direct = set()
    for package in packages:
        if 'source' not in package:
            direct |= {_dependency_name(dependency) for dependency in package.get('dependencies') or []}
    entries = {}
    for package in packages:
        source = package.get('source')
        if source is None:
            continue
        version = package['version']
        if source.startswith('git+') and '#' in source:
            version += '+git.' + source.rsplit('#', 1)[1][:7]
        deps = {_dependency_name(dependency) for dependency in package.get('dependencies') or []}
        _core.add_entry(entries, package['name'], version, direct=package['name'] in direct, deps=deps)
    return entries


def _spec_version(version):
    """The version of a package spec: the compatible range of a release (1.2.3 -> 1, 0.3.5 -> 0.3, 0.0.7 -> 0.0.7), a
    pre-release in full."""
    version = version.split('+')[0]
    if '-' in version:
        return version
    major, minor, patch = (version.split('.') + ['0', '0'])[:3]
    if major != '0':
        return major
    return f'0.{minor}' if minor != '0' else f'0.0.{patch}'


def reconcile(pkgs, to_versions):
    commands = [['cargo', 'update', '--workspace']]
    for name in pkgs:
        for spec in sorted({_spec_version(version) for version in to_versions[name]}):
            commands.append(['cargo', 'update', '-p', f'{name}@{spec}'])
    return commands


def verify():
    return [['cargo', 'update', '--workspace']]
