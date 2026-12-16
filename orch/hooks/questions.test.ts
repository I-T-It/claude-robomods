import { describe, expect, test } from 'claude-code/testing'

import type { Question } from '../types'
import {
  answeredQuestions,
  answersPrompt,
  isAnswered,
  nextQuestionId,
  orderQuestions,
  parseQuestion,
  parseQuestionFile,
  previousQuestionId,
  questionFileNames,
  questionsDirOf,
  sentStill,
  shownQuestion,
  unsentQuestions,
  withoutIds,
  withPick,
} from './questions'

const FILE = `---
label: Loading onto a playing deck
pr: 588
issue: "#12"
hint: Say what should happen to the song on air
blocking: true
---

A song that is already playing on the deck can be replaced by loading a new one.

The old song keeps playing until the new one is ready.

- a) Keep playing the old song until the new one is ready (recommended)
- b) Refuse the load while the deck plays
- c) Ask first
  and only then load
`

/** A question as the panel holds it, with the fields a test does not care about left empty. */
const question = (id: string, extra: Partial<Question> = {}): Question => ({
  id,
  label: id,
  pr: null,
  issue: null,
  hint: null,
  isBlocking: false,
  explanation: '',
  options: [
    { letter: 'a', text: 'keep it', isRecommended: true },
    { letter: 'b', text: 'drop it', isRecommended: false },
  ],
  ...extra,
})

describe('parsing a question file', () => {
  test('reads the frontmatter, the explanation as paragraphs and the lettered options', () => {
    expect(parseQuestion('q57-deck-loading', FILE)).toEqual({
      id: 'q57-deck-loading',
      label: 'Loading onto a playing deck',
      pr: 588,
      issue: 12,
      hint: 'Say what should happen to the song on air',
      isBlocking: true,
      explanation: 'A song that is already playing on the deck can be replaced by loading a new one.\n\nThe old song keeps playing until the new one is ready.',
      options: [
        { letter: 'a', text: 'Keep playing the old song until the new one is ready', isRecommended: true },
        { letter: 'b', text: 'Refuse the load while the deck plays', isRecommended: false },
        { letter: 'c', text: 'Ask first and only then load', isRecommended: false },
      ],
    })
  })

  test('more than one option may be recommended, in any case and anywhere in the line', () => {
    const parsed = parseQuestion('q1', ['---', 'label: Name', '---', 'Pick a colour.', '- a) Red (Recommended)', '- b) (recommended) Blue', '- c) Green'].join('\n'))

    expect(parsed?.options.map(option => [option.letter, option.text, option.isRecommended])).toEqual([
      ['a', 'Red', true],
      ['b', 'Blue', true],
      ['c', 'Green', false],
    ])
  })

  test('letters are lowercased, and * and + bullets read like -', () => {
    const parsed = parseQuestion('q1', 'Which?\n* A) one\n+ b) two')

    expect(parsed?.options.map(option => option.letter)).toEqual(['a', 'b'])
  })

  test('a file with no frontmatter is all body, and its label is its id', () => {
    expect(parseQuestion('q2-plain', 'Shall we?\n- a) yes\n- b) no')).toEqual({
      id: 'q2-plain',
      label: 'q2-plain',
      pr: null,
      issue: null,
      hint: null,
      isBlocking: false,
      explanation: 'Shall we?',
      options: [
        { letter: 'a', text: 'yes', isRecommended: false },
        { letter: 'b', text: 'no', isRecommended: false },
      ],
    })
  })

  test('missing fields are left out: no label is the id, no hint, no pr, no issue, not blocking', () => {
    const parsed = parseQuestion('q3', '---\npr: soon\nissue:\nblocking: false\nlabel:\n---\nText')

    expect(parsed).toMatchObject({ label: 'q3', pr: null, issue: null, hint: null, isBlocking: false, explanation: 'Text' })
  })

  test('blocking is true or yes, and a pr is a number with or without a hash', () => {
    expect(parseQuestion('q4', '---\nblocking: yes\npr: #9\n---\nx')).toMatchObject({ isBlocking: true, pr: 9 })
    expect(parseQuestion('q4', '---\nblocking: true\npr: 9\n---\nx')).toMatchObject({ isBlocking: true, pr: 9 })
  })

  test('a question with no options is for free text only', () => {
    expect(parseQuestion('q5', '---\nlabel: Name it\n---\nWhat should the module be called?')).toMatchObject({ options: [], explanation: 'What should the module be called?' })
  })

  test('frontmatter that is never closed is part of the body', () => {
    expect(parseQuestion('q6', '---\nlabel: Open\nA question')?.label).toBe('q6')
  })

  test('a label may hold a colon, and quotes around a value are dropped', () => {
    expect(parseQuestion('q7', '---\nlabel: "Deck: loading"\nhint: \'type here\'\n---\nx')).toMatchObject({ label: 'Deck: loading', hint: 'type here' })
  })

  test('Windows line endings read like the others', () => {
    expect(parseQuestion('q8', '---\r\nlabel: A\r\n---\r\nText\r\n- a) one\r\n- b) two\r\n')).toMatchObject({ label: 'A', explanation: 'Text', options: [{ text: 'one' }, { text: 'two' }] })
  })

  test('a file with nothing in it is no question', () => {
    expect(parseQuestion('q9', '')).toBeNull()
    expect(parseQuestion('q9', '  \n\n')).toBeNull()
  })
})

