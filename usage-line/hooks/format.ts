import type { Limit, Snapshot } from '../types'
import { blend, type Stop } from './gradient'

export type Segment = { text: string; color?: string; isDim?: boolean; isBold?: boolean }

/** Fill colours from calm to alarming, plus the quiet parts of the line. */
export const COLOR = {
  idle: '#6fb89a',
  green: '#39d97a',
  lime: '#a8e05f',
  yellow: '#f2d14b',
  orange: '#ff9f43',
  red: '#ff5f5f',
  magenta: '#d16bff',
  violet: '#8a3ffc',
  blue: '#4fc3f7',
  copper: '#d9a441',
  track: '#2f4a3c',
  marker: '#e8fff0',
} as const

const FIVE_HOUR_MS = 5 * 60 * 60 * 1000
const SEVEN_DAY_MS = 7 * 24 * 60 * 60 * 1000

type GaugeType = 'context' | 'limit'

/** The fill colours in order; each takes over at the next threshold, the last at 100. */
const BANDS = [
  COLOR.idle,
  COLOR.green,
  COLOR.lime,
  COLOR.yellow,
  COLOR.orange,
  COLOR.red,
  COLOR.magenta,
  COLOR.violet,
] as const

/**
 * Context warns earlier than the limits: a filling window hurts at once,
 * a limit has more headroom before it matters.
 */
const THRESHOLDS: Record<GaugeType, readonly number[]> = {
  context: [8, 30, 55, 72, 85, 94, 100],
  limit: [10, 35, 55, 72, 83, 93, 100],
}

/**
 * The gradient's stops: each colour is reached exactly where its band begins,
 * so a figure shows the band's colour at the percentage that used to switch to it
 * and blends toward the next one from there.
 */
export const STOPS: Record<GaugeType, readonly Stop[]> = {
  context: BANDS.map((color, index) => [THRESHOLDS.context[index - 1] ?? 0, color] as const),
  limit: BANDS.map((color, index) => [THRESHOLDS.limit[index - 1] ?? 0, color] as const),
}

/** The colour of a band: jumps at each threshold. The fallback where a gradient cannot be drawn. */
export function colorForPercent(percent: number, type: GaugeType): string {
  const index = THRESHOLDS[type].findIndex(threshold => percent < threshold)

  return BANDS[index === -1 ? BANDS.length - 1 : index] ?? COLOR.violet
}

/** The colour blended smoothly between the stops by percentage; below 0 and above 100 it holds. */
export function colorFor(percent: number, type: GaugeType = 'limit'): string {
  return blend(STOPS[type], percent)
}

/**
 * Whether the surface can show the blends. The desktop, VS Code and mobile surfaces always can;
 * a terminal when it advertises truecolor or a 256-colour palette, since a 16-colour one
 * would snap every blend to a few ANSI colours and muddy them. The engine does not report
 * a terminal's colour depth, so this reads it from `COLORTERM` and `TERM`.
 */
export function hasGradient(surface: string, colorterm: string | undefined, term: string | undefined): boolean {
  if (surface !== 'terminal') {
    return true
  }

  return colorterm === 'truecolor' || colorterm === '24bit' || (term?.includes('256color') ?? false)
}

/** Usage against the share of the window already elapsed: ↓ slow, ~ on track, ↑ fast. */
export function pace(usedPercent: number, elapsedPercent: number): Segment {
  const ratio = usedPercent / Math.max(elapsedPercent, 0.1)

  if (ratio < 0.5) {
    return { text: '↓', color: COLOR.blue }
  }

  if (ratio < 1.1) {
    return { text: '~', color: COLOR.green }
  }

  return { text: '↑', color: ratio < 1.5 ? COLOR.yellow : COLOR.red }
}

export function elapsedPercent(resetsAtMs: number, periodMs: number, now: number): number {
  return Math.min(Math.max(((now - (resetsAtMs - periodMs)) / periodMs) * 100, 0), 100)
}

/**
 * A heavy-line gauge, `━━━━╸─────`, with half-cell resolution. A `┃` tick marks
 * `markerPercent`: on a limit, how much of the window has passed, so a fill
 * that runs past the tick is spending faster than time.
 */
export function bar(percent: number, width: number, color: string, markerPercent?: number): Segment[] {
  const halves = Math.round((Math.min(Math.max(percent, 0), 100) / 100) * width * 2)
  const cells: Segment[] = Array.from({ length: width }, (_, index) => {
    if (index * 2 + 2 <= halves) {
      return { text: '━', color }
    }

    return index * 2 + 1 === halves ? { text: '╸', color } : { text: '─', color: COLOR.track }
  })

  if (markerPercent !== undefined) {
    const index = Math.min(width - 1, Math.floor((markerPercent / 100) * width))
    cells[index] = { text: '┃', color: COLOR.marker }
  }

  return cells.reduce<Segment[]>((runs, cell) => {
    const last = runs.at(-1)

    if (last !== undefined && last.color === cell.color) {
      last.text += cell.text
    } else {
      runs.push({ ...cell })
    }

    return runs
  }, [])
}

