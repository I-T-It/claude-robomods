import { describe, expect, test } from 'claude-code/testing'

import { rowsOf } from './plan-changes'
import { offerOf, piecesOf, shortOf, spotOf } from './plan-comments'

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
const NOW = PLAN.replace('2. Change the colours.', '2. Change the colours and the borders.').replace('| Printing | Always light |\n', '')
const comment = (quote: string, line: number, section: string, text = 'Why?', id = 1, version = 2) => ({ id, quote, line, section, version, text })
const plain = (plan: string) => rowsOf(plan, plan)

describe('a selection in the whole plan', () => {
  const offer = (selected: string) => offerOf(plain(PLAN), selected)

  test('is found without the marks the panel draws otherwise: bold, links, rewrapped rows', () => {
    expect(offer('You get a dark theme. It follows the system.')).toEqual({ quote: 'You get a dark theme. It follows the system.', line: 5, section: 'Dark mode', count: 1, isOld: false })
    expect(offer(' the switch, and remember it.\n')).toEqual({ quote: 'the switch, and remember it.', line: 9, section: 'Scope', count: 1, isOld: false })
  })

  test('may run over list items with their numbers, and over the drawn rows and rules of a table', () => {
    expect(offer('1. Add the switch, and remember it.\n2. Change the colours.')).toMatchObject({ line: 9, section: 'Scope', count: 1 })
    expect(offer('│ No system theme │ Light        │\n├─────────────────┼──────────────┤\n│ Printing        │ Always light │')).toEqual({
      quote: 'No system theme │ Light\nPrinting │ Always light',
      line: 18,
      section: 'Edge cases',
      count: 1,
      isOld: false,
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

describe('a selection in the diff', () => {
  const offer = (selected: string) => offerOf(rowsOf(PLAN, NOW), selected)

  test('of an unchanged or a new text is on the new version', () => {
    expect(offer('Add the switch')).toEqual({ quote: 'Add the switch', line: 9, section: 'Scope', count: 1, isOld: false })
    expect(offer('+ 2. Change the colours and the borders.')).toEqual({ quote: '2. Change the colours and the borders.', line: 11, section: 'Scope', count: 1, isOld: false })
  })

  test('of a removed text is on the old version, with the line it had there', () => {
    expect(offer('- Printing │ Always light')).toEqual({ quote: 'Printing │ Always light', line: 19, section: 'Edge cases', count: 1, isOld: true })
  })

  test('of words a reworded text kept, which are in both its lines, is on the new one', () => {
    expect(offerOf(rowsOf('Start the app with a key.', 'Start the app with a click.'), 'the app')).toMatchObject({ line: 1, count: 1, isOld: false })
    expect(offerOf(rowsOf('Start the app with a key.', 'Start the app with a click.'), 'with a key')).toMatchObject({ line: 1, count: 1, isOld: true })
  })

  test('that runs over old and new lines quotes the text as it is now', () => {
    expect(offer('the colours.\n+ 2. Change the colours and the')).toEqual({ quote: 'Change the colours and the borders.', line: 11, section: 'Scope', count: 1, isOld: false })
  })
})

describe('where a comment is after the plan changed', () => {
  test('it moves along with its text', () => {
    expect(spotOf(plain(`One more line.\n\n${PLAN}`), comment('the icons', 12, 'Scope'))).toMatchObject({ line: 14, section: 'Scope' })
  })

  test('a text that is now there twice is the one in its own section, else the nearest', () => {
    expect(spotOf(plain(PLAN), comment('Change the colours', 21, 'Edge cases'))?.line).toBe(21)
    expect(spotOf(plain(PLAN), comment('Change the colours', 12, 'Gone'))?.line).toBe(11)
  })

  test('a text that changed or is gone has no place; in the diff with a version that has it, it does', () => {
    expect(spotOf(plain(NOW), comment('Always light', 19, 'Edge cases'))).toBeNull()
    expect(spotOf(rowsOf(PLAN, NOW), comment('Always light', 19, 'Edge cases'))).toMatchObject({ line: 19, section: 'Edge cases' })
  })
})

describe('the plan cut where its changes and comments show', () => {
  /** Each piece short: the last line of markdown, or the row as the diff shows it; then the ids of the comments after it. */
  const cut = (before: string, after: string, ...comments: ReturnType<typeof comment>[]) =>
    piecesOf(rowsOf(before, after), after, comments).map(piece => [
      piece.row === null ? piece.text.split('\n').at(-1) : `${{ both: ' ', old: '-', new: '+' }[piece.row.side]} ${plain2(piece.row)}`,
      ...piece.comments.map(({ id }) => id),
    ])
  const plain2 = (row: { parts: { text: string }[] }) => row.parts.map(part => part.text).join(' ')

  test('a plan without changes or comments is one piece of markdown', () => {
    expect(piecesOf(plain(PLAN), PLAN, [])).toEqual([{ text: PLAN, row: null, indent: 0, isApart: false, comments: [] }])
  })

  test('the unchanged text around a change stays markdown; the changed lines are rows of their own', () => {
    expect(cut('one\n\ntwo of it\n\nthree', 'one\n\ntwo of them\n\nthree')).toEqual([['one'], ['- two of it'], ['+ two of them'], ['three']])
  })

  test('a table with a change is drawn by row, all of it, since half a table is no markdown; one without stays whole', () => {
    expect(cut(PLAN, NOW).slice(-5)).toEqual([['## 2. Edge cases'], ['  Case │ What happens'], ['  No system theme │ Light'], ['- Printing │ Always light'], ['Change the colours last.']])
    expect(cut(`${PLAN} Then stop.`, PLAN).slice(0, 1)).toEqual([['| Printing | Always light |']])
  })

  test('what comes after a changed item keeps its indent, and a paragraph the blank line above it', () => {
    expect(piecesOf(rowsOf('- a', '- b\n  - c\n  - d\n- e\n\nf'), '- b\n  - c\n  - d\n- e\n\nf', []).map(({ text, row, indent, isApart }) => [row?.side ?? text, indent, isApart])).toEqual([
      ['old', 0, false],
      ['new', 0, false],
      ['new', 2, false],
      ['new', 2, false],
      ['new', 0, false],
      ['new', 0, true],
    ])
    expect(piecesOf(rowsOf('- a\n  - c\n- e\n\nf', '- b\n  - c\n- e\n\nf'), '- b\n  - c\n- e\n\nf', []).slice(2).map(({ text, indent }) => [text, indent])).toEqual([
      ['- c', 2],
      ['- e\n\nf', 0],
    ])
  })

  test('a new line right after an old one has no blank line in between, also when it is not a rewording of it', () => {
    expect(piecesOf(rowsOf('a\n\nUse one file.', 'a\n\nAsk the user.\n\nThen stop.'), 'a\n\nAsk the user.\n\nThen stop.', []).map(({ row, isApart }) => [row?.side ?? 'both', isApart])).toEqual([
      ['both', false],
      ['old', true],
      ['new', false],
      ['new', true],
    ])
  })

  test('a comment comes after the paragraph or the list item it is on, two on one block together', () => {
    expect(cut(PLAN, PLAN, comment('dark theme', 5, 'Dark mode', 'a', 1), comment('remember it', 10, 'Scope', 'b', 2), comment('Add the switch', 9, 'Scope', 'c', 3))).toEqual([
      ['You get a **dark theme**. It follows the [system](https://x.test/a).', 1],
      ['   remember it.', 2, 3],
      ['Change the colours last.'],
    ])
  })

  test('a comment on a row of an unchanged table comes after the table, which stays whole', () => {
    expect(cut(PLAN, PLAN, comment('No system theme', 18, 'Edge cases'))).toEqual([['| Printing | Always light |', 1], ['Change the colours last.']])
  })

  test('in the diff a comment comes after the row it is on, and one on the old text of a reworded line after both its lines', () => {
    expect(cut(PLAN, NOW, comment('Printing', 19, 'Edge cases', 'a', 1, 1)).at(-2)).toEqual(['- Printing │ Always light', 1])
    expect(cut('Start it with a key.\n\nlast', 'Start it with a click.\n\nlast', comment('a key', 1, '', 'a', 1, 1))).toEqual([['- Start it with a key.'], ['+ Start it with a click.', 1], ['last']])
  })

  test('a comment whose text is gone comes under its heading, or on top when that is gone too', () => {
    expect(cut(PLAN, PLAN, comment('sounds', 11, 'Scope'))).toEqual([['## 1. Scope', 1], ['Change the colours last.']])
    expect(cut(PLAN, PLAN, comment('sounds', 11, 'Sounds'))).toEqual([['', 1], ['Change the colours last.']])
  })
})

test('a long text is cut for a line of the panel', () => {
  expect(shortOf('one\ntwo  three', 20)).toBe('one two three')
  expect(shortOf('one two three', 8)).toBe('one two…')
})
