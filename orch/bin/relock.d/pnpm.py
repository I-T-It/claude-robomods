"""pnpm: pnpm-lock.yaml (lockfileVersion 6 and 9, the pnpm 8, 9 and newer formats), with package.json and
pnpm-workspace.yaml as the manifests. A lockfileVersion older than 6 (pnpm 7's 5.x, keys "/name/version") is not read
(exit 2): run pnpm install with pnpm 8 or newer once.

The lock is YAML; a small reader of block mappings covers it (pnpm writes no anchors, no block scalars and no block
lists that matter here), with a two-document file cut to its last document: pnpm 12 puts a boot document (config
dependencies and the pnpm version) in front of the project lockfile, which is "always last" (pnpm.io, docs/lockfile.md).

  v9  `packages:` is keyed "name@version" (scoped names too, quoted), `snapshots:` by the same key plus peer suffixes
      "name@1.0.0(peer@2.0.0)" and holds the resolved dependencies. Versions come from the packages: keys, edges from
      the snapshots, which are matched to a package by stripping the suffix.
  v6  `packages:` is keyed "/name@version(peer@x)" and holds dependencies, optionalDependencies and peerDependencies
      itself; several peer variants of one version are one version here.
  Edges are full: dependencies, optionalDependencies and the peerDependencies of each package. direct comes from the
  dependencies, devDependencies and optionalDependencies of every project: v9 `importers:`, and the top level of a v6
  lock (a v6 workspace has `importers:` as well). An alias ("version: bar@1.0.0", v6 "/bar@1.0.0", also as a dependency's
  value) is read as the package it points at. link: and file: versions have no package here.

The v9 layout is from pnpm.io, docs/lockfile-format.md (2026-12-06); v6 is from the format pnpm 8 writes (the current
docs describe v9 only). No pnpm was available to generate a real lock for the fixtures.

Commands, checked against the pnpm docs (pnpm.io, docs/cli/install.md and update.md, 2026-12-06):
  reconcile  pnpm install --lockfile-only
             "When used, only updates pnpm-lock.yaml and package.json. Nothing gets written to the node_modules
             directory." Where the target's lock is enough for the merged package.json it stays; our added packages are
             resolved. The docs say it updates package.json too, for a plain install nothing changes there; the manifest
             guard stops it if something does.
             pnpm update <pkgs> --lockfile-only
             update.md: --lockfile-only "Update pnpm-lock.yaml without downloading dependencies or changing
             node_modules"; --depth defaults to Infinity, so a package that is only a transitive dependency moves too;
             a bare name moves it to the latest version its ranges allow, and package.json keeps its ranges. It
             re-applies our side's in-range and lock-only bumps, which the install keeps at the target's version. Next
             to a pnpm-workspace.yaml the command is `pnpm update -r <pkgs> --lockfile-only` (update.md: -r updates in
             all subdirectories with a package.json), so that packages only a workspace member depends on move too.
             Packages our side removed are left out: the install already pruned them.
  verify     pnpm install --lockfile-only
"""
import re

import _core

NAME = 'pnpm'
LOCKS = ['pnpm-lock.yaml']
MANIFESTS = ['package.json', 'pnpm-workspace.yaml']
PINS = []
COMPARE = 'semver'
EDGES = 'full'

_PROJECT_FIELDS = ('dependencies', 'devDependencies', 'optionalDependencies')
_EDGE_FIELDS = ('dependencies', 'optionalDependencies')
_ALIAS = re.compile(r'/?(@[^/@:\s]+/[^/@:\s(]+|[^/@:\s(]+)@')


def _project_document(text):
    documents = [document for document in re.split(r'^---[ \t]*$', text, flags=re.M) if document.strip()]
    return documents[-1] if documents else ''


