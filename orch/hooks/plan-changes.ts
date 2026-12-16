/**
 * The difference between two versions of a plan, for the Plan panel: both cut into blocks (a heading, a paragraph, a list item,
 * a table row, a code block), put next to each other block by block, then word by word in a reworded block.
 */

/**
 * A block of a plan with the lines it takes (from 1, the last one included). `marker` is its list or heading number, `•` for a
 * bullet, or empty; `isApart` is that a blank line is above it. A `line` is one line of a code block that changed.
 */
export type PlanBlock = {
  kind: 'heading' | 'text' | 'item' | 'row' | 'code' | 'line'
  text: string
  line: number
  endLine: number
  marker: string
  isApart: boolean
}

/** A run of words, and whether the other version has others there. */
export type Part = { text: string; isChanged: boolean }

/**
 * A block as the diff shows it: in both versions, only in the old one, or only in the new one. `block` is from the new version,
 * for an `old` row from the old one. A reworded block is an old row with a new one right after it, both `isReworded`. Rows
 * that changed with none in between that did not are one change, counted from 0.
 */
export type DiffRow = { side: 'both' | 'old' | 'new'; block: PlanBlock; parts: Part[]; isReworded: boolean; change: number | null }

const FENCE = /^\s*(```+|~~~+)/
const HEADING = /^#{1,6}\s+/
const ITEM = /^\s*([-*+]|\d+[.)])\s+/
const HEADING_NUMBER = /^(\d+(?:\.\d+)*[.)]|\d+(?:\.\d+)+)\s+/
/** How much two blocks must have in common (0 to 1) to count as one reworded block, not as one removed and one added. */
const ALIKE = 0.5

export function blocksOf(text: string): PlanBlock[] {
  const lines = text.split('\n')
  const blocks: PlanBlock[] = []
  const add = (kind: PlanBlock['kind'], from: number, to: number, marker = '') =>
    blocks.push({ kind, text: lines.slice(from, to + 1).join('\n'), line: from + 1, endLine: to + 1, marker, isApart: lines[from - 1]?.trim() === '' })
  const isRow = (line: string) => /^\s*\|/.test(line)
  const startsBlock = (line: string) => line.trim() === '' || FENCE.test(line) || HEADING.test(line) || ITEM.test(line) || isRow(line)

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    const fence = FENCE.exec(line)?.[1]
    let end = i

    if (line.trim() === '') {
      continue
    }

    if (fence !== undefined) {
      const close = lines.findIndex((other, at) => at > i && other.trim().startsWith(fence))

      end = close === -1 ? lines.length - 1 : close
      add('code', i, end)
    } else if (HEADING.test(line)) {
      add('heading', i, i, HEADING_NUMBER.exec(line.replace(HEADING, ''))?.[1] ?? '')
    } else if (isRow(line)) {
      // The line under a table's head (`|---|---|`) says nothing.
      if (/[^\s|:-]/.test(line)) {
        add('row', i, i)
      }
    } else {
      while (end + 1 < lines.length && !startsBlock(lines[end + 1] ?? '')) {
        end += 1
      }

      const marker = ITEM.exec(line)?.[1]

      add(marker === undefined ? 'text' : 'item', i, end, marker === undefined ? '' : /\d/.test(marker) ? marker : '•')
    }

    i = end
  }

  return blocks
}

/** A block's words without the markdown marks and without its number: what is compared, so a renumbered or rewrapped block is the same. */
export function plainOf(block: PlanBlock): string {
  if (block.kind === 'line') {
    return block.text
  }

  if (block.kind === 'code') {
    return block.text.split('\n').filter(line => !FENCE.test(line)).join('\n')
  }

  const text =
    block.kind === 'heading'
      ? block.text.replace(HEADING, '').replace(HEADING_NUMBER, '')
      : block.kind === 'row'
        ? block.text.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim()).join(' │ ')
        : block.text.replace(ITEM, '')

  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`+([^`]+)`+/g, '$1')
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/gs, '$2')
    .replace(/(^|[^\w*])\*(?=\S)([^*]+?)(?<=\S)\*(?![\w*])/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The longest list of pairs (an index in `before`, one in `after`) of equal entries, both going up. */
function commonPairs(before: readonly string[], after: readonly string[]): [number, number][] {
  const width = after.length + 1
  const lengths = new Uint32Array((before.length + 1) * width)

  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      lengths[i * width + j] =
        before[i] === after[j] ? (lengths[(i + 1) * width + j + 1] ?? 0) + 1 : Math.max(lengths[(i + 1) * width + j] ?? 0, lengths[i * width + j + 1] ?? 0)
    }
  }

  const pairs: [number, number][] = []

  for (let i = 0, j = 0; i < before.length && j < after.length; ) {
    if (before[i] === after[j]) {
      pairs.push([i, j])
      i += 1
      j += 1
    } else if ((lengths[(i + 1) * width + j] ?? 0) >= (lengths[i * width + j + 1] ?? 0)) {
      i += 1
    } else {
      j += 1
    }
  }

  return pairs
}

