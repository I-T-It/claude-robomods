"""npm: package-lock.json and npm-shrinkwrap.json (lockfileVersion 2 and 3), with package.json as the manifest.

Versions come from the "packages" object: every key with a node_modules/ part is one installed copy, named by what follows
the last node_modules/ (scoped names included), so node_modules/vite/node_modules/esbuild is one more copy of esbuild.
Link entries and workspace folders carry no version of their own and are skipped; the root ("") and workspace folders
say which names are direct. Edges are full: the dependencies, peerDependencies and optionalDependencies of each copy.
A lockfileVersion 1 lock has no "packages" object and is not read (exit 2).

Commands, checked against the npm CLI docs (github.com/npm/cli, docs/lib/content, 2026-12-06):
  reconcile  npm install
             commands/npm-install.md: with no arguments npm compares package.json and the lock; where the locked
             versions satisfy package.json's ranges they stay, where they don't npm resolves new ones and updates the
             lock. This brings the target's lock in line with the merged package.json, and drops what nothing needs.
             npm update <pkgs>
             commands/npm-update.md: "update all the packages listed to the latest version ... respecting the semver
             constraints of both your package and its dependencies", and "by default npm update will not update the
             semver values of direct dependencies in your project package.json". It re-applies our side's in-range and
             lock-only bumps, which npm install alone keeps at the target's version. Packages our side removed are left
             out: npm install already pruned them.
  verify     npm install
"""
import json

import _core

NAME = 'npm'
LOCKS = ['package-lock.json', 'npm-shrinkwrap.json']
MANIFESTS = ['package.json']
PINS = []
COMPARE = 'semver'
EDGES = 'full'

_DIRECT_FIELDS = ('dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies')
_EDGE_FIELDS = ('dependencies', 'peerDependencies', 'optionalDependencies')


def parse(text):
    data = json.loads(text)
    packages = data.get('packages') if isinstance(data, dict) else None
    if not isinstance(packages, dict):
        raise ValueError('no "packages" object (a lockfileVersion 1 lock: run npm install with npm 7 or newer once)')
    direct = set()
    for path, meta in packages.items():
        if 'node_modules/' not in f'/{path}':
            for field in _DIRECT_FIELDS:
                direct |= set(meta.get(field) or {})
    entries = {}
    for path, meta in packages.items():
        if 'node_modules/' not in f'/{path}' or meta.get('link') or 'version' not in meta:
            continue
        name = path.rsplit('node_modules/', 1)[1]
        deps = set()
        for field in _EDGE_FIELDS:
            deps |= set(meta.get(field) or {})
        _core.add_entry(entries, name, meta['version'], direct=name in direct, deps=deps)
    return entries


def reconcile(pkgs, to_versions):
    present = [name for name in pkgs if to_versions[name]]
    return [['npm', 'install']] + ([['npm', 'update', *present]] if present else [])


def verify():
    return [['npm', 'install']]
