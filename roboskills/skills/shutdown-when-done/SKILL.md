---
name: shutdown-when-done
description: Use when the user is stepping away and wants the machine powered off once the current work genuinely finishes — "shut down when you're done", "power off when finished", "turn the machine off after this", "I'm heading out, shut down when done" — or when they invoke /shutdown-when-done. Claude has no sudo, so this arranges a privileged watcher process to do the actual shutdown.
---

# Shutdown When Done

## Overview

Claude cannot run `sudo`. The workaround inverts control: the user runs a
privileged watcher that blocks until a sentinel file disappears, and Claude's
only privileged action is deleting that file. Deleting it is irreversible —
it powers the machine off and ends the session with it.

## Procedure

1. **Resolve the real home directory as the invoking user**, not as root:
   `echo ~` or `printf '%s\n' "$HOME"`. Do not put a literal `$HOME` inside
   the sudo command below — under `sudo` that can expand to root's home
   instead of the user's, pointing the watcher at a different file than the
   one Claude creates. Interpolate the resolved absolute path everywhere.

2. **Create the sentinel first**: `touch <home>/.shutdown`. It must exist
   before the watcher starts. The command's `[ -e "$f" ] || exit 1` guard
   refuses to run against a missing sentinel — without that guard, pasting
   the command with no sentinel present would power the machine off
   immediately instead of waiting for anything.

   Put the sentinel directly under the home directory, not inside a
   project. If the project tree is synced (Seafile, Dropbox, iCloud Drive,
   OneDrive, a git-tracked dir, etc.), a file that appears and vanishes
   there syncs to the cloud for no reason. Check for this same hazard on
   any host where the obvious location happens to be synced — the fix is
   always "pick an unsynced path," not "add it to a sync exclude list."

3. **Print one command** for the user to paste and leave running, with
   `<home>` substituted for the resolved path from step 1:

   ```sh
   sudo sh -c 'f=<home>/.shutdown; [ -e "$f" ] || { echo "no $f, refusing"; exit 1; }; while [ -e "$f" ]; do sleep 5; done; echo "shutting down"; systemctl poweroff'
   ```

   `systemctl poweroff` assumes systemd. On a non-systemd Linux box, use
   `shutdown -h now` instead; on a non-Linux host, use that OS's shutdown
   verb — check `command -v systemctl` first if unsure which applies.

4. **Do the outstanding work.** Nothing about this pattern changes normal
   task execution.

5. **Before deleting the sentinel, confirm all of this is true:**
   - every dispatched agent has reported back, none still running
   - every git worktree opened for this work has been removed
   - all orchestrator/session state that needs to survive is written to
     memory or disk
   - nothing is waiting on a decision only the user can make

   If any item is unmet, say so and wait. **Never delete the sentinel to
   tidy up, because a turn ended, or because things look quiet** — only on
   genuine completion of the work the user named when invoking this skill.

6. **Delete it and announce why, in the same message, as the last line of
   that turn**: `rm <home>/.shutdown` plus one line stating the sentinel is
   gone and the machine is powering off. That line must be the last thing
   in the transcript, since the shutdown follows within seconds.

## If the user comes back and says stop

Deleting the sentinel is what *causes* the shutdown — it is never the way
to cancel one. If the user wants to abort:

- the reliable path is them pressing Ctrl-C on the watcher terminal
- Claude's part is only to state plainly that the sentinel still exists and
  the watcher is presumably still armed — not to touch the sentinel

## Red flags — do not delete the sentinel

- "It's been quiet for a while, might as well."
- "The user probably meant now."
- "Close enough to done."
- A subagent hasn't reported back yet but "should be fine."

Any of these means: wait, and say what's still outstanding.