describe('the question folder', () => {
  test('lists the .md files only, not answered/, hidden files or other kinds', () => {
    expect(
      questionFileNames([
        { name: 'q1-a.md', kind: 'file' },
        { name: 'answered', kind: 'dir' },
        { name: 'notes.txt', kind: 'file' },
        { name: '.hidden.md', kind: 'file' },
        { name: 'q2-b.md', kind: 'other' },
        { name: 'q3-c.md', kind: 'file' },
      ]),
    ).toEqual(['q1-a.md', 'q3-c.md'])
  })

  test('is under the repo root', () => {
    expect(questionsDirOf('/repo')).toBe('/repo/.ai/orchestrator/questions')
  })
})

describe('the order of the questions', () => {
  test('blocking ones come first, each group by file name with numbers in natural order', () => {
    const ordered = orderQuestions([question('q10'), question('q9'), question('q58', { isBlocking: true }), question('q2', { isBlocking: true }), question('q100')])

    expect(ordered.map(item => item.id)).toEqual(['q2', 'q58', 'q9', 'q10', 'q100'])
  })

  test('the list given is not changed', () => {
    const list = [question('q2'), question('q1')]

    orderQuestions(list)

    expect(list.map(item => item.id)).toEqual(['q2', 'q1'])
  })
})

describe('sent questions', () => {
  test('the unsent ones are those not in the sent list', () => {
    expect(unsentQuestions([question('q1'), question('q2'), question('q3')], ['q2']).map(item => item.id)).toEqual(['q1', 'q3'])
  })

  test('a sent id is kept while its file is still there, and forgotten once it moved to answered/', () => {
    expect(sentStill(['q1', 'q2'], [question('q2'), question('q3')])).toEqual(['q2'])
  })
})

describe('stepping through the questions', () => {
  const list = [question('q1'), question('q2'), question('q3')]

  test('goes on to the next, and after the last to the first', () => {
    expect(nextQuestionId(list, 'q1')).toBe('q2')
    expect(nextQuestionId(list, 'q3')).toBe('q1')
  })

  test('a question that is not in the list steps to the first; no questions step nowhere', () => {
    expect(nextQuestionId(list, 'gone')).toBe('q1')
    expect(nextQuestionId(list, null)).toBe('q1')
    expect(nextQuestionId([], 'q1')).toBeNull()
  })

  test('goes back to the previous, and before the first to the last', () => {
    expect(previousQuestionId(list, 'q3')).toBe('q2')
    expect(previousQuestionId(list, 'q1')).toBe('q3')
  })

  test('a question that is not in the list steps back to the last; no questions step nowhere', () => {
    expect(previousQuestionId(list, 'gone')).toBe('q3')
    expect(previousQuestionId(list, null)).toBe('q3')
    expect(previousQuestionId([], 'q1')).toBeNull()
  })

  test('the shown question is the one named, else the first', () => {
    expect(shownQuestion(list, 'q2')?.id).toBe('q2')
    expect(shownQuestion(list, 'gone')?.id).toBe('q1')
    expect(shownQuestion(list, null)?.id).toBe('q1')
    expect(shownQuestion([], 'q1')).toBeUndefined()
  })
})

describe('answers', () => {
  test('picking an option records it, picking another replaces it and picking it again takes it back', () => {
    const first = withPick({}, 'q1', 'a')
    const second = withPick(first, 'q1', 'b')

    expect(first).toEqual({ q1: 'a' })
    expect(second).toEqual({ q1: 'b' })
    expect(withPick(second, 'q1', 'b')).toEqual({})
    expect(first).toEqual({ q1: 'a' })
  })

  test('picks of other questions are left alone', () => {
    expect(withPick({ q1: 'a' }, 'q2', 'b')).toEqual({ q1: 'a', q2: 'b' })
    expect(withoutIds({ q1: 'a', q2: 'b', q3: 'c' }, ['q1', 'q3'])).toEqual({ q2: 'b' })
  })

  test('a pick or text is an answer; neither, or only blanks, is not', () => {
    expect(isAnswered({ option: 'a', text: '' })).toBe(true)
    expect(isAnswered({ option: null, text: 'make it smaller' })).toBe(true)
    expect(isAnswered({ option: null, text: '' })).toBe(false)
    expect(isAnswered({ option: null, text: '  \n ' })).toBe(false)
  })

  test('only the questions with a pick or text are answered, in the order given', () => {
    const list = [question('q1'), question('q2'), question('q3'), question('q4')]
    const answered = answeredQuestions(list, { q3: 'b', q1: 'a' }, { q2: 'later', q4: '   ' })

    expect(answered.map(item => [item.question.id, item.answer])).toEqual([
      ['q1', { option: 'a', text: '' }],
      ['q2', { option: null, text: 'later' }],
      ['q3', { option: 'b', text: '' }],
    ])
  })

  test('answers of questions that are not in the list are not taken', () => {
    expect(answeredQuestions([question('q1')], { q9: 'a' }, { q8: 'x' })).toEqual([])
  })
})

