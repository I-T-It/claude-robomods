/**
 * The test buttons in the panel, as pure functions: which ones it shows (`buttonsToShow`), how wide they are drawn
 * (`labelWidthOf`), how a press starts a script (`pressCommandOf`), what is kept of its output (`keptOutputOf`), and what a
 * new load or session makes of a run it did not start (`withInterrupted`). What a press changes is in buttons.ts.
 */

import type { ButtonSet, RunningAgent, SavedButton, TestButton } from '../types'
import { buttonLabel, linesOf, NEW_BUTTON_STATE } from './buttons'

/** How long a script of a button may take. */
export const RUN_LIMIT_MS = 5 * 60_000
export const TOO_LONG = 'took longer than 5 minutes'
export const CHECKOUT_MOVED = 'the checkout moved, press Open'
/** The opener ended before it opened the app for the user, so a press would act on what they cannot see. */
export const OUT_OF_SIGHT = 'the app was left out of sight, press Open'

/** How much of a script's output is kept: this many of its last lines, each up to this many characters. */
export const KEPT_LINES = 20
const MAX_LINE = 300

/** The buttons for `head`, the commit of the test checkout, that their opener tried; none while it still works, so they appear together. */
export function buttonsToShow(set: ButtonSet | undefined, head: string | undefined, agents: readonly Pick<RunningAgent, 'id' | 'isWaitOver' | 'hasHandedBack'>[]): SavedButton[] {
  return set === undefined || agents.some(agent => agent.id === set.opener && agent.isWaitOver !== true && agent.hasHandedBack !== true)
    ? []
    : set.buttons.filter(button => button.triedAt !== null && button.commit === head)
}

/** The length of the longest text a button of these can have. A switch counts as off, the longer of its two, so that a press changes no width. */
export function labelWidthOf(buttons: readonly TestButton[]): number {
  return Math.max(0, ...buttons.map(button => [...buttonLabel(button, NEW_BUTTON_STATE)].length))
}

/** A label filled up with spaces to `width`. */
export const paddedLabel = (label: string, width: number): string => label + ' '.repeat(Math.max(0, width - [...label].length))

/** How a press runs a script: its text itself, never a file, as a file can be changed after the try. */
export const pressCommandOf = (script: string): string[] => ['bash', '-euo', 'pipefail', '-c', script]

export function keptOutputOf(output: string): string {
  return linesOf(output)
    .slice(-KEPT_LINES)
    .map(line => (line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}...` : line))
    .join('\n')
}

/** The set with every run that is still noted as running ended: the load or the session that started it is gone, and its script with it. */
export function withInterrupted(set: ButtonSet, at: number): ButtonSet {
  const states = Object.entries(set.states).map(([id, state]) => [id, state.isRunning ? { ...state, isRunning: false, lastRun: { at, isOk: false, output: 'interrupted' } } : state] as const)

  return { ...set, states: Object.fromEntries(states) }
}
