"""GitLab CI: .gitlab-ci.yml and the files under .gitlab/. Manifest-only, with no pins of its own.

The includes (include: project, remote, template, and CI/CD components such as gitlab.com/acme/components/build@1.2.3)
are versions in the manifest: merger resolves them by hand, and the same component with two versions on the two sides
stops the merge. relock mode exits 2 "manifest-only: resolve by hand". A component's ref can be a SHA, but --pins does
not resolve those (out of scope in the plan: GitLab `ref:` SHA pins). The images and services of these files are the
docker adapter's: it checks their digests (docker.py lists the same files).
"""

NAME = 'gitlab'
LOCKS = []
MANIFESTS = ['.gitlab-ci.y*ml', '.gitlab/*.y*ml']
PINS = []
