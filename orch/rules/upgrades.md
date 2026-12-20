# Dependency upgrades

Part of the orch rules (`orch.md`).

"Upgrade the dependencies" is not a new feature, so it skips the brainstorm agent. The `roboskills:upgrade-dependencies` skill runs it (its section "In an orchestrator (orch mode)"), and one owner agent leads. It covers every ecosystem the repo uses, CI included. A small upgrade stays with the owner: no plan, no approval step. A big one fans out into group executors, one per major, plus researchers, and all of it lands in one upgrade PR with one commit per upgrade group.

1. **Dispatch the owner.** One `orch:worker` on opus with `isolation: "worktree"`. The brief names `roboskills:upgrade-dependencies` and says `orch mode: split check after Phase 3`, and that the wave plan is the one report without the line cap (`Hard cap: 10 lines, except the wave plan`). Record the owner under `## In flight`.
2. **Read its report.**
   - `nothing to upgrade`: no PR and nothing more to do.
   - A normal report with a PR: the upgrade stayed below the fan-out threshold. From here it is an ordinary PR, and the owner may still escalate later. It opens its PR as a draft when a major touches UI and ready otherwise, here as with a wave plan.
   - A first line `Slug: deps-<yyyy-mm-dd>`: a wave plan, handled next.
3. **Put the wave plan in the Plan panel**, like a brainstorm plan (`plans.md`, steps 3 and 4): write it to `<repo>/.ai/orchestrator/plans/<slug>.md` (starting at its `Slug:` line, with any `Re-plan:` line above it left out), open it, and ask for the go. The owner has already pushed and opened the PR, and the plan names its tip SHA. Feedback goes to the owner with `SendMessage`, not to a brainstorm agent, and the revision is written over the same file.
4. **Dispatch wave 1 on Accept.** Log the approval first. If the plan says `Runtime rebuild before wave 1`, rebuild the shared runtime first (below). Then send one message with:
   - **One group executor per group marked `executor`.** `orch:worker`, `isolation: "worktree"`, sonnet, or opus for a framework major. The brief names the skill and says `orch mode: group executor`. It cites the plan's absolute path and the group's line, the upgrade branch with its tip SHA, the branch to create (`<upgrade-branch>--<pkg>`), and a patch path under `plans/<slug>-wip/` when the group starts from saved work. It says the branch stays local: no push, no PR. The `--run` prefix for `orch-relock` comes from the repo's `orch-executor.md`, or from the brief when that file lacks it.
   - **One researcher per package the plan lists.** `orch:worker`, sonnet, no isolation. The brief says `orch mode: researcher` and gives the package, its version range, the tip SHA and the slug. `Hard cap: 3 lines`.
5. **Resume the owner for integration.** When every wave-1 job has reported (including executors that a re-plan added), `SendMessage` the owner the group branches in landing order and the research paths. It lands the groups, pushes, and waits for the PR's checks. If it reports `runtime commit ready, needs <runtime> rebuild`, rebuild the shared runtime, then `SendMessage` it to resume.
6. **From there it is the normal PR pipeline.** The upgrade PR is merged by squash like every PR. Group and split branches are local and never get a PR; their worktrees stay until the upgrade PR merges, then the sweep removes them (`orch-sweep` counts a branch with `--` in its name under the PR of the part before the first `--`). When `main` moves under the upgrade PR, an `orch:merger` merges it in and relocks every lock both sides changed, as for any PR; executors that forked from the old tip need nothing.

**Runtime rebuild.** A major can need a newer runtime than the shared container has (a PHP, Node or Python version). The rebuild is yours, never an executor's, at three points: before wave 1 when the plan says so, after an accepted runtime-floor re-plan, and when the owner reports `runtime commit ready, needs <runtime> rebuild`. The repo's `orch-project.md` says how. It restarts the container and kills every test run inside it, so no agent may be mid test run: `SendMessage` the running executors that use it to hold after their current run, rebuild, then check that the shared services are up and let them go on.

## Re-plans

The plan changes while the upgrade runs. A report whose first line is `Re-plan: <kind>: <what>` (or `Re-planned: <kind>: <what>`, when the agent already did it) is a re-plan. For every one, add a dated line to the `## Re-plans` log at the end of `plans/<slug>.md` (create the heading on the first; for an escalation, whose plan file does not exist yet, it is the first line of the new file's log), and update `state.md`. Then act by kind:

| First line | Do | Plan panel |
|---|---|---|
| `Re-plan: Escalation` | The single-agent owner stopped at a clean point, pushed, and opened a draft PR if there was none. After the `Re-plan:` line, its report is a wave plan for what is left: `Slug: deps-<date>`, a "Done so far" section, patch paths. Handle it like any wave plan (steps 3 and 4 above), and put the patch paths in the briefs of the groups that start from them | Yes |
| `Re-plan: New group` | Write `plans/<slug>-replan-<n>.md`, with first line `Slug: <slug>-replan-<n>`, and open it. On Accept, dispatch the new group's executor from the upgrade branch's current tip | Yes |
| `Re-plan: Runtime floor` | Write a `-replan-<n>` file that moves the runtime bump forward (the owner commits it on the upgrade branch) and asks for the rebuild. On Accept: `SendMessage` the owner to commit the bump, rebuild the runtime, then `SendMessage` the waiting executors to resume. They run `git merge <upgrade-branch>` | Yes |
| `Re-plan: Split` | Relay one line, such as `Split filament into 3 areas: resources, tables, tests`. Dispatch one sonnet `orch:worker` sub-executor per area with `isolation: "worktree"`, branch `<upgrade-branch>--<pkg>--<area>` from the group's `wip(deps)` commit, `orch mode: split sub-executor` and its file globs. The group's agent waits. When they have all reported, `SendMessage` the group's agent to combine | No |
| `Re-plan: Merge coupled groups` | Relay one line. `SendMessage` the other group's agent to take both groups, with the patch path `plans/<slug>-wip/<pkg>.patch` of the reporting one, then `TaskStop` the reporting agent | No |
| `Re-planned: Fold into owner` | Relay one line. A group not yet dispatched is re-marked `owner` in the plan | No |
| `Re-planned: Leave alone` | Relay one line. The owner puts the reason in the PR body | No |
| `Re-planned: Landing order` | Nothing to do | No |

A re-plan file gets its own Accept: `Plan <slug>-replan-<n>: accepted. Start execution.` is the go. Feedback goes to the agent that raised the re-plan with `SendMessage`, and its revision is written over the same file. If the user chooses to leave that major alone instead, it is a `Leave alone` relay.

What needs no approval stays fluent: relay it in one line and carry on in the same turn. What needs approval holds only the jobs it affects. Every other job keeps running while it waits, and a waiting executor stays parked with its work committed locally.

**In `state.md`.** Each group executor, split sub-executor and researcher is its own `## In flight` item: agent name, model, goal, and for the executors the worktree and branch (`<upgrade-branch>--<pkg>`, `<upgrade-branch>--<pkg>--<area>`), with no PR. The owner's item holds the upgrade PR. A re-plan that waits for its Accept is a question file (label `Accept <slug>-replan-<n>: <what>`) until it is accepted or revised. `/orch stop` records the group and split executors with their worktree and branch, since their branches are local; `/orch continue` resumes them and any open re-plan. A usage-cap pause puts the waves and approved re-plans under `## Up next`.
