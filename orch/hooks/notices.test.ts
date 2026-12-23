import { describe, expect, test } from 'claude-code/testing'

import type { LiveTest, NewsItem, Question } from '../types'
import { markNotified, noticeOf, notifiedOf } from './notices'
import type { Notable } from './notices'

const question = (id: string, isBlocking = true): Question => ({ id, label: id, pr: null, issue: null, hint: null, isBlocking, explanation: '', options: [] })
const testOf = (id: string, title: string, extra: Partial<LiveTest> = {}): LiveTest => ({
  id,
  title,
  pullRequests: [{ number: 1, sha: 'abcdef1' }],
  round: 1,
  waits: null,
  summary: '',
  cases: [{ id: 'c1', title: 'One', pr: 1, start: null, data: null, result: { kind: 'todo' }, steps: '', see: '' }],
  ...extra,
})
const news = (about: string, text: string, urgent: NewsItem['urgent'], at = 1): NewsItem => ({ about, text, urgent, at })
const found = (extra: Partial<Notable> = {}): Notable => ({ news: [], questions: [], tests: [], ...extra })

/** The texts of the notifications after each look, with what was notified kept from one to the next. */
function noticesOf(...looks: Notable[]): (string | null)[] {
  let notified: string[] = []

  return looks.map(look => {
    const text = noticeOf(look, notified)

    notified = markNotified(look, notified)

    return text
  })
}

describe('one notification for a turn', () => {
  test('names the urgent news, counts the blocking questions and names the ready tests', () => {
    const all = found({
      news: [news('#7', 'a key was in a log', 'security'), news('#8', 'passed its review', null)],
      questions: [question('q1'), question('q2', false)],
      tests: [testOf('basket', 'Messages in the basket')],
    })

    expect(noticeOf(all, [])).toBe('Security: #7 a key was in a log. 1 question blocks work, 1 test is ready: Messages in the basket')
  })

  test('several of each, and one kind alone', () => {
    expect(noticeOf(found({ questions: [question('q1'), question('q2')], tests: [testOf('a', 'Search'), testOf('b', 'Export')] }), [])).toBe('2 questions block work, 2 tests are ready: Search, Export')
    expect(noticeOf(found({ questions: [question('q1')] }), [])).toBe('1 question blocks work')
    expect(noticeOf(found({ news: [news('#7', 'two commits are gone', 'damage'), news('q3', 'the limit is reached.', 'stopped')] }), [])).toBe('Damage: #7 two commits are gone. All work stopped: q3 the limit is reached.')
  })

  test('nothing for what does not wait for the user', () => {
    const accepted = testOf('a', 'Search', { cases: [{ ...(testOf('a', '').cases[0] as LiveTest['cases'][number]), result: { kind: 'accepted', on: '' } }] })

    expect(noticeOf(found({ news: [news('#8', 'merged', null)], questions: [question('q2', false)], tests: [accepted, testOf('b', 'Export', { waits: 'a click-through runs' })] }), [])).toBeNull()
    expect(noticeOf(found(), [])).toBeNull()
  })
})

describe('never twice', () => {
  const ready = found({ questions: [question('q1')], tests: [testOf('a', 'Search')] })

  test('a question and a test round are notified once, also when they were away for a while', () => {
    expect(noticesOf(ready, ready, found(), ready)).toEqual(['1 question blocks work, 1 test is ready: Search', null, null, null])
  })

  test('a new round, a question that starts to block and newer news about the same thing count again', () => {
    expect(noticesOf(found({ tests: [testOf('a', 'Search')] }), found({ tests: [testOf('a', 'Search', { round: 2 })] }))).toEqual(['1 test is ready: Search', '1 test is ready: Search'])
    expect(noticesOf(found({ questions: [question('q1', false)] }), ready)[1]).toContain('1 question blocks work')
    expect(noticesOf(found({ news: [news('#7', 'a', 'damage', 1)] }), found({ news: [news('#7', 'b', 'damage', 2)] }))).toEqual(['Damage: #7 a.', 'Damage: #7 b.'])
  })

  test('a test that was not ready yet is notified once it is', () => {
    expect(noticesOf(found({ tests: [testOf('a', 'Search', { waits: 'a click-through runs' })] }), ready)[1]).toContain('Search')
  })

  test('turning the mode on marks what is there, so only what comes after it is notified', () => {
    const atStart = markNotified(ready, [])

    expect(noticeOf(ready, atStart)).toBeNull()
    expect(noticeOf(found({ questions: [question('q1'), question('q2')] }), atStart)).toBe('1 question blocks work')
  })
})

test('what is there now is always remembered, and of what is gone the last 500 names', () => {
  const many = found({ questions: Array.from({ length: 700 }, (_, index) => question(`q${index}`)) })
  const all = markNotified(many, [])

  expect(all).toHaveLength(700)
  expect(noticeOf(many, all)).toBeNull()
  expect(markNotified(many, all)).toEqual(all)

  const later = markNotified(found({ questions: [question('q900')] }), all)

  expect(later).toHaveLength(501)
  expect(noticeOf(found({ questions: [question('q699'), question('q900')] }), later)).toBeNull()
})

test('what the store held, without what is no name', () => {
  expect(notifiedOf(['a', 1, null])).toEqual(['a'])
  expect([undefined, null, 'x'].map(notifiedOf)).toEqual([[], [], []])
})
