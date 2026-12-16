import { describe, expect, test } from 'claude-code/testing'

import { blocksOf, changesOf, countOf, plainOf } from './plan-changes'

const lines = (...text: string[]) => text.join('\n')
/** What the view shows, short: the heading, then each change as `+`, `-` or `~` with the words taken out in [-…-] and put in as {+…+}. */
const shown = (before: string, after: string) =>
  changesOf(before, after).map(section => [
    section.heading.map(markOf).join(' ') || '(top)',
    ...section.changes.map(change => `${{ added: '+', removed: '-', changed: '~' }[change.kind]} ${change.parts.map(markOf).join(' ')}`),
  ])
const markOf = (part: { text: string; kind: string }) => (part.kind === 'added' ? `{+${part.text}+}` : part.kind === 'removed' ? `[-${part.text}-]` : part.text)

describe('blocks of a plan', () => {
  test('a heading, a paragraph, each list item, each table row and a code block are blocks, with their lines', () => {
    const plan = lines('# Title', '', 'One paragraph', 'on two lines.', '', '- first', '  goes on', '- second', '', '| a | b |', '|---|---|', '| 1 | 2 |', '', '```ts', 'const a = 1', '', 'const b = 2', '```')

    expect(blocksOf(plan).map(({ kind, line, endLine }) => [kind, line, endLine])).toEqual([
      ['heading', 1, 1],
      ['text', 3, 4],
      ['item', 6, 7],
      ['item', 8, 8],
      ['row', 10, 10],
      ['row', 12, 12],
      ['code', 14, 18],
    ])
  })

  test('a code block holds its blank lines and what looks like a heading in it; one never closed runs to the end', () => {
    expect(blocksOf(lines('```', '# not a heading', '', '- nor an item', '```')).map(block => block.kind)).toEqual(['code'])
    expect(blocksOf(lines('~~~', 'a', '', 'b'))).toHaveLength(1)
  })

  test('an empty plan has none', () => {
    expect(blocksOf('')).toEqual([])
    expect(blocksOf('\n\n')).toEqual([])
  })

  test('its plain text has no markdown marks: a heading, bold, code, a link, an item number, a table row', () => {
    expect(plainOf(blocksOf('## 3. Design')[0]!)).toBe('Design')
    expect(plainOf(blocksOf('- **Store.** `lib@1` has [docs](https://x.test/a)')[0]!)).toBe('Store. lib@1 has docs')
    expect(plainOf(blocksOf('12. an item\n    on two lines')[0]!)).toBe('an item on two lines')
    expect(plainOf(blocksOf('| What | Limit |')[0]!)).toBe('What │ Limit')
    expect(plainOf(blocksOf('a snake_case name and 2 * 3 * 4')[0]!)).toBe('a snake_case name and 2 * 3 * 4')
  })
})

describe('changes since the last response', () => {
  test('a plan that did not change has none', () => {
    const plan = lines('# A', '', 'text', '', '- item')

    expect(changesOf(plan, plan)).toEqual([])
    expect(countOf(changesOf(plan, plan))).toBe(0)
  })

  test('each change is under the heading it is in, and sections without one are left out', () => {
    const before = lines('# Plan', '', 'Intro.', '', '## Scope', '', '- one', '- two', '', '## Tests', '', 'Same here.')
    const after = lines('# Plan', '', 'Intro.', '', '## Scope', '', '- one', '- two', '- three', '', '## Tests', '', 'Same here.')

    expect(shown(before, after)).toEqual([['Scope', '+ {+three+}']])
    expect(countOf(changesOf(before, after))).toBe(1)
  })

  test('a reworded block shows once, with the words taken out and put in', () => {
    expect(shown(lines('## Scope', '', 'The pane opens on the left side.'), lines('## Scope', '', 'The pane opens on the right side.'))).toEqual([
      ['Scope', '~ The pane opens on the [-left-] {+right+} side.'],
    ])
  })

  test('a full stop that moved does not make a reworded block two', () => {
    expect(shown(lines('## Tests', '', 'Run them.'), lines('## Tests', '', 'Run them twice.'))).toEqual([['Tests', '~ Run [-them.-] {+them twice.+}']])
  })

  test('a block replaced by one that has little in common shows as removed and added', () => {
    expect(shown(lines('## Scope', '', 'Use a watcher on the folder.'), lines('## Scope', '', 'Nothing runs by itself.'))).toEqual([
      ['Scope', '- [-Use a watcher on the folder.-]', '+ {+Nothing runs by itself.+}'],
    ])
  })

  test('new numbers alone are no change: an item put in front, or a section, renumbers the rest', () => {
    const before = lines('## 1. Scope', '', '1. one', '2. two', '', '## 2. Tests', '', 'Run them.')
    const after = lines('## 1. Goal', '', 'Why we do it.', '', '## 2. Scope', '', '1. zero', '2. one', '3. two', '', '## 3. Tests', '', 'Run them.')

    expect(shown(before, after)).toEqual([
      ['{+Goal+}', '+ {+Why we do it.+}'],
      ['Scope', '+ {+zero+}'],
    ])
  })

  test('other line breaks and marks alone are no change', () => {
    expect(changesOf(lines('One long', 'sentence here.'), lines('One **long** sentence', 'here.'))).toEqual([])
  })

  test('a removed section keeps its own heading, and what follows it is not under that heading', () => {
    const before = lines('## Scope', '', 'Kept.', '', '## Risks', '', 'None we know.', '', '## Tests', '', 'Run them.')
    const after = lines('## Scope', '', 'Kept.', '', '## Tests', '', 'Run them.', '', 'Twice.')

    expect(shown(before, after)).toEqual([
      ['[-Risks-]', '- [-None we know.-]'],
      ['Tests', '+ {+Twice.+}'],
    ])
  })

  test('a renamed heading shows both names; its blocks stay out when they did not change', () => {
    expect(shown(lines('## What happens on errors', '', 'Text.'), lines('## What happens on failures', '', 'Text.'))).toEqual([['What happens on [-errors-] {+failures+}']])
  })

  test('text before the first heading has no heading', () => {
    expect(shown('Slug: a', 'Slug: a\n\nMore.')).toEqual([['(top)', '+ {+More.+}']])
  })

  test('a code block changes by line', () => {
    const before = lines('```', 'const a = 1', 'const b = 2', 'const c = 3', '```')
    const after = lines('```', 'const a = 1', 'const b = 20', 'const c = 3', '```')

    expect(changesOf(before, after)[0]?.changes[0]?.parts).toEqual([
      { text: 'const a = 1', kind: 'same' },
      { text: 'const b = 2', kind: 'removed' },
      { text: 'const b = 20', kind: 'added' },
      { text: 'const c = 3', kind: 'same' },
    ])
  })

  test('a change says where it is now: the lines of the plan as it is, none for what was removed', () => {
    const before = lines('## Scope', '', '- one', '- two goes away', '- three stays as it was')
    const after = lines('## Scope', '', '- one', '- three stays as it is', '- four')

    expect(changesOf(before, after)[0]?.changes.map(change => [change.kind, change.line, change.endLine])).toEqual([
      ['removed', null, null],
      ['changed', 4, 4],
      ['added', 5, 5],
    ])
  })
})
