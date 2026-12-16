import type { PlanComment, PlanOffer } from '../types'
import { blocksOf, plainOf } from './plan-changes'
import type { Change, ChangedSection, Part } from './plan-changes'

/**
 * Comments on parts of a plan, for the Plan panel. The engine gives the text the user selected and not where it is, so it is
 * looked up in the plan: by its letters and digits alone, since the panel draws no markdown marks, wraps lines and puts
 * rules around a table.
 */

/** A stretch of the plan, or of the changes as shown: its letters, the lines it is on (null for removed text) and its heading. */
type Stretch = { letters: string; line: number | null; endLine: number | null; section: string; parts?: readonly Part[] }

/** Where a commented text is in the plan as it is now. */
export type Spot = { line: number; endLine: number; section: string }

/** The letters and digits of a text. The number of a list item is left out, as markdown may count on from another, and so is the address of a link. */
function lettersOf(text: string): string {
  return text
    .split('\n')
    .map(line =>
      line
        .replace(/\]\([^)]*\)/g, ']')
        .replace(/\(https?:\/\/[^)\s]*\)/g, '')
        .replace(/^[^\p{L}\p{N}]*\d+[.)]\s+/u, '')
        .replace(/[^\p{L}\p{N}]+/gu, ''),
    )
    .join('')
}

/** The plan looked in last: one drawing of the panel looks up every comment in the same one. */
let lastPlan: { plan: string; stretches: Stretch[] } = { plan: '', stretches: [] }

