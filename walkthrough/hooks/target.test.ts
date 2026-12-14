import { describe, expect, test } from 'claude-code/testing'

import type { Target } from '../types'
import { blobUrl, dateOf, defaultSpecOf, keyOf, labelOf, parseSetting, parseSpec, repoRootOf, slugOf, splitNotes } from './target'

const PR: Target = {
  kind: 'pr',
  number: 123,
  url: 'https://github.com/o/r/pull/123',
  title: 'Petitions',
  isOwn: true,
  isDraft: false,
  state: 'OPEN',
  baseRef: 'main',
  headRef: 'feat/petitions',
}
const BASE = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)
const DAY = Date.UTC(2026, 9, 15, 12)

describe('target', () => {
  test('each argument gives the right spec, and garbage a clear error', async () => {
    expect(parseSpec('')).toEqual({ kind: 'default' })
    expect(parseSpec('   ')).toEqual({ kind: 'default' })
    expect(parseSpec('5')).toEqual({ kind: 'pr', number: 5 })
    expect(parseSpec('#5')).toEqual({ kind: 'pr', number: 5 })
    expect(parseSpec('https://github.com/I-T-It/claude-robomods/pull/42')).toEqual({ kind: 'pr', number: 42 })
    expect(parseSpec('https://github.com/o/r/pull/42/files')).toEqual({ kind: 'pr', number: 42 })
    expect(parseSpec('main..feat')).toEqual({ kind: 'range', from: 'main', to: 'feat', isThreeDot: false })
    expect(parseSpec('a...b')).toEqual({ kind: 'range', from: 'a', to: 'b', isThreeDot: true })
    expect(parseSpec('0123456789abcdef0123456789abcdef01234567')).toEqual({ kind: 'commit', sha: '0123456789abcdef0123456789abcdef01234567' })
    expect(parseSpec('abc1234')).toEqual({ kind: 'commit', sha: 'abc1234' })
    expect(parseSpec('wip')).toEqual({ kind: 'wip' })
    expect(parseSpec('WIP')).toEqual({ kind: 'wip' })
    expect(parseSpec('session')).toEqual({ kind: 'session' })
    expect(parseSpec('feat/walkthrough-mod')).toEqual({ kind: 'branch', name: 'feat/walkthrough-mod' })
    expect(parseSpec('main')).toEqual({ kind: 'branch', name: 'main' })

    for (const garbage of ['foo bar', '???', '#x', '-rf', 'a..', '..b', 'a....b', 'feat/', 'x.lock', 'https://example.com/x']) {
      const parsed = parseSpec(garbage)

      expect('error' in parsed ? parsed.error : '').toContain(garbage)
    }
  })

  test('the first word is the target; the rest, after an optional separator, is notes', async () => {
    const notes = 'but keep language easy and for a developer that has 15+ years experience, just not with Rust.'

    expect(splitNotes('')).toEqual({ target: '', notes: '' })
    expect(splitNotes('   ')).toEqual({ target: '', notes: '' })
    expect(splitNotes('8')).toEqual({ target: '8', notes: '' })
    expect(splitNotes(' feat/x ')).toEqual({ target: 'feat/x', notes: '' })
    expect(splitNotes(`8 - ${notes}`)).toEqual({ target: '8', notes })
    expect(splitNotes(`8 ${notes}`)).toEqual({ target: '8', notes })

    for (const separator of ['-', '--', '–', '—', ':']) {
      expect(splitNotes(`#8 ${separator} plain language`)).toEqual({ target: '#8', notes: 'plain language' })
      expect(splitNotes(`main..feat  ${separator}   plain language  `)).toEqual({ target: 'main..feat', notes: 'plain language' })
    }

    // A colon glued to the target is a separator too: no ref name holds one.
    expect(splitNotes('8: plain language')).toEqual({ target: '8', notes: 'plain language' })
    expect(splitNotes('https://github.com/o/r/pull/8: plain')).toEqual({ target: 'https://github.com/o/r/pull/8', notes: 'plain' })
    // Only a separator word is dropped: a dash that starts a word, or one inside the notes, stays.
    expect(splitNotes('8 -fast and easy')).toEqual({ target: '8', notes: '-fast and easy' })
    expect(splitNotes('8 - easy - and short')).toEqual({ target: '8', notes: 'easy - and short' })
    expect(splitNotes('wip -')).toEqual({ target: 'wip', notes: '' })
    expect(splitNotes('wip\n- two\nlines')).toEqual({ target: 'wip', notes: 'two\nlines' })
  })

  test('the target stays strict: only the first word counts, a stray separator is never a target', async () => {
    for (const args of ['- plain language', '-- plain', ': plain', ':', '8:']) {
      const { target } = splitNotes(args)
      const parsed = parseSpec(target)

      expect('error' in parsed ? parsed.error : '').toContain(target)
    }

    expect(parseSpec(splitNotes('foo bar baz').target)).toEqual({ kind: 'branch', name: 'foo' })
    expect(parseSpec(splitNotes('WIP - easy').target)).toEqual({ kind: 'wip' })
    expect(parseSpec(splitNotes('a..b - easy').target)).toEqual({ kind: 'range', from: 'a', to: 'b', isThreeDot: false })
    expect(parseSpec(splitNotes('abc1234 - easy').target)).toEqual({ kind: 'commit', sha: 'abc1234' })
    expect(parseSpec(splitNotes('session: easy').target)).toEqual({ kind: 'session' })
  })

  test('`comment on|off|status` is a setting; a lone `comment` stays a branch name', async () => {
    expect(parseSetting('comment on')).toEqual({ comment: 'on' })
    expect(parseSetting('  comment   OFF ')).toEqual({ comment: 'off' })
    expect(parseSetting('comment status')).toEqual({ comment: 'status' })
    expect(parseSetting('comment')).toBeNull()
    expect(parseSetting('')).toBeNull()
    expect(parseSetting('5')).toBeNull()
    expect(parseSetting('comment-fix')).toBeNull()
    expect(parseSetting('main..feat')).toBeNull()

    for (const garbage of ['comment maybe', 'comment on now']) {
      const parsed = parseSetting(garbage)

      expect(parsed !== null && 'error' in parsed ? parsed.error : '').toContain('comment on|off|status')
    }
  })

  test('no argument walks the PR on the test checkout in orch mode, and the current branch otherwise', async () => {
    expect(defaultSpecOf(true, 12)).toEqual({ kind: 'pr', number: 12 })
    expect(defaultSpecOf(true, null)).toEqual({ kind: 'current' })
    expect(defaultSpecOf(false, 12)).toEqual({ kind: 'current' })
    expect(defaultSpecOf(false, null)).toEqual({ kind: 'current' })
  })

  test('each kind has a label, a store key and a map-file slug', async () => {
    const cases: [Target, string, string, string][] = [
      [PR, '#123', 'pr:123', 'pr-123'],
      [{ kind: 'branch', name: 'feat/x' }, 'feat/x', 'branch:feat/x', 'branch-feat-x'],
      [{ kind: 'branch', name: 'feat/x', isCurrent: true }, 'feat/x + uncommitted', 'current:feat/x', 'branch-feat-x'],
      [{ kind: 'range', from: 'main', to: 'feat' }, 'main..feat', 'range:main..feat', 'range-aaaaaaa-bbbbbbb'],
      [{ kind: 'range', from: 'main', to: 'feat', isThreeDot: true }, 'main...feat', 'range:main...feat', 'range-aaaaaaa-bbbbbbb'],
      [{ kind: 'commit', sha: HEAD }, 'bbbbbbb', `commit:${HEAD}`, 'commit-bbbbbbb'],
      [{ kind: 'wip' }, 'wip', 'wip', 'wip-2026-10-15'],
      [{ kind: 'session' }, 'session', 'session', 'session-2026-10-15'],
    ]

    for (const [target, label, key, slug] of cases) {
      expect(labelOf(target)).toBe(label)
      expect(keyOf(target)).toBe(key)
      expect(slugOf(target, BASE, HEAD, DAY)).toBe(slug)
    }
  })

  test('a worktree resolves to the main repository, and a GitHub blob link points at the head', async () => {
    expect(repoRootOf('/repo/.git\n')).toBe('/repo')
    expect(repoRootOf('/repo/.git/')).toBe('/repo')
    expect(dateOf(DAY)).toBe('2026-10-15')
    expect(blobUrl('https://github.com/o/r/pull/123', HEAD, 'app/A.php', 12)).toBe(`https://github.com/o/r/blob/${HEAD}/app/A.php#L12`)
  })
})