export function formatRemaining(resetsAtMs: number, now: number): string {
  const remaining = resetsAtMs - now

  if (remaining <= 0) {
    return 'now'
  }

  const minutes = Math.floor(remaining / 60000)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)

  if (days > 0) {
    return hours % 24 > 0 ? `${days}d ${hours % 24}h` : `${days}d`
  }

  if (hours > 0) {
    return minutes % 60 > 0 ? `${hours}h ${minutes % 60}m` : `${hours}h`
  }

  return `${minutes}m`
}

export function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1)}M`
  }

  if (tokens >= 1_000) {
    return `${(tokens / 1_000).toFixed(1)}k`
  }

  return `${tokens}`
}

export function formatCost(usd: number, eurRate: number): string {
  const eur = usd * eurRate

  return eur < 0.01 ? '<€0.01' : `€${eur.toFixed(2)}`
}

/** How wide each gauge is drawn for the band's width; 0 draws the figures alone. */
export function barWidthFor(columns: number): number {
  if (columns >= 140) {
    return 12
  }

  return columns >= 100 ? 8 : 0
}

function label(text: string): Segment {
  return { text: `${text} `, isDim: true }
}

/** The fill colour for a figure: blended by percentage, or the band's colour where blends cannot be drawn. */
const fillColor = (percent: number, type: GaugeType, isGradient: boolean): string =>
  isGradient ? colorFor(percent, type) : colorForPercent(percent, type)

function limitGroup(
  limit: Limit,
  name: string,
  periodMs: number,
  barWidth: number,
  now: number,
  isGradient: boolean,
): Segment[] {
  const percent = Math.round(limit.percentUsed)
  const color = fillColor(percent, 'limit', isGradient)
  const resetsAtMs = limit.resetsAt === undefined ? NaN : Date.parse(limit.resetsAt)
  const hasReset = Number.isFinite(resetsAtMs)
  const elapsed = hasReset ? elapsedPercent(resetsAtMs, periodMs, now) : undefined

  return [
    label(name),
    ...(barWidth > 0 ? [...bar(percent, barWidth, color, elapsed), { text: ' ' }] : []),
    { text: `${percent}%`, color, isBold: true },
    ...(elapsed === undefined
      ? []
      : [
          { text: ' ' },
          pace(percent, elapsed),
          { text: ` ↻ ${formatRemaining(resetsAtMs, now)}`, isDim: true },
        ]),
  ]
}

/**
 * The gauges the band shows, in order; each group is a run of coloured segments.
 * The context gauge is always there, empty until the first reply reports a fill, so the band never vanishes.
 * `isGradient` blends the colours by percentage; off, they jump from band to band.
 */
export function buildGroups(
  snapshot: Snapshot | null,
  tokens: number,
  eurRate: number,
  now: number,
  barWidth: number,
  isGradient = true,
): Segment[][] {
  const groups: Segment[][] = []

  if (snapshot?.contextPercent === undefined) {
    groups.push([
      label('ctx'),
      ...(barWidth > 0 ? [...bar(0, barWidth, COLOR.idle), { text: ' ' }] : []),
      { text: '–', isDim: true },
    ])
  } else {
    const percent = Math.round(snapshot.contextPercent)
    const color = fillColor(percent, 'context', isGradient)
    const fill =
      snapshot.contextTokens !== undefined && snapshot.contextWindow !== undefined
        ? [{ text: ` ${formatTokens(snapshot.contextTokens)}/${formatTokens(snapshot.contextWindow)}`, isDim: true }]
        : []

    groups.push([
      label('ctx'),
      ...(barWidth > 0 ? [...bar(percent, barWidth, color), { text: ' ' }] : []),
      { text: `${percent}%`, color, isBold: true },
      ...fill,
    ])
  }

  const fiveHour = snapshot?.limits.find(limit => limit.kind === 'five_hour')
  if (fiveHour !== undefined) {
    groups.push(limitGroup(fiveHour, '5h', FIVE_HOUR_MS, barWidth, now, isGradient))
  }

  const sevenDay = snapshot?.limits.find(limit => limit.kind === 'seven_day')
  if (sevenDay !== undefined) {
    groups.push(limitGroup(sevenDay, '7d', SEVEN_DAY_MS, barWidth, now, isGradient))
  }

  if (tokens > 0) {
    groups.push([
      label('Σ'),
      { text: formatTokens(tokens), isBold: true },
      { text: ' tkn', isDim: true },
      ...(snapshot?.costUsd
        ? [{ text: ' · ', isDim: true }, { text: formatCost(snapshot.costUsd, eurRate), color: COLOR.copper, isBold: true }]
        : []),
    ])
  }

  return groups
}
