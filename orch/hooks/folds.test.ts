import { describe, expect, test } from 'claude-code/testing'

import type { NewsItem, PullRequest, Snapshot } from '../types'
import { itemsAtFirst } from './briefing-actions'
import { NO_DRAFT, react } from './draft'
import { foldKey, foldsOf, isFolded, isFoldedAtFirst, keptFolds, newsName, toggleFold } from './folds'

const C19 = foldKey('live', 'c19')
const NEXT = foldKey('next')

describe('folds', () => {
  test('New, Live testing and For you start open with their items; the rest and an accepted case start folded', () => {
    expect((['new', 'live', 'you'] as const).map(section => isFoldedAtFirst(section))).toEqual([false, false, false])
    expect((['earlier', 'work', 'candidates', 'next', 'only', 'saved'] as const).map(section => isFoldedAtFirst(section))).toEqual([true, true, true, true, true, true])
    expect(isFoldedAtFirst('live', { isAnswered: true })).toBe(true)
  })

  test('a section and an item in it have keys of their own', () => {
    expect([foldKey('live'), C19, foldKey('you', '#458')]).toEqual(['live', 'live/c19', 'you/#458'])
  })

  test('only what differs from how it starts is stored', () => {
    const folded = toggleFold({}, C19, false)

    expect(folded).toEqual({ [C19]: true })
    expect(isFolded(folded, C19, false)).toBe(true)
    expect(toggleFold(folded, C19, false)).toEqual({})

    const open = toggleFold(folded, NEXT, true)

    expect(open).toEqual({ [C19]: true, [NEXT]: false })
    expect(isFolded(open, NEXT, true)).toBe(false)
    expect(isFolded({}, NEXT, true)).toBe(true)
  })

  test('the fold of an item that is gone is dropped; that of a section stays, though it is empty now', () => {
    const folds = { [C19]: true, [foldKey('live', 'c20')]: true, [NEXT]: false }

    expect(keptFolds(folds, { [C19]: false })).toEqual({ [C19]: true, [NEXT]: false })
  })

  test('a case folded by hand and then accepted is open again when it has to be tested again', () => {
    const accepted = keptFolds({ [C19]: true }, { [C19]: true })

    expect(accepted).toEqual({})
    expect(isFolded(accepted, C19, false)).toBe(false)
  })

  test('every item the panel can have is known, with how it starts', () => {
    const pr = (number: number): PullRequest => ({ number, title: `Change ${number}`, url: '', isDraft: true, headRefName: `b${number}`, baseRefName: 'main', headRefOid: 'a', reviewDecision: '' })
    const caseOf = (id: string, kind: 'todo' | 'accepted') => ({ id, title: id, pr: 12, start: null, data: null, result: kind === 'todo' ? { kind } : { kind, on: '' }, steps: '', see: '' })
    const item: NewsItem = { about: '#12', text: 'passed', urgent: null, at: 5 }
    const data = {
      repoRoot: '/repo',
      pullRequests: [pr(12)],
      testCheckout: { branch: null, head: 'a', isOnMain: false, pullRequest: pr(30) },
      worktrees: [{ path: '/w/one', branch: 'one', head: 'a' }],
      questionFiles: [
        { id: 'q204-stop', label: 'Stop', pr: null, issue: null, hint: null, isBlocking: false, explanation: '', options: [] },
        { id: 'q205-go', label: 'Go', pr: null, issue: null, hint: null, isBlocking: false, explanation: '', options: [], approval: { action: 'go', isTyped: false } },
      ],
      questions: ['An old question'],
      todo: ['Look'],
      tests: [{ id: 'search', title: 'Search', pullRequests: [], round: 1, waits: null, summary: '', cases: [caseOf('c1', 'todo'), caseOf('c2', 'accepted')] }],
      liveTest: 'search',
      testGroups: [{ title: 'Basket', pullRequests: [], features: [{ text: '#12: x', isChanged: false, cases: [{ text: 'Case 1, old', isChanged: false }] }] }],
      testingCases: [{ text: 'Case 9, alone', isChanged: false }],
      upNext: ['Later'],
      onlyYou: ['Renew it'],
      savedForLater: ['Dark mode'],
    } as unknown as Snapshot
    const agents = [{ id: 'a1', type: 'worker', description: 'build', status: 'running' }]
    const candidates = [{ hash: 'h1', excerpt: 'x', count: 3, agentTypes: [] }]
    const items = itemsAtFirst({ data, news: { fresh: [item], earlier: [{ ...item, about: 'q1', seenAt: 6 }] }, draft: NO_DRAFT, agents, candidates })

    expect(Object.keys(items).filter(key => !items[key]).sort()).toEqual(
      [`new/${newsName(item)}`, 'live/c1', 'live/Case 1, old', 'live/Case 9, alone', 'you/#12', 'you/#30', 'you/An old question', 'you/Look'].sort(),
    )
    expect(Object.keys(items).filter(key => items[key]).sort()).toEqual(
      [`earlier/${newsName({ ...item, about: 'q1' })}`, 'live/c2', 'work/a1', 'work/#12', 'work/#30', 'work/test search', 'work/c1', 'work/c2', 'work/group Basket', 'work/one', 'candidates/h1', 'next/Later', 'only/Renew it', 'saved/Dark mode', 'you/q205'].sort(),
    )

    const draft = react(NO_DRAFT, { kind: 'case', test: 'search', round: 1, case: 'c1', problem: null })

    expect(itemsAtFirst({ data, news: { fresh: [], earlier: [] }, draft, agents, candidates })['live/c1']).toBe(true)
  })

  test('newer news about the same thing is another item, so that it is not hidden by the fold of the older one', () => {
    const item: NewsItem = { about: '#12', text: 'passed', urgent: null, at: 5 }

    expect(newsName(item)).not.toBe(newsName({ ...item, at: 6 }))
  })

  test('what the store held, without what is no fold', () => {
    expect(foldsOf({ [C19]: true, [NEXT]: false, x: 'yes' })).toEqual({ [C19]: true, [NEXT]: false })
    expect([undefined, null, 'x', [true]].map(foldsOf)).toEqual([{}, {}, {}, {}])
  })
})
