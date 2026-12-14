"""Composer: composer.lock, with composer.json as its manifest.

Versions come from "packages" and "packages-dev". A branch version (dev-main, 2.x-dev) carries its source reference,
"dev-main#<sha>", so a branch moved to another commit counts as a change, and never as a downgrade (it can't be
ordered). Edges are full: each package's "require" names its dependencies; platform requirements (php, ext-*, lib-*,
composer-*-api) have no "/" and are left out. The lock does not say which packages composer.json asks for: direct is
None.

Commands, checked against https://getcomposer.org/doc/03-cli.md#update-u-upgrade (2026-12-06):
  reconcile  composer update <pkgs> --with-all-dependencies --no-interaction
             A partial update: only the listed packages move, and with -W ("--with-all-dependencies: update also
             dependencies of packages in the argument list, including those which are root requirements") their
             dependencies; every other package keeps the version of the lock it starts from, the target's. Packages our
             side removed are listed too: a locked package that nothing requires any more is dropped by the update.
  verify     composer update --lock --no-interaction
             "--lock: Overwrites the lock file hash to suppress warning about the lock file being out of date without
             updating package versions." https://getcomposer.org/doc/articles/resolving-merge-conflicts.md suggests it
             when only the content-hash conflicts.
"""
import json

import _core

NAME = 'composer'
LOCKS = ['composer.lock']
MANIFESTS = ['composer.json']
PINS = []
COMPARE = 'semver'
EDGES = 'full'


def parse(text):
    data = json.loads(text)
    if not isinstance(data, dict) or not isinstance(data.get('packages'), list):
        raise ValueError('no "packages" list')
    entries = {}
    for package in data['packages'] + (data.get('packages-dev') or []):
        version = package['version']
        if version.startswith('dev-') or version.endswith('-dev'):
            reference = (package.get('source') or {}).get('reference') or (package.get('dist') or {}).get('reference')
            if reference:
                version = f'{version}#{reference}'
        deps = {name.lower() for name in package.get('require') or {} if '/' in name}
        _core.add_entry(entries, package['name'].lower(), version, deps=deps)
    return entries


def reconcile(pkgs, to_versions):
    return [['composer', 'update', *pkgs, '--with-all-dependencies', '--no-interaction']]


def verify():
    return [['composer', 'update', '--lock', '--no-interaction']]
