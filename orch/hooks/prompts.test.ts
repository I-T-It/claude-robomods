import { describe, expect, test } from 'claude-code/testing'

import {
  acceptGroupPrompt,
  groupProblemPrompt,
  openPrompt,
  problemFoundPrompt,
  reviewAcceptedMarkedPrompt,
  reviewAcceptedPrompt,
  shaOf,
  statusPrompt,
  stopPrompt,
  testedPrompt,
  testedTogetherPrompt,
  testGroupPrompt,
  testThisPrompt,
} from './prompts'

const HEAD = 'abcdef0123456789abcdef0123456789abcdef01'

describe('sha of a head', () => {
  test('is the first twelve characters', () => {
    expect(shaOf(HEAD)).toBe('abcdef012345')
  })

  test('a shorter one stays whole', () => {
    expect(shaOf('aaaa')).toBe('aaaa')
  })
})

describe('accept prompts', () => {
  test('the code review prompt names the PR, the head it was read at, and merges only if that head is still the head', () => {
    expect(reviewAcceptedPrompt({ number: 9, headRefOid: HEAD })).toBe(
      'PR #9: code review accepted at abcdef012345; merge it in merge order (only if its head is still abcdef012345).',
    )
  })

  test('the marked code review prompt also asks for a comment saying it was checked, before the merge', () => {
    expect(reviewAcceptedMarkedPrompt({ number: 9, headRefOid: HEAD })).toBe(
      'PR #9: code review accepted at abcdef012345; post a comment marking it checked, then merge it in merge order (only if its head is still abcdef012345).',
    )
    expect(reviewAcceptedMarkedPrompt({ number: 9, headRefOid: '' })).toBeNull()
  })

  test('the test prompt names the PR and the head that was tested', () => {
    expect(testedPrompt({ number: 12, headRefOid: HEAD })).toBe('PR #12: tested and works as intended at abcdef012345; mark it ready.')
  })

  test('the test prompt of a local merge names every PR in it with the head that was tested, and asks to mark them all ready', () => {
    const prs = [
      { number: 154, headRefOid: `154${HEAD}` },
      { number: 155, headRefOid: `155${HEAD}` },
      { number: 156, headRefOid: `156${HEAD}` },
    ]

    expect(testedTogetherPrompt(prs)).toBe(
      'PRs #154 at 154abcdef012, #155 at 155abcdef012, #156 at 156abcdef012: tested together and work as intended; mark them ready.',
    )
    expect(testedTogetherPrompt([...prs.slice(0, 2), { number: 156, headRefOid: '' }])).toBeNull()
  })

  test('a PR with no known head has no accept prompt, since there is no head to pin it to', () => {
    expect(reviewAcceptedPrompt({ number: 9, headRefOid: '' })).toBeNull()
    expect(testedPrompt({ number: 9, headRefOid: '  ' })).toBeNull()
  })
})

describe('the other panel prompts', () => {
  test('each names the PR and says what to do', () => {
    expect(testThisPrompt(12)).toBe('PR #12: put it on the test checkout and give me the test steps.')
    expect(openPrompt(12)).toBe(
      'PR #12: open the app for testing: build it, prepare the test data for every case and go to the screen of each case.',
    )
    expect(problemFoundPrompt(12, '  The toggle does nothing.  ')).toBe('PR #12: the test found a problem: The toggle does nothing.')
    expect(statusPrompt(7)).toBe('PR #7: ask its agent where it stands.')
    expect(stopPrompt(7)).toBe('PR #7: stop the agent working on it.')
  })
})

describe('test group prompts', () => {
  const group = {
    title: 'Deck loading',
    pullRequests: [
      { number: 588, sha: '6e85867ab12c99' },
      { number: 590, sha: '5667ccf' },
    ],
  }

  test('each starts with the group title in quotes', () => {
    expect(testGroupPrompt('Deck loading')).toBe(
      'Group "Deck loading": test the group: put its combination on the test checkout, build the app, prepare the test data for every case and go to the screen of each case.',
    )
    expect(groupProblemPrompt('Deck loading', '  The drop does nothing.  ')).toBe('Group "Deck loading": the test found a problem: The drop does nothing.')
  })

  test('the accept names every PR of the group at the head its combination holds, in merge order', () => {
    expect(acceptGroupPrompt(group)).toBe(
      'Group "Deck loading": PRs #588 at 6e85867ab12c, #590 at 5667ccf: tested together and work as intended; mark them ready.',
    )
  })
})
