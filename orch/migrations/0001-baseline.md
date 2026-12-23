# 0001: from any older form to the baseline

## What changed, and why

Older versions of orch, and people who kept notes by hand, left all kinds of files in `.ai/orchestrator/`. The later migrations and the panel need one known form, the baseline below. This one brings any folder to it, whatever its age. It works from what is there: there is no version to look up.

The baseline:

| File | Holds |
|---|---|
| `.gitignore` | A single `*`: the folder keeps itself out of git |
| `index.md` | One line per file, so a reader knows where to look |
| `state.md` | What is active right now, and only that, under the headings below |
| `log.md` | One dated line per thing that happened, added at the end and never rewritten |
| `decisions.md` | What the user decided and prefers, with the date |
| `lessons.md` | What was learned about working in this repo: the setup command of a worktree, what went wrong and why |
| `plans/<slug>.md` | A plan. Beside it `<slug>-input.*` with the data for it, `<slug>.accepted`, and `versions/` |
| `questions/<id>.md` | One open question per file, answered ones in `questions/answered/` |
| `archive/` | What is no longer needed |

The headings of `state.md`, each a list with one item per line and the details on nested lines: `## Testing now`, `## To do` (what the user can do right now), `## In flight` (jobs that run or were left halfway), `## Open PRs` (per PR its branch, worktree and agent), `## Hold`, `## Accept again`, `## Up next` (what can't start yet, and what it waits for), `## Saved for later` (what the user parked), `## Only you` (steps only the user can take, with no deadline), `## Notes for open work` (facts someone needs for work that is still to come), `## Done (<yyyy-mm-dd>)`. A line `Agents: <n>` or `Agents: edge` and a line about a usage cap stand above every heading.

The user's tests stay as lines under `## Testing now`, and `## Up next` and `## Saved for later` stay in `state.md`: the next migrations move those.

## How to recognise what is there

- **Already the baseline**: every file has a name from the table, or a line in `index.md`, and `state.md` has only the headings above. Then only do step 2 for the PRs, agents and worktrees in `state.md`, steps 6, 8 and 9, and the checks. Don't rewrite what is fine.
- **Older orch**: known names with older headings, such as `## Questions` in `state.md`, `## Todo`, `## Next (<what it waits for>)`, `## Running agents`, no `questions/` folder, an older `state.md` kept under another name.
- **Notes by hand**: any names, or a single file with everything in it.

## What to do

1. **Look at everything first.** List all files with their sizes and dates, without `archive/`. Read `index.md` and `state.md`, then the other text files, newest first. Read a file under 50 KB whole. Of a larger one read the headings and the newest part, and then what could still matter: a log or an old state is mostly history. Don't open databases, dumps and pictures; their name, size and who cites them tell enough.
2. **Hold what is called active against the repo**, before you take it over:
   - PRs: `gh pr list --state all --limit 1000 --json number,state,headRefName`. Merged or closed: finished. When `gh` can't answer, git can still show that one is merged: its head is in the default branch (`git merge-base --is-ancestor <head> <default branch>`), or a commit there names it (`git log --oneline <default branch> | grep -E '#<n>\b'`: `(#<n>)` at the end, or `Merge pull request #<n>`). Finding neither proves nothing.
   - Branches and worktrees: `git branch -a`, `git worktree list`, and for a worktree that is there whether it has work that was never pushed.
   - Tickets: their state, the way the repo's rules say to read them.
   - Agents: every agent of an earlier session is gone. What it left halfway becomes an item under `## In flight` with what is left, the branch, the worktree and `its agent is gone`. One that had finished is no item; its PR stands under `## Open PRs`.
   - The test checkout: what the root is on now (`git status`), against what `state.md` says.

   What you can't check stays in the file, marked `(not checked)`, and goes on the list for the user.
3. **Put each thing that still matters where it belongs:**

   | What it is | Where |
   |---|---|
   | Work that runs or was left halfway | `state.md`, `## In flight` |
   | Work that waits, and what it waits for | `state.md`, `## Up next` |
   | An idea or a parked wish | `state.md`, `## Saved for later` |
   | Something the user can do right now | `state.md`, `## To do`; without a deadline, `## Only you` |
   | A PR held back | `state.md`, `## Hold`, as `#<n>: <why>` |
   | A fact someone needs for a ticket or PR that is still to come | `state.md`, `## Notes for open work` |
   | A question that has no answer yet | a file in `questions/` (step 4) |
   | A choice the user made, or how they want it | `decisions.md`, with its date and their words |
   | How to set up, test or run something, and what went wrong before | `lessons.md` |
   | A plan, a spec, data for one | `plans/`, under a short name; the first line of a plan is `Slug: <its name>` |
   | A plan that was built, with the files of its name; what happened; facts about code that has changed since | nowhere: to the archive with it (step 7) |

   What stands in the right file already, such as `decisions.md` or `lessons.md`, stays there as it is, long or not: weeding it out is for `/orch tidy`. Two decisions that say something different: keep both, the newer one last. A rule about how orch itself works (when to dispatch, how to ask, where files go) is old: the mod has its own rules now. So it goes to the archive, also out of `decisions.md`, unless the user chose it and it differs from what `<mod>/rules/orch.md` says now. Then it goes to `decisions.md`, and in your summary.
4. **Turn questions into files**, `questions/q<number>-<topic>.md`. Keep the numbers the user knows. A question without one gets the next number after the highest. One that was answered gets no file; the answer goes to `decisions.md`.

   ```
   ---
   label: Keep the old glossary
   ---
   What is asked, in a sentence or two, with what the reader needs to know.

   - a) Keep both (recommended)
   - b) Replace the old one
   ```

   `label` is short and makes sense alone. Options only when the old text has them, and `(recommended)` only where it named a favourite. `pr: <number>` when it is about one, `blocking: true` when work waits for it.
5. **Give the older headings their name of now:** `## Todo` becomes `## To do`, `## Next (...)` becomes `## Up next` with what it waited for in each item, `## Running agents` goes into `## In flight` and `## Open PRs`. Out of `## To do` goes what is done. A `## Done` of another day than today goes to the archive.
6. **Fill in what is missing.**
   - `index.md`, with one line per file, also for each file of the project's own that stays.
   - `.claude/orch-executor.md`, only when there is none: `<mod>/rules/new-repo.md` says what it holds. Take it from what these files and the repo say, and mark what you could not find. Keep it out of git with a line in `.git/info/exclude`.
   - The setup command of a worktree: when no file names one, say so in your summary. Making it is a job of its own.
7. **Move the rest to `archive/older/`,** each file under its own path: what is only history, and the old files whose content you took over. A file that something still uses, such as data an open plan cites or a script the rules name, stays.
8. **The repo's own rules** (`.claude/orch-*.md`) are the project's. Change nothing in them. Name in your summary each line that points to a path, a command or a heading that is no longer there, or that says the opposite of `<mod>/rules/orch.md`, so the user can be asked. When nothing says whether they review code, name that too: without the line `Code review by the user: no` in `.claude/orch-project.md`, orch shows them each PR to review.
9. **Add one line to `log.md`** with today's date: that the files were moved over, and where the old ones are.

## Check

- `<mod>/bin/orch-memory missing <copy> <root>` prints each line and file that is nowhere any more. Go through all of it. Each line is one whose content now stands somewhere in other words, or one that is finished or outdated. The second kind you name in your summary, by group and not by line.
- `ls -A` shows only names from the table, and names that have a line in `index.md`.
- `grep '^#' state.md` shows only the headings above, each once.
- Every PR under `## Testing now`, `## Open PRs` and `## Hold` is open, or marked `(not checked)`.
- Every file in `questions/` starts with `---` and has a `label:`.

## Say in your summary

In at most 15 lines: how many open jobs, PRs, questions, plans and decisions came over; which files went to the archive; what you left out, by group; what you could not check, for the user to say; the user's choices that differ from how orch works now; the lines of the repo's rules that no longer fit; and whether a setup command is missing.
