"""Go modules: go.sum is the lock, go.mod the manifest and the place the versions live (VERSIONS_FROM).

go.sum holds hashes and no versions of its own that mean anything here, so versions come from the "require" directives of
go.mod, as single lines and in blocks (go 1.17 and later write the indirect ones in a second block). A requirement with
"// indirect" is not direct; the others are. replace, exclude, retract, tool and the other directives are not entries. go.mod
is rewritten by go mod tidy, so it is not guarded against changes, but it must be resolved before the run. Edges are
"marker": the lock does not say who needs what, only which requirements are indirect, so a direct dependency of the target
must not move, and indirect ones may. Go selects the highest of the versions asked for (minimal version selection), so
when both sides pin one module to different versions in go.mod, merger takes the higher one (SAME_PIN).

Commands, checked against the Go modules reference (go.dev/ref/mod, golang/website _content/ref/mod.md, 2026-12-06):
  reconcile  go mod tidy
             "go mod tidy ensures that the go.mod file matches the source code in the module. It adds any missing module
             requirements necessary to build the current module's packages and dependencies, and it removes requirements on
             modules that don't provide any relevant packages. It also adds any missing entries to go.sum and removes
             unnecessary entries." It may also add or remove "// indirect" comments. Run on the target's go.sum and the merged
             go.mod, which holds both sides' requirements, it fills in the hashes of our side's modules and drops those that
             nothing needs. It never lowers a requirement, so there is nothing to re-apply per module: the list of our
             modules is only used for the checks.
  verify     go mod tidy
"""
import re

import _core

NAME = 'go'
LOCKS = ['go.sum']
MANIFESTS = ['go.mod']
PINS = []
VERSIONS_FROM = 'go.mod'
COMPARE = 'semver'
EDGES = 'marker'
SAME_PIN = 'max'

_BLOCK_OPEN = re.compile(r'(\w+)\s*\(\s*(?://.*)?$')
_REQUIRE_LINE = re.compile(r'require\s+(?=\S)(.*)$')


def _add_requirement(entries, body):
    code, _, comment = body.partition('//')
    fields = code.split()
    if len(fields) != 2:
        return
    path, version = (field.strip('"`') for field in fields)
    _core.add_entry(entries, path, version, direct=not re.match(r'\s*indirect\b', comment))


def parse(text):
    if not re.search(r'^module\b', text, re.M):
        raise ValueError('no module directive')
    entries = {}
    block = None
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith('//'):
            continue
        if block is None:
            opened = _BLOCK_OPEN.match(line)
            if opened:
                block = opened.group(1)
                continue
            single = _REQUIRE_LINE.match(line)
            if single:
                _add_requirement(entries, single.group(1))
        elif line.startswith(')'):
            block = None
        elif block == 'require':
            _add_requirement(entries, line)
    return entries


def reconcile(pkgs, to_versions):
    return [['go', 'mod', 'tidy']]


def verify():
    return [['go', 'mod', 'tidy']]
