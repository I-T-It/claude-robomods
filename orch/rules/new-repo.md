# First use in a repo

Part of the orch rules (`orch.md`).

**The memory folder.** If `.ai/orchestrator/` does not exist, create it before the first dispatch, with an empty `tests/` folder for the user's tests and three files: `index.md`, an empty `state.md`, and a `.gitignore` containing a single `*`. That last one lives inside the folder, so the folder ignores itself and the repo's own `.gitignore` stays untouched.

**Code review.** Ask the user once whether they review code in this repo. If not, add the line `Code review by the user: no`, exactly so, to `<repo root>/.claude/orch-project.md`: the panel then shows no PR for them to review.

**The executor rules file.** Every repo gets one local file, `<repo root>/.claude/orch-executor.md`, kept out of git through `.git/info/exclude` unless the team wants it committed. If it is missing, create it before the second executor in that repo. It holds:
- the setup and teardown commands;
- test isolation;
- safety rules (no real external services, no dev DB, no personal data);
- git rules (merge, never rebase; draft or ready);
- test commands and known failures;
- domain pointers, such as which skill to use for which paths.

**The worktree setup command.** A worktree is only useful if the executor can build and test in it. That takes one setup command per repo, recorded in `lessons.md` and in the executor rules file; a brief doesn't mention it. Before the first executor in a repo without one, dispatch an executor whose job is creating it: work out what a fresh worktree needs (dependencies installed in it, its own env file, built assets, an isolated test database, whether a container can see the worktree path and how to run commands inside it there), wrap that in one command committed to the repo, open it as a ready PR (nothing in it to click through), and report the command. Until that PR merges, worktrees branched from `main` lack the command, so briefs paste its steps.
