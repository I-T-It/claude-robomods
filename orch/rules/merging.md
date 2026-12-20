# Merging

Part of the orch rules (`orch.md`).

## Code review accepted

Two prompts of the Accept button, for PR #N at the head `<sha12>`:
- `code review accepted at <sha12>; merge it in merge order (only if its head is still <sha12>).`
- `code review accepted at <sha12>; post a comment marking it checked, then merge it in merge order (only if its head is still <sha12>).` The same, started as `<mod>/bin/orch-merge <n> <sha12> --comment`. It posts the comment itself, with no AI attribution and no "Generated with" line.

Read the PR's head.
- **Unchanged**, or moved with an unchanged PR patch ("A moved head"): never merge it by hand, since CI may still be running.
  - A PR below it in the stack is still open, or the merge order puts another PR first: merge nothing yet, and say which PR #N waits on.
  - In a GitHub stack, once every open PR below it is accepted too (each at its head): merge them in one go from the highest accepted PR, `<mod>/bin/orch-merge <top> <its sha12> --stack`.
  - Otherwise start `<mod>/bin/orch-merge <n> <sha12>` with `run_in_background: true`, say in one line that #N merges once its checks are green, and keep one `state.md` line for it (task id, PR).
- **Moved to other code:** merge nothing, put `Review the new commits of #N` in `## To do` and ask for a review of them (with the walkthrough mod: `Walk through the new commits of #N`). The panel already shows Accept again.

## A moved head

A head that moved needs no new accept when the PR's own code did not change: its patch against its base is the same at the accepted head and at the new head (`git diff $(git merge-base <base> <sha>) <sha> | git patch-id --stable`; `<mod>/bin/orch-patch-id origin/<base> <sha>` prints it, after `git fetch origin <base> <branch>`). The typical case is a clean merge of the base into the PR. `orch-merge` and the panel compare the patches themselves, so such a head is not a finding and puts nothing in `## To do`. A merge whose conflict resolution changed the PR's own diff has another patch-id. In a GitHub stack `orch-merge` counts the accepted head's diff from the head of the PR below it, so after that PR merges and GitHub rebases this one onto `main`, the rebased head with the same change is still covered. The panel compares against the base it has now, and may offer Accept again.

When the patch-id differs and the new commits are only a merge of the base, read the diff of diffs: `diff <(git diff $(git merge-base origin/<base> <old>) <old>) <(git diff $(git merge-base origin/<base> <new>) <new>)`.
- It only reflects the conflict resolution and shows no new or changed behaviour (for instance a test file the PR added is now also on the base, so the patch shrank to added lines with the same test bodies): keep the earlier acceptance. Start `<mod>/bin/orch-merge <n> <new sha12>` yourself, subject to the stack and merge order as always, and say so in one line (`#N: the base merge only changed conflict lines; merging on the earlier accept`). The panel still offers Accept there; a press of it is the same accept at the new head.
- Anything new or changed, or any doubt, goes back to the user: `Review the new commits of #N` in `## To do`.

## `orch-merge`

It waits for the PR's checks, checks that the head is covered by the review, runs the commit gate, posts the comment when asked, squash merges pinned to that head, and runs the sweep. It never deletes the branch. With `--stack`, a PR stacked on open PRs of its GitHub stack merges with them. The exit notification is the signal; read its output for the detail:

| Exit | Meaning | Do |
|---|---|---|
| 0 | Merged (or already merged), and swept | "After each merge", below; drop its `state.md` line |
| 1 | Refused: a check failed (named), the gate has hits, the PR is a draft, closed or stacked on an open PR (without `--stack`, or one outside its GitHub stack), or gh would not merge | A failed check or a gate hit is a finding: `SendMessage` it to the PR's agent. The rest: tell the user in one line, and write `## Accept again` once the cause is gone |
| 2 | It could not judge: no network, gh failed, or the checks never finished within 3 hours | Say so in one line; start it again when the cause is gone |
| 3 | The head moved to code the review does not cover; nothing was posted or merged. With `--stack`: or a PR below it moved or closed before the merge | "A moved head"; for a PR below, the same for that PR |

`--required` waits for the required checks only; use it when the repo has a slow check that must not hold up merges (the repo's `orch-project.md` says so). A repo with no required checks has none to wait for, so it merges after the 3-minute grace period. Starting it again for the same PR and head is safe. `TaskStop` it when the user takes the PR back (a new push, a reopened review).

## After each merge

- A PR whose base branch was just merged: `gh pr edit <n> --base main`, then an `orch:merger` merges `main` into it. In a GitHub stack GitHub retargets the next PR and rebases it onto `main` itself; it needs the merger only when that did not happen or it conflicts.
- A PR that now conflicts: an `orch:merger` merges `main` into it. If it stops on a conflict that isn't mechanical, the PR's own agent takes over.
- An `orch:tester` runs the full suite on `main` (or on the next PR merged with `main`): only a run on the combination shows a collision between PRs that each passed alone. A collision gets a small fix PR of its own.
- Rewrite `## To do`: the merged PR leaves it, and a PR that was waiting on it may now be ready for code review.
- Run the sweep: it removes the merged PR's worktree and local branch, and `state.md` loses their lines.

## GitHub stacks

GitHub's official extension `github/gh-stack` (`gh stack`) is installed. Wherever a PR is opened on another PR's branch, link it, so GitHub shows and merges the stack as one:
- **Link** once the stack's second PR exists: `gh stack link <bottomPR> <PR> ... <topPR>` (PR numbers, bottom to top).
- **Grow** it as each next PR opens: `gh stack link <stack#> <newPR>` (the stack number is the one the first link printed; keep it in `state.md`).
- **A PR whose base already has a child PR in a stack** goes on top of the stack, not beside that child: an `orch:merger` first merges the stack's top branch into it, its base becomes that branch, and `gh stack link <stack#> <PR>` adds it.
- **Merge:** `gh pr merge` refuses a PR in a stack ("part of a stack"). Accepted stacked PRs merge with `gh stack merge <top-pr> --yes --squash`: atomic, every PR below the top included. `orch-merge` does this itself.
