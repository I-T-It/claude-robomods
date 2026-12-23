# 0002: the user's tests as files

## What changed, and why

The tests the user does by hand stood under `## Testing now` in `state.md`, with a short bullet per case, and the steps were only told in chat. Now every test is a file of its own, `.ai/orchestrator/tests/<slug>.md`, with each case in full. The panel shows it and the user answers there, `state.md` gets shorter, and `## To do` only keeps what the panel does not show by itself.

Read `<mod>/rules/test-checkout.md`, "The test file", first: it is the form to write.

## The old form

A heading in `state.md` with the words "testing now", of any level. Under it stand a line for a single PR (or for a stack, by its top PR), and a heading `Group: <title>` for each group:

```
## Testing now
- #300: a size toggle, and the hidden colours can be shown
  - Case 1, the toggle: Settings > Display; data: none  -- accepted 2026-03-02
  - Case 2, hidden colours: the palette; data: 1 hidden colour

### Group: Importing orders
PRs: #310@6e85867ab12c, #312@5667ccf9d01a
- #310: an import says how many orders it skipped
  - Case 3, a file with doubles: `import orders.csv`; data: 2 orders twice (changed)
```

Older ones can have no numbers, no groups, no `PRs:` line, or steps as plain text. Go by what is there.

- No such heading: make the `tests/` folder when it is missing, do steps 1, 5, 6 and 7, and you are done.
- The heading and test files side by side: a run that broke off. Hold each case against the files, write only what is missing, and go on with step 4. Never write a second file for the same PRs.

## What to do

Work only in `.ai/orchestrator/`. Change nothing in the repo or on GitHub, and leave the test checkout as it is.

1. **The original** is in `archive/before-0002-tests-as-files/`: `orch-memory begin` made that copy. It is what you check against. Without it, stop: run `begin` first (`README.md`, beside this file).
2. **List what there is:** each single line and each group, with its PRs, their heads and every case with its marks. Ask GitHub for the state of each PR (its number and state are enough). A test of which every PR is merged or closed is over: write no file, and name it in your summary.
3. **Write one file per test.**
   - `title`: the group's title, or what the single line says, short and in the user's words. The rest of what the lines of its PRs say goes below the frontmatter.
   - `prs`: the PRs that are still open, in merge order. For a stack that is every PR of it, not only the one the line names. The head is the one the user tested or is about to test: from the `PRs:` line, else from what `state.md` says of that PR elsewhere, else the head it has now. Make 12 characters of a shorter one with `git rev-parse`.
   - `round: 1`. A `waits:` line when `state.md` says the test can't be done yet; a `## Hold` line that says only that goes away with it.
   - Every case, also the accepted ones and those of a PR that merged meanwhile. `Case 19` becomes `## c19`. A case without a number, or with one that another case has too, gets the next number after the highest one.
   - `pr`: the PR the case names itself, else the one of the line it stands under. `start` and `data` as they were.
   - `result`, from the mark on the case:

     | The old line says | Write |
     |---|---|
     | accepted, OK, works, with or without a date | `accepted <yyyy-mm-dd>`, or `accepted` without a date |
     | `(changed)`, retest, test again | `retest: <what to look at now>`, on one line |
     | a problem the user reported, not fixed yet | `problem <yyyy-mm-dd>: <their words>`, on one line |
     | nothing, or only that an agent clicked it through | no `result` line |

   - The steps, for every case that is not accepted. The old form has none, so look for them in this order: in the rest of `state.md` (often under `## Up next`, `## In flight` or notes), in `log.md` and `plans/` by the case or the PR, and in the PR's own text (read it the way the repo's rules say). Write them out one action per number, and what should happen after `See:`. Where you find nothing, write only what the case itself says, and name the case in your summary: never make up what the user should see.
4. **Take the tests out of `state.md`:** the heading and everything under it, up to the next heading that is no `Group:`. What is left over there and is no case (a note about the data, an app that is open) moves to the case or test it is about, or to `## In flight`. Steps you found elsewhere in `state.md` go from there too, once the test file has all of them; what else that line says stays.
5. **Shorten `## To do`:** out goes every line to test a PR or group that has a file, to review, walk through or merge an open PR, and to answer questions that have a file, also in general words (`Answer the open questions`). When such a line says more than that, such as an order or a reason, the extra goes with it: on a `## Hold` line, or in the test or question file. Everything else stays word for word.
6. **`index.md`** gets a line for `tests/`, when it has none, or is made when there is none.
7. **The repo's own rules** (`.claude/orch-*.md`) are the project's. Change nothing in them. Name in your summary each line that speaks of `## Testing now` or of test steps in chat, so the user can be asked.

## Check

All of these hold, or it is not done. Run them in `.ai/orchestrator/`.

- Every case came over once. These two lists are the same, apart from the numbers you gave out yourself and the tests that are over:

  ```
  awk '/^#/ {l = tolower($0); if (l ~ /testing now/) on = 1; else if (l !~ /^#+ *group *:/) on = 0} on' \
    archive/before-0002-tests-as-files/state.md | grep -oiE '^\s*[-*0-9.]+\s+case [0-9]+' | grep -oE '[0-9]+$' | sort -n
  grep -ohE '^## c[0-9]+' tests/*.md | grep -oE '[0-9]+' | sort -n
  ```

- `grep -hE '^(title|prs|round|waits|## c|result)' tests/*.md`: every file has a title, a `prs:` line with a head behind each PR, and at least one case, and each result says what the old mark said.
- `diff archive/before-0002-tests-as-files/state.md state.md` shows no line gone but the tests, the `## To do` lines of step 5 and what you moved.
- `grep -i 'testing now' state.md` finds no heading.

## Say in your summary

In at most 8 lines: the tests with their number of cases, cases that got another number, cases without steps, tests you left out and why, and the lines of the repo's rules that no longer fit.
