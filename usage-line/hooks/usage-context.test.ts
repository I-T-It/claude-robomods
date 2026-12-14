import { describe, expect, test } from 'claude-code/testing'

import type { Snapshot, Steps } from '../types'
import {
  hasCrossed,
  KEPT_CONVERSATIONS,
  remember,
  stateBody,
  stateKey,
  stepsOf,
  usageLine,
  windowsOf,
} from './usage-context'

const NOW = Date.parse('2026-10-22T12:00:00Z')
const HOUR = 60 * 60 * 1000

const iso = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString()

/** A snapshot with the two limits at the given percentages, resetting 2d 21h and 3h 40m from NOW. */
const snapshot = (sevenDay?: number, fiveHour?: number): Snapshot => ({
  limits: [
    ...(sevenDay === undefined ? [] : [{ kind: 'seven_day', percentUsed: sevenDay, resetsAt: iso(69 * HOUR) }]),
    ...(fiveHour === undefined ? [] : [{ kind: 'five_hour', percentUsed: fiveHour, resetsAt: iso(3.5 * HOUR + 10 * 60 * 1000) }]),
  ],
})

const line = (sevenDay?: number, fiveHour?: number): string | undefined =>
  usageLine(windowsOf(snapshot(sevenDay, fiveHour)), NOW)

describe('the Usage line', () => {
  test('has exactly the agreed form', async () => {
    expect(line(63, 12)).toBe('Usage: 7-day 63% (resets in 2d 21h), 5-hour 12% (resets in 3h 40m)')
  })

  test('rounds the percentage the way the gauges do', async () => {
    expect(line(79.6, 12.4)).toBe('Usage: 7-day 80% (resets in 2d 21h), 5-hour 12% (resets in 3h 40m)')
    expect(line(0, 0)).toBe('Usage: 7-day 0% (resets in 2d 21h), 5-hour 0% (resets in 3h 40m)')
  })

  test('leaves out a window it has no reading for, and says nothing without any', async () => {
    expect(line(63)).toBe('Usage: 7-day 63% (resets in 2d 21h)')
    expect(line(undefined, 12)).toBe('Usage: 5-hour 12% (resets in 3h 40m)')
    expect(line()).toBeUndefined()
    expect(usageLine(windowsOf(null), NOW)).toBeUndefined()
  })

  test('does not guess: a nonsense or foreign limit is not a window', async () => {
    const odd: Snapshot = {
      limits: [
        { kind: 'seven_day', percentUsed: Number.NaN },
        { kind: 'spend_limit', percentUsed: 90, resetsAt: iso(HOUR) },
        { kind: 'five_hour', percentUsed: 30, resetsAt: iso(HOUR) },
      ],
    }

    expect(usageLine(windowsOf(odd), NOW)).toBe('Usage: 5-hour 30% (resets in 1h)')
  })

  test('keeps the percentage when the reset time is unknown or already past', async () => {
    const noReset: Snapshot = { limits: [{ kind: 'seven_day', percentUsed: 41 }] }
    const past: Snapshot = { limits: [{ kind: 'five_hour', percentUsed: 41, resetsAt: iso(-HOUR) }] }
    const garbled: Snapshot = { limits: [{ kind: 'five_hour', percentUsed: 41, resetsAt: 'soon' }] }

    expect(usageLine(windowsOf(noReset), NOW)).toBe('Usage: 7-day 41%')
    expect(usageLine(windowsOf(past), NOW)).toBe('Usage: 5-hour 41% (resets now)')
    expect(usageLine(windowsOf(garbled), NOW)).toBe('Usage: 5-hour 41%')
  })
})

describe('the 5-point crossing', () => {
  const steps = (sevenDay?: number, fiveHour?: number): Steps => stepsOf(windowsOf(snapshot(sevenDay, fiveHour)))

  test('steps are the percentage in fives, rounded down', async () => {
    expect(steps(0, 4)).toEqual({ sevenDay: 0, fiveHour: 0 })
    expect(steps(5, 79)).toEqual({ sevenDay: 1, fiveHour: 15 })
    expect(steps(100)).toEqual({ sevenDay: 20 })
  })

  test('a conversation never told hears the figures once', async () => {
    expect(hasCrossed(undefined, steps(63, 12))).toBe(true)
    expect(hasCrossed(undefined, steps())).toBe(false)
  })

  test('staying inside a step is not a crossing', async () => {
    expect(hasCrossed(steps(60, 10), steps(64, 14))).toBe(false)
    expect(hasCrossed(steps(60, 10), steps(60, 10))).toBe(false)
  })

  test('moving into another step, in either window, is', async () => {
    expect(hasCrossed(steps(64, 10), steps(65, 10))).toBe(true)
    expect(hasCrossed(steps(60, 14), steps(60, 15))).toBe(true)
    expect(hasCrossed(steps(60, 10), steps(60, 25))).toBe(true)
  })

  test('a window that reset (the figure fell into a lower step) is', async () => {
    expect(hasCrossed(steps(60, 96), steps(60, 2))).toBe(true)
  })

  test('a window that gained a reading is; one that lost it is not', async () => {
    expect(hasCrossed(steps(60), steps(60, 10))).toBe(true)
    expect(hasCrossed(steps(60, 10), steps(60))).toBe(true)
    expect(hasCrossed(steps(60, 10), steps())).toBe(false)
  })

  test('the cap an owner names is always announced: 79 to 80 crosses', async () => {
    expect(hasCrossed(steps(79), steps(80))).toBe(true)
    expect(hasCrossed(steps(75), steps(79))).toBe(false)
  })

  test('remember keeps the newest conversations and moves a told one to the end', async () => {
    let told: Record<string, Steps> = {}

    for (let index = 0; index < KEPT_CONVERSATIONS + 5; index++) {
      told = remember(told, `agent:${index}`, { sevenDay: index })
    }

    expect(Object.keys(told)).toHaveLength(KEPT_CONVERSATIONS)
    expect(told['agent:0']).toBeUndefined()
    expect(told[`agent:${KEPT_CONVERSATIONS + 4}`]).toEqual({ sevenDay: KEPT_CONVERSATIONS + 4 })

    told = remember(told, 'agent:10', { sevenDay: 99 })

    expect(Object.keys(told).at(-1)).toBe('agent:10')
    expect(told['agent:10']).toEqual({ sevenDay: 99 })
  })
})

describe('the state file', () => {
  test('holds the same windows as JSON, null for one without a reading', async () => {
    const windows = windowsOf(snapshot(63))

    expect(JSON.parse(stateBody(windows, NOW))).toEqual({
      updatedAt: '2026-10-22T12:00:00.000Z',
      sevenDay: { percent: 63, resetsAt: iso(69 * HOUR) },
      fiveHour: null,
    })
  })

  test('changes its key with the windows, not with the time', async () => {
    expect(stateKey(windowsOf(snapshot(63, 12)))).toBe(stateKey(windowsOf(snapshot(63, 12))))
    expect(stateKey(windowsOf(snapshot(63, 12)))).not.toBe(stateKey(windowsOf(snapshot(64, 12))))
  })
})
