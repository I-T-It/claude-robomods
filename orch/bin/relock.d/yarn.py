"""yarn classic (yarn 1.x): yarn.lock without a __metadata: block, with package.json as the manifest. yarn berry's lock
has the same name and is read by yarn_berry.py: sniff() tells them apart.

Versions come from the entries. A key line lists the descriptors ("name@range") that resolve to one package, comma
separated and quoted when they hold special characters; its `version "x"` line says which version that is. A name with
several versions has several entries, so a set. An npm: alias ("foo@npm:bar@^1.0.0", also as a dependency "foo
npm:bar@^1.0.0") is read as the package it points at, bar. Edges are full: the `dependencies` and `optionalDependencies`
of each entry (a v1 lock records no peer dependencies). The lock does not say which packages package.json asks for:
direct is None, so a package our side removed that the merged package.json still wants looks like a leftover. The
workspace members of a monorepo are not in the lock, only what they depend on; their package.json files are manifests
for merger (orch-relock --list) but only the one beside the lock is guarded.

The format is written from yarn's own stringifier (a quoted key or value when it starts with a non-letter or holds `:`,
whitespace, `,`, `"`, `[`, `]`); no yarn was available to generate a real lock for the fixtures.

Commands, checked against the yarn classic docs (github.com/yarnpkg/website, lang/en/docs/cli, 2026-12-06):
  reconcile  yarn install
             cli/install.md: "If yarn.lock is absent, or is not enough to satisfy all the dependencies listed in
             package.json (for example, if you manually add a dependency to package.json), Yarn looks for the newest
             versions available that satisfy the constraints in package.json. The results are written to yarn.lock",
             and where the lock is enough it stays unchanged. That brings the target's lock in line with the merged
             package.json, and drops what nothing needs. yarn 1 has no lock-only mode: the install also fills
             node_modules, which the tests that follow need anyway.
             yarn upgrade <pkgs>
             cli/upgrade.md: "updates dependencies to their latest version based on the version range specified in the
             package.json file ... When package names are specified, only those packages will be upgraded." A bare
             name keeps package.json's range: only `name@version` rewrites the reference, and --latest (which ignores
             the ranges) is not used; the manifest guard stops it if package.json changes anyway. It re-applies our
             side's in-range and lock-only bumps, which the install keeps at the target's version. Packages our side
             removed are left out: the install already pruned them.
  verify     yarn install
"""
import json
import re

import _core

NAME = 'yarn classic'
LOCKS = ['yarn.lock']
MANIFESTS = ['package.json']
PINS = []
COMPARE = 'semver'
EDGES = 'full'

_EDGE_SECTIONS = ('dependencies:', 'optionalDependencies:')
_TOKEN = re.compile(r'"(?:[^"\\]|\\.)*"|[^\s,"]+')


def sniff(text):
    return not re.search(r'^__metadata:', text, re.M)


def _unquote(token):
    return json.loads(token) if token.startswith('"') else token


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


def parse(text):
    entries = {}
    name = version = None
    deps = set()
    section = None

    def finish():
        if name is not None:
            if version is None:
                raise ValueError(f'the entry of {name} has no version')
            _core.add_entry(entries, name, version, deps=deps)

    for line in text.splitlines():
        body = line.strip()
        if not body or body.startswith('#'):
            continue
        indent = len(line) - len(line.lstrip(' '))
        if indent == 0:
            finish()
            name = _descriptor_name(_unquote(_TOKEN.match(body.removesuffix(':')).group()))
            version, deps, section = None, set(), None
        elif indent == 2:
            section = body if body in _EDGE_SECTIONS else None
            if body.startswith('version '):
                version = _unquote(body[len('version '):].strip())
        elif indent == 4 and section:
            tokens = _TOKEN.findall(body)
            if len(tokens) >= 2:
                deps.add(_alias_target(_unquote(tokens[0]), _unquote(tokens[1])))
    finish()
    return entries


def reconcile(pkgs, to_versions):
    present = [name for name in pkgs if to_versions[name]]
    return [['yarn', 'install']] + ([['yarn', 'upgrade', *present]] if present else [])


def verify():
    return [['yarn', 'install']]
