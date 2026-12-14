import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { colorFor, colorForPercent } from './format'

/** The engine's own, empty, status line beneath this one. */
function engineBand(on: On): void {
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)

    return <Box />
  })
}

const BAND = {
  component: 'StatusLine',
  props: { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 120 },
} as const

test('the band draws the context fill once the engine measures it', async ($, on) => {
  mock.clock(on)
  mock.env(on, { COLORTERM: 'truecolor' })
  on('session.measure', ($, e) => ({ changed: e.changed }))
  // The line's own drawing beneath this one.
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)

    return <Box key="beneath" />
  })

  await $.session.measure({
    context: { tokens: 50_000, window: 200_000, percent: 25 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 40 }],
    changed: ['context', 'rateLimits'],
  })

  const ui = await $.ui.mount({ plugin: 'usage-line', surface: 'terminal', ...BAND })

  expect(await ui.find({ type: 'Text', text: /^25%$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^40%$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /━/ })).toBeDefined()
  expect(await ui.find({ key: 'beneath' })).toBeDefined()
  await ui.unmount()
})

test('the band is the first row of the status line, above what the line holds', async ($, on) => {
  mock.clock(on)
  mock.env(on, { COLORTERM: 'truecolor' })
  engineBand(on)
  on('session.measure', ($, e) => ({ changed: e.changed }))

  await $.session.measure({
    context: { tokens: 50_000, window: 200_000, percent: 25 },
    rateLimits: [],
    changed: ['context'],
  })

  const ui = await $.ui.mount({ plugin: 'usage-line', surface: 'terminal', ...BAND })

  expect(await ui.drawn()).toMatchObject({
    children: [{ props: { flexWrap: 'wrap' } }, { part: { plugin: 'test' } }],
  })
  await ui.unmount()
})

test('a truecolor terminal draws the figure in the gradient', async ($, on) => {
  mock.clock(on)
  engineBand(on)
  mock.env(on, { COLORTERM: 'truecolor', TERM: 'xterm' })
  on('session.measure', ($, e) => ({ changed: e.changed }))

  await $.session.measure({
    context: { tokens: 124_000, window: 200_000, percent: 62 },
    rateLimits: [],
    changed: ['context'],
  })

  const ui = await $.ui.mount({ plugin: 'usage-line', surface: 'terminal', ...BAND })

  expect((await ui.find({ type: 'Text', text: /^62%$/ }))?.props.color).toBe(colorFor(62, 'context'))
  expect((await ui.find({ type: 'Text', text: /━/ }))?.props.color).toBe(colorFor(62, 'context'))
  await ui.unmount()
})

test('a 16-colour terminal keeps the bands', async ($, on) => {
  mock.clock(on)
  engineBand(on)
  mock.env(on, { TERM: 'linux' })
  on('session.measure', ($, e) => ({ changed: e.changed }))

  await $.session.measure({
    context: { tokens: 124_000, window: 200_000, percent: 62 },
    rateLimits: [],
    changed: ['context'],
  })

  const terminal = await $.ui.mount({ plugin: 'usage-line', surface: 'terminal', ...BAND })

  expect((await terminal.find({ type: 'Text', text: /^62%$/ }))?.props.color).toBe(colorForPercent(62, 'context'))
  expect((await terminal.find({ type: 'Text', text: /━/ }))?.props.color).toBe(colorForPercent(62, 'context'))
  await terminal.unmount()
})
