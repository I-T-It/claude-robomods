/**
 * A message the user types into an agent's transcript view goes to that agent, not to the orchestrator. Typed to an
 * agent that has finished, it resumes the agent: `agent.spawn` with `resume`, with no tool call behind it (the
 * orchestrator's SendMessage carries that call's id). orch holds the first send of each such message to an orch
 * agent with a warning; the same message to the same agent sent again soon after goes through.
 */

import { isOwnDispatch } from './candidates'

export const TYPED_TO_AGENT_WARNING = 'Warning: you are not messaging the main session. Send again to ignore.'

/** How long a held message stays held: sent again later than this, it is warned about again. */
export const SEND_AGAIN_MS = 2 * 60_000

/** The message last held for each agent, by agent id. */
export type HeldMessages = ReadonlyMap<string, { text: string; at: number }>

/** The parts of an `agent.spawn` input that tell the user's own message to an agent apart. */
type Spawn = {
  tool_use_id: string
  subagentType: string
  resume?: { agentId: string }
  isTeammate?: true
  workflow?: unknown
}

/** Whether a spawn is the user's message typed into an orch agent's transcript view: a resume no tool call and no plugin made. */
export function isTypedToOrchAgent(spawn: Spawn, origin: { readonly plugin: string }): boolean {
  return (
    spawn.resume !== undefined &&
    spawn.tool_use_id === '' &&
    spawn.isTeammate === undefined &&
    spawn.workflow === undefined &&
    spawn.subagentType.startsWith('orch:') &&
    isOwnDispatch(origin)
  )
}

/**
 * Whether the message goes to the agent now: only when it is the one held for that agent and comes within
 * `SEND_AGAIN_MS`. A message that goes through is no longer held; any other is held in place of the agent's last.
 */
export function sendOrHold(
  held: HeldMessages,
  agentId: string,
  text: string,
  now: number,
): { isSent: boolean; held: HeldMessages } {
  const message = text.trim()
  const last = held.get(agentId)
  const next = new Map(held)

  if (last !== undefined && last.text === message && now - last.at <= SEND_AGAIN_MS) {
    next.delete(agentId)

    return { isSent: true, held: next }
  }

  next.set(agentId, { text: message, at: now })

  return { isSent: false, held: next }
}
