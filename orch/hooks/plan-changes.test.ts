import { describe, expect, test } from 'claude-code/testing'

import { blocksOf, changeCountOf, plainOf, rowsOf } from './plan-changes'

const lines = (...text: string[]) => text.join('\n')
/** The rows as the diff shows them: `-` for an old one, `+` for a new one, with the words that differ in a reworded one between stars. */
const shown = (before: string, after: string) =>
  rowsOf(before, after).map(({ side, parts }) => `${{ both: ' ', old: '-', new: '+' }[side]} ${parts.map(part => (part.isChanged ? `*${part.text}*` : part.text)).join(' ')}`)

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

describe('the rows of two versions', () => {
  test('a version next to itself is every block once, with nothing changed', () => {
    const plan = lines('# A', '', 'text', '', '- item')

    expect(shown(plan, plan)).toEqual(['  A', '  text', '  item'])
    expect(changeCountOf(rowsOf(plan, plan))).toBe(0)
  })

  test('the whole plan is there, unchanged blocks once, and each removed and added one where it was', () => {
    expect(shown(lines('# A', '', '- one', '- two', '', '# B', '', 'Last.'), lines('# A', '', '- one', '- three and more', '', '# B', '', 'Last.', '', 'Really.'))).toEqual([
      '  A',
      '  one',
      '- two',
      '+ three and more',
      '  B',
      '  Last.',
      '+ Really.',
    ])
  })

  test('a reworded block shows its old text and then its new one, with the words that differ marked', () => {
    expect(shown('Open it at the top now.', 'Open it at the bottom now, please.')).toEqual(['- Open it at the *top now.*', '+ Open it at the *bottom now, please.*'])
    expect(shown('# Old name of it', '# New name of it')).toEqual(['- *Old* name of it', '+ *New* name of it'])
  })

  test('blocks with little in common are not marked by word: the old one is gone, the new one is new', () => {
    expect(shown('Use a file for each version.', 'The panel asks first.')).toEqual(['- Use a file for each version.', '+ The panel asks first.'])
  })

  test('a line that went into a longer one is reworded too, and the block it has most in common with is the one', () => {
    expect(shown('Steps 2 to 5 each get a test by you.', 'Every window gets a gear in its title bar, with the same pane everywhere. Steps 2 to 5 each get a test by you, together with step 4, or all at once.')).toEqual([
      '- Steps 2 to 5 each get a test by *you.*',
      '+ *Every window gets a gear in its title bar, with the same pane everywhere.* Steps 2 to 5 each get a test by *you, together with step 4, or all at once.*',
    ])
    expect(shown('Files: the app, the store and the tests.', lines('Files: the app, the docs and the rest.', '', 'Files: the app, the store and the specs.'))).toEqual([
      '+ Files: the app, the docs and the rest.',
      '- Files: the app, the store and the *tests.*',
      '+ Files: the app, the store and the *specs.*',
    ])
  })

  test('new numbers, other line breaks and marks alone are no change: an item put in front renumbers the rest', () => {
    expect(shown(lines('1. one', '2. two'), lines('1. zero', '2. one', '3. two'))).toEqual(['+ zero', '  one', '  two'])
    expect(shown('a **bold** word\non two lines', 'a bold word on\ntwo lines')).toEqual(['  a bold word on two lines'])
  })

  test('a code block changes by line', () => {
    const code = (...text: string[]) => lines('```ts', ...text, '```')

    expect(shown(code('const a = 1', '', 'const b = 2'), code('const a = 1', '', 'const b = 3'))).toEqual(['  const a = 1', '  ', '- const b = *2*', '+ const b = *3*'])
    expect(shown('text', lines('text', '', code('new()')))).toEqual(['  text', '+ new()'])
  })

  test('changes next to each other are one change to go to; each row says where it is in its own version', () => {
    const rows = rowsOf(lines('# A', '', 'old one', '', 'same', '', 'gone'), lines('# A', '', 'brand new', '', 'added', '', 'same'))

    expect(rows.map(row => [row.side, row.change, row.block.line])).toEqual([
      ['both', null, 1],
      ['old', 0, 3],
      ['new', 0, 3],
      ['new', 0, 5],
      ['both', null, 7],
      ['old', 1, 7],
    ])
    expect(changeCountOf(rows)).toBe(2)
  })
})
