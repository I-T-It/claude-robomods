import type { RunningAgent, Stop } from '../types'

/** The status line once a stop is complete, in the user's words. */
export const SAFE_TO_QUIT = "It's safe to quit"

export const SAFE_TO_QUIT_TOOL = {
  name: 'safe_to_quit',
  description:
    'Orchestrator mode: the last step of /orch stop and /orch stop now, called after state.md was written as a full handover. When the turn ends ' +
    `with nothing left running, the status line shows "${SAFE_TO_QUIT}". It goes away when an agent, merge or watcher starts or state.md changes: ` +
    'after a later change to state.md that keeps it a full handover, call this again.',
  inputSchema: { type: 'object', properties: {} },
} as const

export const SAFE_TO_QUIT_NOTED = `Noted. The status line shows "${SAFE_TO_QUIT}" when this turn ends, unless something still runs. A later change to state.md takes it away until you call this again.`

/** A background task of the session as the engine lists it at the end of a turn. */
export type RunningTask = { id: string; type: string; description: string; command?: string }

/** The background commands `/orch stop now` ends; `/orch stop` leaves them running, in the handover. */
const ENDED_BY_STOP_NOW = /\borch-(?:merge|watch)\b/

/**
 * What keeps a stop from being complete, one line each; empty when quitting breaks nothing. A background task the handover
 * names by its id may run: `/orch continue` starts it again. Not a merge or a watcher after `/orch stop now`, which ends those.
 */
export function stopBlockersOf(
  { isNow, handover }: { isNow: boolean; handover: string },
  found: { stateMd: string; agents: readonly RunningAgent[]; tasks: readonly RunningTask[] },
): string[] {
  const running = found.agents.filter(agent => agent.isWaitOver !== true).map(agent => `agent "${agent.description}" (${agent.id}) still runs`)
  const tasks = found.tasks.flatMap(task => {
    const name = `task ${task.id} (${task.command ?? task.description})`

    // The agent list has the subagents.
    if (task.type === 'subagent') {
      return []
    }

    if (isNow && ENDED_BY_STOP_NOW.test(task.command ?? '')) {
      return [`${name} still runs: TaskStop it`]
    }

    return handover.includes(task.id) ? [] : [`${name} runs and state.md does not name it`]
  })

  return [...running, ...tasks, ...(found.stateMd === handover ? [] : ['state.md changed since the handover'])]
}

/** What the model reads when it called the tool too early. */
export function notSafeText(blockers: readonly string[]): string {
  return `orch: it is not safe to quit yet, so the status line does not say so: ${blockers.join('; ')}. Finish the stop, bring state.md up to date, call safe_to_quit again, and correct what you told the user.`
}
