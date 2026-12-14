"""Docker image references: Dockerfiles, compose files, Kubernetes manifests and the images of CI files. Manifest-only
(no lock), with a pin check.

Files: Dockerfile*, *compose*.y*ml, k8s/ and kubernetes/ manifests, .gitlab-ci.yml and .gitlab/*.yml, and the GitHub
workflows (container: and services: images). relock mode exits 2 "manifest-only: resolve by hand"; --pins checks every
reference that pins a digest to a tag:

  <image>:<tag>@sha256:<64 hex>

It is found wherever it stands in the file, so FROM and ARG lines, `image:` and `name:` values (GitLab's image: name:
and services: entries too), list items, container: and docker:// refs are all the same to it: the reference is the word
that holds `@sha256:`, and the image may have a registry with a port (registry.local:5000/team/img:1.0). Not checked:
a reference without a tag (nothing to compare the digest with), one with a variable ($VERSION, ${TAG}), a tag with no
digest, and commented-out lines.

The check is one `docker buildx imagetools inspect --format '{{json .Manifest}}' <image>:<tag>` per distinct image and
tag. https://github.com/docker/buildx/blob/master/docs/reference/buildx_imagetools_inspect.md (2026-12-06) documents
--format with {{.Manifest}} ("provides the manifest or manifest list") and {{json .Manifest}}; the JSON has the "digest"
of the tag and, for a multi-platform image, the "digest" of each manifest under "manifests". The pin passes when it is
any of those, so a pin of one platform's manifest is not rewritten to the index's digest. --fix rewrites a wrong
digest to the tag's own and leaves everything else on the line: quotes, comments, the tag.

A tag that does not exist ("not found", "manifest unknown") is a wrong pin, exit 1. Any other docker failure (no
network, no login, no buildx) is exit 2 "cannot check ...".
"""
import json
import re

import _core

NAME = 'docker'
LOCKS = []
MANIFESTS = ['Dockerfile*', '*compose*.y*ml', 'k8s/*.y*ml', 'kubernetes/*.y*ml', '.gitlab-ci.y*ml', '.gitlab/*.y*ml',
             '.github/workflows/*.y*ml']
PINS = list(MANIFESTS)

_PINNED = re.compile(r'''(?P<image>[^\s'"=,\[\]{}()@]+)@(?P<digest>sha256:[0-9a-f]{64})''')
_MISSING = re.compile(r'not found|manifest unknown', re.I)

_inspected: dict[str, list[str] | None] = {}


def _digests_of(image):
    """The digests an image:tag has (first: the tag's own), None when it does not exist; exit 2 when docker can't tell."""
    if image not in _inspected:
        done = _core.run(['docker', 'buildx', 'imagetools', 'inspect', '--format', '{{json .Manifest}}', image])
        if done.returncode == 0:
            try:
                manifest = json.loads(done.stdout)
                _inspected[image] = [manifest['digest']] + [entry['digest'] for entry in manifest.get('manifests', [])]
            except (ValueError, KeyError, TypeError):
                raise _core.Stop(2, f'cannot check {image}: docker printed no manifest digest') from None
        elif _MISSING.search(done.stderr):
            _inspected[image] = None
        else:
            lines = [line.strip() for line in (done.stderr + done.stdout).splitlines() if line.strip()]
            raise _core.Stop(2, f'cannot check {image}: ' + (lines[0] if lines else f'docker exit {done.returncode}'))
    return _inspected[image]


def _tagged(reference):
    """The reference as image:tag with a docker:// prefix dropped, or None: no tag, or a variable in it."""
    reference = reference.removeprefix('docker://')
    name, _, tag = reference.rpartition(':')
    if not name or not tag or '/' in tag or '$' in reference:
        return None
    return reference


def pins(path, text, fix):
    report = _core.PinReport(text)
    lines = text.splitlines(keepends=True)
    for number, line in enumerate(lines, 1):
        if line.lstrip().startswith('#'):
            continue
        rewritten, done = [], 0
        for found in _PINNED.finditer(line):
            image = _tagged(found['image'])
            if image is None:
                continue
            report.checked += 1
            known = _digests_of(image)
            pinned = found['digest']
            if known is None:
                report.problems.append((number, f'{image}: not found'))
            elif pinned not in known:
                if fix:
                    rewritten.append(line[done:found.start('digest')] + known[0])
                    done = found.end('digest')
                    report.fixed.append((number, f'{image}: {pinned} -> {known[0]}'))
                else:
                    report.problems.append((number, f'{image}: the tag is {known[0]}, not the pinned {pinned}'))
        if rewritten:
            lines[number - 1] = ''.join(rewritten) + line[done:]
    report.text = ''.join(lines)
    return report
