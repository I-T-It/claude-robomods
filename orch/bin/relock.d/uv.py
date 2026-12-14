"""uv: uv.lock, with pyproject.toml (and the pyproject.toml of every workspace member) as its manifest.

Versions come from the [[package]] tables, names normalized as PEP 503 does (lower case, runs of - _ . as one -). A package
the lock holds twice (a resolution fork) keeps both versions. A git source adds its commit to the version, "1.0.0#<sha>",
so a moved branch counts as a change and, as the comparator can't order it, never as a downgrade. The project itself and
the workspace members (source "virtual" or "editable") are not packages to re-apply: their dependencies, extras and
dependency groups say which packages are direct. Edges are full: every package lists its "dependencies" and the names in its
"optional-dependencies".

Commands, checked against https://github.com/astral-sh/uv/blob/main/docs/concepts/projects/sync.md and
https://github.com/astral-sh/uv/blob/main/docs/guides/projects.md (2026-12-06), and run with uv 0.7.13:
  reconcile  uv lock
             "uv will prefer the previously locked versions of packages when running uv sync and uv lock. Package versions
             will only change if the project's dependency constraints exclude the previous, locked version." On the
             target's lock with the merged pyproject.toml this adds and drops what the merge changed and keeps every other
             pin of the target.
             uv lock -P <pkg> [-P <pkg> ...]
             "Run uv lock with the --upgrade-package flag to update a specific package to the latest compatible version while
             keeping the rest of the lockfile intact." It re-applies our side's lock-only bumps and picks up what our side
             added. Packages our side removed are left out: uv lock already dropped them.
  verify     uv lock
             Refreshes the lock against the merged pyproject.toml and changes no pin that still fits.
"""
import re
import tomllib

import _core

NAME = 'uv'
LOCKS = ['uv.lock']
MANIFESTS = ['pyproject.toml']
PINS = []
COMPARE = 'pep440'
EDGES = 'full'

_PROJECT_SOURCES = ('virtual', 'editable')


def _normalize(name):
    return re.sub(r'[-_.]+', '-', name).lower()


def _names(tables):
    """The normalized names in a list of dependency tables, or in every list of a table of groups."""
    if isinstance(tables, dict):
        tables = [table for group in tables.values() for table in group]
    return {_normalize(table['name']) for table in tables or ()}


def parse(text):
    data = tomllib.loads(text)
    if not isinstance(data.get('version'), int) or not isinstance(data.get('package'), list):
        raise ValueError('no "version" and [[package]] tables: not a uv.lock')
    direct = set()
    for package in data['package']:
        if any(kind in package.get('source', {}) for kind in _PROJECT_SOURCES):
            direct |= _names(package.get('dependencies'))
            direct |= _names(package.get('optional-dependencies'))
            direct |= _names(package.get('dev-dependencies'))
    entries = {}
    for package in data['package']:
        source = package.get('source', {})
        if any(kind in source for kind in _PROJECT_SOURCES) or 'version' not in package:
            continue
        version = package['version']
        if 'git' in source and '#' in source['git']:
            version = f'{version}#{source["git"].rsplit("#", 1)[1]}'
        name = _normalize(package['name'])
        deps = _names(package.get('dependencies')) | _names(package.get('optional-dependencies'))
        _core.add_entry(entries, name, version, direct=name in direct, deps=deps)
    return entries


def manifest_files(lockdir):
    root = lockdir / 'pyproject.toml'
    files = [root] if root.is_file() else []
    try:
        members = tomllib.loads(root.read_text()).get('tool', {}).get('uv', {}).get('workspace', {}).get('members', [])
    except (OSError, ValueError):  # an unreadable root is reported by the core, as an unresolved manifest
        members = []
    for pattern in members:
        files += sorted(path / 'pyproject.toml' for path in lockdir.glob(pattern) if (path / 'pyproject.toml').is_file())
    return files


def reconcile(pkgs, to_versions):
    present = [name for name in pkgs if to_versions[name]]
    upgrade = [['uv', 'lock', *(arg for name in present for arg in ('-P', name))]] if present else []
    return [['uv', 'lock'], *upgrade]


def verify():
    return [['uv', 'lock']]
