"""Poetry: poetry.lock, with pyproject.toml as its manifest.

Versions come from the [[package]] tables, names normalized as PEP 503 does (lower case, runs of - _ . as one -). A package
locked twice (one copy per marker) keeps both versions. A git source adds its resolved commit to the version,
"1.0#<sha>", so a moved branch counts as a change and, as the comparator can't order it, never as a downgrade. Edges are
full: the keys of each package's [package.dependencies]. The lock does not say which packages pyproject.toml asks for:
direct is None.

Commands, checked against https://github.com/python-poetry/poetry/blob/main/docs/cli.md (lock, update), the 1.8.5 copy of
it, and Poetry's changelog (2.0.0: "Change the default behavior of `poetry lock` to `--no-update` and introduce a
`--regenerate` option"), 2026-12-06, and run with Poetry 2.5.2:
  reconcile  poetry lock
             2.x: "By default, packages that have already been added to the lock file before will not be updated." On the
             target's lock with the merged pyproject.toml it adds and drops what the merge changed and keeps every other
             pin. 1.x re-resolved everything unless given --no-update ("Do not update locked versions, only refresh lock
             file."), so the adapter asks `poetry --version` and adds --no-update below 2.
             poetry update --lock <pkg> [<pkg> ...]
             `poetry update requests toml` "updates only the listed packages" within the constraints of pyproject.toml;
             --lock: "Do not perform install (only update the lockfile)." It re-applies our side's lock-only bumps and
             picks up what our side added. Packages our side removed are left out. Poetry 2.5.2 exits 1 for a name that
             is not a dependency of the project ("The following packages are not dependencies of this project: ..."),
             so a package that our side bumped and the merge then dropped fails the reconcile; orch-relock reports it.
  verify     poetry lock (with --no-update below 2)
             Refreshes the lock, and its content-hash, against the merged pyproject.toml.
"""
import re
import tomllib

import _core

NAME = 'poetry'
LOCKS = ['poetry.lock']
MANIFESTS = ['pyproject.toml']
PINS = []
COMPARE = 'pep440'
EDGES = 'full'


def _normalize(name):
    return re.sub(r'[-_.]+', '-', name).lower()


def parse(text):
    data = tomllib.loads(text)
    if not isinstance(data.get('metadata'), dict) or not isinstance(data.get('package', []), list):
        raise ValueError('no [metadata] table and [[package]] tables: not a poetry.lock')
    entries = {}
    for package in data.get('package', []):
        version = package['version']
        source = package.get('source') or {}
        if source.get('type') == 'git' and source.get('resolved_reference'):
            version = f'{version}#{source["resolved_reference"]}'
        deps = {_normalize(name) for name in package.get('dependencies') or {}}
        _core.add_entry(entries, _normalize(package['name']), version, deps=deps)
    return entries


def _lock_argv():
    found = re.search(r'version\s+(\d+)', _core.run(['poetry', '--version']).stdout)
    return ['poetry', 'lock', *(['--no-update'] if found and int(found.group(1)) < 2 else [])]


def reconcile(pkgs, to_versions):
    present = [name for name in pkgs if to_versions[name]]
    return [_lock_argv(), *([['poetry', 'update', '--lock', *present]] if present else [])]


def verify():
    return [_lock_argv()]
