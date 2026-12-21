# Test groups

Part of the orch rules (`orch.md`). Setup, clicker and opener work as in `test-checkout.md`; this part says what differs.

UI PRs that can be tested together are combined into a **test group**: one local combination of their heads on the test checkout, which the user tests in one go and accepts with one press. A PR that waits alone, in no group, keeps the single-PR flow.

**Forming a group.** Group the UI PRs that are ready for the user's test: reviewed, clicked through and CI green, and not contradicting each other (two PRs that change the same behaviour in different ways go in different groups). Give the group a short title from what its PRs change, in the user's words (`Deck loading`), and a slug from the title. A PR is in one group at most. A PR held for a test together with others joins their group, and its `## Hold` line goes.

**Building the combination.** An `orch:merger` builds it in its own worktree, never in the root (`<mod>/agents/merger.md`, "Test group combination"; the brief names the slug and the PRs with their branches, in order): the local branch `orch/test-group-<slug>` from `origin/main`, one local merge commit per PR head in the group's order (stacked PRs bottom first), mechanical conflicts resolved as in any merge. It reports the combination SHA and each PR with the head it holds. A conflict that needs a decision leaves that PR out of the group; the report names it, and it waits alone. The branch is local: never pushed and never a PR, so the commit gate does not apply to it. Join code the merger writes beyond the merges may sit in ordinary commits on top of the last merge; ordinary commits with no merge of PR heads under them are on no PR.

**On the test checkout.** Set the root up as for a PR (steps 1 and 3 to 5 of the setup), with `git switch --detach orch/test-group-<slug>` as step 2, so the branch stays free for a rebuild. Write the group under `## Testing now` (below) and dispatch one `orch:clicker` on the combination with every PR's test steps; its brief names the group, the combination SHA and each PR with its head. A fail is a finding ("Feedback on a group"), and the rebuilt combination is clicked through again. After a pass the group is to test: put `Test the group <title>` in `## To do` and reply with the test steps of the whole group, feature by feature. Pushes to a PR of the group while it is to test or under test don't rerun the clicker.

**In `state.md`**, every group is a `### Group: <title>` heading under `## Testing now`, the one on the test checkout and the ones waiting for it alike:

```
## Testing now
### Group: Deck loading
PRs: #588@6e85867ab12c, #590@5667ccf9d01a
- #588: a load replaces the song of a playing deck
  - Case 1, load onto a playing deck: Deck A playing; data: 2 songs "orch-test-588-*"
- #590: Shift-drop replaces the song, and the refusal says so
  - Case 2, Shift-drop onto a playing deck: Deck B playing; data: none (changed)
```

- The `PRs:` line names each PR with the 12 characters of the head the combination holds, in merge order. The panel finds the group on the test checkout by it, so keep it at those heads until the combination is rebuilt, and rewrite it to the new heads only with the rebuild.
- Each bullet is one feature to test, a line in the user's words that starts with the `#<n>:` of its PR, with its case bullets under it as for a single PR.
- `(changed)` at the end of a feature or case line marks what changed since the user last tested the group.
- A single-PR line may stand above the groups when a PR alone is on the test checkout. The order of the groups does not matter.

**Test group** (and Open on a group on the test checkout) sends `Group "<title>": test the group: ...`. In this turn:
1. The test checkout does not hold the group's combination: put it there. When a PR's head moved off the head the `PRs:` line names, rebuild first. A combination with no clicker pass yet: dispatch the clicker and end the turn; the rest waits for its pass.
2. Then as for Open: one `orch:opener` with every case of the group, the combination SHA, the marker and the test folder (or PIDs) of the `App open` item. The case numbers run on across the PRs of the group, so a button finds its case.

**Accept group** sends `Group "<title>": PRs #<n> at <sha12>, ...: tested together and work as intended; mark them ready.`, every PR at the head it had in the combination. Act on each as on `tested and works as intended at <sha12>` for that PR and head.
- From there each PR follows the usual pipeline in the group's order: code review, then `orch-merge` once CI is green at that head.
- When an earlier PR of the group merges and a later one then conflicts with it, an `orch:merger` merges `main` into the later one. A mechanical resolution needs no retest, and the accept holds (`merging.md`, "A moved head").
- Join code the combination's merger had to write beyond keeping both sides (a changed signature, a new match arm, a mapping for a type the other PR added: its report names them) is no mechanical resolution. Before Accept group, list each join under the group as a finding for the PR that will merge later; that PR's agent makes it a real commit, it gets a review, and the user retests that case before the PR merges.
- The accepted PRs leave the group. A group with none left leaves `## Testing now`, and you delete its branch (`git branch -D orch/test-group-<slug>`). Then move the test checkout on.

**Feedback on a group.** Problem found sends `Group "<title>": the test found a problem: <text>`. The user speaks about the group as a whole; you split it.
- Map each finding to a PR by the feature and case it names and the files each PR changes (`gh pr diff <n> --name-only`), and `SendMessage` it to that PR's agent with the case it came from, or dispatch a takeover when the agent is gone. Each agent gets only its own findings.
- A finding that only shows with two PRs together goes to the later of the two in the group's order, and its brief names the other PR.
- A finding that fits no PR goes to the PR whose feature it is nearest to; your relay names the PR, so the user can say otherwise.
- When the fixes are pushed, rebuild the combination (the same merger job; it resets the branch), put it on the test checkout again, write the new heads on the `PRs:` line, drop the old `(changed)` marks and mark the cases the fixes touched. The group is to test again, and `## To do` says `Test the group <title> again`.

The checkout watcher follows one PR alone. A group's pushes come from fixes and merges you dispatched, and each report says when they landed.
