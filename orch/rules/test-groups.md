# Test groups

Part of the orch rules (`orch.md`). Setup, clicker and opener work as in `test-checkout.md`; this part says what differs.

UI PRs that can be tested together are combined into a **test group**: one local combination of their heads on the test checkout, which the user tests and accepts in one go. A PR that waits alone, in no group, keeps the single-PR flow.

**Forming a group.** Group the UI PRs that are ready for the user's test: reviewed, clicked through and CI green, and not contradicting each other (two PRs that change the same behaviour in different ways go in different groups). Give the group a short title from what its PRs change, in the user's words (`Deck loading`), and a slug from the title. A PR is in one group at most. A PR held for a test together with others joins their group, and its `## Hold` line goes.

**Building the combination.** An `orch:merger` builds it in its own worktree, never in the root (`<mod>/agents/merger.md`, "Test group combination"; the brief names the slug and the PRs with their branches, in order): the local branch `orch/test-group-<slug>` from `origin/main`, one local merge commit per PR head in the group's order (stacked PRs bottom first), mechanical conflicts resolved as in any merge. It reports the combination SHA and each PR with the head it holds. A conflict that needs a decision leaves that PR out of the group; the report names it, and it waits alone. The branch is local: never pushed and never a PR, so the commit gate does not apply to it. Join code the merger writes beyond the merges may sit in ordinary commits on top of the last merge; ordinary commits with no merge of PR heads under them are on no PR.

**On the test checkout.** Set the root up as for a PR ("Setting it up"), with `git switch --detach orch/test-group-<slug>` as step 2, so the branch stays free for a rebuild. The clicker's brief names the group, the combination SHA and each PR with its head. A fail is a finding ("Feedback on a group"), and the rebuilt combination is clicked through again. Pushes to a PR of the group while it is to test or under test don't rerun the clicker.

**The test file** is one for the group (`test-checkout.md`, "The test file"), written when the combination is built. Its `title` is the group's, `prs:` holds each PR with the head the combination has, in merge order, until the rebuild brings new heads, and every case has its `pr:`. The files its PRs had of their own are joined into it: the cases keep their number and their result. A `waits:` line holds the whole group, as for any test (`test-checkout.md`, "The test file"): the panel then has it under Waiting and offers none of its cases.

**`Group "<title>": test the group: ...`** comes from Test this and Open on any test of more than one PR, a stack too. In this turn:
1. The test checkout does not hold what the test is about: put it there, for a stack its top branch, else the group's combination. When a PR's head moved off the one on the `prs:` line, build it again first. No clicker pass yet: dispatch the clicker and end the turn; the rest waits for its pass.
2. Then as for Open: one `orch:opener` with the test file, the SHA on the test checkout, the marker and the test folder (or PIDs) of the `App open` item.

**The accept of a group** names every PR at the head it had in the combination (`briefing.md`, "A `Briefing:` prompt"). Act on each as on `tested and works as intended at <sha12>` for that PR and head.
- From there each PR follows the usual pipeline in the group's order: code review, then `orch-merge` once CI is green at that head.
- When an earlier PR of the group merges and a later one then conflicts with it, an `orch:merger` merges `main` into the later one. A mechanical resolution needs no retest, and the accept holds (`merging.md`, "A moved head").
- Join code the combination's merger had to write beyond keeping both sides (a changed signature, a new match arm, a mapping for a type the other PR added: its report names them) is no mechanical resolution. Before the user accepts, take each join as a finding for the PR that will merge later; that PR's agent makes it a real commit, it gets a review, and the user retests that case before the PR merges.
- Delete the group's branch (`git branch -D orch/test-group-<slug>`) once the test checkout has moved on.

**Feedback on a group.** A problem comes with its case, and the case names its PR. The user speaks about what they saw, so check that it fits.
- Map each finding to a PR by its case, what it says and the files each PR changes (`gh pr diff <n> --name-only`), and `SendMessage` it to that PR's agent with the case it came from, or dispatch a takeover when the agent is gone. Each agent gets only its own findings.
- A finding that only shows with two PRs together goes to the later of the two in the group's order, and its brief names the other PR.
- A finding that fits no PR goes to the PR whose feature it is nearest to. Your news of it names that PR, so the user can say otherwise.
- When the fixes are pushed, rebuild the combination (the same merger job; it resets the branch), put it on the test checkout again and start a new round in the test file.

The checkout watcher follows one PR alone. A group's pushes come from fixes and merges you dispatched, and each report says when they landed.
