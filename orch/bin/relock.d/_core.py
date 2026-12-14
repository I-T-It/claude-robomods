"""The core of orch-relock, and the interface its adapters implement.

orch-relock (../orch-relock) starts _main.py, the entry point: it puts this folder on sys.path and calls main().
Everything else lives here: finding the adapters, the relock steps and their checks, the shared version comparators, and
the --pins dispatch.
Python 3.11+ standard library only; the scripts run with `python3 -I` and write no bytecode.

Adding an ecosystem
-------------------
Drop one module into relock.d/, named after the ecosystem (relock.d/cargo.py), and import this one as `import _core`.
Files whose name starts with "_" are not adapters. Discovery globs the folder: there is no registry to edit. A module is
an adapter through these names:

  NAME          str: the ecosystem in messages and in --list. Default: the file's stem.
  LOCKS         list of glob patterns of its lock files. Empty for a manifest-only adapter (relock mode then exits 2
                "manifest-only: resolve by hand").
  MANIFESTS     list of glob patterns of its manifests.
  PINS          list of glob patterns of the files whose pins it checks; needs pins().
  sniff(text)   optional, -> bool. When the LOCKS of several adapters match a lock's name, the target's lock text
                decides: an adapter whose sniff() is False drops out, and one whose sniff() is True wins over one with
                no sniff(). (yarn v1 vs berry by `__metadata:`; pip-tools by its pip-compile header.)
  parse(text)   -> {name: Entry}. Required with LOCKS. Raise ValueError when the text is not a lock this adapter reads.
  reconcile(pkgs, to_versions)
                -> list of argv lists, run in order in workdir() (default: the lock's folder). pkgs is the sorted
                list of packages to re-apply; to_versions maps each of them to its set of versions at <to-ref> (an
                empty set: our side removed it). Required with LOCKS.
  verify()      -> list of argv lists, run instead of reconcile() when there is nothing to re-apply. Required with
                LOCKS.
  COMPARE       'semver' (default), 'pep440', 'maven', 'gem' or 'natural': how its versions are ordered (compare()).
  EDGES         'full' (default), 'marker' or 'none': what parse() knows of the dependency graph (see Checks).
  SAME_PIN      'stop' (default) or 'max': what merger does when the two sides pin one package to different versions in
                a manifest. 'max' (go.mod) takes the higher one. orch-relock only lists it.
  VERSIONS_FROM optional, a file name in the lock's folder: parse() reads that file, at each ref and after the run,
                instead of the lock (go: the lock is go.sum, the versions and // indirect markers are in go.mod). The
                manager may rewrite that file (go mod tidy), so it is left out of the manifest guard; it must still be
                resolved, and is still not staged by orch-relock.
  workdir(lockdir)
                optional, -> Path: the folder the commands of reconcile(), verify() and run() run in. Default: lockdir.
                For a manager that must start elsewhere (gradlew at the build root, with the lock in
                gradle/dependency-locks/). A relative command with a "/" (./gradlew) is looked up there. The lock, the
                manifests and git stay in lockdir. A --run prefix sets its own folder (docker exec -w): workdir does not
                reach through it.
  manifest_files(lockdir)
                optional, -> list of Path: the manifests that belong to the lock in lockdir. Default: every MANIFESTS
                pattern globbed in lockdir. For a manifest the lock itself names (pip-tools' .in file; CONTEXT.lock is
                the lock's name).
  pins(path, text, fix)
                optional, -> PinReport: the pins of one file that matches PINS; with fix, PinReport.text holds the file
                with every wrong pin rewritten. Required with PINS.
  lock_missing(lockdir, lock)
                optional, -> str or None: called when the lock is gone after the run; a string replaces the generic
                "<lock> is missing after the reconcile" (still exit 1), say for a manager that migrated the lock to
                another file.
  NOTES         optional list of str: caveats --list prints under the adapter's line, one "    note: <text>" each.

Entry(versions, direct=None, deps=None), the value of parse():
  versions  set of version strings; more than one where the ecosystem installs several copies of a package (npm's
            nested node_modules, cargo's duplicate crates). Checks compare the highest of a set.
  direct    True: the manifest asks for the package itself; False: only something else needs it; None: the lock does
            not say.
  deps      set of the package names it depends on; None: the lock does not say.
add_entry(entries, name, version, direct=None, deps=None) merges one more copy into a parse() result.

PinReport(text, problems=[], fixed=[], checked=0): text is the file after the check; problems and fixed are lists of
(line number, what) for pins left wrong and pins --fix rewrote; checked counts the pins looked at.

While an adapter's functions run, the working directory is the lock's folder, and CONTEXT holds that folder (lockdir),
the lock's name (lock), the --run prefix (prefix) and the work folder (workdir); it is set before manifest_files(),
reconcile() and verify(); in --pins mode the lock is '' and both folders are the current one. Read it as _core.CONTEXT
at call time; a `from _core import CONTEXT` would keep the None it had at import.
run(argv) runs a command through that prefix, in the work folder, and returns the CompletedProcess (text, captured): for a version probe such
as `poetry --version`, or `gh api` in pins(). A command that is not on PATH stops orch-relock with exit 2.

Relock steps (orch-relock <lockfile> --take <target> --reapply <from> <to> [--run <prefix>])
------------------------------------------------------------------------------------------
 1. The three refs must be commits: else exit 2.
 2. The adapter: by the lock's name, then sniff(). None fits: exit 2 "no adapter for <file>; supported: ...". The lock
    (and the VERSIONS_FROM file) must exist at <to> and at <target>: else exit 2.
 3. Every manifest is free of conflict markers, and parses when it is .json or .toml: else exit 1
    "manifest unresolved: <file>", with the lock untouched.
 4. The package list: every package whose version set differs between <from> and <to>. A lock missing at <from> counts
    as empty, so every package is listed.
 5. The commands: reconcile(list) or, for an empty list, verify(); each prefixed with --run. A command not on PATH:
    exit 2 "<cmd> not found; pass --run". Nothing has been written yet.
 6. Reset: the lock becomes <target>'s lock (never deleted, never regenerated).
 7. The commands run in workdir() (default: the lock's folder). One fails: exit 1 "reconcile failed: <its first error
    line>".
 8. Checks, below. Any failure: exit 1, the lock stays as the manager left it, unstaged.
 9. `git add <lockfile>`, and "relocked <file> (<ecosystem>): N re-applied, M dependencies moved".

Checks
------
  - the lock exists, and no manifest changed during the run;
  - dropped: a listed package present at <to> is missing from the new lock;
  - downgrade: a listed package is below its <to> version, or an unlisted one is below its <target> version (the highest
    of each set, by COMPARE; versions the comparator can't order, such as composer's dev-main, are not downgrades);
  - dropped removal: a package our side removed is still in the new lock, and nothing needs it: it is not direct
    (marker: not direct and not transitive), and no other entry lists it in its deps;
  - unrelated bump, by EDGES. A move is an unlisted package whose version set differs between <target> and the new
    lock (added and removed ones too):
      full    every move must be in the dependency closure of the listed packages (deps of the new, target, from and to
              locks); any other is fatal;
      marker  a move of a direct dependency is fatal, transitive moves are allowed;
      none    moves are printed as "moved without a known cause: ...", and so is a removal that stayed; neither is fatal.
  M in the summary counts the moves.

Pins (orch-relock --pins <file>... [--fix])
-------------------------------------------
Each file goes to every adapter whose PINS match its path in the repo; a file none matches prints "<file>: no pins
checked". Each problem prints "<file>:<line>: <what>", each fix "<file>:<line>: fixed <what>"; with --fix a changed text
is written back. Any problem left: exit 1. Else "pins ok (<n> checked)".

Tests
-----
tests/relock-lib.sh holds the helpers (a three-branch sandbox repo from fixture folders, fake managers that log their
argv and write a scripted lock, assertions on argv, exit code, staged lock and output). tests/orch-relock.test.sh tests
this core through a toy adapter and is the model for an adapter's own test file.
"""

