import type { Handover, RunningAgent, Stop } from '../types'

/** The status line once a stop is complete, in the user's words. */
export const SAFE_TO_QUIT = "It's safe to quit"

export const SAFE_TO_QUIT_TOOL = {
  name: 'safe_to_quit',
  description:
    'Orchestrator mode: the last step of /orch stop and /orch stop now, called after state.md was written as a full handover. When the turn ends ' +
    `with nothing left running, the status line shows "${SAFE_TO_QUIT}". It goes away when an agent, merge or watcher starts or ends or state.md changes: ` +
    'bring state.md up to date then, and call this again. It is hidden while the script of a test button runs, and back when that is over.',
  inputSchema: { type: 'object', properties: {} },
} as const

export const SAFE_TO_QUIT_NOTED = `Noted. The status line shows "${SAFE_TO_QUIT}" when this turn ends, unless something still runs. An agent, merge or watcher that starts or ends, or a change to state.md, takes it away: bring state.md up to date then, and call this again.`

/** A background task of the session as the engine lists it at the end of a turn. */
export type RunningTask = { id: string; type: string; description: string; command?: string }

/**
 * The background commands that wait for something, which `/orch stop now` ends; `/orch stop` leaves them running, in the
 * handover. A build or a server with a watch mode is none.
 */
const WAITING_COMMAND = /\borch-(?:merge|watch)\b|\bgh\s+pr\s+checks\b.*\s--watch\b|\bgh\s+run\s+watch\b|\b(?:until|while)\b[^]*\bsleep\b|\btail\s+-[fF]\b/

/** Whether something started or ended once `state.md` was written, so that the handover does not know it. */
export function isOutdated(handover: Handover, lastChange: Stop['lastChange']): boolean {
  return lastChange !== null && lastChange.at >= handover.writtenAt
}

/** The task a notification of the engine is about, for a reader. */
export function notifiedTaskOf(text: string): string | null {
  return /<task-id>([\w-]+)<\/task-id>/.exec(text)?.[1] ?? null
}

/**
 * What keeps a stop from being complete, one line each; empty when quitting breaks nothing. A background task the handover
 * names by its id may run: `/orch continue` starts it again. Not a merge or a watch after `/orch stop now`, which ends those.
 */
export function stopBlockersOf(
  { isNow, handover }: { isNow: boolean; handover: Handover },
  found: { stateMd: string; lastChange: Stop['lastChange']; agents: readonly RunningAgent[]; tasks: readonly RunningTask[] },
): string[] {
  const running = found.agents.filter(agent => agent.isWaitOver !== true).map(agent => `agent "${agent.description}" (${agent.id}) still runs`)
  const tasks = found.tasks.flatMap(task => {
    const name = `task ${task.id} (${task.command ?? task.description})`

    // The agent list has the subagents.
    if (task.type === 'subagent') {
      return []
    }

    if (isNow && (task.type === 'monitor' || WAITING_COMMAND.test(task.command ?? ''))) {
      return [`${name} still runs: TaskStop it`]
    }

    return handover.text.includes(task.id) ? [] : [`${name} runs and state.md does not name it`]
  })

  const outdated = isOutdated(handover, found.lastChange) ? [`${found.lastChange?.what} after state.md was written`] : []

  return [...running, ...tasks, ...outdated, ...(found.stateMd === handover.text ? [] : ['state.md changed since the handover'])]
}

/** What the model reads when it called the tool while the script of a test button runs, which ends by itself. */
export const pressRunsText = (label: string): string =>
  `The user pressed the test button "${label}" and its script still runs: quitting would cut it off. It takes at most 5 minutes; call this again once it is over.`

/** What the model reads when it called the tool too early. */
export function notSafeText(blockers: readonly string[]): string {
  return `orch: it is not safe to quit yet, so the status line does not say so: ${blockers.join('; ')}. Finish the stop, bring state.md up to date, call safe_to_quit again, and correct what you told the user.`
}
