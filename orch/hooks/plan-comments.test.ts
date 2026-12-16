import { describe, expect, test } from 'claude-code/testing'

import { changesOf } from './plan-changes'
import { commentsInChanges, offerOf, piecesOf, shortOf, spotOf } from './plan-comments'

const lines = (...text: string[]) => text.join('\n')
const PLAN = lines(
  'Slug: dark-mode', // 1
  '',
  '# Dark mode', // 3
  '',
  'You get a **dark theme**. It follows the [system](https://x.test/a).', // 5
  '',
  '## 1. Scope', // 7
  '',
  '1. Add the switch, and', // 9
  '   remember it.',
  '2. Change the colours.', // 11
  '3. Change the icons.',
  '',
  '## 2. Edge cases', // 14
  '',
  '| Case | What happens |', // 16
  '|---|---|',
  '| No system theme | Light |',
  '| Printing | Always light |', // 19
  '',
  'Change the colours last.', // 21
)
const comment = (quote: string, line: number | null, section: string, text = 'Why?', id = 1) => ({ id, quote, line, section, text })

describe('a selection in the whole plan', () => {
  const offer = (selected: string) => offerOf({ plan: PLAN, changes: null }, selected)

  test('is found without the marks the panel draws otherwise: bold, links, rewrapped rows', () => {
    expect(offer('You get a dark theme. It follows the system.')).toEqual({ quote: 'You get a dark theme. It follows the system.', line: 5, section: 'Dark mode', count: 1 })
    expect(offer(' the switch, and remember it.\n')).toEqual({ quote: 'the switch, and remember it.', line: 9, section: 'Scope', count: 1 })
  })

  test('may run over list items with their numbers, and over the drawn rows and rules of a table', () => {
    expect(offer('1. Add the switch, and remember it.\n2. Change the colours.')).toMatchObject({ line: 9, section: 'Scope', count: 1 })
    expect(offer('│ No system theme │ Light        │\n├─────────────────┼──────────────┤\n│ Printing        │ Always light │')).toEqual({
      quote: 'No system theme │ Light\nPrinting │ Always light',
      line: 18,
      section: 'Edge cases',
      count: 1,
    })
  })

  test('that is in the plan more than once says how often', () => {
    expect(offer('Change the colours')).toMatchObject({ count: 2 })
    expect(offer('Change')).toMatchObject({ count: 3 })
  })

  test('that is not from the plan, or holds no word, is none', () => {
    expect(offer('something from the chat')).toBeNull()
    expect(offer('│ ─── │')).toBeNull()
    expect(offer('')).toBeNull()
  })
})

describe('a selection in the changes', () => {
  const now = PLAN.replace('2. Change the colours.', '2. Change the colours and the borders.').replace('| Printing | Always light |\n', '')
  const changes = changesOf(PLAN, now)
  const offer = (selected: string) => offerOf({ plan: now, changes }, selected)

  test('in a reworded block quotes the text as it is now, also when taken-out words were selected', () => {
    expect(offer('~ 2. Change the colours. colours and the borders.')).toEqual({ quote: 'Change the colours and the borders.', line: 11, section: 'Scope', count: 1 })
  })

  test('only looks at what the changes show: a text that is once among them is found, though the plan has it twice', () => {
    expect(offer('Change the')).toMatchObject({ line: 11, section: 'Scope', count: 1 })
  })

  test('of removed text has no line', () => {
    expect(offer('- Printing │ Always light')).toEqual({ quote: 'Printing │ Always light', line: null, section: 'Edge cases', count: 1 })
  })

  test('of text the changes do not show is none', () => {
    expect(offer('Add the switch')).toBeNull()
  })
})

describe('where a comment is after the plan changed', () => {
  test('it moves along with its text', () => {
    expect(spotOf(`One more line.\n\n${PLAN}`, comment('the icons', 12, 'Scope'))).toEqual({ line: 14, endLine: 14, section: 'Scope' })
  })

  test('a text that is now there twice is the one in its own section, else the nearest', () => {
    expect(spotOf(PLAN, comment('Change the colours', 21, 'Edge cases'))?.line).toBe(21)
    expect(spotOf(PLAN, comment('Change the colours', 12, 'Gone'))?.line).toBe(11)
  })

  test('a text that changed or is gone has no place, nor has a comment on removed text', () => {
    expect(spotOf(PLAN, comment('Change the sounds', 11, 'Scope'))).toBeNull()
    expect(spotOf(PLAN, comment('the icons', null, 'Scope'))).toBeNull()
  })
})

describe('the plan cut where its comments show', () => {
  const cut = (...comments: ReturnType<typeof comment>[]) => piecesOf(PLAN, comments).map(piece => [piece.text.trim().split('\n').at(-1), ...piece.comments.map(({ id }) => id)])

  test('without comments it is one piece', () => {
    expect(piecesOf(PLAN, [])).toEqual([{ text: PLAN, comments: [] }])
  })

  test('a comment comes after the paragraph or the list item it is on, two on one block together', () => {
    expect(cut(comment('dark theme', 5, 'Dark mode', 'a', 1), comment('remember it', 10, 'Scope', 'b', 2), comment('Add the switch', 9, 'Scope', 'c', 3))).toEqual([
      ['You get a **dark theme**. It follows the [system](https://x.test/a).', 1],
      ['   remember it.', 2, 3],
      ['Change the colours last.'],
    ])
  })

  test('a comment on a table row comes after the table, which stays whole', () => {
    expect(cut(comment('No system theme', 18, 'Edge cases'))).toEqual([['| Printing | Always light |', 1], ['Change the colours last.']])
  })

  test('a nested item stays with the item it is under', () => {
    expect(piecesOf(lines('- a', '  - b', '  - c', '- d'), [comment('b', 2, '')]).map(piece => piece.text)).toEqual(['- a\n  - b\n  - c', '- d'])
  })

  test('a comment whose text is gone comes under its heading, or on top when that is gone too', () => {
    expect(cut(comment('sounds', 11, 'Scope'))).toEqual([['## 1. Scope', 1], ['Change the colours last.']])
    expect(cut(comment('sounds', 11, 'Sounds'))).toEqual([['', 1], ['Change the colours last.']])
  })
})

describe('comments in the changes', () => {
  test('each shows with the change it is on; the others are the rest', () => {
    const now = PLAN.replace('2. Change the colours.', '2. Change the colours and the borders.').replace('| Printing | Always light |\n', '')
    const changes = changesOf(PLAN, now)
    const onChanged = comment('the borders', 11, 'Scope', 'a', 1)
    const onRemoved = comment('Printing', null, 'Edge cases', 'b', 2)
    const elsewhere = comment('the icons', 12, 'Scope', 'c', 3)
    const placed = commentsInChanges(changes, now, [onChanged, onRemoved, elsewhere])

    expect(placed.of.get(changes[0]!.changes[0]!)).toEqual([onChanged])
    expect(placed.of.get(changes[1]!.changes[0]!)).toEqual([onRemoved])
    expect(placed.rest).toEqual([elsewhere])
  })
})

test('a long text is cut for a line of the panel', () => {
  expect(shortOf('one\ntwo  three', 20)).toBe('one two three')
  expect(shortOf('one two three', 8)).toBe('one two…')
})
