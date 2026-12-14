"""pub (Dart and Flutter): pubspec.lock, with pubspec.yaml as the manifest.

Versions come from the "packages" map: one entry per package with "version", "source" (hosted, git, path or sdk),
"description" and "dependency". The file is YAML in the one regular layout pub writes it in (lib/src/lock_file.dart in
github.com/dart-lang/pub, 2026-12-06: keys sorted, 2-space indent), so it is read line by line, without a YAML library.
A git package carries its resolved commit: "1.0.0#<resolved-ref>". A moved ref is then a change, and, like composer's
branch versions, never a downgrade (it can't be ordered). Build numbers (1.0.0+2) are ordered as equal to the release
by the shared semver comparator: a move among them is no downgrade either.

The lock has no per-package dependency list, so EDGES is marker: "dependency" is "direct main", "direct dev" or "direct
overridden" for a package the pubspec asks for, "transitive" for the rest (the same file). direct is True for the first
three; a direct package that moves without being ours is fatal, transitive moves are allowed and counted. deps is None.

Pub workspaces (https://dart.dev/tools/pub/workspaces, Dart 3.6): one pubspec.lock sits next to the root pubspec.yaml and
resolves every member. The members named in the root's "workspace:" list (paths, or globs since Dart 3.11) are manifests
of that lock too: they are guarded, checked for conflict markers, and decide dart or flutter.

Commands, checked against https://dart.dev/tools/pub/cmd (2026-12-06):
  reconcile  <tool> pub get
             https://dart.dev/tools/pub/cmd/pub-get: "If a lockfile already exists, dart pub get uses the versions of
             dependencies locked in it if possible. If a dependency isn't locked, pub gets the latest version ... that
             satisfies all the version constraints." This brings the target's lock in line with the merged pubspec.yaml,
             and drops what nothing needs.
             <tool> pub upgrade <pkgs>
             https://dart.dev/tools/pub/cmd/pub-upgrade: "Upgrade only the specified dependencies to their latest
             versions while leaving others locked. Other dependencies may be selectively unlocked if needed to resolve
             incompatibilities." It re-applies our side's in-range and lock-only bumps, which pub get alone keeps at the
             target's version. Packages our side removed are left out: pub get already pruned them.
  verify     <tool> pub get
  <tool>     "dart pub get for non-Flutter packages and flutter pub get for Flutter packages"
             (https://dart.dev/tools/pub/cmd): flutter when a pubspec.yaml of the lock depends on the Flutter SDK
             ("sdk: flutter"), dart otherwise.
"""
import re

import _core

NAME = 'pub'
LOCKS = ['pubspec.lock']
MANIFESTS = ['pubspec.yaml']
PINS = []
COMPARE = 'semver'
EDGES = 'marker'

_LINE = re.compile(r'^( *)([A-Za-z0-9_.-]+):(?: +(.*?))? *$')
_FLUTTER = re.compile(r'^\s+sdk:\s*["\']?flutter["\']?\s*(?:#.*)?$', re.M)
_WORKSPACE_KEY = re.compile(r'^workspace:\s*(?:#.*)?$')
_WORKSPACE_ITEM = re.compile(r'^\s*-\s+["\']?([^"\'#]+?)["\']?\s*(?:#.*)?$')


def parse(text):
    section, name, found, packages = None, None, False, {}
    for line in text.splitlines():
        match = _LINE.match(line)
        if not match:
            continue
        indent, key, value = len(match[1]), match[2], (match[3] or '').strip('"\'')
        if indent == 0:
            section = key
            found = found or key == 'packages'
        elif section == 'packages' and indent == 2:
            name = key
            packages[name] = {}
        elif section == 'packages' and name and indent in (4, 6):
            packages[name][key] = value
    if not found:
        raise ValueError('no "packages:" map')
    entries = {}
    for name, fields in packages.items():
        if 'version' not in fields:
            raise ValueError(f'{name} has no version')
        version = fields['version']
        if fields.get('resolved-ref'):
            version = f'{version}#{fields["resolved-ref"]}'
        dependency = fields.get('dependency')
        _core.add_entry(entries, name, version, direct=dependency.startswith('direct') if dependency else None)
    return entries


def _workspace_members(text):
    members, inside = [], False
    for line in text.splitlines():
        if _WORKSPACE_KEY.match(line):
            inside = True
        elif inside and (item := _WORKSPACE_ITEM.match(line)):
            members.append(item[1])
        elif inside and re.match(r'\S', line) and not line.startswith(('#', '-')):
            inside = False
    return members


def manifest_files(lockdir):
    root = lockdir / 'pubspec.yaml'
    if not root.is_file():
        return []
    found = [root]
    for pattern in _workspace_members(root.read_text(errors='replace')):
        for folder in sorted(lockdir.glob(pattern)):
            member = folder / 'pubspec.yaml'
            if member.is_file() and member not in found:
                found.append(member)
    return found


def _tool():
    pubspecs = manifest_files(_core.CONTEXT.lockdir)
    return 'flutter' if any(_FLUTTER.search(path.read_text(errors='replace')) for path in pubspecs) else 'dart'


def reconcile(pkgs, to_versions):
    tool = _tool()
    present = [name for name in pkgs if to_versions[name]]
    return [[tool, 'pub', 'get']] + ([[tool, 'pub', 'upgrade', *present]] if present else [])


def verify():
    return [[_tool(), 'pub', 'get']]
