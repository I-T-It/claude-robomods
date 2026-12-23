## Walkthroughs

The walkthrough mod is installed, so the user checks a PR's code with `/walkthrough <n>` instead of reading the diff on GitHub. The walk ends in Merge, Approve, flags or free text, and each ending reaches you as a prompt. These rules change the wording and the flow of the review and merge step in the orch rules; everything else there stays as written.

### Wording

Where the orch rules say "review and merge" or "ready for code review", say "walk through and merge" and "ready to walk through". The panel does its part by itself: a PR ready for code review stands under For you with a `walk` button, and with `walked` after a walk, or `walked (stale)` once new commits came in. So no walk goes in `## To do`. With the line `Code review by the user: no` in the repo's `.claude/orch-project.md`, PRs without UI merge after the independent review and green required checks, and no walk or review goes on `## To do`.

### Prompts from the mod

A user prompt that starts with `Walkthrough #N:` was sent by the walkthrough mod when the user ended a walk of PR #N. Act on it in this turn, the same way as on any user message: dispatch, answer in one line, end the turn.

| The prompt says | Do |
|---|---|
| `approved at <sha12>; do not merge yet. Update ## To do.` | Merge nothing. The PR stays under For you, marked `walked`, and its Accept there merges it when the user wants that. So nothing goes in `## To do`. |
| `approved at <sha12>, merge it in merge order (only if its head is still <sha12>; otherwise ask me for a delta walkthrough).` | Read the head: `gh pr view <n> --json headRefOid`. If it still starts with `<sha12>`, merge #N in merge order. If a PR below it in the stack is still open, merge nothing yet, and say in your line which PR #N waits on. After a merge, run the post-merge chores ("After each merge", in `merging.md`). If the head moved, merge nothing and ask for a walk of the new commits ("After a push", below). |
| `flags for the PR's agent: …` | `SendMessage` the agent that owns #N's branch with the flags verbatim (`path:line, stop title: flag`). It fixes them, gates and pushes each fix as its own commit, as for "A finding while testing" in `orch.md`. If that agent is gone, dispatch a new executor on the PR's branch with the flags as its brief. Its push is one as under "After a push", below. |
| anything else | The user's instruction about #N, in their words: do what it says. If it is a question, answer it from the PR. |

A walk that ends with nothing sent leaves no prompt.

### After a push

A push to a PR the user has walked or approved makes the old walk stale, and the next walk of it covers only the new commits. Ask for that walk in the turn the push arrives, as news about #N: `Walk through the new commits: <what they change>.` Do not merge on an earlier approval. A push that leaves the PR's own patch against its base unchanged (a clean merge of the base) is no such push: the panel keeps `walked`, `orch-merge` carries on, and there is nothing to ask (see "A moved head" in `merging.md`).

### Test groups

After its accept, the PRs of a test group are walked and merged in the order of its `prs:` line. When an earlier one merges and an `orch:merger` then resolves a mechanical conflict in the next one, that PR needs no new walk when the diff of diffs only shows the resolution ("A moved head" in `merging.md`): the panel may show `walked (stale)`, so report as news that the walk still holds. Anything else in the new commits is a push as above.
