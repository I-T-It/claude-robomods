"""GitHub Actions: workflows and composite actions. Manifest-only (no lock), with a pin check.

Files: .github/workflows/*.yml|yaml and .github/actions/**/action.yml|yaml. relock mode exits 2 "manifest-only: resolve
by hand"; --pins checks every SHA pin that names its tag in a comment:

  uses: owner/repo[/path]@<40 hex> # <tag>

The tag is the first word of the comment, and counts only when it looks like a version (v4, v4.1.1, 4.1.1): `# keep
pinned` is a note, not a tag. The /path of a composite action or a reusable workflow (owner/repo/.github/workflows/x.yml)
is not part of the repository. Not checked: `@v4` and other non-SHA refs, a SHA with no tag comment, local actions
(./...), docker:// actions (the docker adapter reads those digests), and commented-out lines.

The check is one `gh api repos/<owner>/<repo>/commits/<tag> --jq .sha` per distinct repo and tag. The pin must equal the
printed SHA, compared in lower case. Per https://docs.github.com/en/rest/commits/commits#get-a-commit (2026-12-06) the
{ref} of GET /repos/{owner}/{repo}/commits/{ref} "can be a commit SHA, branch name (heads/BRANCH_NAME), or tag name
(tags/TAG_NAME)"; a bare tag name works, and for an annotated tag it returns the commit's SHA, not the tag object's
(softprops/action-gh-release v1 checked live). A moving tag (v4) therefore fails once it moves: that is what --fix is for.
--fix rewrites the SHA on the line and leaves everything else, the comment included.

A tag that does not exist (HTTP 404 or 422) is a wrong pin, exit 1. Any other gh failure (no network, no token) is exit 2
"cannot check ...": the pin is neither right nor wrong.
"""
import re

import _core

NAME = 'actions'
LOCKS = []
MANIFESTS = ['.github/workflows/*.y*ml', '.github/actions/**/action.y*ml']
PINS = list(MANIFESTS)

_USES = re.compile(r'''^\s*(?:-\s+)?uses:\s*["']?(?P<repo>[\w.-]+/[\w.-]+)(?:/[^@\s"']*)?@(?P<sha>[0-9a-fA-F]{40})
                       ["']?\s*\#\s*(?P<tag>v?\d\S*)''', re.X)
_MISSING = re.compile(r'HTTP (?:404|422)\b')

_resolved: dict[tuple[str, str], str | None] = {}


def _commit_of(repo, tag):
    """The commit SHA the tag points at, None when the tag does not exist; stops with exit 2 when gh can't tell."""
    if (repo, tag) not in _resolved:
        done = _core.run(['gh', 'api', f'repos/{repo}/commits/{tag}', '--jq', '.sha'])
        if done.returncode == 0 and re.fullmatch(r'[0-9a-f]{40}', done.stdout.strip()):
            _resolved[(repo, tag)] = done.stdout.strip()
        elif _MISSING.search(done.stderr):
            _resolved[(repo, tag)] = None
        else:
            lines = [line.strip() for line in (done.stderr + done.stdout).splitlines() if line.strip()]
            raise _core.Stop(2, f'cannot check {repo} {tag}: ' + (lines[0] if lines else f'gh exit {done.returncode}'))
    return _resolved[(repo, tag)]


def pins(path, text, fix):
    report = _core.PinReport(text)
    lines = text.splitlines(keepends=True)
    for number, line in enumerate(lines, 1):
        found = _USES.match(line)
        if not found:
            continue
        repo, pinned, tag = found['repo'], found['sha'], found['tag']
        report.checked += 1
        actual = _commit_of(repo, tag)
        if actual is None:
            report.problems.append((number, f'{repo}: tag {tag} not found'))
        elif actual != pinned.lower():
            if fix:
                lines[number - 1] = line[:found.start('sha')] + actual + line[found.end('sha'):]
                report.fixed.append((number, f'{repo} {tag}: {pinned} -> {actual}'))
            else:
                report.problems.append((number, f'{repo}: {tag} is {actual}, not the pinned {pinned}'))
    report.text = ''.join(lines)
    return report