/** A reworded text as its old and its new version show it: the words, the ones that differ apart. */
function partsOf(before: string, after: string): { old: Part[]; now: Part[] } {
  const [old, now] = [before.split(' '), after.split(' ')]
  const parts: { old: Part[]; now: Part[] } = { old: [], now: [] }
  const add = (to: Part[], words: string[], isChanged: boolean) => {
    const last = to.at(-1)

    if (words.length > 0 && last?.isChanged === isChanged) {
      last.text += ` ${words.join(' ')}`
    } else if (words.length > 0) {
      to.push({ text: words.join(' '), isChanged })
    }
  }
  let [i, j] = [0, 0]

  for (const [oldAt, nowAt] of [...commonPairs(old, now), [old.length, now.length] as const]) {
    add(parts.old, old.slice(i, oldAt), true)
    add(parts.old, old.slice(oldAt, oldAt + 1), false)
    add(parts.now, now.slice(j, nowAt), true)
    add(parts.now, now.slice(nowAt, nowAt + 1), false)
    i = oldAt + 1
    j = nowAt + 1
  }

  return parts
}

/**
 * How alike two texts are, 0 to 1: the share of their words they have in common; what stands between the words does not count. A
 * text that for the most part went into a longer one is alike too, at the least `ALIKE`.
 */
function likeness(before: string, after: string): number {
  const wordsOf = (text: string) => text.match(/[\p{L}\p{N}]+/gu) ?? []
  const [old, now] = [wordsOf(before), wordsOf(after)]
  const left = [...now]

  for (const word of old) {
    const at = left.indexOf(word)

    if (at !== -1) {
      left.splice(at, 1)
    }
  }

  const common = now.length - left.length
  const share = (2 * common) / Math.max(1, old.length + now.length)

  return common >= 5 && common / Math.min(old.length, now.length) >= 0.6 ? Math.max(ALIKE, share) : share
}

/** The lines of a code block, without its fences. */
function linesOf(block: PlanBlock): PlanBlock[] {
  return block.text.split('\n').flatMap((text, at) => {
    const line = block.line + at

    return FENCE.test(text) ? [] : [{ kind: 'line' as const, text, line, endLine: line, marker: '', isApart: at === 0 && block.isApart }]
  })
}

type Row = Omit<DiffRow, 'change'>

const rowOf = (side: Row['side'], block: PlanBlock): Row => ({ side, block, parts: [{ text: plainOf(block), isChanged: false }], isReworded: false })
const onlyIn = (side: 'old' | 'new', block: PlanBlock | undefined): Row[] =>
  block === undefined ? [] : (block.kind === 'code' ? linesOf(block) : [block]).map(one => rowOf(side, one))

/** Puts the blocks of two versions next to each other, in the order of the new one, each removed block where it was. */
function aligned(old: readonly PlanBlock[], now: readonly PlanBlock[]): Row[] {
  const [oldTexts, nowTexts] = [old.map(plainOf), now.map(plainOf)]
  const keyed = (blocks: readonly PlanBlock[], texts: string[]) => blocks.map((block, at) => `${block.kind === 'heading' ? '#' : ''}${texts[at]}`)
  const rows: Row[] = []
  const reworded = (oldAt: number, nowAt: number): Row[] => {
    const [before, after] = [old[oldAt], now[nowAt]]

    if (before === undefined || after === undefined) {
      return []
    }

    if (before.kind === 'code') {
      return aligned(linesOf(before), linesOf(after))
    }

    const parts = partsOf(oldTexts[oldAt] ?? '', nowTexts[nowAt] ?? '')

    return [
      { side: 'old', block: before, parts: parts.old, isReworded: true },
      { side: 'new', block: after, parts: parts.now, isReworded: true },
    ]
  }
  let [i, j] = [0, 0]

  for (const [oldAt, nowAt] of [...commonPairs(keyed(old, oldTexts), keyed(now, nowTexts)), [old.length, now.length] as const]) {
    // Between two blocks that are the same: what went and what came, and the block of the same kind most like an old one as its rewording.
    for (; i < oldAt; i += 1) {
      const alike = now.slice(j, nowAt).map((block, at) => (block.kind === old[i]?.kind ? likeness(oldTexts[i] ?? '', nowTexts[j + at] ?? '') : 0))
      const most = Math.max(0, ...alike)

      if (most < ALIKE) {
        rows.push(...onlyIn('old', old[i]))
        continue
      }

      for (const like = j + alike.indexOf(most); j < like; j += 1) {
        rows.push(...onlyIn('new', now[j]))
      }

      rows.push(...reworded(i, j))
      j += 1
    }

    for (; j < nowAt; j += 1) {
      rows.push(...onlyIn('new', now[j]))
    }

    const both = now[nowAt]

    if (both !== undefined) {
      rows.push(rowOf('both', both))
    }

    i = oldAt + 1
    j = nowAt + 1
  }

  return rows
}

/** The whole plan `after` with what differs from `before` in it; the same version twice is the plan alone. */
export function rowsOf(before: string, after: string): DiffRow[] {
  const rows = before === after ? blocksOf(after).map(block => rowOf('both', block)) : aligned(blocksOf(before), blocksOf(after))
  let change = -1

  return rows.map((row, at) => {
    const isChanged = row.side !== 'both'

    change += isChanged && (rows[at - 1]?.side ?? 'both') === 'both' ? 1 : 0

    return { ...row, change: isChanged ? change : null }
  })
}

export function changeCountOf(rows: readonly DiffRow[]): number {
  return rows.reduce((count, row) => Math.max(count, (row.change ?? -1) + 1), 0)
}
