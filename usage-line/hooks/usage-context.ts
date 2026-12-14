import type { Limit, Snapshot, Steps, Window, Windows } from '../types'
import { formatRemaining } from './format'

/** The model hears about a change once a window moves into another band of this many points. */
export const STEP_POINTS = 5

/** Conversations whose steps are remembered; the oldest are forgotten, which costs a subagent one repeated line. */
export const KEPT_CONVERSATIONS = 50

/** Where the main conversation's steps are kept; a subagent's are under `agent:<id>`. */
export const MAIN = 'main'

/** The state file's name inside `<config dir>/plugins/data/usage-line/`. */
export const STATE_FILE = 'usage.json'

/** A window the engine has a reading for; one it has none for, or a nonsense one, is left out, never guessed. */
function windowOf(limit: Limit | undefined): Window | undefined {
  if (limit === undefined || !Number.isFinite(limit.percentUsed)) {
    return undefined
  }

  const percent = Math.max(0, Math.round(limit.percentUsed))

  return limit.resetsAt === undefined ? { percent } : { percent, resetsAt: limit.resetsAt }
}

export function windowsOf(snapshot: Snapshot | null): Windows {
  const sevenDay = windowOf(snapshot?.limits.find(limit => limit.kind === 'seven_day'))
  const fiveHour = windowOf(snapshot?.limits.find(limit => limit.kind === 'five_hour'))

  return { ...(sevenDay && { sevenDay }), ...(fiveHour && { fiveHour }) }
}

function part(name: string, window: Window, now: number): string {
  const resetsAtMs = window.resetsAt === undefined ? NaN : Date.parse(window.resetsAt)

  if (!Number.isFinite(resetsAtMs)) {
    return `${name} ${window.percent}%`
  }

  const remaining = formatRemaining(resetsAtMs, now)

  return `${name} ${window.percent}% (resets ${remaining === 'now' ? remaining : `in ${remaining}`})`
}

/**
 * The one line Claude's context gets, for example
 * `Usage: 7-day 63% (resets in 2d 21h), 5-hour 12% (resets in 3h 40m)`.
 * A window without a reading is left out of it, and without any there is no line.
 */
export function usageLine(windows: Windows, now: number): string | undefined {
  const parts = [
    ...(windows.sevenDay ? [part('7-day', windows.sevenDay, now)] : []),
    ...(windows.fiveHour ? [part('5-hour', windows.fiveHour, now)] : []),
  ]

  return parts.length === 0 ? undefined : `Usage: ${parts.join(', ')}`
}

export function stepsOf(windows: Windows): Steps {
  return {
    ...(windows.sevenDay && { sevenDay: Math.floor(windows.sevenDay.percent / STEP_POINTS) }),
    ...(windows.fiveHour && { fiveHour: Math.floor(windows.fiveHour.percent / STEP_POINTS) }),
  }
}

/**
 * Whether a conversation should be told again: a window moved into another 5-point step since its last line
 * (up, or down when a window reset), or has a reading it did not have then. A conversation that was never told
 * counts as crossed, so each subagent hears the figures once and then only about changes.
 */
export function hasCrossed(last: Steps | undefined, current: Steps): boolean {
  if (current.sevenDay === undefined && current.fiveHour === undefined) {
    return false
  }

  if (last === undefined) {
    return true
  }

  return current.sevenDay !== last.sevenDay || current.fiveHour !== last.fiveHour
}

/** What `told` becomes after a conversation was told `steps`: its entry replaced, the oldest dropped past the cap. */
export function remember(told: Record<string, Steps>, conversation: string, steps: Steps): Record<string, Steps> {
  const { [conversation]: _replaced, ...others } = told
  const kept = Object.entries({ ...others, [conversation]: steps }).slice(-KEPT_CONVERSATIONS)

  return Object.fromEntries(kept)
}

/**
 * The state file's content, for scripts: the same two windows the line carries, with their reset times as the
 * engine reported them, and when the file was written. A window without a reading is `null`.
 */
export function stateBody(windows: Windows, now: number): string {
  return `${JSON.stringify(
    { updatedAt: new Date(now).toISOString(), sevenDay: windows.sevenDay ?? null, fiveHour: windows.fiveHour ?? null },
    null,
    2,
  )}\n`
}

/** What changes the file: the windows, not the time of writing. */
export function stateKey(windows: Windows): string {
  return JSON.stringify([windows.sevenDay ?? null, windows.fiveHour ?? null])
}
