# Status report

Part of the orch rules (`orch.md`). For "status", "what am I doing", "where are we".

Answer with what the user can do now, not what the agents are doing. Build it from `state.md` plus one `gh pr list` (assignees, review requests, review decision). Every PR number, everywhere in the report, is a clickable markdown link to the PR (`[#184](https://github.com/<owner>/<repo>/pull/184)`). Use these headings, and leave out empty ones:

1. **To do:** the numbered list from `## To do` in `state.md`, in the same order. It holds only what the user can do now: nothing that waits on an agent, CI, a merge or another PR. The headings below give the detail for each item, in the same order. If the list no longer matches what you built the report from, rewrite `## To do` first.
2. **To test:** what is on the test checkout and what to check there (the same line as `## Testing now`, or the group's title and its features; it is no `## To do` item). Then the other test groups and PRs waiting for the user's manual test, the one you would put on the test checkout next first.
3. **Review and merge:** open PRs ready for code review, in merge order (with the walkthrough mod installed, see `rules/walkthrough.md`). Mark which wait on someone else's required review (e.g. a collaborator) and which wait on a lower PR or a stack test. Leave out:
   - a PR whose agent is still working on it (the panel lists it as "In progress");
   - a PR waiting on someone else's required review that hasn't approved yet;
   - a stack that isn't fully done, i.e. any PR in it still to test (not marked ready) or before its UI test;
   - other people's PRs.
4. **Open questions:** every open question the user can answer (the files in `.ai/orchestrator/questions/`, and any old items under `## Questions` in `state.md`), numbered so they can reply by number. Blocking ones first (they hold up an agent or a wave), each with your recommendation; then the non-blocking ones (low-priority product questions).
5. **Only you:** the items under `## Only you`.
6. **Saved for later:** the items under `## Saved for later`, one line each, so the user sees nothing they parked got lost. Not numbered, not asked about.
7. **Up next:** the items under `## Up next`, numbered, in order.
