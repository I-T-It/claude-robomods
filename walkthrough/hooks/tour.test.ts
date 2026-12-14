import { describe, expect, test } from 'claude-code/testing'

import type { Stop } from '../types'
import { parseDiff } from './diff'
import { DIFF } from './fixtures'
import { ASKER, askPrompt, parseTour, plainStops, tourPrompt } from './tour'

const { files, hunks } = parseDiff(DIFF)

const REPLY = {
  title: 'Foo route',
  summary: 'Adds the /foo route and its controller.',
  map: [{ path: 'routes/web.php', role: 'routes' }],
  stops: [
    {
      title: 'The route',
      kind: 'entry',
      why: 'Where a request enters.',
      explanation: 'See routes/web.php:2.',
      anchors: [{ path: 'routes/web.php', line: 2, label: 'route' }],
      hunkIds: ['H3', 'H99'],
      risks: ['No auth middleware'],
    },
    { title: 'The controller', kind: 'flow', why: 'Handles it.', explanation: 'x', anchors: [], hunkIds: ['H1', 'H3'], risks: [] },
    { title: 'Nothing real', kind: 'detail', why: 'y', explanation: 'z', anchors: [], hunkIds: ['H42'], risks: [] },
  ],
}

describe('tour', () => {
  test('a reply is read through prose or a code fence', async () => {
    const inProse = parseTour(`Here is the tour:\n${JSON.stringify(REPLY)}\nEnjoy.`, files, hunks)
    const inFence = parseTour(`\`\`\`json\n${JSON.stringify(REPLY, null, 2)}\n\`\`\``, files, hunks)

    expect(inProse?.title).toBe('Foo route')
    expect(inFence?.summary).toBe('Adds the /foo route and its controller.')
    expect(inFence?.map).toEqual([{ path: 'routes/web.php', role: 'routes' }])
  })

  test('unknown hunk ids are dropped, a hunk claimed twice stays with the first stop, and an empty stop is dropped', async () => {
    const tour = parseTour(JSON.stringify(REPLY), files, hunks)

    expect(tour?.stops.map(stop => [stop.title, stop.hunkIds])).toEqual([
      ['The route', ['H3']],
      ['The controller', ['H1']],
      ['Also changed', ['H2', 'H4', 'H5', 'H6']],
    ])
    expect(tour?.stops[0]).toMatchObject({ id: 'S1', kind: 'entry', risks: ['No auth middleware'], anchors: [{ path: 'routes/web.php', line: 2, label: 'route' }] })
  })

  test('unclaimed visible hunks go to a last "Also changed" stop, per file, hidden ones never', async () => {
    const tour = parseTour(JSON.stringify({ ...REPLY, stops: REPLY.stops.slice(0, 1) }), files, hunks)
    const also = tour?.stops.at(-1)

    expect(also?.title).toBe('Also changed')
    expect(also?.hunkIds).toEqual(['H1', 'H2', 'H4', 'H5', 'H6'])
    expect(also?.anchors.map(anchor => `${anchor.path}:${anchor.line}`)).toEqual(['app/Http/Foo.php:10', 'old.txt:1', 'moved.txt:1', 'two words.txt:1'])
    expect(also?.hunkIds).not.toContain('H7')
    expect(also?.hunkIds).not.toContain('H8')
  })

  test('file ids from a per-file index claim every hunk of that file', async () => {
    const tour = parseTour(JSON.stringify({ ...REPLY, stops: [{ ...REPLY.stops[1], hunkIds: ['F1'] }] }), files, hunks)

    expect(tour?.stops[0]?.hunkIds).toEqual(['H1', 'H2'])
  })

  test('garbage gives null', async () => {
    expect(parseTour('I could not do it.', files, hunks)).toBeNull()
    expect(parseTour('{"title": "x"}', files, hunks)).toBeNull()
    expect(parseTour('{"stops": "many"}', files, hunks)).toBeNull()
    expect(parseTour('{not json}', files, hunks)).toBeNull()
  })

  test('the plain tour is one stop per visible file, with no explanation', async () => {
    const stops = plainStops(files, hunks)

    expect(stops.map(stop => [stop.title, stop.hunkIds, stop.kind])).toEqual([
      ['app/Http/Foo.php', ['H1', 'H2'], 'other'],
      ['routes/web.php', ['H3'], 'other'],
      ['old.txt', ['H4'], 'other'],
      ['moved.txt', ['H5'], 'other'],
      ['two words.txt', ['H6'], 'other'],
    ])
    expect(stops.every(stop => stop.explanation === '' && stop.why === '')).toBe(true)
    expect(stops[0]?.anchors).toEqual([{ path: 'app/Http/Foo.php', line: 10, label: 'app/Http/Foo.php:10' }])
  })

  test('the guide prompt names base and head and leaves hidden files out', async () => {
    const prompt = tourPrompt({
      repoRoot: '/repo',
      checkoutRoot: '/repo',
      label: '#12',
      title: 'Foo route',
      base: 'a'.repeat(40),
      head: 'b'.repeat(40),
      notes: '# Notes\nUse actions.',
      files,
      hunks,
    })

    expect(prompt).toContain(`Base: ${'a'.repeat(40)}`)
    expect(prompt).toContain(`Head: ${'b'.repeat(40)}`)
    expect(prompt).toContain('H1 app/Http/Foo.php')
    expect(prompt).toContain('Use actions.')
    expect(prompt).not.toContain('package-lock.json')
    expect(prompt).not.toContain('logo.png')
    expect(prompt).not.toContain('gen/api.ts')
  })

  test('the guide agent is kept from the model, and other agents are left alone', async ($, on) => {
    on('agent.offer', () => ({ isOffered: true }))
    const offer = (agent: string) => ({ agent, description: '', source: 'plugin', provider: { plugin: 'walkthrough', tier: 'user' } }) as never

    expect((await $.agent.offer(offer('walkthrough:guide'))).isOffered).toBe(false)
    expect((await $.agent.offer(offer('Explore'))).isOffered).toBe(true)
    expect((await $.agent.offer(offer('orch:worker'))).isOffered).toBe(true)
  })

  test('the audience and the notes for this tour come before the project notes, and only when given', async () => {
    const ask = { repoRoot: '/r', checkoutRoot: '/r', label: '#12', title: 'Foo', base: 'a', head: 'b', notes: '# Project\nUse actions.', files, hunks }
    const plain = tourPrompt(ask)

    expect(plain).not.toContain('## Audience')
    expect(plain).not.toContain('## Notes for this tour')
    expect(tourPrompt({ ...ask, audience: '  \n', requestNotes: ' ' })).toBe(plain)

    const prompt = tourPrompt({ ...ask, audience: 'Write for a Rust newcomer.\n', requestNotes: 'Stress the error handling.' })

    expect(prompt).toContain('## Audience (standing preference, applies to every tour)\nWrite for a Rust newcomer.\n')
    expect(prompt).toContain('## Notes for this tour (typed with the command; they win over the audience where the two differ)\nStress the error handling.\n')
    expect(prompt.indexOf('## Audience')).toBeLessThan(prompt.indexOf('## Notes for this tour'))
    expect(prompt.indexOf('## Notes for this tour')).toBeLessThan(prompt.indexOf('## Project notes (CLAUDE.md)'))
    expect(tourPrompt({ ...ask, requestNotes: 'Only this.' })).not.toContain('## Audience')
    expect(tourPrompt({ ...ask, audience: 'Only this.' })).not.toContain('## Notes for this tour')
  })

  test('the audience and the notes for this tour are each clipped to 3k characters', async () => {
    const prompt = tourPrompt({ repoRoot: '/r', checkoutRoot: '/r', label: 'wip', title: 'wip', base: 'a', head: 'worktree', notes: '', audience: 'a'.repeat(9000), requestNotes: 'q'.repeat(9000), files, hunks })

    expect(prompt.match(/a{20,}/g)?.some(run => run.length > 3000)).toBe(false)
    expect(prompt.match(/q{20,}/g)?.some(run => run.length > 3000)).toBe(false)
    expect(prompt).toContain('a'.repeat(3000))
    expect(prompt).toContain('q'.repeat(3000))
  })

  test('a question carries the audience and the notes between the stop and the diff, only when given', async () => {
    const stop: Stop = { id: 'S1', title: 'The route', kind: 'entry', why: 'Where a request enters.', explanation: 'See routes/web.php:2.', anchors: [], hunkIds: ['H3'], risks: [] }
    const ask = { label: '#12', stop, hunks: [hunks.H3 as never], file: null, qa: [], question: 'What is Result?' }
    const plain = askPrompt(ask)

    expect(plain).not.toContain('## Audience')
    expect(plain).not.toContain('## Notes for this tour')
    expect(askPrompt({ ...ask, audience: ' ', requestNotes: '' })).toBe(plain)

    const prompt = askPrompt({ ...ask, audience: 'Plain words.', requestNotes: 'Two sentences.' })

    expect(prompt.indexOf('Explanation: See routes/web.php:2.')).toBeLessThan(prompt.indexOf('## Audience'))
    expect(prompt.indexOf('## Audience')).toBeLessThan(prompt.indexOf('Plain words.'))
    expect(prompt.indexOf('Plain words.')).toBeLessThan(prompt.indexOf('## Notes for this tour'))
    expect(prompt.indexOf('Two sentences.')).toBeLessThan(prompt.indexOf('## Diff at this stop'))
    expect(prompt.endsWith('## Question\nWhat is Result?')).toBe(true)
  })

  test('the question prompt tells sonnet how to use both sections and keeps its word limit', async () => {
    expect(ASKER).toContain('Audience')
    expect(ASKER).toContain('Notes for this tour')
    expect(ASKER).toContain('they win where the two differ')
    expect(ASKER).toContain('at most 150 words')
  })

  test('the notes are clipped to 5k characters', async () => {
    const prompt = tourPrompt({ repoRoot: '/r', checkoutRoot: '/r', label: 'wip', title: 'wip', base: 'a', head: 'worktree', notes: 'n'.repeat(9000), files, hunks })

    expect(prompt.match(/n+/g)?.some(run => run.length > 5000)).toBe(false)
  })

  test('steps are read with the stop; a stop of a hunk claimed before stays when it has steps; malformed steps go', () => {
    const reply = JSON.stringify({
      ...REPLY,
      stops: [
        { title: 'One', kind: 'flow', why: '', hunkIds: ['H1'], steps: [{ path: 'app/Http/Foo.php', from: 10, to: 13, text: 'First.' }, { path: '', from: 1, to: 2, text: 'x' }, { path: 'a', from: 5, to: 2, text: 'x' }, { path: 'a', from: 1, text: '' }] },
        { title: 'Two', kind: 'flow', why: '', hunkIds: ['H1'], steps: [{ path: 'app/Http/Foo.php', from: 14, to: 9000, text: 'Then.' }] },
        { title: 'Three', kind: 'flow', why: '', hunkIds: ['H1'] },
      ],
    })
    const stops = parseTour(reply, files, hunks)?.stops ?? []

    expect(stops.map(stop => stop.title)).toEqual(['One', 'Two', 'Also changed'])
    expect(stops[0]?.steps).toEqual([{ path: 'app/Http/Foo.php', from: 10, to: 13, text: 'First.' }])
    expect(stops[1]?.hunkIds).toEqual([])
    expect(stops[1]?.steps?.[0]?.to).toBe(213)
    expect(stops[2]?.steps).toBeUndefined()
  })

  test('a question carries the steps the developer saw', () => {
    const stop: Stop = { id: 'S1', title: 'Foo::bar()', kind: 'flow', why: '', explanation: '', anchors: [], hunkIds: [], risks: [], steps: [{ path: 'a.php', from: 3, to: 5, text: 'First it reads.' }] }

    expect(askPrompt({ label: '#12', stop, hunks: [], file: null, qa: [], question: 'Why?' })).toContain('1. a.php:3-5: First it reads.')
  })
})
