import { describe, expect, test } from 'claude-code/testing'

import { carriedKey } from './accepted'
import { hasCommand, walkedHeadsOf, walkedLabelOf } from './walked'

const ROOT = '/home/me/repo'
const HEAD = '1111111111111111111111111111111111111111'
const OLD = '2222222222222222222222222222222222222222'

/** The `walked` state the walkthrough mod keeps: marks keyed `${repoRoot}#${pr}`. */
const marks = (mark: Record<string, unknown>, pr = 12) => ({ [`${ROOT}#${pr}`]: { repoRoot: ROOT, pr, at: 1, ...mark } })

describe('walked label', () => {
  test('a mark whose approved head is the PR head reads walked', () => {
    expect(walkedLabelOf(marks({ sha: HEAD, approvedSha: HEAD }), ROOT, 12, HEAD)).toBe('walked')
  })

  test('a mark whose walked head is the PR head reads walked, approved or not', () => {
    expect(walkedLabelOf(marks({ sha: HEAD }), ROOT, 12, HEAD)).toBe('walked')
    expect(walkedLabelOf(marks({ sha: OLD, approvedSha: HEAD }), ROOT, 12, HEAD)).toBe('walked')
  })

  test('a mark for an older head reads walked (stale)', () => {
    expect(walkedLabelOf(marks({ sha: OLD }), ROOT, 12, HEAD)).toBe('walked (stale)')
    expect(walkedLabelOf(marks({ sha: OLD, approvedSha: OLD }), ROOT, 12, HEAD)).toBe('walked (stale)')
  })

  test('no mark for this PR or this repository reads nothing', () => {
    expect(walkedLabelOf(marks({ sha: HEAD }, 13), ROOT, 12, HEAD)).toBeNull()
    expect(walkedLabelOf(marks({ sha: HEAD }), '/home/me/other', 12, HEAD)).toBeNull()
    expect(walkedLabelOf({}, ROOT, 12, HEAD)).toBeNull()
  })

  test('absent, unreadable or misshapen state reads nothing', () => {
    for (const state of [undefined, null, 7, 'walked', [], [marks({ sha: HEAD })], { [`${ROOT}#12`]: null }, { [`${ROOT}#12`]: 'x' }, { [`${ROOT}#12`]: {} }, { [`${ROOT}#12`]: { sha: 5, approvedSha: [] } }]) {
      expect(walkedLabelOf(state, ROOT, 12, HEAD)).toBeNull()
    }
  })

  test('a PR with no known head is not called stale', () => {
    expect(walkedLabelOf(marks({ sha: OLD }), ROOT, 12, '')).toBeNull()
  })

  test('an inherited key is no mark', () => {
    expect(walkedLabelOf(Object.create(marks({ sha: HEAD })), ROOT, 12, HEAD)).toBeNull()
  })

  test('an older head whose patch is the same as at the PR head now reads walked, not stale', () => {
    const carried = { [carriedKey(12, OLD)]: HEAD }

    expect(walkedLabelOf(marks({ sha: OLD }), ROOT, 12, HEAD, carried)).toBe('walked')
    expect(walkedLabelOf(marks({ sha: OLD, approvedSha: OLD }), ROOT, 12, HEAD, carried)).toBe('walked')
    expect(walkedLabelOf(marks({ sha: '3333333333333333333333333333333333333333', approvedSha: OLD }), ROOT, 12, HEAD, carried)).toBe('walked')
  })

  test('a patch found the same for another PR, another head or an older head of the PR does not clear stale', () => {
    expect(walkedLabelOf(marks({ sha: OLD }), ROOT, 12, HEAD, { [carriedKey(13, OLD)]: HEAD })).toBe('walked (stale)')
    expect(walkedLabelOf(marks({ sha: OLD }), ROOT, 12, HEAD, { [carriedKey(12, HEAD)]: HEAD })).toBe('walked (stale)')
    expect(walkedLabelOf(marks({ sha: OLD }), ROOT, 12, HEAD, { [carriedKey(12, OLD)]: OLD })).toBe('walked (stale)')
  })

  test('the heads a PR was walked or approved at are listed, for the patch comparison', () => {
    expect(walkedHeadsOf(marks({ sha: OLD, approvedSha: HEAD }), ROOT, 12)).toEqual([OLD, HEAD])
    expect(walkedHeadsOf(marks({ sha: OLD }), ROOT, 12)).toEqual([OLD])
    expect(walkedHeadsOf(marks({ sha: OLD }), ROOT, 13)).toEqual([])
    expect(walkedHeadsOf(undefined, ROOT, 12)).toEqual([])
    expect(walkedHeadsOf({ [`${ROOT}#12`]: { sha: 5, approvedSha: '' } }, ROOT, 12)).toEqual([])
  })
})

describe('command check', () => {
  const list = [
    { name: 'orch', description: '', source: 'plugin' },
    { name: 'walkthrough', description: '', source: 'plugin' },
  ]

  test('finds a command by its exact name', () => {
    expect(hasCommand(list, 'walkthrough')).toBe(true)
    expect(hasCommand(list, 'walk')).toBe(false)
  })

  test('anything but a list of commands has none', () => {
    for (const value of [undefined, null, 'walkthrough', {}, [null, 7, { name: 5 }, {}]]) {
      expect(hasCommand(value, 'walkthrough')).toBe(false)
    }
  })
})
