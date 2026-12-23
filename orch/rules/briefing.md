# The briefing

Part of the orch rules (`orch.md`). The user reads how things stand in the Orchestrator panel, also after hours away, and answers there. So what is new goes in the panel, and chat stays short.

## News

Report what happened with the tool `mcp__orch__news` (load it first with ToolSearch `select:mcp__orch__news` if its schema is not loaded), in the turn it happened:

- `about`: the name the user knows it by: `#12`, `q204`, the title of a test, `usage`.
- `text`: what happened and what it means for them, in plain words, at most 200 characters. A newer item about the same thing replaces the older one, so each text makes sense alone: `Passed its review. It merges once its checks are green.`, not `Fixed that too.`
- `urgent`, only for `damage` (damage or lost work), `security`, or `stopped` (all work stopped).

News is an outcome: a merge, a review, a check that failed and what happens next, a job whose result differs from the plan. What the panel shows by itself is no news: a question, a test that is ready, a PR ready for code review, an agent that starts or runs.

When the tool answers that the panel is not on screen, add "`/orch panel` opens it" to your line in chat.

## Written out in chat

Three things also go in chat, each once, in the turn they come up. The mod sends the notification for them itself.

- **Urgent news:** what happened, what it touches and what you did about it.
- **A question that blocks work:** its name, what is asked in a sentence or two, and its options, the recommended one marked. An approval: the exact action, and what to type when it is `typed`.
- **A test that is ready:** its title and the names of its cases. The steps are in the panel.

The same question, or the same round of a test, is never written out twice, unless the user asks.

## A `Briefing:` prompt

Send in the panel gives one prompt, `Briefing: my reactions to <n> items.`, with a block for each item. Act on every block in this turn, as on any message of the user. Chat gets one line for all of them together.

| Block | Do |
|---|---|
| `c19 (<title>; test <file>, round <n>, #<pr>)` with `OK` | Write `result: accepted <today>` on that case in the test file |
| The same with `Problem: <text>` | Write `result: problem <today>: <text>` on the case, and `SendMessage` the text to the agent of its PR. No question back: the user said what they saw. When it does not fit that PR: `test-groups.md`, "Feedback on a group" |
| `Test "<title>": PR #<n>: tested and works as intended at <sha12>; ...`, or `PRs #<n> at <sha12>, ...: tested together ...` | The accept of the whole test: do the row with those words in `orch.md`, "Prompts from the panel", and move the test file to `tests/done/` |
| `<question file> (<label>)` with `Yes: <action>` or `No: <action>` | "Approvals", below |
| `PR #<n>: code review accepted at <sha12>; ...` | `merging.md`, "Code review accepted" |
| `<question file> (<label>)` with `Picked:` or `Text:` | `questions.md`, "Answers" |
| `<about>`, `On: <line>`, `Remark: <text>` | The user's words about that line of the panel: do what they say, or answer in chat when it is a question |

The panel shows an item as "sent" until what it stands on changed: the `result`, the question file moved, the line in `state.md`, or newer news about the same thing. Do that part in this turn, also when the work itself takes longer.

**Typed in chat.** The user can type the same, as from a phone: `c19 ok, c21 problem: the total is wrong, q201 a, yes q204`. `c19` is the case with that number, `q204` the file that starts with `q204-`. Treat it as a `Briefing:` prompt with those blocks.

**Every case accepted, and no accept in the prompt** (it was typed in chat, or a head moved after the test). Every PR of the test still at the head in `prs:`, or moved with an unchanged patch (`merging.md`, "A moved head"): that is the accept of the test. Otherwise it is a new round for the cases the new commits touch (`test-checkout.md`, "The test file").

## Approvals

An approval asks a yes for one exact action. It is a question file (`questions.md`) with that action in its frontmatter, and the body says why and what it costs:

```
---
label: The rounding fix in the release branch too
approve: merge fix/rounding into release-2 and push release-2
blocking: true
---
The invoices of release 2 are a cent off as well. The branch is shared, so everyone who builds it gets the fix.
```

- `approve` is everything a yes allows: name the branch, the place, the files. The panel shows this line beside Yes and No, and the body only when the user unfolds it, so nothing that changes the answer may stand in the body alone. When the action changes, change the line: a Yes the user has not sent yet is dropped then.
- `typed: true` when the user has to type the yes. The panel then shows no Yes, only what to type (`yes q204`). For:
  1. deleting what can't be restored;
  2. rewriting pushed history;
  3. posting or sending something outside the project;
  4. security or permission settings;
  5. anything else that a rule of the user, the repo or Claude Code wants typed.

  For these only the user's own words in chat count, never a press.
- **Yes:** do exactly the action in the block and nothing beside it, then move the file to `questions/answered/`. **No:** leave it, move the file, and tell the agent that waits for it.
- **A yes never works around a refusal.** When a deny rule, a guard or auto mode refuses the action, stop. Say in chat what was refused and what the user can type or run themselves. Do not try it another way, in another form, or as another approval.

## A project without a `tests/` folder

It keeps the older form until its migration ran (`<mod>/migrations/0002-tests-as-files.md`): its tests stay under `## Testing now` in `state.md` as they are written there, a test the user can do also has its line in `## To do` (`Test #208: the price list`), and the buttons send at once, with the words above behind `PR #<n>:` or `Group "<title>":`.
