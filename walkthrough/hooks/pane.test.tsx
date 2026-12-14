import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, RenderSurface } from 'claude-code'

import { GUIDE_REPLY, guideAnswer, HEAD, host, PANE_PROPS, SURFACES, walkCommand } from './fixtures'
import type { HostOptions } from './fixtures'

/** `/walkthrough 12`, the guide's answer, and the pane mounted on `surface`. */
async function opened<S extends RenderSurface>($: Engine, surface: S) {
  const started = await $.command.run(walkCommand('12'))

  expect(started.text).toBe('Walkthrough of #12: writing the tour.')
  await $.turn.complete(guideAnswer(GUIDE_REPLY))

  return $.ui.mount({ plugin: 'walkthrough', surface, ...PANE_PROPS })
}

for (const surface of SURFACES) {
  test(`${surface}: the overview leads to stop 1, whose diff is the real hunk`, async ($, on) => {
    const { spawned } = host(on)
    const ui = await opened($, surface)

    expect(spawned[0]).toContain(`Head: ${HEAD}`)
    expect(await ui.find({ type: 'Text', text: 'Foo route' })).toBeDefined()
    expect(await ui.find({ type: 'Markdown', text: /Adds the \/foo route/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Not shown: 3 generated, lock or binary files/ })).toBeDefined()

    await ui.press({ key: 'start' })

    expect(await ui.find({ type: 'Text', text: /Stop 1\/3 · The route/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Where a request enters.' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /No auth middleware/ })).toBeDefined()

    const code = await ui.find({ type: 'Code' })

    expect(code?.props.format).toBe('diff')
    expect(code?.props.source).toBe("@@ -0,0 +1,2 @@\n+<?php\n+Route::get('/foo', Foo::class);")
    await ui.unmount()
  })

  test(`${surface}: n and p move between stops, and the place is kept for the next /walkthrough`, async ($, on) => {
    host(on)
    const ui = await opened($, surface)

    await ui.press({ key: 'start' })
    await ui.press({ key: 'next' })
    expect(await ui.find({ type: 'Text', text: /Stop 2\/3 · The controller/ })).toBeDefined()
    expect(await ui.findAll({ type: 'Code' })).toHaveLength(2)

    await ui.press({ key: 'next' })
    expect(await ui.find({ type: 'Text', text: /Stop 3\/3 · Also changed/ })).toBeDefined()

    await ui.press({ key: 'prev' })
    expect(await ui.find({ type: 'Text', text: /Stop 2\/3/ })).toBeDefined()
    await ui.unmount()

    const again = await $.command.run(walkCommand('12'))

    expect(again.text).toBe('Walkthrough of #12: back at stop 2.')
  })

  test(`${surface}: a question shows "Thinking…", then sonnet's answer`, async ($, on) => {
    const { clock, questions } = host(on)
    const ui = await opened($, surface)

    await ui.press({ key: 'start' })
    await ui.input({ key: 'ask', text: 'where is this called from?' })

    expect(await ui.find({ type: 'Text', text: 'Thinking…' })).toBeDefined()

    await clock.advance(5)

    expect(await ui.find({ type: 'Text', text: 'Thinking…' })).toBeUndefined()
    expect(await ui.find({ type: 'Markdown', text: /called from routes\/web\.php:2/ })).toBeDefined()
    expect(questions[0]).toContain('where is this called from?')
    expect(questions[0]).toContain("Route::get('/foo', Foo::class);")
    await ui.unmount()
  })

  test(`${surface}: a flag swaps Merge and Approve for Send flags, and Clear flags brings them back`, async ($, on) => {
    host(on)
    const ui = await opened($, surface)

    await ui.press({ key: 'start' })
    await ui.press({ key: 'go-flag' })
    await ui.input({ key: 'flag', text: 'needs auth' })

    expect(await ui.find({ type: 'Text', text: /⚑ needs auth/ })).toBeDefined()

    await ui.press({ key: 'next' })
    await ui.press({ key: 'next' })
    await ui.press({ key: 'next' })

    expect(await ui.find({ type: 'Text', text: /The route: needs auth/ })).toBeDefined()
    expect(await ui.find({ key: 'send-flags' })).toBeDefined()
    expect(await ui.find({ key: 'merge' })).toBeUndefined()
    expect(await ui.find({ key: 'approve' })).toBeUndefined()

    await ui.press({ key: 'clear-flags' })

    expect(await ui.find({ key: 'send-flags' })).toBeUndefined()
    expect(await ui.find({ key: 'merge' })).toBeDefined()
    expect(await ui.find({ key: 'approve' })).toBeDefined()
    expect(await ui.find({ key: 'what-now' })).toBeDefined()
    await ui.unmount()
  })
}

/** Walks to the end screen of #12 on the terminal. */
async function atEnd($: Engine, on: On, options: HostOptions = {}) {
  const state = host(on, options)
  const ui = await opened($, 'terminal')

  await ui.press({ key: 'start' })
  await ui.press({ key: 'next' })
  await ui.press({ key: 'next' })
  await ui.press({ key: 'next' })

  return { ui, state }
}

test('a draft PR cannot be merged yet, but can be approved', async ($, on) => {
  const { ui } = await atEnd($, on, { pr: { isDraft: true } })

  expect(await ui.find({ key: 'merge' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'Merge: still to test' })).toBeDefined()
  expect(await ui.find({ key: 'approve' })).toBeDefined()
})

test('a merged PR offers only Close', async ($, on) => {
  const { ui } = await atEnd($, on, { pr: { state: 'MERGED' } })

  expect(await ui.find({ key: 'merge' })).toBeUndefined()
  expect(await ui.find({ key: 'approve' })).toBeUndefined()
  expect(await ui.find({ key: 'what-now' })).toBeUndefined()
  expect(await ui.find({ key: 'close' })).toBeDefined()
})

test('a push made while walking is said on the end screen', async ($, on) => {
  const { ui } = await atEnd($, on, { headNow: 'd'.repeat(40) })

  expect(await ui.find({ type: 'Text', text: 'PR moved since you started (new head ddddddd)' })).toBeDefined()
})

test('a target that is no PR ends with Done and the text field', async ($, on) => {
  host(on)

  expect((await $.command.run(walkCommand('wip'))).text).toBe('Walkthrough of wip: writing the tour.')
  await $.turn.complete(guideAnswer(GUIDE_REPLY))

  const ui = await $.ui.mount({ plugin: 'walkthrough', surface: 'desktop', ...PANE_PROPS })

  await ui.press({ key: 'start' })
  await ui.press({ key: 'next' })
  await ui.press({ key: 'next' })
  await ui.press({ key: 'next' })

  expect(await ui.find({ key: 'done' })).toBeDefined()
  expect(await ui.find({ key: 'what-now' })).toBeDefined()
  expect(await ui.find({ key: 'merge' })).toBeUndefined()
  expect(await ui.find({ key: 'approve' })).toBeUndefined()
})

test('a guide answer that is no tour fails with Retry and Plain walk; the plain walk is one stop per file', async ($, on) => {
  const { spawned } = host(on)

  await $.command.run(walkCommand('12'))
  await $.turn.complete(guideAnswer('Sorry, I could not read the diff.'))

  const ui = await $.ui.mount({ plugin: 'walkthrough', surface: 'terminal', ...PANE_PROPS })

  expect(await ui.find({ type: 'Text', text: 'The guide gave no tour I could read.' })).toBeDefined()
  expect(await ui.find({ key: 'retry' })).toBeDefined()

  await ui.press({ key: 'plain' })
  await ui.press({ key: 'start' })

  expect(await ui.find({ type: 'Text', text: /Stop 1\/5 · app\/Http\/Foo\.php/ })).toBeDefined()

  await ui.press({ key: 'map' })
  expect(spawned).toHaveLength(1)
})

test('Retry starts the guide again', async ($, on) => {
  const { spawned } = host(on)

  await $.command.run(walkCommand('12'))
  await $.turn.complete(guideAnswer('no'))

  const ui = await $.ui.mount({ plugin: 'walkthrough', surface: 'terminal', ...PANE_PROPS })

  await ui.press({ key: 'retry' })

  expect(spawned).toHaveLength(2)
  expect(await ui.find({ type: 'Text', text: 'Writing the tour (opus)…' })).toBeDefined()
})

test('the guide taking more than ten minutes fails the walk', async ($, on) => {
  const { clock } = host(on)

  await $.command.run(walkCommand('12'))
  await clock.advance(10 * 60 * 1000 + 1)

  const ui = await $.ui.mount({ plugin: 'walkthrough', surface: 'terminal', ...PANE_PROPS })

  expect(await ui.find({ type: 'Text', text: 'The guide took more than 10 minutes.' })).toBeDefined()
  expect(await ui.find({ key: 'plain' })).toBeDefined()
})

test('the phone app walks the stops and points at a terminal for asking and flagging', async ($, on) => {
  host(on)
  const ui = await opened($, 'mobile')

  await ui.press({ key: 'start' })

  expect(await ui.find({ type: 'Text', text: 'Ask and flag from a terminal or the desktop app.' })).toBeDefined()
  expect(await ui.find({ type: 'Code' })).toBeDefined()
})

test('a path:line link opens the PR file on GitHub when the PR has no worktree', async ($, on) => {
  host(on)
  const ui = await opened($, 'desktop')

  await ui.press({ key: 'start' })
  await ui.press({ key: 'explanation', link: { href: 'file:///repo/routes/web.php#L2' } })

  const link = await ui.find({ type: 'Link' })

  expect(link?.props.href).toBe(`https://github.com/o/r/blob/${HEAD}/routes/web.php#L2`)
})

for (const surface of ['desktop', 'mobile'] as const) {
  test(`${surface}: Open shows the lines at the PR's head in the pane with the GitHub link, and runs no editor`, async ($, on) => {
    const { ran } = host(on)
    const ui = await opened($, surface)

    await ui.press({ key: 'start' })
    await ui.press({ key: 'open' })

    const peek = (await ui.findAll({ type: 'Code' })).find(code => code.props.format !== 'diff')

    expect(peek?.props.path).toBe('routes/web.php')
    expect(peek?.props.startLine).toBe(1)
    expect(peek?.props.source).toContain("Route::get('/foo', Foo::class);")
    expect((await ui.find({ type: 'Link' }))?.props.href).toBe(`https://github.com/o/r/blob/${HEAD}/routes/web.php#L2`)
    expect(ran.some(command => command.startsWith('code '))).toBe(false)

    await ui.press({ key: 'close-peek' })
    expect((await ui.findAll({ type: 'Code' })).every(code => code.props.format === 'diff')).toBe(true)

    await ui.press({ key: 'explanation', link: { href: 'file:///repo/routes/web.php#L2' } })
    expect((await ui.findAll({ type: 'Code' })).some(code => code.props.format !== 'diff')).toBe(true)

    await ui.press({ key: 'next' })
    expect((await ui.findAll({ type: 'Code' })).every(code => code.props.format === 'diff')).toBe(true)
    expect(await ui.find({ type: 'Link' })).toBeUndefined()
    await ui.unmount()
  })
}

test('the terminal shows path:line as plain text, one line per anchor, with no file:// target', async ($, on) => {
  host(on)
  const ui = await opened($, 'terminal')

  await ui.press({ key: 'start' })

  const explanation = await ui.find({ key: 'explanation' })

  expect(explanation?.props.text).toBe('The route at routes/web.php:2 points at the controller.')
  expect(await ui.find({ type: 'Text', text: 'routes/web.php:2  route' })).toBeDefined()
  expect(await ui.find({ key: 'anchors' })).toBeUndefined()
  expect(JSON.stringify(await ui.findAll({ type: 'Markdown' }))).not.toContain('file://')
  await ui.unmount()
})

test('the desktop keeps path:line as one editor link per anchor', async ($, on) => {
  host(on)
  const ui = await opened($, 'desktop')

  await ui.press({ key: 'start' })

  const anchors = await ui.find({ key: 'anchors' })

  expect(anchors?.props.text).toBe('- [routes/web.php:2](file:///repo/routes/web.php#L2) route')
  await ui.unmount()
})

/** A guide answer for `DIFF` with two test stops in the middle: entry, flow, test, test, config, then "Also changed". */
const TESTS_REPLY = JSON.stringify({
  title: 'Foo route',
  summary: 'Adds the /foo route and its tests.',
  map: [],
  stops: [
    { title: 'The route', kind: 'entry', why: 'Where a request enters.', explanation: '', anchors: [], hunkIds: ['H3'], risks: [] },
    { title: 'The controller', kind: 'flow', why: 'Handles the request.', explanation: '', anchors: [], hunkIds: ['H1'], risks: [] },
    { title: 'Route tests', kind: 'test', why: 'Covers the route.', explanation: '', anchors: [], hunkIds: ['H2'], risks: [] },
    { title: 'Controller tests', kind: 'test', why: 'Covers the controller.', explanation: '', anchors: [], hunkIds: ['H4'], risks: [] },
    { title: 'The config', kind: 'config', why: 'Wires it up.', explanation: '', anchors: [], hunkIds: ['H5'], risks: [] },
  ],
})

/** `/walkthrough 12` on `surface` (the terminal) with the guide answering `reply`, started at stop 1. */
async function startedOn<S extends RenderSurface = 'terminal'>(reply: string, $: Engine, on: On, surface: S = 'terminal' as S) {
  host(on)
  await $.command.run(walkCommand('12'))
  await $.turn.complete(guideAnswer(reply))

  const ui = await $.ui.mount({ plugin: 'walkthrough', surface, ...PANE_PROPS })

  await ui.press({ key: 'start' })

  return ui
}

describe('test stops', () => {
  test('the first test stop asks once; Yes walks every test stop without asking again', async ($, on) => {
    const ui = await startedOn(TESTS_REPLY, $, on)

    await ui.press({ key: 'next' })
    expect(await ui.find({ type: 'Text', text: /Stop 2\/6 · The controller/ })).toBeDefined()
    expect(await ui.find({ key: 'tests-yes' })).toBeUndefined()

    await ui.press({ key: 'next' })
    expect(await ui.find({ type: 'Text', text: 'Walk through the 2 test stops?' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Skip tests goes to stop 5: The config.' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Stop 3\/6/ })).toBeUndefined()

    await ui.press({ key: 'tests-yes' })
    expect(await ui.find({ type: 'Text', text: /Stop 3\/6 · Route tests/ })).toBeDefined()

    await ui.press({ key: 'next' })
    expect(await ui.find({ type: 'Text', text: /Stop 4\/6 · Controller tests/ })).toBeDefined()
    expect(await ui.find({ key: 'tests-yes' })).toBeUndefined()
    await ui.unmount()
  })

  test('Skip tests jumps to the next stop that is no test, and Prev steps back over the tests too', async ($, on) => {
    const ui = await startedOn(TESTS_REPLY, $, on)

    await ui.press({ key: 'next' })
    await ui.press({ key: 'next' })
    await ui.press({ key: 'tests-skip' })
    expect(await ui.find({ type: 'Text', text: /Stop 5\/6 · The config/ })).toBeDefined()

    await ui.press({ key: 'prev' })
    expect(await ui.find({ type: 'Text', text: /Stop 2\/6 · The controller/ })).toBeDefined()

    await ui.press({ key: 'next' })
    expect(await ui.find({ type: 'Text', text: /Stop 5\/6 · The config/ })).toBeDefined()
    expect(await ui.find({ key: 'tests-yes' })).toBeUndefined()
    await ui.unmount()
  })

  test('Skip tests with only tests left ends the walk', async ($, on) => {
    const stops = JSON.parse(TESTS_REPLY).stops as Record<string, unknown>[]
    const reply = JSON.stringify({
      ...JSON.parse(TESTS_REPLY),
      stops: [{ ...stops[0], hunkIds: ['H3', 'H1', 'H5', 'H6'] }, stops[2], stops[3]],
    })
    const ui = await startedOn(reply, $, on)

    await ui.press({ key: 'next' })
    expect(await ui.find({ type: 'Text', text: 'Walk through the 2 test stops?' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Skip tests goes to the end of the walk.' })).toBeDefined()

    await ui.press({ key: 'tests-skip' })
    expect(await ui.find({ type: 'Text', text: /End of the walk/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /1 of 3 stops seen/ })).toBeDefined()
    await ui.unmount()
  })

  test('Back leaves the question unanswered, so the next Next asks again', async ($, on) => {
    const ui = await startedOn(TESTS_REPLY, $, on)

    await ui.press({ key: 'next' })
    await ui.press({ key: 'next' })
    await ui.press({ key: 'prev' })
    expect(await ui.find({ type: 'Text', text: /Stop 2\/6 · The controller/ })).toBeDefined()
    expect(await ui.find({ key: 'tests-yes' })).toBeUndefined()

    await ui.press({ key: 'next' })
    expect(await ui.find({ key: 'tests-yes' })).toBeDefined()
    await ui.unmount()
  })

  test('a tour without test stops never asks', async ($, on) => {
    const ui = await startedOn(GUIDE_REPLY, $, on)

    await ui.press({ key: 'next' })
    await ui.press({ key: 'next' })
    expect(await ui.find({ key: 'tests-yes' })).toBeUndefined()
    await ui.unmount()
  })
})

describe('keyboard focus', () => {
  // The Ask field takes every printable key, so n, p, f, o and m only work while the ring is elsewhere.
  // The ring may rest only on a Next (the one at the top of the stop, or after something done at the bottom
  // the one down there); it reaches Ask or Flag through their own keys.
  // The engine scrolls to the element holding the ring, so the keys and the ring sit at the top of the stop:
  // a ring at the bottom of a long stop opened every stop scrolled down.
  for (const surface of ['terminal', 'desktop'] as const) {
    test(`${surface}: Next is where the ring starts on a stop, the Ask field never is, and a is the key to Ask`, async ($, on) => {
      const ui = await startedOn(GUIDE_REPLY, $, on, surface)
      const next = await ui.find({ key: 'next' })
      const ask = await ui.find({ key: 'ask' })
      const goAsk = await ui.find({ key: 'go-ask' })

      expect(next?.props.autoFocus).toBe(true)
      expect(next?.props.hotkey).toBe('n')
      expect(ask).toBeDefined()
      expect(ask?.props.autoFocus).toBeUndefined()
      expect(goAsk?.props.hotkey).toBe('a')
      expect(goAsk?.props.label).toBe('Ask')
      await ui.unmount()
    })
  }

  for (const surface of ['terminal', 'desktop'] as const) {
    test(`${surface}: the keys and the ring come before the diff; Prev and Next below it are for the pointer, with no hotkey or ring`, async ($, on) => {
      const ui = await startedOn(GUIDE_REPLY, $, on, surface)
      const tree = await ui.findAll({})
      const at = (key: string) => tree.findIndex(element => element.key === key)
      const firstCode = tree.findIndex(element => element.type === 'Code')
      const rings = tree.filter(element => element.type === 'Button' && element.props.autoFocus === true).map(element => element.key)

      expect(rings).toEqual(['next'])

      for (const key of ['prev', 'next', 'go-ask', 'go-flag', 'open', 'map']) {
        expect(at(key)).toBeGreaterThanOrEqual(0)
        expect(at(key)).toBeLessThan(firstCode)
      }

      expect(at('prev-end')).toBeGreaterThan(at('ask'))
      expect(at('next-end')).toBeGreaterThan(at('prev-end'))

      for (const key of ['prev-end', 'next-end']) {
        const bottom = tree[at(key)]

        expect(bottom?.props.hotkey).toBeUndefined()
        expect(bottom?.props.autoFocus).toBeUndefined()
      }

      expect(tree[at('next-end')]?.props.label).toBe('Next')
      await ui.unmount()
    })
  }

  test('the Next and Prev at the bottom of a stop walk like the ones at the top, and End on the last stop', async ($, on) => {
    const ui = await startedOn(GUIDE_REPLY, $, on)

    await ui.press({ key: 'next-end' })
    expect(await ui.find({ type: 'Text', text: /Stop 2\/3 · The controller/ })).toBeDefined()
    expect((await ui.find({ key: 'next' }))?.props.label).toBe('Next')

    await ui.press({ key: 'prev-end' })
    expect(await ui.find({ type: 'Text', text: /Stop 1\/3 · The route/ })).toBeDefined()

    await ui.press({ key: 'next-end' })
    await ui.press({ key: 'next' })
    expect(await ui.find({ type: 'Text', text: /Stop 3\/3 · Also changed/ })).toBeDefined()
    expect((await ui.find({ key: 'next' }))?.props.label).toBe('End')
    expect((await ui.find({ key: 'next-end' }))?.props.label).toBe('End')

    await ui.press({ key: 'next-end' })
    expect(await ui.find({ type: 'Text', text: /End of the walk/ })).toBeDefined()
    await ui.unmount()
  })

  test('the Flag field takes the ring only while flagging, and leaves it with the flag', async ($, on) => {
    const ui = await startedOn(GUIDE_REPLY, $, on)

    expect(await ui.find({ key: 'flag' })).toBeUndefined()

    await ui.press({ key: 'go-flag' })
    expect((await ui.find({ key: 'flag' }))?.props.autoFocus).toBe(true)

    await ui.input({ key: 'flag', text: 'needs auth' })
    expect(await ui.find({ key: 'flag' })).toBeUndefined()
    expect((await ui.find({ key: 'next' }))?.props.autoFocus).toBe(true)
    await ui.unmount()
  })
})

test('errors and an empty diff answer as text and open no pane', async ($, on) => {
  const { ran } = host(on)

  expect((await $.command.run(walkCommand('99'))).text).toContain('No PR #99 in /repo')
  expect((await $.command.run(walkCommand('foo?bar'))).text).toContain('Not a walkthrough target: "foo?bar"')
  // Only the first word is the target; the words after it are notes, not part of a bad target.
  expect((await $.command.run(walkCommand('foo?bar baz'))).text).toContain('Not a walkthrough target: "foo?bar". ')
  expect(ran.some(command => command.startsWith('gh pr view 99'))).toBe(true)
})
