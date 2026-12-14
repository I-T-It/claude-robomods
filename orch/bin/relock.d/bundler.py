"""Bundler (Ruby): Gemfile.lock, with Gemfile and *.gemspec as its manifests.

Versions come from the "specs:" of the GEM, GIT, PATH and PLUGIN SOURCE sections. A spec line is "    name (version)" or,
for a platform-specific gem, "    name (version-platform)": Bundler's lockfile grammar (NAME_VERSION in
github.com/ruby/rubygems, lib/bundler/lockfile_parser.rb, 2026-12-06) takes the version up to the first hyphen, so the
platform is dropped and the variants of one gem are one version. The lines under a spec, six spaces in, are its
dependencies: edges are full. The names in DEPENDENCIES are direct ("rails!" and "rails (~> 7.1)!" are rails). A git
gem carries its revision: "1.0.0#<revision>". A moved revision is then a change, and, like composer's branch versions,
never a downgrade (it can't be ordered). Other sections (PLATFORMS, CHECKSUMS, RUBY VERSION, BUNDLED WITH) are skipped.

Commands, checked against the Bundler man pages (github.com/ruby/rubygems, lib/bundler/man/bundle-lock.1, 2026-12-06):
  reconcile  bundle lock
             "Creates / Updates a lockfile without installing": it resolves the merged Gemfile against the locked
             versions, so the target's lock gets our Gemfile's new gems and loses the removed ones, and every other gem
             keeps the version of the lock it starts from.
             bundle lock --update <gems>
             "--update[=<list>]: ... Taking a list of gems or updating all gems if no list is given", and "Bundler will
             update <the gem> and any of its dependencies, but leave the rest of the gems ... locked". It re-applies our
             side's in-range and lock-only bumps, which bundle lock alone keeps at the target's version. A gem that is
             not in the lockfile makes it fail (the changelog of 1.15.1: "will fail gracefully when the gem is not in
             the lockfile"), so the gems our side removed are left out: bundle lock already dropped them.
  verify     bundle lock
"""
import re

import _core

NAME = 'bundler'
LOCKS = ['Gemfile.lock']
MANIFESTS = ['Gemfile', '*.gemspec']
PINS = []
COMPARE = 'gem'
EDGES = 'full'

_SOURCES = ('GEM', 'GIT', 'PATH', 'PLUGIN SOURCE')
_SPEC = re.compile(r'^ {4}(\S+) \(([^-)]*)(?:-[^)]*)?\)')
_EDGE = re.compile(r'^ {6}(\S+)')
_DEPENDENCY = re.compile(r'^ {2}([^\s!]+)')


def parse(text):
    section, revision, in_specs, current = None, None, False, None
    copies, direct, known = [], set(), False
    for line in text.splitlines():
        if not line.strip():
            continue
        if not line.startswith(' '):
            section, revision, in_specs, current = line.strip(), None, False, None
            known = known or section in ('DEPENDENCIES', 'PLATFORMS')
        elif section in _SOURCES:
            if line == '  specs:':
                in_specs = True
            elif line.startswith('  revision: '):
                revision = line.split(': ', 1)[1].strip()
            elif in_specs and (spec := _SPEC.match(line)):
                version = f'{spec[2]}#{revision}' if section == 'GIT' and revision else spec[2]
                current = (spec[1], version, set())
                copies.append(current)
            elif in_specs and current and (edge := _EDGE.match(line)):
                current[2].add(edge[1])
        elif section == 'DEPENDENCIES' and (dependency := _DEPENDENCY.match(line)):
            direct.add(dependency[1])
    if not known:
        raise ValueError('no DEPENDENCIES or PLATFORMS section')
    entries = {}
    for name, version, deps in copies:
        _core.add_entry(entries, name, version, direct=name in direct, deps=deps)
    return entries


def reconcile(pkgs, to_versions):
    present = [name for name in pkgs if to_versions[name]]
    return [['bundle', 'lock']] + ([['bundle', 'lock', '--update', *present]] if present else [])


def verify():
    return [['bundle', 'lock']]
