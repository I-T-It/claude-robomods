import { describe, expect, test } from 'claude-code/testing'

import type { LiveTest, LiveTestCase, PullRequest, TestCheckout } from '../types'
import { headsOf, isReady, isToTest, liveTestOf, orderedCases, readTests, resultText, testsDirOf } from './live-tests'

const FILE = `---
title: Messages in the basket
prs: #721@706d80571a2b, #722@707C0A36C4D5
round: 3
---
Messages of the basket close at once, and a late payment shows.

## c19 Closing a message
pr: 721
start: the basket, signed in as test-user
data: broken.csv
result: retest: the others move up at once

1. Import broken.csv three times.
2. Press X on the top message.
   It has a red border.

    a sketch
      of the messages

See: the other messages move up at once.
The page does not jump.

## c21 A late payment
pr: #722
result: accepted 2026-12-23

1. Pay after the reminder.
`

const read = (text: string, name = 'basket-messages.md') => readTests([{ name, text }])
const caseOf = (result: string): LiveTestCase | undefined => read(`---\ntitle: A\nprs: #1@abcdef1\n---\n## c1 One\n${result}\n\n1. Do it.`).tests[0]?.cases[0]

const testOf = (id: string, heads: string[], extra: Partial<LiveTest> = {}): LiveTest => ({
  id,
  title: id,
  pullRequests: heads.map((sha, index) => ({ number: index + 1, sha })),
  round: 1,
  waits: null,
  summary: '',
  cases: [],
  ...extra,
})
const headOf = (digit: string): string => digit.repeat(40)
const pr = (number: number, headRefOid: string): PullRequest => ({ number, title: `Change ${number}`, url: '', isDraft: true, headRefName: `b${number}`, baseRefName: 'main', headRefOid, reviewDecision: '' })
const checkoutOf = (head: string, tested: PullRequest[]): TestCheckout => ({ branch: null, head, isOnMain: false, pullRequest: tested[0] ?? null, ...(tested.length > 1 ? { testedTogether: tested } : {}) })

describe('reading a test file', () => {
  test('a full file: the PRs with their heads, the round, the summary and every case as written', () => {
    expect(read(FILE)).toEqual({
      broken: [],
      tests: [
        {
          id: 'basket-messages',
          title: 'Messages in the basket',
          pullRequests: [
            { number: 721, sha: '706d80571a2b' },
            { number: 722, sha: '707c0a36c4d5' },
          ],
          round: 3,
          waits: null,
          summary: 'Messages of the basket close at once, and a late payment shows.',
          cases: [
            {
              id: 'c19',
              title: 'Closing a message',
              pr: 721,
              start: 'the basket, signed in as test-user',
              data: 'broken.csv',
              result: { kind: 'retest', why: 'the others move up at once' },
              steps: '1. Import broken.csv three times.\n2. Press X on the top message.\n   It has a red border.\n\n    a sketch\n      of the messages',
              see: 'the other messages move up at once.\nThe page does not jump.',
            },
            { id: 'c21', title: 'A late payment', pr: 722, start: null, data: null, result: { kind: 'accepted', on: '2026-12-23' }, steps: '1. Pay after the reminder.', see: '' },
          ],
        },
      ],
    })
  })

  test('the result: none is still to test, and so is one that is not written as the rules say', () => {
    expect(caseOf('')?.result).toEqual({ kind: 'todo' })
    expect(caseOf('result:')?.result).toEqual({ kind: 'todo' })
    expect(caseOf('result: accepted 2026-12-23')?.result).toEqual({ kind: 'accepted', on: '2026-12-23' })
    expect(caseOf('result: accepted')?.result).toEqual({ kind: 'accepted', on: '' })
    expect(caseOf('result: accepted for the first half')?.result).toEqual({ kind: 'todo' })
    expect(caseOf('result: retest: the bar was gone')?.result).toEqual({ kind: 'retest', why: 'the bar was gone' })
    expect(caseOf('result: retest')?.result).toEqual({ kind: 'retest', why: '' })
    expect(caseOf('result: problem 2026-12-23: it says "50: 60", and jumps')?.result).toEqual({ kind: 'problem', on: '2026-12-23', text: 'it says "50: 60", and jumps' })
    expect(caseOf('result: problem: it jumps')?.result).toEqual({ kind: 'problem', on: '', text: 'it jumps' })
  })

  test('the result in words', () => {
    expect(resultText({ kind: 'todo' })).toBe('to test')
    expect(resultText({ kind: 'accepted', on: '2026-12-03' })).toBe('accepted 3 Dec')
    expect(resultText({ kind: 'accepted', on: '' })).toBe('accepted')
    expect(resultText({ kind: 'retest', why: 'it moves up' })).toBe('test again: it moves up')
    expect(resultText({ kind: 'retest', why: '' })).toBe('test again')
    expect(resultText({ kind: 'problem', on: '2026-12-23', text: 'it jumps' })).toBe('being fixed: it jumps')
  })

  test('waits, no round, a case with no PR of its own in a test of one PR, and a file with Windows line ends', () => {
    const [found] = read('---\r\ntitle: Search\r\nprs: #5@abcdef12\r\nwaits: a click-through runs\r\n---\r\n\r\n## C2: Empty search\r\nstart: the search page\r\n\r\n- press Enter\r\n').tests

    expect(found).toMatchObject({ waits: 'a click-through runs', round: 1, summary: '' })
    expect(found?.cases).toEqual([{ id: 'c2', title: 'Empty search', pr: 5, start: 'the search page', data: null, result: { kind: 'todo' }, steps: '- press Enter', see: '' }])
    expect(read('---\ntitle: Two\nprs: #5@abcdef1, #6@abcdef2\n---\n## c1 One\n').tests[0]?.cases[0]?.pr).toBeNull()
  })

  test('a file that is no test is named with what is missing, and hides nothing it holds', () => {
    const missingOf = (text: string): string[] | undefined => {
      const { tests, broken } = read(text, 'a.md')

      expect(tests).toEqual([])

      return broken.find(test => test.id === 'a')?.missing
    }

    expect(missingOf('')).toEqual(['a title', 'a `prs` line', 'a case (`## c1 <title>`)'])
    expect(missingOf('---\nprs: #1@abcdef1\n---\n## c1 One\n')).toEqual(['a title'])
    expect(missingOf('---\ntitle: A\n---\n## c1 One\n')).toEqual(['a `prs` line'])
    expect(missingOf('---\ntitle: A\nprs: #1@abcdef1, #2, #3@abc\n---\n## c1 One\n')).toEqual(['the head of #2 (`#2@<sha>`)', 'the head of #3 (`#3@<sha>`)'])
    expect(missingOf('---\ntitle: A\nprs: #1@abcdef1\n---\nJust a text')).toEqual(['a case (`## c1 <title>`)'])
    expect(missingOf('---\ntitle: A\nprs: #1@abcdef1\n---\n## c1 One\n## Closing a message\n## c1 Two\n')).toEqual(['a number for the case "Closing a message"', 'a number of its own for each case named c1'])
  })

  test('the files are in natural order by name', () => {
    const text = '---\ntitle: A\nprs: #1@abcdef1\n---\n## c1 One\n'

    expect(readTests(['t10.md', 't9.md', 'b.md'].map(name => ({ name, text }))).tests.map(test => test.id)).toEqual(['b', 't9', 't10'])
    expect(testsDirOf('/repo')).toBe('/repo/.ai/orchestrator/tests')
  })
})