describe('the answers prompt', () => {
  const loading = question('q57-deck-loading', {
    label: 'Loading onto a playing deck',
    options: [
      { letter: 'a', text: 'Keep playing', isRecommended: true },
      { letter: 'b', text: 'Refuse the load', isRecommended: false },
    ],
  })

  test('starts with Questions: and gives each answered question as a block of id, label, pick and text', () => {
    const answered = [
      { question: loading, answer: { option: 'b', text: ' only while on air\n ' } },
      { question: question('q58-start', { label: 'Last started at' }), answer: { option: 'a', text: '' } },
    ]

    expect(answersPrompt(answered)).toBe(
      [
        'Questions: my answers to 2 open questions.',
        '',
        'q57-deck-loading (Loading onto a playing deck)',
        'Picked: b) Refuse the load',
        'Text: only while on air',
        '',
        'q58-start (Last started at)',
        'Picked: a) keep it',
      ].join('\n'),
    )
  })

  test('a question answered with text only has no Picked line, and one with a pick only has no Text line', () => {
    expect(answersPrompt([{ question: loading, answer: { option: null, text: 'ask me later' } }])).toBe(
      'Questions: my answers to 1 open question.\n\nq57-deck-loading (Loading onto a playing deck)\nText: ask me later',
    )
    expect(answersPrompt([{ question: loading, answer: { option: 'a', text: '' } }])).not.toContain('Text:')
  })

  test('a picked letter the file no longer has is named without text', () => {
    expect(answersPrompt([{ question: loading, answer: { option: 'z', text: '' } }])).toBe(
      'Questions: my answers to 1 open question.\n\nq57-deck-loading (Loading onto a playing deck)\nPicked: z',
    )
  })

  test('with nothing answered there is no prompt', () => {
    expect(answersPrompt([])).toBeNull()
  })
})

/** A file with three sub-questions, each with its own options, under a shared explanation. */
const SUB_FILE = `---
label: dev-inspect limits
pr: 616
blocking: true
---
PR #616 caps the debug-only dev-inspect server.

## 1. Reply when a cap is hit
What a client sees when it goes over a cap.

- a) An error reply, then the connection closes (recommended)
- b) Close silently

## 2. **Stop** stage
- a) With the engine
- b) Last (recommended)

### 3) Stall cap
How long a stall may last, in your words.
`

describe('a question file with sub-questions', () => {
  test('each numbered section is a question of its own: id and label from the file and the section, the shared explanation first, its own options', () => {
    const [first, second, third, ...rest] = parseQuestionFile('q79-dev-inspect', SUB_FILE)

    expect(rest).toEqual([])
    expect(first).toEqual({
      id: 'q79-dev-inspect#1',
      label: 'dev-inspect limits: Reply when a cap is hit',
      pr: 616,
      issue: null,
      hint: null,
      isBlocking: true,
      explanation: 'PR #616 caps the debug-only dev-inspect server.\n\nWhat a client sees when it goes over a cap.',
      options: [
        { letter: 'a', text: 'An error reply, then the connection closes', isRecommended: true },
        { letter: 'b', text: 'Close silently', isRecommended: false },
      ],
    })
    expect(second?.id).toBe('q79-dev-inspect#2')
    expect(second?.label).toBe('dev-inspect limits: Stop stage')
    expect(second?.explanation).toBe('PR #616 caps the debug-only dev-inspect server.')
    expect(second?.options.map(option => [option.letter, option.text, option.isRecommended])).toEqual([
      ['a', 'With the engine', false],
      ['b', 'Last', true],
    ])
    expect(third?.id).toBe('q79-dev-inspect#3')
    expect(third?.options).toEqual([])
  })

  test('a file without numbered sections is the one question it always was, and a blank file is none', () => {
    expect(parseQuestionFile('q57-deck-loading', FILE)).toEqual([parseQuestion('q57-deck-loading', FILE)])
    expect(parseQuestionFile('q1', '  \n')).toEqual([])
  })

  test('the sub-questions sort by their number after the file name, q79 before q80', () => {
    const ids = orderQuestions([question('q80-x'), question('q79-x#10'), question('q79-x#2')]).map(item => item.id)

    expect(ids).toEqual(['q79-x#2', 'q79-x#10', 'q80-x'])
  })
})
