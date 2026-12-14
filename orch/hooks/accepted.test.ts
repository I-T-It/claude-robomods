import { describe, expect, test } from 'claude-code/testing'

import type { Accept } from '../types'
import {
  acceptedRecord,
  acceptedText,
  acceptsOf,
  againSeenAtOf,
  carriedKey,
  isAccepted,
  patchIdOf,
  pruneAccepts,
  pruneCarried,
  shasToCompare,
  withAccept,
  withCarried,
} from './accepted'

const HEAD = 'bbbbbbbbbbbb2222222222222222222222222222'
const pr = (number: number, headRefOid = HEAD) => ({ number, headRefOid })
const review = (prNumber: number, at: number, sha = HEAD.slice(0, 12)): Accept => ({ pr: prNumber, kind: 'review', sha, at })
const tested = (prNumber: number, at: number, sha = HEAD.slice(0, 12)): Accept => ({ pr: prNumber, kind: 'tested', sha, at })

describe('accepted', () => {
  test('a record for the PR, the kind and the head hides the button', () => {
    expect(isAccepted([review(9, 100)], pr(9), 'review')).toBe(true)
    expect(acceptedRecord([review(9, 100)], pr(9), 'review')).toEqual(review(9, 100))
  })

  test('another head, another PR or the other kind shows the button', () => {
    expect(isAccepted([review(9, 100)], pr(9, `cccc${HEAD.slice(4)}`), 'review')).toBe(false)
    expect(isAccepted([review(9, 100)], pr(10), 'review')).toBe(false)
    expect(isAccepted([review(9, 100)], pr(9), 'tested')).toBe(false)
    expect(isAccepted([tested(9, 100)], pr(9), 'review')).toBe(false)
    expect(isAccepted([], pr(9), 'review')).toBe(false)
  })

  test('a record with no head, or for a PR with no head, never hides the button', () => {
    expect(isAccepted([review(9, 100, '')], pr(9), 'review')).toBe(false)
    expect(isAccepted([review(9, 100)], pr(9, ''), 'review')).toBe(false)
  })

  test('the head is matched by the prefix the prompt carried', () => {
    expect(isAccepted([review(9, 100, HEAD.slice(0, 12))], pr(9, HEAD), 'review')).toBe(true)
    expect(isAccepted([review(9, 100, 'bbbbbbbbbbbb')], pr(9, 'bbbbbbbbbbbc2222'), 'review')).toBe(false)
  })

  test('a line under Accept again first seen after the record shows the button, and a newer record hides it again', () => {
    expect(isAccepted([review(9, 100)], pr(9), 'review', { 9: 200 })).toBe(false)
    // The line was already there when the user accepted: that accept answers it.
    expect(isAccepted([review(9, 300)], pr(9), 'review', { 9: 200 })).toBe(true)
    expect(isAccepted([review(9, 100)], pr(9), 'review', { 10: 200 })).toBe(true)
    expect(isAccepted([review(9, 100)], pr(9), 'review', {})).toBe(true)
  })

  test('a new record for the same PR and kind replaces the old one, and leaves the others', () => {
    const before = [review(9, 100), tested(9, 100), review(10, 100)]
    const after = withAccept(before, review(9, 300, 'cccccccccccc'))

    expect(after).toEqual([tested(9, 100), review(10, 100), review(9, 300, 'cccccccccccc')])
    expect(before).toHaveLength(3)
  })

  test('pruning drops the PRs that are no longer open and keeps the rest in order', () => {
    const records = [review(9, 1), tested(12, 1), review(30, 1)]

    expect(pruneAccepts(records, [9, 30], true)).toEqual([review(9, 1), review(30, 1)])
    expect(pruneAccepts(records, [], true)).toEqual([])
  })

  test('pruning keeps everything when the list of open PRs is not known', () => {
    const records = [review(9, 1), tested(12, 1)]

    expect(pruneAccepts(records, [], false)).toEqual(records)
  })

  test('a PR gets a first-seen time when its Accept again line first shows, keeps it while the line stays, and loses it with the line', () => {
    const first = againSeenAtOf({}, [{ pr: 55 }], 100)

    expect(first).toEqual({ 55: 100 })
    expect(againSeenAtOf(first, [{ pr: 55 }, { pr: 56 }], 200)).toEqual({ 55: 100, 56: 200 })
    expect(againSeenAtOf({ 55: 100, 56: 200 }, [{ pr: 56 }], 300)).toEqual({ 56: 200 })
    expect(againSeenAtOf({ 55: 100 }, [], 300)).toEqual({})
  })

  test('what the store holds is read back as records, and anything misshapen is left out', () => {
    expect(acceptsOf([review(9, 1), tested(12, 2)])).toEqual([review(9, 1), tested(12, 2)])
    expect(
      acceptsOf([review(9, 1), null, 7, 'x', { pr: 'a', kind: 'review', sha: 'x', at: 1 }, { pr: 3, kind: 'other', sha: 'x', at: 1 }, { pr: 3, kind: 'tested', sha: '', at: 1 }, { pr: 3, kind: 'tested', sha: 'x' }]),
    ).toEqual([review(9, 1)])
    expect(acceptsOf(undefined)).toEqual([])
    expect(acceptsOf({ pr: 9 })).toEqual([])
    expect(acceptsOf('garbage')).toEqual([])
  })

  const OLD = HEAD.slice(0, 12)
  const MOVED = `cccc${HEAD.slice(4)}`
  const carriedTo = (head: string, number = 9, sha = OLD) => ({ [carriedKey(number, sha)]: head })

  test('a head that moved with the same patch keeps the accept', () => {
    expect(isAccepted([review(9, 100)], pr(9, MOVED), 'review', {}, carriedTo(MOVED))).toBe(true)
    expect(acceptedRecord([review(9, 100)], pr(9, MOVED), 'review', {}, carriedTo(MOVED))).toEqual(review(9, 100))
    expect(isAccepted([tested(9, 100)], pr(9, MOVED), 'tested', {}, carriedTo(MOVED))).toBe(true)
  })

  test('a head that moved with another patch, or one not compared yet, shows the button', () => {
    expect(isAccepted([review(9, 100)], pr(9, MOVED), 'review', {}, {})).toBe(false)
    // The patch was found the same at an earlier head, not at this one.
    expect(isAccepted([review(9, 100)], pr(9, MOVED), 'review', {}, carriedTo(`dddd${HEAD.slice(4)}`))).toBe(false)
    // Found the same for another PR or for another accepted head.
    expect(isAccepted([review(9, 100)], pr(9, MOVED), 'review', {}, carriedTo(MOVED, 10))).toBe(false)
    expect(isAccepted([review(9, 100)], pr(9, MOVED), 'review', {}, carriedTo(MOVED, 9, 'eeeeeeeeeeee'))).toBe(false)
    expect(isAccepted([review(9, 100)], pr(9, ''), 'review', {}, carriedTo(''))).toBe(false)
  })

  test('a carried accept is still shown again under Accept again', () => {
    expect(isAccepted([review(9, 100)], pr(9, MOVED), 'review', { 9: 200 }, carriedTo(MOVED))).toBe(false)
    expect(isAccepted([review(9, 300)], pr(9, MOVED), 'review', { 9: 200 }, carriedTo(MOVED))).toBe(true)
  })

  test('the note says accepted at the old head, and where the code is unchanged when the head moved', () => {
    expect(acceptedText(review(9, 100), pr(9))).toBe('accepted at bbbbbbb')
    expect(acceptedText(review(9, 100), pr(9, MOVED))).toBe('accepted at bbbbbbb (code unchanged at ccccbbb)')
  })

  test('only a head the accept does not already cover needs its patch compared, once', () => {
    expect(shasToCompare(pr(9), [OLD], {}, new Set())).toEqual([])
    expect(shasToCompare(pr(9, MOVED), [OLD, 'aaaaaaaaaaaa', OLD, ''], {}, new Set())).toEqual([OLD, 'aaaaaaaaaaaa'])
    expect(shasToCompare(pr(9, MOVED), [OLD, 'aaaaaaaaaaaa'], carriedTo(MOVED), new Set())).toEqual(['aaaaaaaaaaaa'])
    expect(shasToCompare(pr(9, MOVED), [OLD, 'aaaaaaaaaaaa'], {}, new Set([`9:${OLD}:${MOVED}`]))).toEqual(['aaaaaaaaaaaa'])
    expect(shasToCompare(pr(9, ''), [OLD], {}, new Set())).toEqual([])
  })

  test('a found patch is kept per PR and accepted head, and goes with its PR', () => {
    const found = withCarried(carriedTo(MOVED, 9, 'aaaaaaaaaaaa'), 9, OLD, MOVED)

    expect(found).toEqual({ ...carriedTo(MOVED), ...carriedTo(MOVED, 9, 'aaaaaaaaaaaa') })
    expect(withCarried(found, 9, OLD, `ffff${HEAD.slice(4)}`)[carriedKey(9, OLD)]).toBe(`ffff${HEAD.slice(4)}`)
    expect(pruneCarried({ ...found, ...carriedTo(MOVED, 10) }, [9])).toEqual(found)
    expect(pruneCarried(found, [])).toEqual({})
  })

  test('orch-patch-id answers a patch-id, or nothing when it could not work one out', () => {
    const id = 'a'.repeat(40)

    expect(patchIdOf({ exitCode: 0, stdout: `${id}\n` })).toBe(id)
    expect(patchIdOf({ exitCode: 1, stdout: `${id}\n` })).toBeNull()
    expect(patchIdOf({ exitCode: 0, stdout: '' })).toBeNull()
    expect(patchIdOf({ exitCode: 0, stdout: 'not an id' })).toBeNull()
    expect(patchIdOf(null)).toBeNull()
  })
})
