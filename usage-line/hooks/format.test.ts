import { describe, expect, test } from 'claude-code/testing'

import {
  bar,
  barWidthFor,
  buildGroups,
  colorFor,
  colorForPercent,
  COLOR,
  elapsedPercent,
  formatCost,
  formatRemaining,
  formatTokens,
  hasGradient,
  pace,
  STOPS,
} from './format'
import { toOklch } from './gradient'

const HOUR = 60 * 60 * 1000
const NOW = Date.parse('2026-10-12T12:00:00Z')
const TYPES = ['context', 'limit'] as const
const PERCENTS = Array.from({ length: 101 }, (_, percent) => percent)

const joined = (segments: { text: string }[]): string => segments.map(segment => segment.text).join('')

/** WCAG relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(index => {
    const channel = parseInt(hex.slice(index, index + 2), 16) / 255

    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })

  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}

/** Contrast of a colour on the dark terminal background `#1e1e1e`. */
const contrast = (hex: string): number => (luminance(hex) + 0.05) / (luminance('#1e1e1e') + 0.05)

/** The shortest signed way round the hue circle, in degrees. */
const turn = (from: number, to: number): number => ((to - from + 540) % 360) - 180

describe('format', () => {
  test('context warns earlier than the limits', async () => {
    expect(colorForPercent(9, 'context')).toBe(COLOR.green)
    expect(colorForPercent(9, 'limit')).toBe(COLOR.idle)
    expect(colorForPercent(90, 'context')).toBe(COLOR.red)
    expect(colorForPercent(100, 'limit')).toBe(COLOR.violet)
  })

  test('the gradient sits exactly on the palette at each stop', async () => {
    expect(STOPS.context).toEqual([
      [0, COLOR.idle],
      [8, COLOR.green],
      [30, COLOR.lime],
      [55, COLOR.yellow],
      [72, COLOR.orange],
      [85, COLOR.red],
      [94, COLOR.magenta],
      [100, COLOR.violet],
    ])
    expect(STOPS.limit.map(([percent]) => percent)).toEqual([0, 10, 35, 55, 72, 83, 93, 100])
    expect(STOPS.limit.map(([, color]) => color)).toEqual(STOPS.context.map(([, color]) => color))

    for (const type of TYPES) {
      for (const [percent, color] of STOPS[type]) {
        expect(colorFor(percent, type)).toBe(color)
      }
    }
  })

  test('between two stops the colour is a blend, not either neighbour', async () => {
    const blend = colorFor(63.5, 'context')

    expect(blend).toMatch(/^#[0-9a-f]{6}$/)
    expect(blend).not.toBe(COLOR.yellow)
    expect(blend).not.toBe(COLOR.orange)
    expect(toOklch(blend).l).toBeGreaterThan(toOklch(COLOR.orange).l)
    expect(toOklch(blend).l).toBeLessThan(toOklch(COLOR.yellow).l)
    expect(colorFor(41, 'limit')).not.toBe(colorFor(42, 'limit'))
  })

  test('the hue turns one way from calm to alarming, through red into violet', async () => {
    for (const type of TYPES) {
      const start = toOklch(colorFor(0, type)).h
      let previous = start
      let travelled = 0

      for (const percent of PERCENTS.slice(1)) {
        const hue = toOklch(colorFor(percent, type)).h
        const step = turn(previous, hue)

        // 8-bit channels wobble the measured hue by under a degree.
        expect(step).toBeLessThanOrEqual(1)
        travelled -= step
        previous = hue
      }

      // Idle teal to violet the long way, through yellow and red: about 230 degrees.
      expect(travelled).toBeGreaterThan(200)
    }
  })

  test('the stops step the hue down strictly', async () => {
    for (const type of TYPES) {
      const hues = STOPS[type].map(([, color]) => toOklch(color).h)

      hues.slice(1).forEach((hue, index) => {
        expect(turn(hues[index] ?? 0, hue)).toBeLessThan(0)
      })
    }
  })

  test('below 0 and above 100 the colour holds at its end', async () => {
    for (const type of TYPES) {
      expect(colorFor(-1, type)).toBe(COLOR.idle)
      expect(colorFor(-Infinity, type)).toBe(COLOR.idle)
      expect(colorFor(NaN, type)).toBe(COLOR.idle)
      expect(colorFor(100.1, type)).toBe(COLOR.violet)
      expect(colorFor(250, type)).toBe(COLOR.violet)
      expect(colorFor(Infinity, type)).toBe(COLOR.violet)
    }
  })

  test('a limit is the default, and warns later than the context', async () => {
    expect(colorFor(20)).toBe(colorFor(20, 'limit'))
    expect(colorFor(20, 'context')).not.toBe(colorFor(20, 'limit'))
  })

  test('every blend stays readable on a dark background', async () => {
    for (const type of TYPES) {
      for (const percent of PERCENTS) {
        const color = colorFor(percent, type)

        expect(color).toMatch(/^#[0-9a-f]{6}$/)
        expect(contrast(color)).toBeGreaterThanOrEqual(3)
        // Violet is the darkest anchor; no blend dips below it.
        expect(toOklch(color).l).toBeGreaterThanOrEqual(toOklch(COLOR.violet).l - 0.005)
      }
    }
  })

  test('only a terminal short on colours falls back to the bands', async () => {
    expect(hasGradient('terminal', 'truecolor', 'xterm')).toBe(true)
    expect(hasGradient('terminal', '24bit', undefined)).toBe(true)
    expect(hasGradient('terminal', undefined, 'xterm-256color')).toBe(true)
    expect(hasGradient('terminal', undefined, 'xterm')).toBe(false)
    expect(hasGradient('terminal', undefined, 'linux')).toBe(false)
    expect(hasGradient('terminal', undefined, undefined)).toBe(false)
    expect(hasGradient('desktop', undefined, undefined)).toBe(true)
    expect(hasGradient('vscode', undefined, 'dumb')).toBe(true)
    expect(hasGradient('mobile', undefined, undefined)).toBe(true)
  })

  test('pace compares usage with the elapsed share of the window', async () => {
    const elapsed = elapsedPercent(NOW + 2.5 * HOUR, 5 * HOUR, NOW)

    expect(elapsed).toBe(50)
    expect(pace(10, elapsed).text).toBe('↓')
    expect(pace(50, elapsed).text).toBe('~')
    expect(pace(60, elapsed).color).toBe(COLOR.yellow)
    expect(pace(90, elapsed).color).toBe(COLOR.red)
  })

  test('a gauge fills in half cells and ticks the elapsed share', async () => {
    expect(joined(bar(0, 10, COLOR.green))).toBe('──────────')
    expect(joined(bar(45, 10, COLOR.green))).toBe('━━━━╸─────')
    expect(joined(bar(100, 10, COLOR.green))).toBe('━━━━━━━━━━')
    expect(joined(bar(20, 10, COLOR.green, 50))).toBe('━━───┃────')
    expect(bar(20, 10, COLOR.green, 50).map(segment => segment.color)).toEqual([
      COLOR.green,
      COLOR.track,
      COLOR.marker,
      COLOR.track,
    ])
  })

  test('gauges narrow with the band and drop out when it is tight', async () => {
    expect(barWidthFor(200)).toBe(12)
    expect(barWidthFor(120)).toBe(8)
    expect(barWidthFor(80)).toBe(0)
  })

  test('remaining time, tokens and cost read in their short form', async () => {
    expect(formatRemaining(NOW + 26 * HOUR, NOW)).toBe('1d 2h')
    expect(formatRemaining(NOW + 90 * 60 * 1000, NOW)).toBe('1h 30m')
    expect(formatRemaining(NOW - 1, NOW)).toBe('now')
    expect(formatTokens(1_234_567)).toBe('1.2M')
    expect(formatTokens(4_500)).toBe('4.5k')
    expect(formatCost(0.005, 0.9)).toBe('<€0.01')
    expect(formatCost(2, 0.9)).toBe('€1.80')
  })

  test('the band holds each figure the engine has, in order', async () => {
    const snapshot = {
      contextPercent: 41.6,
      contextTokens: 83_200,
      contextWindow: 200_000,
      limits: [
        { kind: 'seven_day', percentUsed: 20, resetsAt: new Date(NOW + 3 * 24 * HOUR).toISOString() },
        { kind: 'five_hour', percentUsed: 12.4 },
      ],
      costUsd: 3,
    }

    expect(buildGroups(snapshot, 52_000, 0.9, NOW, 0).map(joined)).toEqual([
      'ctx 42% 83.2k/200.0k',
      '5h 12%',
      '7d 20% ↓ ↻ 3d',
      'Σ 52.0k tkn · €2.70',
    ])
    expect(joined(buildGroups(snapshot, 0, 0.9, NOW, 8)[2] ?? [])).toBe('7d ━╸──┃─── 20% ↓ ↻ 3d')
  })

  test('the figure and its gauge take the gradient, or the bands where it is off', async () => {
    const snapshot = {
      contextPercent: 62,
      limits: [{ kind: 'five_hour', percentUsed: 40 }],
    }
    const colors = (groups: ReturnType<typeof buildGroups>, text: RegExp): (string | undefined)[] =>
      groups.flatMap(group => group.filter(segment => text.test(segment.text)).map(segment => segment.color))

    const smooth = buildGroups(snapshot, 0, 0.9, NOW, 8)
    const banded = buildGroups(snapshot, 0, 0.9, NOW, 8, false)

    expect(colors(smooth, /^62%$/)).toEqual([colorFor(62, 'context')])
    expect(colors(smooth, /^40%$/)).toEqual([colorFor(40, 'limit')])
    expect(colors(smooth, /^━/)).toEqual([colorFor(62, 'context'), colorFor(40, 'limit')])
    expect(colors(banded, /^62%$/)).toEqual([colorForPercent(62, 'context')])
    expect(colors(banded, /^40%$/)).toEqual([colorForPercent(40, 'limit')])
    expect(colors(banded, /^━/)).toEqual([colorForPercent(62, 'context'), colorForPercent(40, 'limit')])
    expect(colors(smooth, /^62%$/)).not.toEqual(colors(banded, /^62%$/))
  })

  test('an empty context gauge holds the band before the first reply', async () => {
    expect(buildGroups(null, 0, 0.9, NOW, 8).map(joined)).toEqual(['ctx ──────── –'])
    expect(buildGroups({ limits: [] }, 0, 0.9, NOW, 0).map(joined)).toEqual(['ctx –'])
  })
})
