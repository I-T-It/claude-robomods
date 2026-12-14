import { describe, expect, test } from 'claude-code/testing'

import {
  MAIN,
  applyTaskCreate,
  applyTaskUpdate,
  applyTodoWrite,
  counter,
  isTodoList,
  markDone,
  needsNudge,
  ordered,
  trim,
  withAgent,
} from './progress'

describe('applyTodoWrite', () => {
  test('replaces the list and adds the main row', () => {
    const first = applyTodoWrite([], MAIN, [
      { content: 'Read', status: 'completed', activeForm: 'Reading' },
      { content: 'Write', status: 'in_progress', activeForm: 'Writing' },
    ])
    const second = applyTodoWrite(first, MAIN, [{ content: 'Ship', status: 'pending', activeForm: 'Shipping' }])

    expect(second).toHaveLength(1)
    expect(second[0]?.description).toBe('main')
    expect(second[0]?.tasks.map(task => task.subject)).toEqual(['Ship'])
  })

  test('after TaskCreate it replaces those tasks too', () => {
    const created = applyTaskCreate([], 'a1', { id: '1', subject: 'Old' })
    const written = applyTodoWrite(created, 'a1', [{ content: 'New', status: 'pending' }])

    expect(written[0]?.tasks.map(task => task.subject)).toEqual(['New'])
  })
})

describe('TaskCreate and TaskUpdate', () => {
  const base = withAgent([], 'a1', 'find hooks', 'Explore')
  const created = applyTaskCreate(applyTaskCreate(base, 'a1', { id: '1', subject: 'grep' }), 'a1', {
    id: '2',
    subject: 'read',
    activeForm: 'Reading',
  })

  test('creates pending tasks on the spawned row', () => {
    expect(created).toHaveLength(1)
    expect(created[0]?.type).toBe('Explore')
    expect(created[0]?.tasks.map(task => task.status)).toEqual(['pending', 'pending'])
  })

  test('updates status and subject by id', () => {
    const updated = applyTaskUpdate(created, 'a1', '1', { status: 'completed', subject: 'grep tool.call' })

    expect(updated[0]?.tasks[0]).toEqual({ id: '1', subject: 'grep tool.call', status: 'completed' })
    expect(updated[0]?.tasks[1]?.status).toBe('pending')
  })

  test('deleted removes the task', () => {
    expect(applyTaskUpdate(created, 'a1', '2', { status: 'deleted' })[0]?.tasks.map(task => task.id)).toEqual(['1'])
  })

  test('an unknown id changes nothing', () => {
    expect(applyTaskUpdate(created, 'a1', '99', { status: 'completed' })).toEqual(created)
  })
})

test('markDone leaves main and live agents alone', () => {
  const list = withAgent(withAgent(withAgent([], MAIN), 'live'), 'gone')
  const marked = markDone(list, new Set(['live']))

  expect(marked.map(agent => agent.isDone)).toEqual([false, false, true])
})

test('ordered puts main first, then running agents, then finished ones', () => {
  const list = markDone(withAgent(withAgent(withAgent([], 'gone'), 'live'), MAIN), new Set(['live']))

  expect(ordered(list).map(agent => agent.id)).toEqual([MAIN, 'live', 'gone'])
})

test('trim keeps the last two done, every running one and the next three', () => {
  const tasks = [
    ...['a', 'b', 'c'].map(subject => ({ subject, status: 'completed' as const })),
    { subject: 'd', status: 'in_progress' as const },
    ...['e', 'f', 'g', 'h'].map(subject => ({ subject, status: 'pending' as const })),
  ]
  const shown = trim(tasks)

  expect(shown.hiddenDone).toBe(1)
  expect(shown.done.map(task => task.subject)).toEqual(['b', 'c'])
  expect(shown.doing.map(task => task.subject)).toEqual(['d'])
  expect(shown.next.map(task => task.subject)).toEqual(['e', 'f', 'g'])
  expect(shown.hiddenNext).toBe(1)
  expect(counter(tasks)).toBe('3/8')
})

test('isTodoList takes a TodoWrite-shaped list and refuses anything else', () => {
  expect(isTodoList([{ content: 'a', status: 'pending' }, { content: 'b', status: 'completed', activeForm: 'B' }])).toBe(true)
  expect(isTodoList([{ content: 'a', status: 'done' }])).toBe(false)
  expect(isTodoList('a')).toBe(false)
})

test('needsNudge skips forks and orch agents', () => {
  expect(needsNudge('general-purpose')).toBe(true)
  expect(needsNudge('Explore')).toBe(true)
  expect(needsNudge('fork')).toBe(false)
  expect(needsNudge('orch:worker')).toBe(false)
})
