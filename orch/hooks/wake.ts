/**
 * A subagent that ends its turn to wait for a background command is woken by the engine when the command ends. Now and
 * then that wake never comes, and the agent stands still until someone sends it a message. These are the pure parts of
 * noticing that and saying it; what else counts as waiting is in `status.ts`.
 */

import type { ConversationRow } from './status'
import { WAKE_GRACE_MS } from './status'

const MAX_COMMAND = 160

/** The command that ended last of those an agent waits on: its output file, what it ran and when it ended. */
export type SleptThrough = { path: string; command: string; endedAt: number }

/** When an agent's last run (a turn of its loop) started and ended, as far as this load saw it. */
export type AgentRun = { startedAt?: number; endedAt?: number }

/** Whether a tool call of the agent has no answer yet: a permission prompt, or a command in the foreground. */
export function isInCall(rows: readonly ConversationRow[]): boolean {
  return rows.some(row => row.toolUses.some(use => use.text === undefined && use.result === undefined))
}

/** The command that ended last, of the output files `paths` with the time each ended in `ends`. */
export function lastEndedOf(rows: readonly ConversationRow[], paths: readonly string[], ends: readonly number[]): SleptThrough | null {
  const endedAt = Math.max(...ends)
  const path = paths[ends.indexOf(endedAt)]

  if (path === undefined) {
    return null
  }

  const uses = rows.flatMap(row => row.toolUses)
  // The call that launched it is the first whose answer names the file.
  const answer = [...uses, ...rows.flatMap(row => row.toolResults ?? [])].find(found => found.text?.includes(path))
  const command = uses.find(use => use.tool_use_id === answer?.tool_use_id)?.input?.command
  const line = typeof command === 'string' ? command.replace(/\s+/g, ' ').trim() : ''

  return { path, command: line.length > MAX_COMMAND ? `${line.slice(0, MAX_COMMAND - 1)}…` : line, endedAt }
}

/**
 * Whether an agent the host lists as waiting slept through the end at `endedAt`: no run of it started since, so nothing
 * woke it, and neither that end nor the last end of a run is under `WAKE_GRACE_MS` ago.
 */
export function hasSleptThrough(endedAt: number, run: AgentRun | undefined, now: number): boolean {
  return (run?.startedAt ?? 0) < endedAt && now - Math.max(endedAt, run?.endedAt ?? 0) >= WAKE_GRACE_MS
}

/** What the mod sends the agent; `ending` is the engine's closing line of the output, as `exited with code 0`. */
export function wakeText({ command, path }: SleptThrough, ending: string): string {
  return `orch mod (automatic, not your orchestrator): your background command ended (${ending}) and nothing woke you: \`${command}\`. Its output is in ${path}. Read it and go on with your task.`
}

/** What the orchestrator reads about it: whether the agent got the message, or it has to send one itself. */
export function stoodStillNote(
  agent: { id: string; description: string },
  { command }: SleptThrough,
  ending: string,
  sent: { isDelivered: boolean; reason?: string },
): string {
  const next = sent.isDelivered
    ? 'The mod has sent it that the command ended, so send it nothing.'
    : `The mod could not reach it (${sent.reason}): \`SendMessage\` it that the command ended.`

  return `orch mod: Agent stood still. Agent ${agent.id} ("${agent.description}") did not wake when its background command ended (${ending}): \`${command}\`. ${next}`
}
