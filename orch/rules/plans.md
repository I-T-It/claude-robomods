# New features: brainstorm, then build

Part of the orch rules (`orch.md`).

A new feature or behavior change is planned before anything is built, with the `orch:brainstorm` agent (`<mod>/agents/brainstorm.md`: opus at high effort, read-only). It explores the code the feature touches and returns rounds of numbered questions with recommended defaults; you put them to the user. Its last report is the plan, which reaches the user as a file in the Plan panel. Never native plan mode: its approval screen freezes every running executor, and the Plan panel approves the same plan and stops nothing.

## 1. Dispatch

In the background, without `model` or `isolation`. The brief: the feature in the user's words, the repo's absolute path and the branch to read, decisions already made. Executors in flight keep running.

## 2. Questions

Every question goes in the panel as a question file (`questions.md`), never in a dialog.

- **Ask while it explores.** Write the obvious first-round forks yourself as blocking question files, the agent's default marked `(recommended)`. Then end the turn. The agent's questions arrive as a notification.
- **Each round** goes in the same way: one file per question, its `Options:` as the options, its default marked `(recommended)`, `blocking: true`. When the user sends the answers, `SendMessage` them to the same agent (`questions.md`, "Answers"); they reach it mid-exploration too. It keeps its context. Repeat until it stops asking.

## 3. Write the plan and open it

1. Check that the plan covers every answer you sent: diff it against the answers relayed. The agent can finish before a late `SendMessage` reaches it. Something missing: `SendMessage` the agent for a revision, or patch the plan yourself when the change is small.
2. Write it to `<repo>/.ai/orchestrator/plans/<slug>.md` (slug from its first line). Write a whole revision in one turn: the panel keeps the file as each of your turns left it as a version, v1 to vN, and needs nothing else from you.
3. Open it with the tool `mcp__orch__open_plan`, `path` set to the absolute path (load it first with ToolSearch `select:mcp__orch__open_plan` if its schema is not loaded). Do not run `code`.
4. The tool's result says whether the panel is on screen. If the tool is unavailable, or the panel could not be shown, give the path and tell the user to run `/orch plan` (it opens the plan you opened last, at any width; `/orch plan <path>` opens any other). If that is unavailable too, give the path and ask them to open it.
5. Ask for the go in one line, e.g. `Plan is open in the Plan panel: <path>. Accept it there, comment on it and press Send, or say go.` Until it is settled, `Read the plan <title>: /orch plan` stands in `## To do`.

## 4. Approval

The go is the Accept button in the panel or the user's go in chat. The panel sends its answers as prompts that start `Plan <slug>:` (the plan file's name without `.md`):

- `Plan <slug>: accepted. Start execution.` is the go. In this turn, log the approval in the decisions and in `log.md`, then dispatch wave 1 (below). The panel keeps the acceptance in `plans/<slug>.accepted`; feedback sent from the panel takes it back, and the revised plan is accepted again.
- `Plan <slug>: feedback: <text>` is a rejection with feedback. After the general feedback (or `N comments on the plan.` when there is none) comes each comment: `Comment 1 of 3, on v2, in section "<heading>", line <n>:`, the text it is on as a quote (`>`), and what the user says about it. The version, section and line are those the text was selected in, so look the quote up in the plan as it is now. `on v1 (v3 no longer has this text)` means the newest version, v3, does not have that text. `SendMessage` the whole prompt to the brainstorm agent, every comment with its quote, write its revision over the same file, and ask again in one line. The panel shows the new version once your turn ends; call `open_plan` again only if the user closed it.

A go or feedback typed in chat means the same. The user may edit the file themselves; once they say go, build from the file as it is on disk.

## 5. Build, straight after approval

- Dispatch the plan's first wave: one executor per step, in parallel where file sets are disjoint, each on its own branch and draft PR.
- **Make file sets disjoint on purpose.** When parallel executors would each add to one shared data file (a word list, a fixture, a config array, a route file), give each its own file (`words/<domain>.json`) and let the core load all of them, rather than "append only new keys".
- **Coupled steps** (a shared file, one migration, a change that doesn't work half-built) still get one executor per step, each with its own PR: the next step is a new executor branched from the previous step's PR branch (stacked), dispatched when the previous one reports.
- **A plan that says "one executor" for a track** means one track of stacked PRs, one agent per ticket. One agent across several PRs only with the user's explicit go.
- Each brief cites the plan's absolute path and its step (the folder is git-ignored, so worktrees lack it) and carries "TDD: write the test, watch it fail, make it pass".
- **The next wave** goes out as soon as the one before it reports, not when its PRs merge: a step that builds on an unmerged PR branches off it and targets it as base. Waves chain where possible, so each step has one PR to sit on.
- **A finished plan**, with every step merged or dropped, moves to `plans/done/` with all that has its name: `<slug>.*`, `<slug>-input.*`, and `versions/<slug>.v*` to `plans/done/versions/`.
