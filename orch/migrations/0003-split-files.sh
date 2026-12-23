#!/usr/bin/env bash
# The part of 0003-split-files a script can do: moves the "Up next" and "Saved for later" parts of state.md, as they are, to
# next.md. Run by `orch-memory begin`, after the copy, with the project's .ai/orchestrator/ as $1. A second run does no harm.
set -euo pipefail
cd / && exec python3 -I - "$1" <<'PY'
import os
import re
import sys

folder = sys.argv[1]
state, following = os.path.join(folder, 'state.md'), os.path.join(folder, 'next.md')
HEADING = re.compile(r'^ {0,3}(#{1,6})\s+(.*)')
FENCE = re.compile(r'\s*(?:```|~~~)')
MOVES = re.compile(r'(?:up[\s-]+next|saved\s+for\s+later)\b', re.I)
# The other parts of a state.md. They end a part that is moved, also with a deeper heading; any other deeper heading goes along.
OTHERS = re.compile(
    r'\b(?:testing\s+now|to[\s-]?do|questions?|in\s+flight|open\s+(?:prs?|pull\s+requests?)|holds?|accept\s+again|only\s+you|test\s+checkout)\b'
    r'|^(?:done|notes?|running)\b', re.I)


def read(path):
    with open(path, encoding='utf-8', errors='surrogateescape', newline='') as file:
        return file.read()


def write(path, text):
    path = os.path.realpath(path)

    with open(f'{path}.orch-new', 'w', encoding='utf-8', errors='surrogateescape', newline='') as file:
        file.write(text)
        file.flush()
        os.fsync(file.fileno())

    os.replace(f'{path}.orch-new', path)


for path in (state, following):
    if not (os.path.realpath(path) + os.sep).startswith(os.path.realpath(folder) + os.sep):
        sys.exit(f'{path} is a link to another place: move its text by hand')

if not os.path.isfile(state):
    sys.exit(0)

lines = re.findall(r'[^\n]*\n|[^\n]+', read(state))
stays, moves, level, is_code = [], [], None, False
# A code block that is never closed is none, or all that follows would go along.
is_fenced = sum(bool(FENCE.match(line)) for line in lines) % 2 == 0

for line in lines:
    fence = is_fenced and FENCE.match(line)
    heading = None if is_code or fence else HEADING.match(line)
    is_code = is_code != bool(fence)

    if heading:
        depth, title = len(heading.group(1)), heading.group(2)

        if MOVES.match(title):
            level = depth
            moves.append('')
        elif level is not None and (depth <= level or OTHERS.search(title)):
            level = None

    if level is None:
        stays.append(line)
    else:
        moves[-1] += line

was = read(following) if os.path.isfile(following) else None
# A run that broke off had written next.md already.
parts = [part.strip() for part in moves if part.strip() not in (was or '')]

if parts:
    before = '# Next' if was is None else was.rstrip()
    write(following, '\n\n'.join(([before] if before else []) + parts) + '\n')

if moves:
    write(state, ''.join(stays))
    print(f'moved {len(moves)} part(s) of state.md to next.md')
PY
