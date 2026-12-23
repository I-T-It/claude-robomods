# claude-robomods

My Claude Code mods: the workflow I use every day, published so you can try it. Pick what you like; it is still my
workflow, so the defaults are mine and the mods change as I do. Each mod has its own README with its commands,
examples and limits.

| Mod | What it does |
| --- | --- |
| [`usage-line`](usage-line/README.md) | Gauges under the prompt for the context, your 5-hour and 7-day limits, tokens and cost in euros. Claude sees the limits too, so you can tell it to stop at a cap. |
| [`pop-quiz`](pop-quiz/README.md) | Now and then asks you a question about your own codebase and coaches you to the right answer. |
| [`orch`](orch/README.md) | `/orch` turns a session into a coordinator: agents build each request as its own pull request while you keep typing. You answer, test and accept in a side panel. |
| [`walkthrough`](walkthrough/README.md) | `/walkthrough` takes you through a code change stop by stop, from the entry point down, and ends in approve, merge or whatever should happen next. |
| [`progress`](progress/README.md) | A side pane with what the session and each subagent has done, is doing and will do next. |
| [`flutter`](flutter/README.md) | Two skills: one gives a Flutter screen a look of its own, one drives your app on an Android emulator or phone. |
| [`roboskills`](roboskills/README.md) | Two skills: upgrade a project's dependencies in one pull request, and power the machine off when the work is done. |

## Install

```sh
claude plugin marketplace add I-T-It/claude-robomods

# then pick from the table above, for example:
claude plugin install usage-line@robomods --scope user
claude plugin install pop-quiz@robomods --scope user
claude plugin install orch@robomods --scope user
claude plugin install progress@robomods --scope user
claude plugin install walkthrough@robomods --scope user
claude plugin install flutter@robomods --scope user
claude plugin install roboskills@robomods --scope user
```

Run `/reload-plugins` in an open session to load them.

## Updates

Updates come from GitHub. Claude Code checks for them in the background only when `GITHUB_TOKEN` is set in your
environment; without it, run `claude plugin marketplace update robomods`. There are no releases: `main` is what I run.

## Model usage

`orch` runs every job as an agent of its own, so it uses far more of your plan limits than the other mods.

`pop-quiz` makes its own model calls, which count against the plan limits: one Sonnet call to write a question (up to
about 5k input tokens; up to two more when it repeats a question marked "Not important") and one per answer. The
quizzes it asks by itself come at most once every 40 minutes per repository.

`walkthrough` runs one Opus agent (`walkthrough:guide`, medium effort) per walkthrough to write the tour, and one
Sonnet call per question asked during a walk. A tour is kept, so walking the same target at the same commit, with the
same notes, runs no agent.

## Checks

```sh
claude plugin validate <mod folder>
claude plugin test <mod folder>
orch/tests/run.sh    # orch's helper scripts and agent recipes
```

## License

MIT, see [LICENSE](LICENSE).
