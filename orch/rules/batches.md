# Batch PRs

Part of the orch rules (`orch.md`). For `Agents: edge`, and for any project whose `orch-project.md` asks for them.

A batch is one pushed PR that holds a set of open PRs, to test and merge as one. New work stacks on it. It replaces parallel stacks that wait for the user and drift into conflicts with each other. A test group (`test-groups.md`) stays the choice when the PRs have to merge one by one.

**When.** Make one when both hold:
- two or more stacks or loose PRs wait for the user's test, or new work would need the code of two of them;
- each PR in it is reviewed and has green required checks, and a PR with UI has its clicker pass.

One batch waits for the user at a time as the base. Work that is ready after it goes into the next batch, stacked on the first, so a test the user has started does not grow. A PR that is not ready stays out; it moves onto the batch later.

**Building it.** An `orch:worker` with `isolation: "worktree"` does it, not a merger, because joins between stacks can need code. The brief names the PRs with their heads, in order, and the overlaps you know of.
1. Branch `batch/<n>-<slug>` from `origin/main` (or from the open batch below it), one merge commit per stack top or loose PR. A stack's top holds the PRs below it.
2. Conflicts: both sides stay. Code that joins two PRs beyond that goes in its own commit, with a test. A conflict that needs a choice about behaviour: take the default, and report it as a question.
3. The full suite, the commit gate, a push without force, and one draft PR: its title says what the user gets, and the body lists the PRs in it and has a `Closes #n` line for every issue they close, and the test steps. It names the migrations, whose numbers may not clash.
4. Its agent owns the branch from then on, as for any PR.

**After the push:**
- An `orch:reviewer` reviews only the merges and the join commits, not the PRs again. An `orch:clicker` checks the joins and one case of each PR.
- Join the test files into one for the batch, with its number and head on the `prs:` line. Put the cases of all PRs in one order, that in which the user does them (`test-checkout.md`, "The order of the cases"). Cases keep their number and result; what was accepted stays accepted while its code did not change. Write the list of what is not in this batch but planned for later (`test-checkout.md`, "The test file"), and bring it up to date in the batches that wait whenever one of them grows. The file has a `waits:` line until the review and the click-through of the joins passed: until then the batch is under Waiting, not a test to do.
- Once the review and the required checks pass, close the PRs in it with a comment `Part of #<batch>.`, and keep their branches until the batch merges. Take them out of `state.md`; findings go to the batch's agent.
- Move open work that was based on one of them onto the batch: an `orch:merger` merges the batch in, and the PR's base becomes the batch branch. Link the stack (`merging.md`, "GitHub stacks").

**While it waits,** new work is based on the batch, or on the top of the stack on it. A finding is fixed on the batch branch by its agent. A finding that is small and blocks nothing may become a bug ticket on top instead, whichever is less work. Merge the fixes up only when a PR above needs them, or before that PR merges.

**The accept** covers the whole batch at its head, and it merges as one PR. Part of it is not good: fix that part on the branch, or take it out with a revert commit and a ticket when the rest should not wait.