function stretchesOfPlan(plan: string): Stretch[] {
  if (lastPlan.plan === plan) {
    return lastPlan.stretches
  }

  let section = ''
  const stretches = blocksOf(plan).flatMap(block => {
    section = block.kind === 'heading' ? plainOf(block) : section

    return block.text.split('\n').flatMap((text, at) => {
      const isFence = block.kind === 'code' && /^\s*(```|~~~)/.test(text)

      return isFence ? [] : [{ letters: lettersOf(text), line: block.line + at, endLine: block.line + at, section }]
    })
  })

  lastPlan = { plan, stretches }

  return stretches
}

const textOf = (parts: readonly Part[]): string => parts.map(part => part.text).join('\n')
/** The words of a reworded text that are in the plan now. */
const nowOf = (parts: readonly Part[]): string => parts.filter(part => part.kind !== 'removed').map(part => part.text).join(' ')

function stretchesOfChanges(sections: readonly ChangedSection[]): Stretch[] {
  return sections.flatMap(({ heading, marker, line, changes }) => {
    const section = nowOf(heading) || textOf(heading)
    const stretch = (parts: readonly Part[], number: string, from: number | null, to: number | null) => ({
      letters: lettersOf(`${number} ${textOf(parts)}`),
      line: from,
      endLine: to,
      section,
      parts,
    })

    return [stretch(heading, marker, line, line), ...changes.map(change => stretch(change.parts, change.marker, change.line, change.endLine))]
  })
}

/** Every place `text` is in the stretches: the one it starts in and the one it ends in. */
function find(stretches: readonly Stretch[], text: string): { first: Stretch; last: Stretch }[] {
  const letters = lettersOf(text)
  const all = stretches.map(stretch => stretch.letters).join('')
  const found: { first: Stretch; last: Stretch }[] = []
  const stretchAt = (position: number) => {
    let end = 0

    return stretches.find(stretch => (end += stretch.letters.length) > position)
  }

  for (let at = letters === '' ? -1 : all.indexOf(letters); at !== -1; at = all.indexOf(letters, at + letters.length)) {
    const [first, last] = [stretchAt(at), stretchAt(at + letters.length - 1)]

    if (first !== undefined && last !== undefined) {
      found.push({ first, last })
    }
  }

  return found
}

/** The selected text as a quote: without the rules of a table, the marks of the changes view and the padding. */
function quoteOf(selected: string, isInChanges: boolean): string {
  return selected
    .split('\n')
    .filter(line => /[\p{L}\p{N}]/u.test(line))
    .map(line => line.replace(/^[\s│]+|[\s│]+$/g, '').replace(isInChanges ? /^[+~-]\s+/ : '', '').replace(/\s+/g, ' '))
    .join('\n')
}

/**
 * What the panel offers to comment on for the text the user selected, or null when that is not from what it shows: the whole
 * plan, or `changes`. `count` is how often the text is in there; from two it is not clear which one was meant. Where the
 * selection held words that were taken out, the quote is the reworded text as it is now.
 */
export function offerOf(shown: { plan: string; changes: readonly ChangedSection[] | null }, selected: string): PlanOffer | null {
  const found = find(shown.changes === null ? stretchesOfPlan(shown.plan) : stretchesOfChanges(shown.changes), selected)
  const { first, last } = found[0] ?? {}

  if (first === undefined) {
    return null
  }

  const quote = quoteOf(selected, shown.changes !== null)
  const isNow = find(stretchesOfPlan(shown.plan), quote).some(
    ({ first: { line } }) => line !== null && first.line !== null && first.endLine !== null && line >= first.line && line <= first.endLine,
  )
  const isMixed = !isNow && first === last && first.line !== null && first.parts !== undefined

  return { quote: isMixed ? nowOf(first.parts ?? []) : quote, line: first.line, section: first.section, count: found.length }
}

/**
 * Where a comment's text is in the plan now: in the section it was made in when the text is there, else the nearest to its
 * line. Null when the text changed or is gone, or was removed text when the comment was made.
 */
export function spotOf(plan: string, comment: PlanComment): Spot | null {
  const { line, section } = comment

  if (line === null) {
    return null
  }

  const found = find(stretchesOfPlan(plan), comment.quote).map(({ first, last }) => ({ line: first.line ?? 0, endLine: last.line ?? 0, section: first.section }))
  const own = found.filter(spot => spot.section === section)
  const [nearest] = (own.length > 0 ? own : found).sort((a, b) => Math.abs(a.line - line) - Math.abs(b.line - line))

  return nearest ?? null
}

/**
 * The plan cut after each paragraph, list item or table that has comments, with those comments: markdown is drawn a piece at a
 * time, so they can show in between. A comment whose text is gone comes under its heading, or on top when that is gone too.
 */
export function piecesOf(plan: string, comments: readonly PlanComment[]): { text: string; comments: PlanComment[] }[] {
  const lines = plan.split('\n')
  const blocks = blocksOf(plan)
  const cuts = new Map<number, PlanComment[]>()
  // An item under another one, and a row of the same table, can't be cut off from what is above it.
  const isCutOff = (at: number) => !/^\s/.test(blocks[at]?.text ?? '') && !(blocks[at]?.kind === 'row' && blocks[at - 1]?.kind === 'row')

  for (const comment of comments) {
    const spot = spotOf(plan, comment)
    const at =
      spot === null
        ? blocks.findIndex(block => block.kind === 'heading' && plainOf(block) === comment.section)
        : blocks.findLastIndex(block => block.line <= spot.endLine)
    let next = at + 1

    while (at !== -1 && next < blocks.length && !isCutOff(next)) {
      next += 1
    }

    const cut = at === -1 ? 0 : (blocks[next]?.line ?? lines.length + 1) - 1

    cuts.set(cut, [...(cuts.get(cut) ?? []), comment])
  }

  const ends = [...cuts.keys()].sort((a, b) => a - b)
  const pieces = ends.map((end, at) => ({ text: lines.slice(ends[at - 1] ?? 0, end).join('\n'), comments: cuts.get(end) ?? [] }))
  const rest = lines.slice(ends.at(-1) ?? 0).join('\n')

  return rest.trim() === '' && pieces.length > 0 ? pieces : [...pieces, { text: rest, comments: [] }]
}

/** The comments on each change of the changes view, and the ones on a part of the plan it does not show. */
export function commentsInChanges(
  sections: readonly ChangedSection[],
  plan: string,
  comments: readonly PlanComment[],
): { of: Map<Change, PlanComment[]>; rest: PlanComment[] } {
  const changes = sections.flatMap(section => section.changes)
  const placed = new Map<Change, PlanComment[]>()
  const rest: PlanComment[] = []

  for (const comment of comments) {
    const spot = spotOf(plan, comment)
    const change = changes.find(({ line, endLine, parts }) =>
      line === null || endLine === null
        ? spot === null && lettersOf(textOf(parts)).includes(lettersOf(comment.quote))
        : spot !== null && line <= spot.endLine && spot.endLine <= endLine,
    )

    if (change === undefined) {
      rest.push(comment)
    } else {
      placed.set(change, [...(placed.get(change) ?? []), comment])
    }
  }

  return { of: placed, rest }
}

/** A text on one line of the panel, cut to `length`. */
export function shortOf(text: string, length: number): string {
  const line = text.replace(/\s+/g, ' ').trim()

  return line.length <= length ? line : `${line.slice(0, length).trimEnd()}…`
}