from __future__ import annotations

import argparse
import fnmatch
import functools
import hashlib
import importlib.util
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tomllib
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from types import ModuleType

HERE = Path(__file__).resolve().parent
EDGE_LEVELS = ('full', 'marker', 'none')
SAME_PIN_RULES = ('stop', 'max')


class Stop(Exception):
    """Ends orch-relock with an exit code and a message on stderr."""

    def __init__(self, code: int, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class Entry:
    """One package in a parsed lock."""

    versions: set[str]
    direct: bool | None = None
    deps: set[str] | None = None


def add_entry(entries: dict[str, Entry], name: str, version: str, direct: bool | None = None,
              deps: set[str] | None = None) -> None:
    """Adds one copy of a package to a parse() result, merging with the copies already there."""
    entry = entries.get(name)
    if entry is None:
        entries[name] = Entry({version}, direct, set(deps) if deps is not None else None)
        return
    entry.versions.add(version)
    if direct is True or (direct is False and entry.direct is None):
        entry.direct = direct
    if deps is not None:
        entry.deps = (entry.deps or set()) | set(deps)


@dataclass
class PinReport:
    """What pins() found in one file."""

    text: str
    problems: list[tuple[int, str]] = field(default_factory=list)
    fixed: list[tuple[int, str]] = field(default_factory=list)
    checked: int = 0


@dataclass
class Context:
    """The lock's folder, the lock's name, the --run prefix, and the folder the commands run in (workdir())."""

    lockdir: Path
    lock: str
    prefix: list[str]
    workdir: Path


CONTEXT: Context | None = None


def run(argv: list[str]) -> subprocess.CompletedProcess:
    """Runs a command through the --run prefix in the work folder; stops with exit 2 when it is not found."""
    prefix = CONTEXT.prefix if CONTEXT else []
    workdir = CONTEXT.workdir if CONTEXT else Path.cwd()
    full = [*prefix, *argv]
    relocking_without_prefix = bool(CONTEXT and CONTEXT.lock and not prefix)
    require(full[0], workdir, hint_run=relocking_without_prefix)
    try:
        return subprocess.run(full, cwd=workdir, capture_output=True, text=True, errors='replace',
                              stdin=subprocess.DEVNULL)
    except FileNotFoundError:
        raise Stop(2, f'{full[0]} not found') from None


def require(cmd: str, workdir: Path, hint_run: bool) -> None:
    """Stops with exit 2 when a command is not on PATH, or, for a relative path such as ./gradlew, not in workdir;
    hint_run adds "pass --run" to the message."""
    found = shutil.which(str(workdir / cmd)) if '/' in cmd and not os.path.isabs(cmd) else shutil.which(cmd)
    if found is None:
        raise Stop(2, f'{cmd} not found' + ('; pass --run' if hint_run else ''))


# --- version comparators ---------------------------------------------------------------------------------------------

def _natural(text: str) -> tuple:
    """Digit runs compare as numbers, other runs as lower-case text."""
    return tuple((0, int(run_), '') if run_.isdigit() else (1, 0, run_.lower())
                 for run_ in re.findall(r'\d+|\D+', text))


def _trim_zeros(numbers: list[int]) -> tuple[int, ...]:
    while len(numbers) > 1 and numbers[-1] == 0:
        numbers.pop()
    return tuple(numbers)


_SEMVER = re.compile(r'v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?', re.I)


def _semver_key(version: str):
    """Semver, with any number of numeric parts and a v prefix. Pre-release identifiers compare numerically when they
    are numbers and naturally otherwise, so go pseudo-versions (v0.0.0-20200101000000-abc) order by their timestamp."""
    match = _SEMVER.fullmatch(version)
    if not match:
        return None
    release = _trim_zeros([int(part) for part in match.group(1).split('.')])
    pre = match.group(2)
    if pre is None:
        return release, (1,)
    idents = tuple((0, (int(ident),)) if ident.isdigit() else (1, _natural(ident)) for ident in pre.split('.'))
    return release, (0, idents)


_PEP440 = re.compile(r'''
    v?
    (?:(?P<epoch>\d+)!)?
    (?P<release>\d+(?:\.\d+)*)
    (?:[-_.]?(?P<pre_l>alpha|a|beta|b|preview|pre|c|rc)[-_.]?(?P<pre_n>\d+)?)?
    (?:-(?P<post_n1>\d+)|[-_.]?(?P<post_l>post|rev|r)[-_.]?(?P<post_n2>\d+)?)?
    (?:[-_.]?(?P<dev_l>dev)[-_.]?(?P<dev_n>\d+)?)?
    (?:\+(?P<local>[a-z0-9]+(?:[-_.][a-z0-9]+)*))?
''', re.X | re.I)
_PRE_LETTERS = {'alpha': 0, 'a': 0, 'beta': 1, 'b': 1, 'c': 2, 'pre': 2, 'preview': 2, 'rc': 2}
_INF = float('inf')


def _pep440_key(version: str):
    """PEP 440, as packaging orders it: dev < pre < release < post, epochs first, local versions after their base."""
    match = _PEP440.fullmatch(version)
    if not match:
        return None
    release = _trim_zeros([int(part) for part in match['release'].split('.')])
    pre = (_PRE_LETTERS[match['pre_l'].lower()], int(match['pre_n'] or 0)) if match['pre_l'] else None
    post = int(match['post_n1']) if match['post_n1'] else (int(match['post_n2'] or 0) if match['post_l'] else None)
    dev = int(match['dev_n'] or 0) if match['dev_l'] else None
    if pre is None and post is None and dev is not None:
        pre_key = (-_INF, 0)
    elif pre is None:
        pre_key = (_INF, 0)
    else:
        pre_key = pre
    local = ()
    if match['local']:
        local = tuple((1, int(part), '') if part.isdigit() else (0, 0, part.lower())
                      for part in re.split(r'[-_.]', match['local']))
    return (int(match['epoch'] or 0), release, pre_key, -_INF if post is None else post,
            _INF if dev is None else dev, local)


_MAVEN_QUALIFIERS = {'alpha': 0, 'beta': 1, 'milestone': 2, 'rc': 3, 'cr': 3, 'snapshot': 4, '': 5, 'ga': 5,
                     'final': 5, 'release': 5, 'sp': 6}
_MAVEN_RELEASE = 5


def _maven_rank(qualifier: str) -> tuple:
    return (_MAVEN_QUALIFIERS[qualifier], '') if qualifier in _MAVEN_QUALIFIERS else (7, qualifier)


def _maven_item_cmp(left, right) -> int:
    """Compares two items of a Maven version; None is the padding of the shorter version."""
    if left is None and right is None:
        return 0
    if left is None:
        return -_maven_item_cmp(right, None)
    if isinstance(left, int):
        if right is None:
            return 1 if left > 0 else 0
        if isinstance(right, int):
            return (left > right) - (left < right)
        return 1
    if isinstance(right, int):
        return -1
    ours, theirs = _maven_rank(left), _maven_rank(right if right is not None else '')
    return (ours > theirs) - (ours < theirs)


def _maven_cmp(left: list, right: list) -> int:
    for index in range(max(len(left), len(right))):
        order = _maven_item_cmp(left[index] if index < len(left) else None,
                                right[index] if index < len(right) else None)
        if order:
            return order
    return 0


def _maven_key(version: str):
    """Maven's ComparableVersion, flattened: numbers and qualifiers, alpha < beta < milestone < rc < snapshot < release
    < sp < anything else; trailing zeros, and zeros before a qualifier, don't count."""
    tokens = re.findall(r'\d+|[a-z]+', version.lower())
    if not tokens:
        return None
    items: list = []
    for index, token in enumerate(tokens):
        if token.isdigit():
            items.append(int(token))
            continue
        if token in ('a', 'b', 'm') and index + 1 < len(tokens) and tokens[index + 1].isdigit():
            token = {'a': 'alpha', 'b': 'beta', 'm': 'milestone'}[token]
        while items and items[-1] == 0:
            items.pop()
        items.append(token)
    while items and (items[-1] == 0 or (isinstance(items[-1], str) and _maven_rank(items[-1])[0] == _MAVEN_RELEASE)):
        items.pop()
    return functools.cmp_to_key(_maven_cmp)(items)


_GEM = re.compile(r'[0-9]+(?:\.[0-9a-zA-Z]+)*(?:-[0-9A-Za-z.-]+)?')


def _gem_cmp(left: list, right: list) -> int:
    for index in range(max(len(left), len(right))):
        ours = left[index] if index < len(left) else 0
        theirs = right[index] if index < len(right) else 0
        if type(ours) is not type(theirs):
            return -1 if isinstance(ours, str) else 1
        if ours != theirs:
            return (ours > theirs) - (ours < theirs)
    return 0


def _gem_key(version: str):
    """Gem::Version: segments split at dots and at letter/digit changes; a letter makes a pre-release, which sorts
    before the release (1.0.pre < 1.0); missing segments count as 0."""
    if not _GEM.fullmatch(version):
        return None
    segments = re.findall(r'\d+|[a-zA-Z]+', version.replace('-', '.pre.'))
    return functools.cmp_to_key(_gem_cmp)([int(s) if s.isdigit() else s for s in segments])


COMPARATORS = {
    'semver': _semver_key,
    'pep440': _pep440_key,
    'maven': _maven_key,
    'gem': _gem_key,
    'natural': _natural,
}


def compare(scheme: str, left: str, right: str) -> int | None:
    """-1, 0 or 1 as left orders before, with or after right under the scheme; None when either can't be ordered (a
    branch name such as dev-main), so such versions are only ever equal to themselves."""
    if left == right:
        return 0
    key = COMPARATORS[scheme]
    ours, theirs = key(left.strip()), key(right.strip())
    if ours is None or theirs is None:
        return None
    return (ours > theirs) - (ours < theirs)


def highest(scheme: str, versions: set[str]) -> str | None:
    """The highest version of a set that the scheme can order, or None."""
    key = COMPARATORS[scheme]
    keyed = [(key(version.strip()), version) for version in versions]
    keyed = [(k, version) for k, version in keyed if k is not None]
    if not keyed:
        return None
    best = keyed[0]
    for candidate in keyed[1:]:
        if candidate[0] > best[0]:
            best = candidate
    return best[1]


def show_versions(entry: Entry | None) -> str:
    return ','.join(sorted(entry.versions, key=_natural)) if entry else '-'


# --- adapters --------------------------------------------------------------------------------------------------------

@dataclass
class Adapter:
    name: str
    module: ModuleType
    locks: list[str]
    manifests: list[str]
    pins: list[str]
    compare: str
    edges: str
    same_pin: str


def load_adapters(folder: Path = HERE) -> list[Adapter]:
    """Every relock.d/*.py not starting with "_", checked against the interface above."""
    adapters: list[Adapter] = []
    for path in sorted(folder.glob('*.py')):
        if path.name.startswith('_'):
            continue
        spec = importlib.util.spec_from_file_location(f'orch_relock_adapter_{path.stem}', path)
        module = importlib.util.module_from_spec(spec)
        try:
            spec.loader.exec_module(module)
        except Exception as error:  # a broken adapter is a bug in the mod: say which file
            raise Stop(2, f'adapter {path.name} does not load: {error}') from None
        adapter = Adapter(
            name=getattr(module, 'NAME', path.stem),
            module=module,
            locks=list(getattr(module, 'LOCKS', [])),
            manifests=list(getattr(module, 'MANIFESTS', [])),
            pins=list(getattr(module, 'PINS', [])),
            compare=getattr(module, 'COMPARE', 'semver'),
            edges=getattr(module, 'EDGES', 'full'),
            same_pin=getattr(module, 'SAME_PIN', 'stop'),
        )
        problem = _adapter_problem(adapter)
        if problem:
            raise Stop(2, f'adapter {path.name}: {problem}')
        if any(other.name == adapter.name for other in adapters):
            raise Stop(2, f'adapter {path.name}: NAME {adapter.name} is taken')
        adapters.append(adapter)
    return adapters


def _adapter_problem(adapter: Adapter) -> str | None:
    if adapter.compare not in COMPARATORS:
        return f'COMPARE {adapter.compare!r} is not one of {", ".join(COMPARATORS)}'
    if adapter.edges not in EDGE_LEVELS:
        return f'EDGES {adapter.edges!r} is not one of {", ".join(EDGE_LEVELS)}'
    if adapter.same_pin not in SAME_PIN_RULES:
        return f'SAME_PIN {adapter.same_pin!r} is not one of {", ".join(SAME_PIN_RULES)}'
    needed = (['parse', 'reconcile', 'verify'] if adapter.locks else []) + (['pins'] if adapter.pins else [])
    missing = [name for name in needed if not callable(getattr(adapter.module, name, None))]
    if missing:
        return 'missing ' + ', '.join(f'{name}()' for name in missing)
    return None


def matches(pattern: str, relpath: str) -> bool:
    """Whether a path matches a pattern: a pattern without "/" matches the file name, one with "/" the end of the path
    (whole components). A leading "**/" matches any folder."""
    pattern = pattern.removeprefix('**/')
    path = PurePosixPath(relpath)
    if '/' not in pattern:
        return fnmatch.fnmatchcase(path.name, pattern)
    parts = path.parts
    return any(fnmatch.fnmatchcase('/'.join(parts[start:]), pattern) for start in range(len(parts)))


def pick_lock_adapter(adapters: list[Adapter], shown: str, relpath: str, lock_text: str | None) -> Adapter:
    candidates = [a for a in adapters if any(matches(p, relpath) for p in a.locks)]
    sniffed, plain = [], []
    for adapter in candidates:
        sniff = getattr(adapter.module, 'sniff', None)
        if sniff is None:
            plain.append(adapter)
        elif lock_text is not None and sniff(lock_text):
            sniffed.append(adapter)
    chosen = sniffed or plain
    if len(chosen) == 1:
        return chosen[0]
    if len(chosen) > 1:
        raise Stop(2, f'more than one adapter reads {shown}: {", ".join(a.name for a in chosen)}')
    manifest_only = [a.name for a in adapters if any(matches(p, relpath) for p in a.manifests + a.pins)]
    if manifest_only:
        raise Stop(2, f'{shown} is manifest-only ({", ".join(manifest_only)}): resolve by hand')
    supported = ', '.join(p for a in adapters for p in a.locks)
    raise Stop(2, f'no adapter for {shown}; supported: {supported}')


# --- git -------------------------------------------------------------------------------------------------------------

def git(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(['git', *args], capture_output=True, stdin=subprocess.DEVNULL)


def check_ref(ref: str) -> None:
    if git('rev-parse', '--verify', '-q', f'{ref}^{{commit}}').returncode != 0:
        raise Stop(2, f'bad ref {ref}')


def blob_at(ref: str, relpath: str) -> bytes | None:
    shown = git('show', f'{ref}:{relpath}')
    return shown.stdout if shown.returncode == 0 else None


# --- relock ----------------------------------------------------------------------------------------------------------

_MARKER = re.compile(r'^(?:<{7}|>{7}|\|{7})(?: |$)|^={7}$', re.M)


def manifest_paths(adapter: Adapter, lockdir: Path) -> list[Path]:
    custom = getattr(adapter.module, 'manifest_files', None)
    if custom is not None:
        return [Path(p) for p in custom(lockdir)]
    found: list[Path] = []
    for pattern in adapter.manifests:
        found += [p for p in sorted(lockdir.glob(pattern)) if p.is_file() and p not in found]
    return found


def check_manifest(path: Path, shown: str) -> None:
    text = path.read_text(errors='replace')
    try:
        if _MARKER.search(text):
            raise ValueError('conflict markers')
        if path.suffix == '.json':
            json.loads(text)
        elif path.suffix == '.toml':
            tomllib.loads(text)
    except ValueError:  # json.JSONDecodeError and tomllib.TOMLDecodeError are ValueErrors
        raise Stop(1, f'manifest unresolved: {shown}') from None


def digest(path: Path) -> str | None:
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else None


def parse_lock(adapter: Adapter, data: bytes, what: str, code: int) -> dict[str, Entry]:
    try:
        return adapter.module.parse(data.decode('utf-8', errors='replace'))
    except Exception as error:
        raise Stop(code, f'cannot read {what}: {error}') from None


def first_error_line(output: str, code: int) -> str:
    lines = [line.strip() for line in output.splitlines() if line.strip()]
    for line in lines:
        if re.search(r'(?i)\berror\b|\berr!|\bfatal\b|\bfailed\b|\bproblem\b|could not|cannot|unable to', line):
            return line
    return lines[-1] if lines else f'exit {code}'


def relock(lock_arg: str, target: str, from_ref: str, to_ref: str, run_prefix: str | None) -> int:
    global CONTEXT
    lock = Path(lock_arg)
    lockdir = lock.parent.resolve()
    if not lockdir.is_dir():
        raise Stop(2, f'{lock.parent} is not a folder')
    os.chdir(lockdir)
    inside = git('rev-parse', '--show-prefix')
    if inside.returncode != 0:
        raise Stop(2, f'{lock.parent} is not in a git repository')
    relpath = inside.stdout.decode().strip() + lock.name
    for ref in (target, from_ref, to_ref):
        check_ref(ref)

    adapters = load_adapters()
    target_blob = blob_at(target, relpath)
    if target_blob is not None:
        sniff_text = target_blob.decode('utf-8', errors='replace')
    elif Path(lock.name).is_file():
        sniff_text = Path(lock.name).read_text(errors='replace')
    else:
        sniff_text = None
    adapter = pick_lock_adapter(adapters, lock_arg, relpath, sniff_text)
    prefix = shlex.split(run_prefix) if run_prefix else []
    workdir_of = getattr(adapter.module, 'workdir', None)
    workdir = Path(workdir_of(lockdir)).resolve() if workdir_of else lockdir
    CONTEXT = Context(lockdir, lock.name, prefix, workdir)
    if blob_at(to_ref, relpath) is None:
        raise Stop(2, f'{lock_arg} is not in {to_ref}')
    if target_blob is None:
        raise Stop(2, f'{lock_arg} is not in {target}')

    versions_from = getattr(adapter.module, 'VERSIONS_FROM', None) or lock.name
    versions_relpath = relpath[:len(relpath) - len(lock.name)] + versions_from
    blobs = {ref: blob_at(ref, versions_relpath) for ref in (from_ref, to_ref, target)}
    for ref in (to_ref, target):
        if blobs[ref] is None:
            raise Stop(2, f'{versions_from} is not in {ref}')

    manifests = manifest_paths(adapter, lockdir)
    for path in manifests:
        check_manifest(path, os.path.relpath(path, lockdir))

    before = parse_lock(adapter, blobs[from_ref], f'{versions_from} at {from_ref}', 2) if blobs[from_ref] else {}
    ours = parse_lock(adapter, blobs[to_ref], f'{versions_from} at {to_ref}', 2)
    theirs = parse_lock(adapter, blobs[target], f'{versions_from} at {target}', 2)
    listed = sorted(name for name in set(before) | set(ours)
                    if (before[name].versions if name in before else set())
                    != (ours[name].versions if name in ours else set()))

    if listed:
        commands = adapter.module.reconcile(listed, {name: set(ours[name].versions) if name in ours else set()
                                                     for name in listed})
    else:
        commands = adapter.module.verify()
    commands = [[*prefix, *argv] for argv in commands]
    for argv in commands:
        require(argv[0], workdir, hint_run=not prefix)

    guarded = [path for path in manifests if Path(path).resolve() != lockdir / versions_from]
    hashes = {path: digest(path) for path in guarded}
    Path(lock.name).write_bytes(target_blob)
    for argv in commands:
        try:
            done = subprocess.run(argv, cwd=workdir, capture_output=True, text=True, errors='replace',
                                  stdin=subprocess.DEVNULL)
        except FileNotFoundError:
            raise Stop(2, f'{argv[0]} not found' + ('' if prefix else '; pass --run')) from None
        if done.returncode != 0:
            output = done.stderr + '\n' + done.stdout
            tail = [line for line in output.splitlines() if line.strip()][-20:]
            print(f'$ {shlex.join(argv)}', *('  ' + line for line in tail), sep='\n', file=sys.stderr)
            raise Stop(1, f'reconcile failed: {first_error_line(output, done.returncode)}')

    if not Path(lock.name).is_file():
        explain = getattr(adapter.module, 'lock_missing', None)
        raise Stop(1, (explain(lockdir, lock.name) if explain else None) or f'{lock_arg} is missing after the reconcile')
    changed = [os.path.relpath(path, lockdir) for path in guarded if digest(path) != hashes[path]]
    if changed:
        raise Stop(1, f'manifest changed during the reconcile: {", ".join(changed)}')
    if not Path(versions_from).is_file():
        raise Stop(1, f'{versions_from} is missing after the reconcile')
    after = parse_lock(adapter, Path(versions_from).read_bytes(), f'the new {versions_from}', 1)

    problems, notes, moved = check_lock(adapter, listed, before, ours, theirs, after, to_ref, target)
    for note in notes:
        print(note)
    if problems:
        for problem in problems:
            print(f'orch-relock: {problem}', file=sys.stderr)
        raise Stop(1, f'{lock_arg} is not staged: {len(problems)} check(s) failed')

    added = git('add', '--', lock.name)
    if added.returncode != 0:
        raise Stop(1, f'git add {lock_arg} failed: {added.stderr.decode(errors="replace").strip()}')
    print(f'relocked {lock_arg} ({adapter.name}): {len(listed)} re-applied, {moved} dependencies moved')
    return 0


def check_lock(adapter: Adapter, listed: list[str], before: dict[str, Entry], ours: dict[str, Entry],
               theirs: dict[str, Entry], after: dict[str, Entry], to_ref: str, target: str
               ) -> tuple[list[str], list[str], int]:
    """The checks of step 8. Returns (problems, notes to print, number of moves)."""
    scheme = adapter.compare
    problems: list[str] = []
    notes: list[str] = []

    def below(name: str, got: Entry, want: Entry, ref: str) -> None:
        got_high, want_high = highest(scheme, got.versions), highest(scheme, want.versions)
        if got_high and want_high and compare(scheme, got_high, want_high) == -1:
            problems.append(f'downgrade: {name} {got_high} < {want_high} ({ref})')

    stayed: list[str] = []
    for name in listed:
        want, got = ours.get(name), after.get(name)
        if want is None:
            if got is not None and not needed(name, after, adapter.edges):
                stayed.append(name)
        elif got is None:
            problems.append(f'dropped: {name} {show_versions(want)} ({to_ref}) is not in the new lock')
        else:
            below(name, got, want, to_ref)

    listed_set = set(listed)
    moves = [name for name in sorted(set(theirs) | set(after))
             if name not in listed_set
             and (theirs[name].versions if name in theirs else set()) != (after[name].versions if name in after else set())]
    for name in moves:
        if name in theirs and name in after:
            below(name, after[name], theirs[name], target)

    def move(name: str) -> str:
        return f'{name} {show_versions(theirs.get(name))} -> {show_versions(after.get(name))}'

    if adapter.edges == 'full':
        closure = dependency_closure(listed, after, theirs, before, ours)
        problems += [f'unrelated bump: {move(name)}' for name in moves if name not in closure]
    elif adapter.edges == 'marker':
        problems += [f'unrelated bump: {move(name)}' for name in moves
                     if any(lock.get(name) is not None and lock[name].direct is True for lock in (theirs, after))]
    else:
        if moves:
            notes.append('moved without a known cause: ' + ', '.join(move(name) for name in moves))
        if stayed:
            notes.append(f'removed at {to_ref} but still present without a known cause: '
                         + ', '.join(f'{name} {show_versions(after[name])}' for name in stayed))
            stayed = []
    problems += [f'dropped removal: {name} {show_versions(after[name])} is still in the lock' for name in stayed]
    return problems, notes, len(moves)


def needed(name: str, lock: dict[str, Entry], edges: str) -> bool:
    """Whether something in the lock still asks for a package."""
    entry = lock[name]
    if entry.direct is True or (edges == 'marker' and entry.direct is False):
        return True
    return any(name in (other.deps or ()) for other_name, other in lock.items() if other_name != name)


def dependency_closure(start: list[str], *locks: dict[str, Entry]) -> set[str]:
    """The packages reachable from start through the deps of any of the locks."""
    seen = set(start)
    todo = list(start)
    while todo:
        name = todo.pop()
        for lock in locks:
            for dep in (lock[name].deps or ()) if name in lock else ():
                if dep not in seen:
                    seen.add(dep)
                    todo.append(dep)
    return seen


# --- pins and list ---------------------------------------------------------------------------------------------------

def check_pins(files: list[str], fix: bool) -> int:
    global CONTEXT
    CONTEXT = Context(Path.cwd(), '', [], Path.cwd())
    adapters = load_adapters()
    top = git('rev-parse', '--show-toplevel')
    root = Path(top.stdout.decode().strip()) if top.returncode == 0 else None
    wrong = checked = 0
    for shown in files:
        path = Path(shown)
        relpath = shown
        if root is not None:
            try:
                relpath = path.resolve().relative_to(root).as_posix()
            except ValueError:
                pass
        fitting = [a for a in adapters if any(matches(p, relpath) for p in a.pins)]
        if not fitting:
            print(f'{shown}: no pins checked')
            continue
        if not path.is_file():
            raise Stop(2, f'{shown} does not exist')
        text = path.read_text()
        current = text
        for adapter in fitting:
            report = adapter.module.pins(path, current, fix)
            checked += report.checked
            for line, what in report.fixed:
                print(f'{shown}:{line}: fixed {what}')
            for line, what in report.problems:
                print(f'{shown}:{line}: {what}')
            wrong += len(report.problems)
            current = report.text
        if fix and current != text:
            path.write_text(current)
    if wrong:
        raise Stop(1, f'{wrong} pin(s) do not match')
    print(f'pins ok ({checked} checked)')
    return 0


def list_adapters() -> int:
    adapters = load_adapters()
    width = max((len(a.name) for a in adapters), default=0)
    for adapter in adapters:
        fields = [adapter.name.ljust(width),
                  'locks: ' + (' '.join(adapter.locks) or '- (manifest-only)'),
                  'manifests: ' + (' '.join(adapter.manifests) or '-'),
                  'pins: ' + (' '.join(adapter.pins) or '-')]
        if adapter.same_pin == 'max':
            fields.append('same pin on both sides: take the higher')
        print('  '.join(fields))
        for note in getattr(adapter.module, 'NOTES', []):
            print(f'    note: {note}')
    return 0


# --- command line ----------------------------------------------------------------------------------------------------

def main(argv: list[str], usage: str) -> int:
    if any(arg in ('-h', '--help') for arg in argv):
        print(usage.strip())
        return 0
    parser = argparse.ArgumentParser(prog='orch-relock', add_help=False, usage='orch-relock --help')
    parser.add_argument('lockfile', nargs='?')
    parser.add_argument('--take')
    parser.add_argument('--reapply', nargs=2)
    parser.add_argument('--run')
    parser.add_argument('--pins', nargs='+')
    parser.add_argument('--fix', action='store_true')
    parser.add_argument('--list', action='store_true')
    args = parser.parse_args(argv)
    try:
        if args.list and not (args.lockfile or args.pins):
            return list_adapters()
        if args.pins and not args.lockfile and not (args.take or args.reapply or args.run):
            return check_pins(args.pins, args.fix)
        if args.lockfile and args.take and args.reapply and not (args.pins or args.fix or args.list):
            return relock(args.lockfile, args.take, args.reapply[0], args.reapply[1], args.run)
        raise Stop(2, 'give <lockfile> --take <ref> --reapply <from> <to>, --pins <file>... or --list (--help for usage)')
    except Stop as stop:
        print(f'orch-relock: {stop.message}', file=sys.stderr)
        return stop.code
