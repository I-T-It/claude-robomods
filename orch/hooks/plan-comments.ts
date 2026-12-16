import type { PlanComment, PlanOffer } from '../types'
import { plainOf } from './plan-changes'
import type { DiffRow } from './plan-changes'

/**
 * Comments on parts of a plan, for the Plan panel, and the pieces it draws the plan in. The engine gives the text the user
 * selected and not where it is, so it is looked up in the rows shown: by its letters and digits alone, since the panel draws no
 * markdown marks, wraps lines and puts rules around a table.
 */

/** A line of the rows: its letters, the row and the line it is in, and the heading above it in that row's version. */
type Stretch = { letters: string; at: number; row: DiffRow; line: number; section: string }

/** Where a commented text is in the rows shown: in row `at`, on `line` of that row's version. */
export type Spot = { at: number; line: number; section: string }

/**
 * What the panel draws one after the other: markdown, or a row of its own (`text` is empty then). `indent` is the columns it is
 * moved in by, as a list item under another one is; `isApart` that a blank line is above it.
 */
export type Piece = { text: string; row: DiffRow | null; indent: number; isApart: boolean; comments: PlanComment[] }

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

/** The stretches of the rows looked in, kept: one drawing of the panel looks up every comment in the same ones. */
const stretchesKept = new WeakMap<readonly DiffRow[], Stretch[]>()

