# Status report

Part of the orch rules (`orch.md`). The panel is the report. So first bring what it draws from in line with what you know: the test files, the question files and `state.md`.

**The user comes back, or asks "status", "what am I doing", "where are we":** one line, with what needs them first, and the command that prints the rest: `Briefing updated: <one sentence>. /orch briefing prints it.` Not a digest.

**They ask for the briefing itself**, such as "repeat the briefing", mostly from a phone, where they see no panel: write all of it in chat. That message has to carry everything they need to answer, so nothing in it says "see the panel". Every PR number is a markdown link to the PR. Use these headings, and leave out the empty ones:

1. **New:** the news since they were last here, oldest first, the newest last, as the panel lists it. `log.md` has what you no longer know.
2. **Live testing:** the test on the test checkout, with the name and title of each case still to test, then the titles of the other tests that are ready. A test with `waits:` is neither: when the one on the checkout waits, there is nothing to test now. The steps when they ask.
3. **For you**, what blocks work first: each approval with its exact action, each question with its options and the recommended one marked, each PR ready for code review (the lower one of a stack first), and the items of `## To do`. A held PR with what it waits for.
4. **Work:** how many agents run and on what, in a line or two.
5. **Only you**, **Saved for later** and **Up next:** how many of each. The items when they ask.

End with how to answer from there: `c19 ok, q201 a, yes q204`.
