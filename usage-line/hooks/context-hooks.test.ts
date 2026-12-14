import { expect, mock, test } from 'claude-code/testing'
import type { On, SessionUsage } from 'claude-code'

const NOW = Date.parse('2026-10-22T12:00:00Z')
const HOUR = 60 * 60 * 1000
const FILE = '/home/test/.claude/plugins/data/usage-line/usage.json'

const USAGE = (sevenDay?: number, fiveHour?: number): SessionUsage => ({
  startedAt: NOW,
  context: { tokens: 1000, window: 200_000, percent: 1 },
  rateLimits: [
    ...(sevenDay === undefined
      ? []
      : [{ kind: 'seven_day', percentUsed: sevenDay, resetsAt: new Date(NOW + 69 * HOUR).toISOString() }]),
    ...(fiveHour === undefined
      ? []
      : [{ kind: 'five_hour', percentUsed: fiveHour, resetsAt: new Date(NOW + 3.5 * HOUR + 600_000).toISOString() }]),
  ],
})

/** The engine beneath the mod: the limits the test sets, a file system that remembers its writes, no other hooks. */
function engine(on: On, start: SessionUsage, options: { prompt?: string[]; isReadOnly?: boolean } = {}) {
  const state = { usage: start, writes: [] as { path: string; text: string }[] }

  mock.clock(on, { now: NOW })
  mock.env(on, { HOME: '/home/test' })
  on('session.usage', () => ({ value: state.usage }))
  on('fs.write', (_, e) => {
    if (options.isReadOnly) {
      return { deny: 'read-only' }
    }

    state.writes.push({ path: e.path, text: e.text })

    return { value: undefined }
  })
  on('classic.UserPromptSubmit', () => (options.prompt === undefined ? {} : { additionalContext: options.prompt }))
  on('classic.PostToolUse', () => ({}))

  return state
}

const TOOL = { tool_name: 'Read', tool_input: {}, tool_response: '', tool_use_id: 'toolu_1' }
const LINE = (sevenDay: number, fiveHour: number): string =>
  `Usage: 7-day ${sevenDay}% (resets in 2d 21h), 5-hour ${fiveHour}% (resets in 3h 40m)`

test('every prompt carries the line, crossing or not', async ($, on) => {
  const state = engine(on, USAGE(63, 12))

  expect((await $.classic.UserPromptSubmit({ prompt: 'one' })).additionalContext).toEqual([LINE(63, 12)])
  expect((await $.classic.UserPromptSubmit({ prompt: 'two' })).additionalContext).toEqual([LINE(63, 12)])

  state.usage = USAGE(64, 14)

  expect((await $.classic.UserPromptSubmit({ prompt: 'three' })).additionalContext).toEqual([LINE(64, 14)])
})

test('a tool call carries it only after a 5-point step was crossed', async ($, on) => {
  const state = engine(on, USAGE(63, 12))

  await $.classic.UserPromptSubmit({ prompt: 'start' })

  // Same figures, then a move inside the step: nothing to say.
  expect((await $.classic.PostToolUse(TOOL)).additionalContext).toBeUndefined()
  state.usage = USAGE(64, 14)
  expect((await $.classic.PostToolUse(TOOL)).additionalContext).toBeUndefined()

  // 64 to 65 crosses; the next call has nothing new again.
  state.usage = USAGE(65, 14)
  expect((await $.classic.PostToolUse(TOOL)).additionalContext).toEqual([LINE(65, 14)])
  expect((await $.classic.PostToolUse(TOOL)).additionalContext).toBeUndefined()

  // The 5-hour window crossing alone is enough, and so is it falling after a reset.
  state.usage = USAGE(65, 15)
  expect((await $.classic.PostToolUse(TOOL)).additionalContext).toEqual([LINE(65, 15)])
  state.usage = USAGE(65, 1)
  expect((await $.classic.PostToolUse(TOOL)).additionalContext).toEqual([LINE(65, 1)])
})

test('each subagent hears the figures once and then every crossing, whatever the others heard', async ($, on) => {
  const state = engine(on, USAGE(63, 12))

  await $.classic.UserPromptSubmit({ prompt: 'start' })

  const first = { ...TOOL, agent_id: 'a1' }
  const second = { ...TOOL, agent_id: 'a2' }

  expect((await $.classic.PostToolUse(first)).additionalContext).toEqual([LINE(63, 12)])
  expect((await $.classic.PostToolUse(first)).additionalContext).toBeUndefined()
  expect((await $.classic.PostToolUse(second)).additionalContext).toEqual([LINE(63, 12)])

  state.usage = USAGE(80, 12)

  expect((await $.classic.PostToolUse(first)).additionalContext).toEqual([LINE(80, 12)])
  expect((await $.classic.PostToolUse(second)).additionalContext).toEqual([LINE(80, 12)])
  expect((await $.classic.PostToolUse(TOOL)).additionalContext).toEqual([LINE(80, 12)])
  expect((await $.classic.PostToolUse(first)).additionalContext).toBeUndefined()
})

test('a window without a reading is left out, and with none there is no line and no file', async ($, on) => {
  const state = engine(on, USAGE(63))

  expect((await $.classic.UserPromptSubmit({ prompt: 'one' })).additionalContext).toEqual([
    'Usage: 7-day 63% (resets in 2d 21h)',
  ])

  state.usage = USAGE()
  state.writes.length = 0

  expect((await $.classic.UserPromptSubmit({ prompt: 'two' })).additionalContext).toBeUndefined()
  expect((await $.classic.PostToolUse(TOOL)).additionalContext).toBeUndefined()
  expect(state.writes).toEqual([])
})

test('what another hook added to the context stays', async ($, on) => {
  engine(on, USAGE(63, 12), { prompt: ['from elsewhere'] })

  expect((await $.classic.UserPromptSubmit({ prompt: 'one' })).additionalContext).toEqual([
    'from elsewhere',
    LINE(63, 12),
  ])
})

test('the state file is written when a window changes, not on every call', async ($, on) => {
  const state = engine(on, USAGE(63, 12))

  await $.classic.UserPromptSubmit({ prompt: 'one' })
  await $.classic.UserPromptSubmit({ prompt: 'two' })
  await $.classic.PostToolUse(TOOL)

  expect(state.writes).toHaveLength(1)
  expect(state.writes[0]?.path).toBe(FILE)
  expect(JSON.parse(state.writes[0]?.text ?? '')).toEqual({
    updatedAt: '2026-10-22T12:00:00.000Z',
    sevenDay: { percent: 63, resetsAt: '2026-10-25T09:00:00.000Z' },
    fiveHour: { percent: 12, resetsAt: '2026-10-22T15:40:00.000Z' },
  })

  state.usage = USAGE(64, 12)
  await $.classic.PostToolUse(TOOL)

  expect(state.writes).toHaveLength(2)
  expect(JSON.parse(state.writes[1]?.text ?? '').sevenDay.percent).toBe(64)
})

test('a file that cannot be written does not cost the model its line', async ($, on) => {
  engine(on, USAGE(63, 12), { isReadOnly: true })

  expect((await $.classic.UserPromptSubmit({ prompt: 'one' })).additionalContext).toEqual([LINE(63, 12)])
})

test('hooks that meet the same change at once write the file once and tell their conversation once', async ($, on) => {
  const state = engine(on, USAGE(63, 12))

  const answers = await Promise.all([$.classic.PostToolUse(TOOL), $.classic.PostToolUse(TOOL), $.classic.PostToolUse(TOOL)])

  expect(state.writes).toHaveLength(1)
  expect(answers.filter(answer => answer.additionalContext !== undefined)).toHaveLength(1)
})
