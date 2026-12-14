"""orch-relock: re-applies one side's dependency changes on top of the other side's lock file, with the ecosystem's own
package manager, then checks the result.

  orch-relock <lockfile> --take <target-ref> --reapply <from-ref> <to-ref> [--run '<prefix>']
  orch-relock --pins <file>... [--fix]
  orch-relock --list

Relock, in the lock file's own folder:
  - the lock becomes <target-ref>'s lock (never deleted, never regenerated from scratch);
  - every package whose versions differ between <from-ref> and <to-ref> is re-applied with the manager (composer update
    <pkgs> -W, npm install + npm update <pkgs>, ...; with nothing to re-apply, only a verify command runs);
  - checks: no manifest changed, no downgrade, no unrelated bump, no dropped package or removal;
  - on success the lock is staged and one line printed: relocked <file> (<ecosystem>): N re-applied, M dependencies moved.
  Every manifest of the lock must be resolved first (no conflict markers; JSON and TOML must parse).
  --run '<prefix>' runs every manager command through a prefix, e.g. --run 'docker exec -u sail -w /app container'.

  In a merge:          orch-relock composer.lock --take MERGE_HEAD --reapply "$(git merge-base HEAD MERGE_HEAD)" HEAD
  Landing commit C:    git cherry-pick --no-commit C; orch-relock composer.lock --take HEAD --reapply C^ C

--pins checks the pins in workflow, Docker and similar files (a SHA pin against its tag comment, a digest against its
tag); --fix rewrites the wrong ones. Prints "pins ok" or one "<file>:<line>: ..." line per wrong pin.

--list prints, per adapter in relock.d/, its lock, manifest and pin patterns: which file is a lock, a manifest or a pin.

Exit 0: done. 1: a check failed, the reconcile failed, a manifest is unresolved or a pin is wrong; the line says which.
2: it could not start: usage, a bad ref, no adapter for the file, a manifest-only file, the lock missing at a ref, a
command not found ("pass --run"), or no python3 of 3.11 or newer (with an older python3 it asks uv for one, when uv is
on PATH). Nothing is written on exit 2.

Adapters and how to add one: relock.d/_core.py.
"""
import os
import shutil
import subprocess
import sys

if sys.version_info < (3, 11):
    # uv, when on PATH, picks a python3 of 3.11 or newer (it may download one) and this script runs again on that one.
    uv = shutil.which('uv')
    if uv:
        probe = subprocess.run([uv, 'run', '--no-project', '--python', '>=3.11', 'python', '-I', '-c',
                                'import sys; print(sys.executable if sys.version_info >= (3, 11) else "")'],
                               capture_output=True, text=True)
        python = probe.stdout.strip()
        if probe.returncode == 0 and python:
            os.execv(python, [python, '-I', __file__] + sys.argv[1:])
    sys.stderr.write('orch-relock: needs python3 3.11 or newer (found %d.%d.%d at %s)\n'
                     % (sys.version_info[0], sys.version_info[1], sys.version_info[2], sys.executable))
    sys.exit(2)
if 'ORCH_RELOCK_CWD' in os.environ:
    os.chdir(os.environ.pop('ORCH_RELOCK_CWD'))  # the folder the launcher was started in, see ../orch-relock
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))

import _core  # noqa: E402

sys.exit(_core.main(sys.argv[1:], __doc__))