def _split_key(line):
    """(key, rest of the line) of a `key: value` line; the key may be quoted. None when the line is no mapping entry."""
    if line[0] in '\'"':
        end = 1
        while True:
            end = line.find(line[0], end)
            if end < 0:
                return None
            if line[0] == "'" and line[end + 1:end + 2] == "'":
                end += 2
                continue
            break
        key, rest = line[1:end], line[end + 1:]
        if not rest.startswith(':'):
            return None
        return (key.replace("''", "'") if line[0] == "'" else key), rest[1:].strip()
    found = re.search(r':(?:\s|$)', line)
    return (line[:found.start()], line[found.end():].strip()) if found else None


def _scalar(text):
    if len(text) >= 2 and text[0] == text[-1] and text[0] in '\'"':
        return text[1:-1].replace("''", "'") if text[0] == "'" else text[1:-1]
    return text


def _read(text):
    """The block mappings of a YAML text as nested dicts. A scalar or a flow value ({...}, [...]) stays a string, without
    its quotes; list items and comments are skipped."""
    root = {}
    stack = [(-1, root)]
    for line in text.splitlines():
        body = line.strip()
        if not body or body.startswith(('#', '- ')) or body == '-':
            continue
        entry = _split_key(body)
        if entry is None:
            continue
        indent = len(line) - len(line.lstrip(' '))
        while stack[-1][0] >= indent:
            stack.pop()
        key, value = entry
        if value:
            stack[-1][1][key] = _scalar(value)
        else:
            child = stack[-1][1][key] = {}
            stack.append((indent, child))
    return root


def _package_key(key):
    """(name, version) of a package key: v9 "name@1.0.0", v6 "/name@1.0.0(peer@2.0.0)". None for a key without an @."""
    key = key.removeprefix('/').split('(', 1)[0]
    at = key.find('@', 1)
    return (key[:at], key[at + 1:]) if at > 0 else None


def _alias_target(name, value):
    """The package a dependency stands for: the name, or the bar of a value "bar@1.0.0" or "/bar@1.0.0". The value of a
    project's dependency may be a {specifier, version} mapping."""
    if isinstance(value, dict):
        value = value.get('version', '')
    found = _ALIAS.match(value)
    return found.group(1) if found else name


def _dependency_names(block, fields):
    names = set()
    for field in fields if isinstance(block, dict) else ():
        section = block.get(field)
        for name, value in (section.items() if isinstance(section, dict) else ()):
            names.add(_alias_target(name, value))
    return names


def parse(text):
    tree = _read(_project_document(text))
    version = str(tree.get('lockfileVersion', ''))
    if not version.split('.')[0].isdigit() or int(version.split('.')[0]) < 6:
        raise ValueError(f'lockfileVersion {version or "missing"} is not read: run pnpm install with pnpm 8 or newer once '
                         '(lockfile v6 and v9 are supported)')
    direct = set()
    for project in [tree, *(tree.get('importers') or {}).values()]:
        direct |= _dependency_names(project, _PROJECT_FIELDS)

    entries = {}
    packages = tree.get('packages') or {}
    for key, meta in packages.items():
        package = _package_key(key)
        if package is not None:
            deps = _dependency_names(meta, _EDGE_FIELDS)
            deps |= set(meta.get('peerDependencies') or {}) if isinstance(meta, dict) else set()
            _core.add_entry(entries, *package, direct=package[0] in direct, deps=deps)
    for key, snapshot in (tree.get('snapshots') or {}).items():
        package = _package_key(key)
        if package is not None and package[0] in entries and package[1] in entries[package[0]].versions:
            _core.add_entry(entries, *package, direct=package[0] in direct,
                            deps=_dependency_names(snapshot, _EDGE_FIELDS))
    return entries


def reconcile(pkgs, to_versions):
    present = [name for name in pkgs if to_versions[name]]
    recursive = ['-r'] if (_core.CONTEXT.lockdir / 'pnpm-workspace.yaml').is_file() else []
    return [['pnpm', 'install', '--lockfile-only']] + (
        [['pnpm', 'update', *recursive, *present, '--lockfile-only']] if present else [])


def verify():
    return [['pnpm', 'install', '--lockfile-only']]
