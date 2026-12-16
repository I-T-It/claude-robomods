/**
 * What changed in a plan between two versions, for the Plan panel's Changes view: the plan cut into blocks (a heading, a
 * paragraph, a list item, a table row, a code block), compared block by block, then word by word in a reworded block.
 */

/** A block of a plan with the lines it takes (from 1, the last one included). `marker` is its list or heading number, `•` for a bullet, or empty. */
export type PlanBlock = { kind: 'heading' | 'text' | 'item' | 'row' | 'code'; text: string; line: number; endLine: number; marker: string }

/** A run of words (of lines in a code block), and whether the new version kept it, took it out or put it in. */
export type Part = { text: string; kind: 'same' | 'added' | 'removed' }

/** A block that differs, `block` being its kind. `line` and `endLine` are where it is in the new version; null for a removed one. */
export type Change = {
  kind: 'added' | 'removed' | 'changed'
  block: PlanBlock['kind']
  marker: string
  parts: Part[]
  line: number | null
  endLine: number | null
}

/** The changes under one heading; `heading` is empty for the text before the first one. */
export type ChangedSection = { heading: Part[]; marker: string; line: number | null; changes: Change[] }

const FENCE = /^\s*(```+|~~~+)/
const HEADING = /^#{1,6}\s+/
const ITEM = /^\s*([-*+]|\d+[.)])\s+/
const HEADING_NUMBER = /^(\d+(?:\.\d+)*[.)]|\d+(?:\.\d+)+)\s+/
/** How much two blocks must have in common (0 to 1) to show as one reworded block, not as one removed and one added. */
const ALIKE = 0.5

export function blocksOf(text: string): PlanBlock[] {
  const lines = text.split('\n')
  const blocks: PlanBlock[] = []
  const add = (kind: PlanBlock['kind'], from: number, to: number, marker = '') =>
    blocks.push({ kind, text: lines.slice(from, to + 1).join('\n'), line: from + 1, endLine: to + 1, marker })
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

/** The parts a reworded text is made of; `separator` is what its words (or lines) are split on. */
function partsOf(before: string, after: string, separator: ' ' | '\n'): Part[] {
  const [old, now] = [before.split(separator), after.split(separator)]
  const parts: Part[] = []
  const add = (kind: Part['kind'], words: string[]) => {
    const last = parts.at(-1)

    if (words.length > 0 && last?.kind === kind) {
      last.text += separator + words.join(separator)
    } else if (words.length > 0) {
      parts.push({ text: words.join(separator), kind })
    }
  }
  let [i, j] = [0, 0]

  for (const [oldAt, nowAt] of [...commonPairs(old, now), [old.length, now.length] as const]) {
    add('removed', old.slice(i, oldAt))
    add('added', now.slice(j, nowAt))
    add('same', now.slice(nowAt, nowAt + 1))
    i = oldAt + 1
    j = nowAt + 1
  }

  return parts
}

/** The share of words two texts have in common, 0 to 1; what stands between the words does not count. */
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

  return (2 * (now.length - left.length)) / Math.max(1, old.length + now.length)
}

/** The sections of a plan that changed from `before` to `after`, in the order of the plan, with what changed in each. */
export function changesOf(before: string, after: string): ChangedSection[] {
  const [old, now] = [blocksOf(before), blocksOf(after)]
  const [oldTexts, nowTexts] = [old.map(plainOf), now.map(plainOf)]
  const keyed = (blocks: PlanBlock[], texts: string[]) => blocks.map((block, at) => `${block.kind === 'heading' ? '#' : ''}${texts[at]}`)
  const sections: ChangedSection[] = [{ heading: [], marker: '', line: null, changes: [] }]
  // Where a block of the new version goes, and where a removed one does: under a removed heading until the new version goes on.
  let current = sections[0] as ChangedSection
  let removedFrom = current

  const put = (oldAt: number | null, nowAt: number | null) => {
    const block = nowAt === null ? old[oldAt ?? 0] : now[nowAt]

    if (block === undefined) {
      return
    }

    const isSame = oldAt !== null && nowAt !== null && oldTexts[oldAt] === nowTexts[nowAt]
    const kind = oldAt === null ? 'added' : nowAt === null ? 'removed' : 'changed'
    const parts: Part[] =
      oldAt !== null && nowAt !== null
        ? partsOf(oldTexts[oldAt] ?? '', nowTexts[nowAt] ?? '', block.kind === 'code' ? '\n' : ' ')
        : [{ text: (nowAt === null ? oldTexts[oldAt ?? 0] : nowTexts[nowAt]) ?? '', kind: nowAt === null ? 'removed' : 'added' }]
    const line = nowAt === null ? null : block.line

    if (block.kind === 'heading') {
      const section = { heading: parts, marker: block.marker, line, changes: [] }

      sections.push(section)
      removedFrom = section
      current = nowAt === null ? current : section
    } else if (nowAt === null) {
      removedFrom.changes.push({ kind, block: block.kind, marker: block.marker, parts, line, endLine: null })
    } else {
      removedFrom = current

      if (!isSame) {
        current.changes.push({ kind, block: block.kind, marker: block.marker, parts, line, endLine: block.endLine })
      }
    }
  }

  let [i, j] = [0, 0]

  for (const [oldAt, nowAt] of [...commonPairs(keyed(old, oldTexts), keyed(now, nowTexts)), [old.length, now.length] as const]) {
    // Between two blocks that are the same: what went and what came, a reworded block (the same kind, much in common) as one change.
    for (; i < oldAt; i += 1) {
      const isAlike = (at: number) => now[at]?.kind === old[i]?.kind && likeness(oldTexts[i] ?? '', nowTexts[at] ?? '') >= ALIKE
      let like = j

      while (like < nowAt && !isAlike(like)) {
        like += 1
      }

      if (like === nowAt) {
        put(i, null)
        continue
      }

      for (; j < like; j += 1) {
        put(null, j)
      }

      put(i, j)
      j += 1
    }

    for (; j < nowAt; j += 1) {
      put(null, j)
    }

    put(oldAt, nowAt)
    i = oldAt + 1
    j = nowAt + 1
  }

  return sections.filter(section => section.changes.length > 0 || section.heading.some(part => part.kind !== 'same'))
}

/** How many changes the sections hold, a heading that is new, gone or renamed counted as one. */
export function countOf(sections: readonly ChangedSection[]): number {
  return sections.reduce((count, section) => count + section.changes.length + (section.heading.some(part => part.kind !== 'same') ? 1 : 0), 0)
}
