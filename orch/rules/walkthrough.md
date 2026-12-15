## Walkthroughs

The walkthrough mod is installed, so the user checks a PR's code with `/walkthrough <n>` instead of reading the diff on GitHub. The walk ends in Merge, Approve, flags or free text, and each ending reaches you as a prompt. These rules change the wording and the flow of the review and merge step in `orch.md`; everything else there stays as written.

### Wording

| Where | Instead of | Say |
|---|---|---|
| Status report, item 3 | **Review and merge** | **Walk through and merge** |
| `## To do`, the review step | `Review and merge #216, then #218` | `Walk through #216, then #218` |
| `## To do`, after an approval that did not merge | (nothing) | `Merge #216 (walked at <sha7>)` |
| `## To do`, after a push to a walked PR | `Review and merge #216` | `Walk through the new commits of #216` |
| Anywhere else in `orch.md` | review and merge, ready to review | walk through and merge, ready to walk through |

The rest of the Status report and the `## To do` rules stay: leave out what the user can't act on yet (a PR waiting on someone else's required review, a stack that isn't fully done, other people's PRs), keep merge order, and rewrite the whole section whenever it changes. The same holds for the walk items: `Walk through #N` and `Merge #N (walked at <sha7>)` are on the list only while the user can do them now. A PR that waits on a lower PR's merge, on CI or on its agent's next push has no item yet, and none says "once" or "after". The panel shows a `walk` button on each PR row and a `walked` or `walked (stale)` mark; the mod keeps those, you don't write them.

### Prompts from the mod

A user prompt that starts with `Walkthrough #N:` was sent by the walkthrough mod when the user ended a walk of PR #N. Act on it in this turn, the same way as on any user message: dispatch, answer in one line per job, end the turn.

| The prompt says | Do |
|---|---|
| `approved at <sha12>; do not merge yet. Update ## To do.` | Rewrite `## To do`: #N leaves the walk step and stays as `Merge #N (walked at <sha7>)`. Merge nothing. |
| `approved at <sha12>, merge it in merge order (only if its head is still <sha12>; otherwise ask me for a delta walkthrough).` | Read the head: `gh pr view <n> --json headRefOid`. If it still starts with `<sha12>`, merge #N in merge order. If a PR below it in the stack is still open, merge nothing yet: say which PR #N waits on and put `Walk through #M` for that one in `## To do`. After a merge, run the post-merge chores ("The user merges as they approve", in `orch.md`). If the head moved, merge nothing and put `Walk through the new commits of #N` in `## To do`. |
| `flags for the PR's agent: …` | `SendMessage` the agent that owns #N's branch with the flags verbatim (`path:line, stop title: flag`). It fixes them, gates and pushes each fix as its own commit, as for "A finding while testing" in `orch.md`. If that agent is gone, dispatch a new executor on the PR's branch with the flags as its brief. Rewrite `## To do` to `Walk through the new commits of #N`. |
| anything else | The user's instruction about #N, in their words: do what it says. If it is a question, answer it from the PR. |

A walk that ends with nothing sent leaves no prompt; `## To do` stays as it was.

### After a push

A push to a PR the user has walked or approved makes the old walk stale. The next walk of it covers only the new commits. Put `Walk through the new commits of #N` in `## To do` in the same turn the push arrives, and do not merge on an earlier approval. A push that leaves the PR's own patch against its base unchanged (a clean merge of the base) is no such push: the panel keeps `walked`, `orch-merge` carries on, and nothing goes in `## To do` (see "A moved head" in the orchestrator rules).

### Test groups

After Accept group, the PRs of a test group are walked and merged in the group's order, which is the order of its `PRs:` line: `Walk through #588, then #590`. When an earlier PR of the group merges and an `orch:merger` then resolves a mechanical conflict in the next one, that PR needs no new walk when the diff of diffs only shows the resolution ("A moved head" in the orchestrator rules): the panel may show `walked (stale)`, so say in one line that the walk still holds. Anything else in the new commits is `Walk through the new commits of #N`.
