/**
 * The text orch hands the model: the rules on `/orch`, and the reminder after a compaction. The walkthrough
 * mod's rules ride along only when that mod is installed (the caller knows by its command); without it
 * both texts are what they were before the mod existed.
 */

/** The `/orch` context: a line saying where `<mod>` is, the orch rules and, with the mod installed, the walkthrough rules. */
export function rulesContextOf(root: string, rules: string, walkthroughRules: string | null): string {
  return [
    `The orch mod turned orchestrator mode on. <mod> is ${root}.`,
    'Follow these rules until the user runs /orch off:',
    '',
    rules,
    ...(walkthroughRules === null || walkthroughRules === '' ? [] : ['', walkthroughRules]),
  ].join('\n')
}

/** What the model is told after a compaction dropped the rules: where to read them again. */
export function compactionReminderOf(root: string, hasWalkthrough: boolean): string {
  const files = hasWalkthrough ? `${root}/rules/orch.md and ${root}/rules/walkthrough.md` : `${root}/rules/orch.md`

  return `orch mod: orchestrator mode is still on. Read the rules again from ${files} (<mod> is ${root}), then .ai/orchestrator/index.md and state.md, before the next action.`
}

/**
 * The `/orch stop` and `/orch stop now` context: where the steps are and what becomes of the running agents, so the
 * model runs them and starts nothing new.
 */
export function stopContextOf(root: string, isNow: boolean): string {
  const command = isNow ? '/orch stop now' : '/orch stop'
  const agents = isNow
    ? `TaskStop every running agent and every background watch this session started (orch-merge, orch-watch, gh pr checks --watch and the like), without waiting for a reply, end the apps and test servers those agents started with ${root}/bin/orch-app stop and nothing else, name what it leaves running in state.md, record from git and gh what is pushed and what is unpushed in which worktree`
    : 'let every running agent finish the job it started and wait for its report, however long it takes'

  return `The user ran ${command}. <mod> is ${root}. Follow "Stopping and continuing", "/orch stop", in ${root}/rules/orch.md: ${agents}, delete the edge check-in and resume crons that state.md lists, write state.md as a full handover, keep every worktree with unpushed work and name it to the user, then call the tool safe_to_quit (mcp__orch__safe_to_quit) and tell them it is safe to quit. Dispatch nothing new.`
}

/** The `/orch continue` context: where the steps are. With the mode just turned on, the rules come before it. */
export function continueContextOf(root: string): string {
  return `The user ran /orch continue. <mod> is ${root}. Follow "Stopping and continuing", "/orch continue", in ${root}/rules/orch.md: read the memory, run the sweep, check every item under ## In flight, resume the agents that are alive, take over the work of the dead ones, create the edge wake-ups that apply, report as news what finished and what was taken over, then say in one line what is next.`
}

/**
 * The `/orch agents <n>` and `/orch agents edge` context: where the rule is, and what the new setting asks of the next
 * dispatches. `limit` is the most agents at once, or `edge` for a pace set by the usage windows.
 */
export function agentsContextOf(root: string, limit: number | 'edge'): string {
  const intro = `The user ran /orch agents ${limit}. <mod> is ${root}. Follow "Agent count" in ${root}/rules/orch.md: write \`Agents: ${limit}\` at the top of state.md and a decisions.md line, say it in one line,`
  const scope = ` This paces work running in this session; work that only sits in a state.md handover waits for /orch continue or the user's go.`

  return limit === 'edge'
    ? `${intro} then run unattended on orch-pace (run with --agents N, N from ListAgents; act on its dispatch line, never work the pace out by hand): the 7-day window is spread on a budget line that rises to about 98% when it resets (under the line: run; over it: pause) and the 5-hour window stays under 85% while the user's other sessions are active, so orch spends what those sessions leave unused. With no user input keep going: on "dispatch: up to K agents" pull the next ready work (queued items, ready tickets by the user of an approved plan or board, reviews, merges of approved non-UI PRs) up to K at once, ramping up a few agents per turn and preferring small single-PR jobs; on "dispatch: 1 agent (catching up)" keep one agent working and start no second; on "dispatch: pause" start nothing new (the 7-day usage is over its line, or one agent would hit the 5-hour cap well before its reset) and let the running agents finish; while any agent works keep one recurring CronCreate check-in every 15 minutes, off the :00 and :30 marks, for stuck agents, orch-pace and scaling up or down, and CronDelete it when none works; on a pause delete it and create one one-shot CronCreate (recurring false) at orch-pace's "resume at", run orch-pace again when it fires and create another if still paused; keep the cron ids in state.md, /orch stop deletes them and /orch continue creates what applies; with more agents running than the line allows stop no agent: each finishes its job and nothing new starts until the line allows another. Build the recommended default and park every question as a file instead of waiting; UI PRs go to the click-through and then wait for the user's test; stop only when nothing is left or everything waits on the user, and report it as news when all work stopped; when the user returns say in one line what needs them first, as /orch briefing prints the rest. No fixed count applies; a usage cap still does.${scope}`
    : `${intro} then fit the count: with fewer than ${limit} agents running, dispatch more of the queued work now; with ${limit} or more, let every running agent finish and start nothing new until fewer than ${limit} run. Stop none.${scope}`
}

/**
 * The prompts that start the turn for `/orch`, `/orch stop`, `/orch stop now`, `/orch continue` and `/orch agents`: a
 * command's answer records its context but starts no turn, so without one the steps waited for the user's next message.
 */
export const ON_PROMPT = 'Orchestrator mode is on: load the memory, run the sweep, then announce it.'
export const STOP_PROMPT = 'Stop the orchestrator work: run the /orch stop steps.'
export const STOP_NOW_PROMPT = 'Stop the orchestrator work: run the /orch stop now steps.'
export const CONTINUE_PROMPT = 'Pick the orchestrator work up: run the /orch continue steps now.'
export const AGENTS_PROMPT = 'The agent count changed: record it and act on it now.'
