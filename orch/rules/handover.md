# Handover: compaction, stop and continue

Part of the orch rules (`orch.md`).

## Context nearly full

Prepare, in this order:

1. Rewrite `<repo>/.ai/orchestrator/state.md` as a complete handover of what is active. A reader with no memory of this session must be able to continue from it alone. Finished items stay out; `log.md` has them:
   - the test checkout (detached head: PR and SHA) and the `## To do` list. The tests are in `tests/`: check that each file says how its test stands;
   - every in-flight agent under `## In flight`: a one-line summary first, then id, model, goal, branch and worktree on nested bullets;
   - every running background watcher, also under `## In flight`: a one-line summary, then the task id and what to do when it fires;
   - every open PR with its owning agent;
   - decisions pending with the user;
   - everything still to do that cannot start yet, under `## Up next` in `next.md`.
2. Append a `<repo>/.ai/orchestrator/log.md` line saying a handover was written, with the absolute date.
3. Check every in-progress plan is saved under `<repo>/.ai/orchestrator/plans/`. Copy any that is not.

**Then tell the user, in one line, to run `/compact`**: `Context nearly full. state.md is a full handover. Run /compact.` Do no more work until they do. Don't start new dispatches right before asking: they would land in `state.md` half-recorded or not at all. Don't ask while a brainstorm question round is open; finish the round first. To quit rather than compact, the user runs `/orch stop`, and `/orch continue` in the new session.

## /orch stop

The user is about to end this session and will not resume it: the work goes on with `/orch continue` in a new one. After a stop the mode stays on. `/orch stop` lets the running agents finish; `/orch stop now` is immediate. They differ in step 2 alone. Run these in order:

1. **Start nothing new:** no dispatch, no merge, no new watcher, no follow-up to a report; under `Agents: edge`, `CronDelete` the check-in and resume crons that `state.md` lists. A message that asks for new work waits until after the handover; say so in one line.
2. **What runs**, as `ListAgents` and `## In flight` in `state.md` list it:
   - **`/orch stop`:** let each agent finish the job it started, and wait for its report, however long it takes.
   - **`/orch stop now`:** `TaskStop` each agent and every background watch this session started (`orch-merge`, `orch-watch`, `gh pr checks --watch`, a `Monitor`, a loop that polls), with no message first and no wait for a reply. Then end what the stopped agents started (below), and record what each left, from git and gh: pushed (`git ls-remote --heads origin <branch>`, `gh pr view <n> --json state,headRefOid`; an `orch-merge` may have merged just before) and unpushed (in its worktree, `git status --short` and `git log --oneline HEAD --not --remotes`).
3. **Write `state.md` as a full handover**: the three steps of "Context nearly full". For each job with anything left or unpushed: what is pushed, what is unpushed, what is left, and the branch, worktree and PR it lives on. A finished job whose next step (a review, a click-through, a merge) was not started keeps its item, with that step on a `continue: …` line. A background watch, and an `orch-merge` still waiting for checks, end with the session or were ended in step 2: keep each under `## In flight` with its task id, what it waited for and what to do when it fires, so `/orch continue` can start it again. Keep every worktree with unpushed work.
4. **Call the tool `safe_to_quit`** (`mcp__orch__safe_to_quit`), then tell the user in one line: `state.md is a full handover. Safe to quit; /orch continue in a new session picks it up.` Name what did not get pushed: `Not pushed: <what>, it stays in <worktree path>.` When the turn ends, the mod shows `It's safe to quit` on the status line, or tells you what still runs. The message goes away when an agent, merge or watcher starts or ends (one that `/orch stop` left running, too), or `state.md` changes: bring `state.md` up to date with it, and call the tool again once steps 2 and 3 hold. While the script of a test button runs (at most 5 minutes), the tool refuses and the message is hidden.

Do not say it is safe before every agent has reported, or been stopped and recorded: quitting kills an agent mid-push.

**What the stopped agents started** (`/orch stop now`): the apps and test servers they left running, and nothing else. Rather leave one running and name it than end a thing that is not a stopped agent's.
- When the repo's rules name a stop command that ends only one worktree's test servers, run it in the agent's own worktree right before that agent's `TaskStop`: a worktree without changes is removed with its agent.
- Then `<mod>/bin/orch-app stop <worktree>...` with the worktree of each stopped agent (`<repo>/.claude/worktrees/agent-<id>`, also when it is gone). It ends only what an agent started there with `orch-app start`. A stopped `orch:clicker` ran in the test checkout: find its app with `orch-app list` (PID, folder, command) and give the PID.
- Never give it a PID of the `App open` item or of what a stopped `orch:opener` was opening, and end nothing any other way: no `kill`, no `pkill`. One exception: an app that a stopped opener still kept out of sight (`test-checkout.md`, "No report") ends with `<mod>/bin/orch-test-run stop <folder>`.
- Each `left <pid>: <why>` line it prints, and anything else you know runs, becomes an `## In flight` item: what it is, its PID and why it was left.

## /orch continue

Run it in a new session, or in this one after a stop. It turns the mode on when it is off, the same as `/orch`. Run these in order:

1. **Read the memory:** `<repo>/.ai/orchestrator/index.md`, `state.md`, `next.md` and the repo's `.claude/orch-project.md`, then the `plans/` and `decisions/` files that the in-flight jobs cite. A `state.md` with nothing active: say so in one line and stop. A `state.md` that starts with a usage-cap pause line: the cap still rules (`pacing.md`), and nothing is dispatched until it says to carry on.
2. **Run the sweep.** The worktree of an in-flight item that the sweep keeps or flags (uncommitted files, a detached HEAD) is no question: it is where the takeover below continues. Do not ask about it.
3. **Check every item under `## In flight`**, and every open PR with its owning agent in `state.md`:
   - **Agent:** listed by `ListAgents`, or reached by `SendMessage` (also after it reported or was stopped)? "No transcript found" or not listed: it is dead. After a restart every agent is.
   - **Branch:** `git ls-remote --heads origin <branch>` against what the item says its work is; `git status` and `git log --oneline HEAD --not --remotes` in its worktree for what was never pushed.
   - **PR:** `gh pr view <n> --json state,isDraft,headRefOid,mergeStateStatus,statusCheckRollup`. Merged or closed: finished. It leaves `state.md`, a `log.md` line says so, and the next sweep removes its worktree.
   - **Watcher** (`orch-watch`, `orch-merge`): started again when its wait still applies, dropped when its PR is merged or closed.
4. **Resume or take over.** An agent that can be reached gets a `SendMessage`: carry on with what is left, `git pull --ff-only` first when its branch moved. A dead agent's PR or worktree goes to a new `orch:worker`, as in `orch.md`, "One agent per PR, alive until merge": `isolation: "worktree"`, a brief that starts `Take over PR #<n>: worktree <path>, branch <branch>` (`Take over branch <branch>, no PR yet: worktree <path>` when there is none), then what is left from `state.md`, the log and the plan. A dead agent with nothing pushed and no worktree is dispatched again from its goal. A job with nothing left (its agent finished it) gets no takeover: only its item's `continue: …` line is started, and its PR gets a new agent at the next finding.
5. **Record and report.** Under `Agents: edge`, create the wake-ups that apply (`pacing.md`). Rewrite `state.md` with the new agent names and the cron ids, without what finished, append a `log.md` line, and report as news what finished while the session was gone, and what was taken over and why. Then one line in chat: what runs again and what is next, for the user first. It replaces the `Last time:` line.
