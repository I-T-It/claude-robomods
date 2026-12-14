"""maven: pom.xml, manifest-only.

Maven has no lock file, so there is nothing to relock: orch-relock <lock> on a pom.xml exits 2 "manifest-only: resolve by
hand" (the core says so for any adapter without LOCKS). The adapter exists for --list, which tells merger and the owner
that pom.xml is a manifest: both sides' dependency versions are kept by hand, and a dependency whose version differs on
the two sides stops the merge. Versions order as Maven does (COMPARE maven). It has no pins.
"""

NAME = 'maven'
LOCKS = []
MANIFESTS = ['pom.xml']
PINS = []
COMPARE = 'maven'
