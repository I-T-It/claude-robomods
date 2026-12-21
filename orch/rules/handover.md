# Handover: compaction, stop and continue

Part of the orch rules (`orch.md`).

## Context nearly full

Prepare, in this order:

1. Rewrite `<repo>/.ai/orchestrator/state.md` as a complete handover of what is active. A reader with no memory of this session must be able to continue from it alone. Finished items stay out; `log.md` has them:
   - the test checkout (detached head: PR and SHA), its `## Testing now` line and the `## To do` list;
   - every in-flight agent under `## In flight`: a one-line summary first, then id, model, goal, branch and worktree on nested bullets;
   - every running background watcher, also under `## In flight`: a one-line summary, then the task id and what to do when it fires;
   - every open PR with its owning agent;
   - decisions pending with the user;
   - everything still to do that cannot start yet, under `## Up next`.
2. Append a `<repo>/.ai/orchestrator/log.md` line saying a handover was written, with the absolute date.
3. Check every in-progress plan is saved under `<repo>/.ai/orchestrator/plans/`. Copy any that is not.

**Then tell the user, in one line, to run `/compact`**: `Context nearly full. state.md is a full handover. Run /compact.` Do no more work until they do. Don't start new dispatches right before asking: they would land in `state.md` half-recorded or not at all. Don't ask while a brainstorm question round is open; finish the round first. To quit rather than compact, the user runs `/orch stop`, and `/orch continue` in the new session.

## /orch stop

The user is about to quit. After a stop the mode stays on. Run these in order:

1. **Start nothing new:** no dispatch, no merge, no new watcher; under `Agents: edge`, `CronDelete` the check-in and resume crons that `state.md` lists. A message that asks for new work waits until after the handover; say so in one line.
2. **Tell every running agent to push what is green and stop.** `ListAgents` and `## In flight` in `state.md` give the list. `SendMessage` each one: `Push what is green now, each change as its own one-line commit, gate clean before and after the push. Start nothing new. Reply in one line: what is pushed, what is left, what you were in the middle of.` Not `TaskStop`: a stopped agent cannot push. Wait for the replies; each arrives as a report. An agent that has not answered after a few minutes is recorded as it is: check its branch with `git ls-remote --heads origin <branch>` and `gh pr view`, and write down what you find.
3. **Write `state.md` as a full handover**: the three steps of "Context nearly full", with what the replies said: for each in-flight job what is pushed, what is left, and the branch, worktree and PR it lives on. A background watcher, and an `orch-merge` still waiting for checks, end with the session: keep each under `## In flight` with what it waited for and what to do when it fires, so `/orch continue` can start it again.
4. **Tell the user it is safe to quit**, in one line: `state.md is a full handover and the agents pushed what was green. Safe to quit; /orch continue picks it up.` Name what did not get pushed: `Not pushed: <what>, it stays in <worktree path>.`

Do not say it is safe before every agent has replied or been recorded with its state: quitting kills an agent mid-push.

## /orch continue

Run it in a new session, or in this one after a stop. It turns the mode on when it is off, the same as `/orch`. Run these in order:

1. **Read the memory:** `<repo>/.ai/orchestrator/index.md`, `state.md` and the repo's `.claude/orch-project.md`, then the `plans/` files and `decisions.md` lines that the in-flight jobs cite. A `state.md` with nothing active: say so in one line and stop. A `state.md` that starts with a usage-cap pause line: the cap still rules (`pacing.md`), and nothing is dispatched until it says to carry on.
2. **Run the sweep.** The worktree of an in-flight item that the sweep keeps or flags (uncommitted files, a detached HEAD) is no question: it is where the takeover below continues. Do not ask about it.
3. **Check every item under `## In flight`**, and every open PR with its owning agent in `state.md`:
   - **Agent:** listed by `ListAgents`, or reached by `SendMessage` (also after it reported or was stopped)? "No transcript found" or not listed: it is dead. After a restart every agent is.
   - **Branch:** `git ls-remote --heads origin <branch>` against what the item says its work is; `git status` in its worktree for what was never pushed.
   - **PR:** `gh pr view <n> --json state,isDraft,headRefOid,mergeStateStatus,statusCheckRollup`. Merged or closed: finished. It leaves `state.md`, a `log.md` line says so, and the next sweep removes its worktree.
   - **Watcher** (`orch-watch`, `orch-merge`): started again when its wait still applies, dropped when its PR is merged or closed.
4. **Resume or take over.** An agent that can be reached gets a `SendMessage`: carry on with what is left, `git pull --ff-only` first when its branch moved. A dead agent's PR or worktree goes to a new `orch:worker`, as in `orch.md`, "One agent per PR, alive until merge": `isolation: "worktree"`, a brief that starts `Take over PR #<n>: worktree <path>, branch <branch>` (`Take over branch <branch>, no PR yet: worktree <path>` when there is none), then what is left from `state.md`, the log and the plan. A dead agent with nothing pushed and no worktree is dispatched again from its goal.
5. **Record and report.** Under `Agents: edge`, create the wake-ups that apply (`pacing.md`). Rewrite `state.md` with the new agent names and the cron ids, without what finished, append a `log.md` line, then report in a few lines: what runs again, what was taken over and why, what finished while the session was gone, and what is next (the first `## To do` item for the user, the first `## Up next` item for you). This report replaces the `Last time:` line.
