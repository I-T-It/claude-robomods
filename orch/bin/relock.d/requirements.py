"""Plain requirements files: manifest-only. relock mode exits 2 "manifest-only: resolve by hand".

A requirements*.txt (or requirements/*.txt) is hand-written: its pins are the manifest, so a merge keeps both sides'
lines and stops when one package is pinned differently on the two sides, as for every manifest. A file with a pip-compile
header is a lock and belongs to the pip-tools adapter. The output of `uv pip compile` has its own header and is a plain
file here: there is no uv command that re-applies one side's pins on it.
"""
NAME = 'requirements'
LOCKS = []
MANIFESTS = ['*requirements*.txt', 'requirements/*.txt']
PINS = []
