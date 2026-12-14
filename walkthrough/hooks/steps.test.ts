import { describe, expect, test } from 'claude-code/testing'

import type { Stop } from '../types'
import { parseDiff } from './diff'
import { DIFF } from './fixtures'
import { cutStep, marksOf, oldLineOf, stepSource, withSources } from './steps'

const { hunks } = parseDiff(DIFF)
const foo = Object.values(hunks).filter(hunk => hunk.path === 'app/Http/Foo.php')

/** app/Http/Foo.php at the head: line n is `l<n>`, except where the diff put its own lines. */
const FOO = Array.from({ length: 50 }, (_, index) => {
  const line = index + 1
  const own: Record<number, string> = { 10: 'a', 11: 'B', 12: 'c', 13: 'd', 41: 'new', 42: 'newer' }

  return own[line] ?? `l${line}`
}).join('\n')

const all = () => true

function stopOf(steps: Stop['steps'], hunkIds: string[]): Stop {
  return { id: 'S1', title: 'Foo::bar()', kind: 'flow', why: 'Handles it.', explanation: '', anchors: [], hunkIds, risks: [], ...(steps === undefined ? {} : { steps }) }
}

describe('steps', () => {
  test('a hunk marks its added lines and what it removed before a line', () => {
    const marks = marksOf(foo)

    expect([...marks.added].sort((a, b) => a - b)).toEqual([11, 12, 41, 42])
    expect(marks.removedBefore.get(11)).toEqual(['b'])
    expect(marks.removedBefore.get(41)).toEqual(['old'])
  })

  test('a new line maps to its old line across the hunks above it', () => {
    expect(oldLineOf(foo, 5)).toBe(5)
    expect(oldLineOf(foo, 10)).toBe(10)
    expect(oldLineOf(foo, 13)).toBe(12)
    expect(oldLineOf(foo, 20)).toBe(19)
    expect(oldLineOf(foo, 41)).toBe(41)
    expect(oldLineOf(foo, 45)).toBe(43)
  })

  test("a step with changes is one diff hunk with git's own header", () => {
    expect(stepSource(FOO, foo, 10, 13, all)).toEqual({ source: '@@ -10,3 +10,4 @@\n a\n-b\n+B\n+c\n d', isChanged: true, to: 13 })
    expect(stepSource(FOO, foo, 41, 42, all)?.source).toBe('@@ -40,1 +41,2 @@\n-old\n+new\n+newer')
  })

  test('a step with no changes is plain source, cut to the end of the file', () => {
    expect(stepSource(FOO, foo, 14, 16, all)).toEqual({ source: 'l14\nl15\nl16', isChanged: false, to: 16 })
    expect(stepSource(FOO, foo, 49, 60, all)?.to).toBe(50)
    expect(stepSource(FOO, foo, 60, 70, all)).toBeNull()
  })

  test('removed lines go with the step that holds the line after them, not the step above', () => {
    const [first, second] =
      withSources([stopOf([{ path: 'app/Http/Foo.php', from: 9, to: 10, text: 'First.' }, { path: 'app/Http/Foo.php', from: 11, to: 13, text: 'Then.' }], ['H1'])], { 'app/Http/Foo.php': FOO }, hunks)[0]?.steps ?? []

    expect(first?.isChanged).toBe(false)
    expect(second?.source).toBe('@@ -11,2 +11,3 @@\n-b\n+B\n+c\n d')
  })

  test('a hunk with changes no step covers is shown whole; a covered one is not', () => {
    const [stop] = withSources([stopOf([{ path: 'app/Http/Foo.php', from: 10, to: 13, text: 'All of it.' }, { path: 'app/Http/Foo.php', from: 41, to: 41, text: 'Half.' }], ['H1', 'H2'])], { 'app/Http/Foo.php': FOO }, hunks)

    expect(stop?.rest).toEqual(['H2'])
  })

  test("a later stop's steps cover a hunk the first stop claimed", () => {
    const stops = withSources(
      [stopOf([{ path: 'app/Http/Foo.php', from: 10, to: 13, text: 'One.' }], ['H1', 'H2']), { ...stopOf([{ path: 'app/Http/Foo.php', from: 40, to: 42, text: 'Two.' }], []), id: 'S2' }],
      { 'app/Http/Foo.php': FOO },
      hunks,
    )

    expect(stops[0]?.rest).toEqual([])
  })

  test('a stop whose file is not at the head loses its steps and shows its hunks', () => {
    const [stop] = withSources([stopOf([{ path: 'old.txt', from: 1, to: 1, text: 'Gone.' }], ['H4'])], { 'old.txt': null }, hunks)

    expect(stop?.steps).toBeUndefined()
    expect(stop?.rest).toBeUndefined()
    expect(stop?.hunkIds).toEqual(['H4'])
  })

  test('a long step is cut, its diff header recounted', () => {
    const body = Array.from({ length: 10 }, (_, index) => `+${index}`)
    const cut = cutStep({ path: 'a.ts', from: 1, to: 10, text: '', source: ['@@ -0,0 +1,10 @@', ...body].join('\n'), isChanged: true }, 4)

    expect(cut).toEqual({ source: '@@ -0,0 +1,4 @@\n+0\n+1\n+2\n+3', isCut: true, left: 6 })
    expect(cutStep({ path: 'a.ts', from: 1, to: 3, text: '', source: 'a\nb\nc', isChanged: false }, 2)).toEqual({ source: 'a\nb', isCut: true, left: 1 })
  })
})
