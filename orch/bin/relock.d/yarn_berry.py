"""yarn berry (yarn 2 and newer): yarn.lock with a __metadata: block, with package.json as the manifest. yarn classic's
lock has the same name and is read by yarn.py: sniff() tells them apart.

The lock is YAML. Each entry's key is one quoted string of comma separated descriptors ("lodash@npm:^4.17.0,
lodash@npm:^4.17.21"); `version:` is the package's version. A name with several versions has several entries. The
`npm:` and `patch:` entries of one package (typescript's builtin patch) carry the same version, so they are one. An npm:
alias ("foo@npm:bar@^1.0.0", also as a dependency "foo: npm:bar@^1.0.0") is read as the package it points at, bar.
Edges are full: the `dependencies` and `peerDependencies` of each entry. The workspace entries ("app@workspace:.", and
the link: and portal: ones) are no packages: their `dependencies` (which hold the devDependencies too) say which
packages are direct, so a package our side removed that the merged package.json still wants is not a leftover.

The format is written from the yarn docs and source (yarnpkg.com, github.com/yarnpkg/berry); no yarn was available to
generate a real lock for the fixtures.

Commands, checked against the yarn berry docs (yarnpkg.com/cli/install and /cli/up, and the sources of
packages/plugin-essentials/sources/commands/up.ts and packages/yarnpkg-core/sources/Project.ts, 2026-12-06):
  reconcile  yarn install --mode=update-lockfile
             "update-lockfile will skip the link step altogether, and only fetch packages that are missing from the
             lockfile (or that have no associated checksums). This mode is typically used by tools like Renovate or
             Dependabot to keep a lockfile up-to-date without incurring the full install cost." Where the target's lock
             is enough for the merged package.json it stays; our added packages are resolved and their checksums added.
             It leaves no node_modules or .pnp.cjs behind.
             yarn up -R <pkgs> --mode=update-lockfile
             cli/up: "If -R,--recursive is set ... yarn up will force all ranges matching the selected packages to be
             resolved again (often to the highest available versions) before being stored in the lockfile. It however
             won't touch your manifests anymore." The patterns are idents (globs allowed, no ranges). It re-applies our
             side's in-range and lock-only bumps, which the install keeps at the target's version, for every range of
             the package, transitive ones too. up.ts's executeUpRecursive passes its --mode to the install, so
             --mode=update-lockfile applies to it as well. Packages our side removed are left out: the install already
             pruned them, so there is nothing to resolve again.
  verify     yarn install --mode=update-lockfile
"""
import json
import re

import _core

NAME = 'yarn berry'
LOCKS = ['yarn.lock']
MANIFESTS = ['package.json']
PINS = []
COMPARE = 'semver'
EDGES = 'full'

_EDGE_SECTIONS = ('dependencies:', 'peerDependencies:')
_UNVERSIONED = ('@workspace:', '@link:', '@portal:')
_QUOTED_KEY = re.compile(r'("(?:[^"\\]|\\.)*"):[ \t]*(.*)')


def sniff(text):
    return re.search(r'^__metadata:', text, re.M) is not None


def _scalar(text):
    text = text.strip()
    return json.loads(text) if text.startswith('"') else text


def _alias_target(name, range_):
    """The package a dependency stands for: the name, or for "npm:bar@^1.0.0" the bar it points at."""
    if range_.startswith('npm:'):
        at = range_.find('@', 5)
        if at > 0:
            return range_[4:at]
    return name


def _descriptor_name(descriptor):
    at = descriptor.index('@', 1)
    return _alias_target(descriptor[:at], descriptor[at + 1:])


def _dependency(body):
    """(name, range) of a `name: range` line of a dependencies section; the name may be quoted."""
    match = _QUOTED_KEY.fullmatch(body)
    if match:
        return json.loads(match.group(1)), _scalar(match.group(2))
    name, _, range_ = body.partition(':')
    return name.strip(), _scalar(range_)


def parse(text):
    raw = []  # (name, version, deps) of the packages
    direct = set()
    name = version = resolution = None
    deps = set()
    section = None

    def finish():
        if name is None:
            return
        if any(protocol in (resolution or '') for protocol in _UNVERSIONED):
            direct.update(deps)
        elif version is None:
            raise ValueError(f'the entry of {name} has no version')
        else:
            raw.append((name, version, deps))

    for line in text.splitlines():
        body = line.strip()
        if not body or body.startswith('#'):
            continue
        indent = len(line) - len(line.lstrip(' '))
        if indent == 0:
            finish()
            key = _scalar(body.removesuffix(':'))
            name = None if key == '__metadata' else _descriptor_name(key.split(', ')[0])
            version = resolution = None
            deps, section = set(), None
        elif indent == 2:
            section = body if body in _EDGE_SECTIONS else None
            if body.startswith('version:'):
                version = _scalar(body[len('version:'):])
            elif body.startswith('resolution:'):
                resolution = _scalar(body[len('resolution:'):])
        elif indent == 4 and section:
            dep, range_ = _dependency(body)
            deps.add(_alias_target(dep, range_))
    finish()

    entries = {}
    for package, package_version, package_deps in raw:
        _core.add_entry(entries, package, package_version, direct=package in direct, deps=package_deps)
    return entries


def reconcile(pkgs, to_versions):
    present = [name for name in pkgs if to_versions[name]]
    install = ['yarn', 'install', '--mode=update-lockfile']
    return [install] + ([['yarn', 'up', '-R', *present, '--mode=update-lockfile']] if present else [])


def verify():
    return [['yarn', 'install', '--mode=update-lockfile']]
