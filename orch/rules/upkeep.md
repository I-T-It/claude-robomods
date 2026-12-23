# Upkeep of the memory files

Part of the orch rules (`orch.md`). `<root>` is the repo's root, the main checkout.

## What happens by itself

`/orch`, `/orch continue` and every compaction run `<mod>/bin/orch-memory`. It costs you nothing, and there is nothing to report. It moves what is proved finished to `archive/`: lines of merged and closed PRs under Open PRs and a Done of an earlier day (`archive/state-<yyyy-mm>.md`), log entries of earlier months (`archive/log-<yyyy-mm>.md`), and answered questions and `plans/done/` after 30 days. Each move has a line in `log.md`. Something you miss is there.

So write what it can recognise: an item under Open PRs starts with its PR (`- #12: ...`), and a line in `log.md` with its date (`- 2026-03-10: ...`).

## Open migrations

A note at the start names migrations that are open: the files here have the form of an older orch. They come before the sweep, the announcement, the `/orch continue` steps and every dispatch.

1. **Read the top of `state.md`.** With a line `Migrations: not now` there, don't run them. Ask once, in one line, whether they may run now, and go on as in "While a migration is open".
2. **Tell the user in one line**, and don't ask: `These orch files are from an older version. I'm moving them over first; the old ones are in <copy>.`
3. **Dispatch one agent for all of them**: `orch:worker` on opus, without `isolation`. This is the one job a plain `/orch` dispatches. The brief:
   - run these migrations in this order: `<paths>`, on `<root>`, the way `<mod>/migrations/README.md`, "Running them", says;
   - work in `<root>/.ai/orchestrator/`: it is in the root checkout, and the one place there that may change;
   - the agents that run now, from `ListAgents`, or that none does;
   - how tickets and PRs may be read here, when the repo's rules say so;
   - the report: the summary each migration asks for, in at most 25 lines.
4. **Until it reports**, dispatch nothing, write nothing in `.ai/orchestrator/` and run no sweep. Answer the user as always, and keep what has to be written for after.
5. **Its report:** give the user a short summary in chat: what changed for them, what went to the archive, what is unclear. What only they can say becomes question files. Lines of the repo's own rules that no longer fit are theirs: one question file with each line and what you would make of it, and you change them after their yes. Then read the memory again and go on with what the user asked for: the sweep and the announcement, or the `/orch continue` steps.

**You ran `orch-memory start` yourself,** because the check at the start took too long: `open <file>` is an open migration and `copy <folder>` the copy, so the steps above. `newer <name>`: the project was used with a newer orch, so change nothing here and tell the user to update the mod. `problem <text>`: there is no copy, so run none. `moved`, or no output: all is in order.

**The user says not now:** put `Migrations: not now (<date>)` at the top of `state.md`, above every heading. It goes when they say they may run.

**A migration did not finish:** tell the user which check failed and what the agent said. Nothing is lost: `<copy>` has the files, and the next `/orch` takes it up again. Until then go on as below. When the copy itself can't be made, no migration runs either; the cause is often a full disk or a folder that can't be written.

## While a migration is open

Work goes on in the form the files have. Read `<root>/.ai/orchestrator/migrations` for what is done.

- **`0001-baseline` open:** leave the files that are there as they are, and add to them. What the rules have no file for yet, you make new.
- **`0002-tests-as-files` open:** tests stay under `## Testing now` in `state.md`, written as they are there. A test the user can do also has a line in `## To do` (`Test #208: the price list`). The buttons of the panel send at once, with the words of `briefing.md` behind `PR #<n>:` or `Group "<title>":`.
- **`0003-split-files` open:** `## Up next` and `## Saved for later` stay in `state.md`, where the panel reads them too, and every decision goes in `decisions.md`.

The automatic tidy waits until all are done.

## /orch tidy

The part that needs judgement: doubles, decisions that were replaced, text an issue has already. Also when the user asks for it in words. Never start it yourself; when `state.md` or `decisions.md` has grown so long that it gets in the way, you may say so once.

1. Migrations open: those come first (above).
2. Dispatch one `orch:worker` on opus, without `isolation`. The brief: tidy `<root>/.ai/orchestrator/` the way `<mod>/rules/tidy.md` says; that folder is in the root checkout, and the one place there that may change; the jobs that run now, whose items it leaves alone; how tickets and PRs may be read here, when the repo's rules say so.
3. Other work goes on. Until it reports you change the files here only with `Edit`, a few lines at a time, and never write a whole one from memory: its work would be gone.
4. Its report: tell the user in a few lines what got shorter and what was taken out. Decisions that contradict each other become a question file.