describe('the cases', () => {
  test('what is to test in the order of the file, also a case to test again, then what is being fixed, then what was accepted', () => {
    const cases = ['result: accepted', '', 'result: problem: x', 'result: retest: y', ''].map((result, index) => ({ ...(caseOf(result) as LiveTestCase), id: `c${index + 1}` }))
    const ordered = orderedCases(testOf('a', [], { cases }))

    expect(ordered.map(item => item.id)).toEqual(['c2', 'c4', 'c5', 'c3', 'c1'])
    expect(ordered.map(isToTest)).toEqual([true, true, true, false, false])
  })

  test('a test is ready when nothing holds it and a case is still to test', () => {
    const todo = [caseOf('') as LiveTestCase]

    expect(isReady(testOf('a', [], { cases: todo }))).toBe(true)
    expect(isReady(testOf('a', [], { cases: todo, waits: 'a click-through runs' }))).toBe(false)
    expect(isReady(testOf('a', [], { cases: [caseOf('result: accepted') as LiveTestCase] }))).toBe(false)
  })
})

describe('which test is live', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(headOf) as [string, string, string]
  const live = (tests: LiveTest[], checkout: TestCheckout | null): string | undefined => liveTestOf(tests, headsOf(checkout))?.id

  test('a single PR, a stack by its top PR, and a group merged for the test', () => {
    const tests = [testOf('single', [a.slice(0, 12)]), testOf('stack', [headOf('1'), b.slice(0, 12)]), testOf('group', [headOf('2'), c.slice(0, 12)])]

    expect(live(tests, checkoutOf(a, [pr(1, a)]))).toBe('single')
    expect(live(tests, checkoutOf(b, [pr(2, b)]))).toBe('stack')
    expect(live(tests, checkoutOf(headOf('9'), [pr(1, headOf('2')), pr(2, c)]))).toBe('group')
    // The PR was pushed to since, and the list of PRs has its new head.
    expect(live(tests, { ...checkoutOf(a, []), pullRequest: null })).toBe('single')
  })

  test('none on main, with no checkout, or when no head is there', () => {
    expect(live([testOf('single', [a])], null)).toBeUndefined()
    expect(live([testOf('single', [a])], checkoutOf(b, []))).toBeUndefined()
    expect(liveTestOf([], [a])).toBeUndefined()
  })

  test('two with the same head: the one with the most of them there, then the first by name', () => {
    const both = checkoutOf(headOf('9'), [pr(1, a), pr(2, b)])

    expect(live([testOf('a-one', [a]), testOf('b-both', [a, b])], both)).toBe('b-both')
    expect(live([testOf('t10', [a]), testOf('t9', [a])], both)).toBe('t9')
  })
})