function stretchesOf(rows: readonly DiffRow[]): Stretch[] {
  const kept = stretchesKept.get(rows)

  if (kept !== undefined) {
    return kept
  }

  const section = { old: '', new: '' }
  const stretches = rows.flatMap((row, at) => {
    const { side, block } = row

    if (block.kind === 'heading') {
      section.old = side === 'new' ? section.old : plainOf(block)
      section.new = side === 'old' ? section.new : plainOf(block)
    }

    return block.text.split('\n').flatMap((text, index) => {
      const isFence = block.kind === 'code' && /^\s*(```|~~~)/.test(text)

      return isFence ? [] : [{ letters: lettersOf(text), at, row, line: block.line + index, section: side === 'old' ? section.old : section.new }]
    })
  })

  stretchesKept.set(rows, stretches)

  return stretches
}

/** Every place `text` is in the rows: the stretch it starts in and the one it ends in. */
function find(rows: readonly DiffRow[], text: string): { first: Stretch; last: Stretch }[] {
  const stretches = stretchesOf(rows)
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

/** The selected text as a quote: without the rules of a table, the marks at the start of a line and the padding. */
function quoteOf(selected: string): string {
  return selected
    .split('\n')
    .filter(line => /[\p{L}\p{N}]/u.test(line))
    .map(line => line.replace(/^[\s│]+|[\s│]+$/g, '').replace(/^([+•-]\s+)+/, '').replace(/\s+/g, ' '))
    .join('\n')
}

/**
 * What the panel offers to comment on for the text the user selected, or null when that is not from the rows it shows. `isOld`
 * says the text is only in the old version. `count` is how often the text is there; from two it is not clear which one was
 * meant. A selection over old and new lines is on the new ones.
 */
export function offerOf(rows: readonly DiffRow[], selected: string): PlanOffer | null {
  const found = find(rows, selected)
  // The words a reworded text kept are in its old and in its new row: the new one is meant.
  const meant = found.filter(({ first, last }) => {
    const isInOld = first.row.side === 'old' && first.row.isReworded && last.at === first.at

    return !(isInOld && found.some(other => other.first.at === first.at + 1 && other.last.at === first.at + 1))
  })
  const { first, last } = meant[0] ?? {}

  if (first === undefined || last === undefined) {
    return null
  }

  const over = rows.slice(first.at, last.at + 1)
  const now = over.filter(row => row.side !== 'old')

  if (now.length > 0 && now.length < over.length) {
    const start = stretchesOf(rows).find(stretch => stretch.row === now[0]) ?? first

    return { quote: now.map(row => plainOf(row.block)).join('\n'), line: start.line, section: start.section, count: meant.length, isOld: false }
  }

  return { quote: quoteOf(selected), line: first.line, section: first.section, count: meant.length, isOld: now.length === 0 }
}

/**
 * Where a comment's text is in the rows shown: in the new version when it is there, else in the old one; in the section it was
 * made in when the text is there, else the nearest to its line. Null when neither version has the text.
 */
export function spotOf(rows: readonly DiffRow[], comment: PlanComment): Spot | null {
  const found = find(rows, comment.quote).map(({ first, last }) => ({ at: last.at, line: first.line, section: first.section, isOld: last.row.side === 'old' }))
  const now = found.filter(spot => !spot.isOld)
  const own = (now.length > 0 ? now : found).filter(spot => spot.section === comment.section)
  const [nearest] = (own.length > 0 ? own : now.length > 0 ? now : found).sort((a, b) => Math.abs(a.line - comment.line) - Math.abs(b.line - comment.line))

  return nearest === undefined ? null : { at: nearest.at, line: nearest.line, section: nearest.section }
}

/** The rows to draw as a row of their own: the changed ones, the lines of a changed code block, and every row of a changed table, as half a table is no markdown. */
function ownRowsOf(rows: readonly DiffRow[]): Set<DiffRow> {
  const own = new Set<DiffRow>()

  for (let at = 0; at < rows.length; at += 1) {
    const next = rows.findIndex((row, index) => index > at && row.block.kind !== 'row')
    const run = rows[at]?.block.kind === 'row' ? rows.slice(at, next === -1 ? rows.length : next) : rows.slice(at, at + 1)

    if (run.some(row => row.side !== 'both' || row.block.kind === 'line')) {
      run.forEach(row => own.add(row))
    }

    at += run.length - 1
  }

  return own
}

/**
 * The plan as the panel draws it, `plan` being the new version of the rows: what did not change as markdown, cut where a change
 * or a comment comes in between, and what did as rows. A comment comes after the block it is on (after the table, when that
 * did not change). One whose text is gone comes under its heading, or on top when that is gone too.
 */
export function piecesOf(rows: readonly DiffRow[], plan: string, comments: readonly PlanComment[]): Piece[] {
  const lines = plan.split('\n')
  const own = ownRowsOf(rows)
  const after = new Map<number, PlanComment[]>()
  const indentOf = (block: DiffRow['block']) => /^ */.exec(block.text)?.[0].length ?? 0

  for (const comment of comments) {
    let at = spotOf(rows, comment)?.at ?? rows.findLastIndex(({ block }) => block.kind === 'heading' && plainOf(block) === comment.section)
    const row = rows[at]

    if (row?.side === 'old' && row.isReworded) {
      at += 1
    }

    while (row?.block.kind === 'row' && !own.has(row) && rows[at + 1]?.block.kind === 'row') {
      at += 1
    }

    after.set(at, [...(after.get(at) ?? []), comment])
  }

  const pieces: Piece[] = after.has(-1) ? [{ text: '', row: null, indent: 0, isApart: false, comments: after.get(-1) ?? [] }] : []

  for (let at = 0; at < rows.length; at += 1) {
    const row = rows[at] as DiffRow
    const indent = indentOf(row.block)
    let end = at

    while (!own.has(row) && !after.has(end) && end + 1 < rows.length && !own.has(rows[end + 1] as DiffRow) && indentOf((rows[end + 1] as DiffRow).block) >= indent) {
      end += 1
    }

    const text = lines.slice(row.block.line - 1, rows[end]?.block.endLine).map(line => line.replace(new RegExp(`^ {0,${indent}}`), '')).join('\n')
    const isApart = pieces.length > 0 && row.block.isApart && !(row.side === 'new' && rows[at - 1]?.side === 'old')

    pieces.push({ text: own.has(row) ? '' : text, row: own.has(row) ? row : null, indent: row.block.kind === 'line' ? 0 : indent, isApart, comments: after.get(end) ?? [] })
    at = end
  }

  return pieces
}

/** A text on one line of the panel, cut to `length`. */
export function shortOf(text: string, length: number): string {
  const line = text.replace(/\s+/g, ' ').trim()

  return line.length <= length ? line : `${line.slice(0, length).trimEnd()}…`
}
