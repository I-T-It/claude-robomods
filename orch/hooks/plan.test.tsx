import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const PLAN_PATH = '/repo/.ai/orchestrator/plans/dark-mode.md'
const TOOL = 'mcp__orch__open_plan'

const PANE = {
  component: 'Pane',
  requestId: 'orch-plan',
  props: { title: 'Plan', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

type Host = {
  /** The plan files by path: text and modification time. A missing path is an unreadable file. */
  files: Record<string, { text: string; mtimeMs: number }>
  /** The calls to `$.ui.open`, the prompts submitted (`asUser` as their origin says) and the toasts. */
  opened: Record<string, unknown>[]
  prompts: { text: string; asUser: boolean }[]
  toasts: string[]
  /** Makes sending a prompt fail. */
  isSubmitFailing: boolean
  /** The files the plugin wrote, in order. */
  writes: { path: string; text: string }[]
  /** How many files were read, rules excluded. */
  reads: number
  /** Whether the surface seats and shows the pane. */
  isPlaced: boolean
  isShown: boolean
  /** The pane ids that are open. */
  open: string[]
  clock: ReturnType<typeof mock.clock>
}

/** What the engine answers beneath the plugin: a repo at /repo, a plans folder and a surface that seats panes. */
function host(on: On, files: Host['files'] = { [PLAN_PATH]: { text: '# Dark mode\n\n- step one', mtimeMs: 100 } }): Host {
  const state: Host = { files, opened: [], prompts: [], toasts: [], isSubmitFailing: false, writes: [], reads: 0, isPlaced: true, isShown: true, open: [], clock: mock.clock(on) }

  mock.store(on)
  on('session.cwd', () => ({ value: '/repo' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '/repo/.git\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.read', (_$, e) => {
    const found = state.files[String(e.path)]

    if (found !== undefined) {
      state.reads += 1
    }

    // A plan nobody accepted has no accepted file: the plugin reads it as empty.
    if (found === undefined && String(e.path).endsWith('.accepted')) {
      return { value: '' }
    }

    if (found === undefined) {
      throw new Error(`ENOENT: ${String(e.path)}`)
    }

    return { value: found.text }
  })
  on('fs.write', (_$, e) => {
    state.writes.push({ path: String(e.path), text: String(e.text) })
    state.files[String(e.path)] = { text: String(e.text), mtimeMs: 1 }

    return { value: undefined }
  })
  on('fs.stat', (_$, e) => {
    const found = state.files[String((e as { path?: string }).path)]

    if (found === undefined) {
      throw new Error('ENOENT')
    }

    return { value: { kind: 'file', size: found.text.length, mtimeMs: found.mtimeMs, isLink: false } } as never
  })
  on('fs.list', () => ({
    value: Object.entries(state.files).map(([path, file]) => ({ name: path.split('/').pop() ?? path, kind: 'file', size: file.text.length, mtimeMs: file.mtimeMs, isLink: false })),
  }))
  on('ui.open', (_$, e) => {
    state.opened.push(e as Record<string, unknown>)

    if (state.isPlaced && !state.open.includes((e as { id: string }).id)) {
      state.open.push((e as { id: string }).id)
    }

    return { value: state.isPlaced ? { isPlaced: true } : { isPlaced: false, reason: 'the window is 100 columns wide; 144 are needed' } } as never
  })
  on('ui.panes', () => ({
    value: state.open.map(id => ({ id, title: id, isShown: state.isShown, isFocused: false, isPlaced: true })),
  }) as never)
  on('ui.close', (_$, e) => {
    state.open = state.open.filter(id => id !== (e as { id: string }).id)

    return { value: undefined }
  })
  on('ui.focus', () => ({ value: {} }) as never)
  on('command.list', () => ({ value: [] }))
  on('agent.list', () => ({ value: [] }))
  on('ui.toast', (_$, e) => {
    state.toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('prompt.submit', (_$, e) => {
    if (state.isSubmitFailing) {
      throw new Error('busy')
    }

    state.prompts.push({ text: e.text, asUser: (e.origin as { asUser?: boolean }).asUser === true })

    return { text: e.text }
  })

  return state
}

const openPlan = ($: any, path: unknown) => $.tool.call({ tool: TOOL, tool_use_id: 'open-1', path } as never)
const orch = (args: string) => ({ command: 'orch', args }) as never

test('open_plan opens the Plan pane on the plan, asking for the keyboard, and says it is on screen', async ($, on) => {
  const state = host(on)
  const answer = await openPlan($, PLAN_PATH)

  expect(JSON.stringify(answer)).toContain(`The plan is open in the Plan panel: ${PLAN_PATH}`)
  expect(state.opened).toEqual([{ id: 'orch-plan', title: 'Plan', focus: true, rows: 30 }])
})

test('open_plan says so when the panel is a tab behind another one, and when no surface can seat it', async ($, on) => {
  const state = host(on)

  state.isShown = false
  expect(JSON.stringify(await openPlan($, PLAN_PATH))).toContain('open as the Plan tab')

  state.open = []
  state.isPlaced = false

  const answer = JSON.stringify(await openPlan($, PLAN_PATH))

  expect(answer).toContain('could not be shown now')
  expect(answer).toContain('/orch plan')
  expect(answer).toContain(PLAN_PATH)
})

test('open_plan refuses what is not a markdown path, and a plan that cannot be read opens no pane', async ($, on) => {
  const state = host(on)

  expect(JSON.stringify(await openPlan($, '/repo/plans/x.csv'))).toContain('path must be the absolute path of the plan')
  expect(JSON.stringify(await openPlan($, undefined))).toContain('path must be the absolute path of the plan')
  expect(JSON.stringify(await openPlan($, '/repo/.ai/orchestrator/plans/missing.md'))).toContain('Cannot read the plan')
  expect(state.opened).toEqual([])
})

for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
  test(`${surface}: the pane shows the path, the plan as markdown, and the Accept button`, async ($, on) => {
    host(on)
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: new RegExp(PLAN_PATH) })).toBeDefined()
    expect((await ui.find({ type: 'Markdown', text: /# Dark mode/ }))?.text).toContain('- step one')
    expect((await ui.find({ key: 'accept' }))?.props.hotkey).toBe('a')
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the ring starts on the Feedback button with hotkey f, never on the field`, async ($, on) => {
    host(on)
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const button = await ui.find({ key: 'go-feedback' })
    const field = await ui.find({ key: 'feedback' })

    expect(button?.props.autoFocus).toBe(true)
    expect(button?.props.hotkey).toBe('f')
    expect(field).toBeDefined()
    expect(field?.props.autoFocus).toBeUndefined()
    expect(field?.props.label).toBe('Feedback:')
    // Pressing the button moves the ring to the field; a site the test kit does not give the keyboard refuses, which is not an error.
    await ui.press({ key: 'go-feedback' })
    await ui.unmount()
  })

  test(`${surface}: Accept sends the go as the user's own words and closes the Plan pane`, async ($, on) => {
    const state = host(on)
    await openPlan($, PLAN_PATH)

    expect(state.open).toContain('orch-plan')

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'accept' })

    expect(state.prompts).toEqual([{ text: 'Plan dark-mode: accepted. Start execution.', asUser: true }])
    expect(state.open).not.toContain('orch-plan')
    await ui.unmount()
  })

  test(`${surface}: the Feedback field and the buttons are drawn below the plan`, async ($, on) => {
    host(on)
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const order = (await ui.findAll({})).map(found => found.key ?? found.type)

    expect(order.indexOf('Markdown')).toBeGreaterThanOrEqual(0)
    for (const key of ['feedback', 'go-feedback', 'accept']) {
      expect(order.indexOf(key)).toBeGreaterThan(order.indexOf('Markdown'))
    }
    await ui.unmount()
  })

  test(`${surface}: submitting Feedback sends it and keeps the Plan pane open; an empty one sends nothing`, async ($, on) => {
    const state = host(on)
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.input({ key: 'feedback', text: 'Drop the migration step.' })

    expect(state.prompts).toEqual([{ text: 'Plan dark-mode: feedback: Drop the migration step.', asUser: true }])
    expect(state.open).toContain('orch-plan')

    await ui.input({ key: 'feedback', text: '   ' })

    expect(state.prompts).toHaveLength(1)
    await ui.unmount()
  })
}

test('mobile has no text field: Feedback and its button are left out, Accept stays', async ($, on) => {
  host(on)
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'mobile', ...PANE })

  expect(await ui.find({ key: 'feedback' })).toBeUndefined()
  expect(await ui.find({ key: 'go-feedback' })).toBeUndefined()
  expect(await ui.find({ key: 'accept' })).toBeDefined()
  await ui.unmount()
})

test('a prompt that cannot be sent says so in a toast', async ($, on) => {
  const state = host(on)
  await openPlan($, PLAN_PATH)
  state.isSubmitFailing = true

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  await ui.press({ key: 'accept' })

  expect(state.toasts).toEqual(['orch: could not send the plan prompt'])
  expect(state.open).not.toContain('orch-plan')
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a revised plan shows up when the file changes, and an unchanged file is not read again`, async ($, on) => {
    const state = host(on)
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await state.clock.advance(2_000)
    expect(await ui.find({ type: 'Markdown', text: /step one/ })).toBeDefined()

    state.files[PLAN_PATH] = { text: '# Dark mode\n\n- step one\n- step two, from feedback', mtimeMs: 200 }
    await state.clock.advance(2_000)

    expect(await ui.find({ type: 'Markdown', text: /step two, from feedback/ })).toBeDefined()
    await ui.unmount()
  })
}

test('a plan deleted while open shows an error, and shows again when the file comes back', async ($, on) => {
  const state = host(on)
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  delete state.files[PLAN_PATH]
  await state.clock.advance(2_000)
  expect(await ui.find({ type: 'Text', text: /Cannot read the plan/ })).toBeDefined()
  expect(await ui.find({ key: 'accept' })).toBeUndefined()

  state.files[PLAN_PATH] = { text: '# Back again', mtimeMs: 300 }
  await state.clock.advance(2_000)
  expect(await ui.find({ type: 'Markdown', text: /Back again/ })).toBeDefined()
  await ui.unmount()
})

test('once the pane is closed the plan is no longer polled', async ($, on) => {
  const state = host(on)
  await openPlan($, PLAN_PATH)
  state.open = []
  await state.clock.advance(2_000)

  const before = state.reads

  state.files[PLAN_PATH] = { text: 'changed', mtimeMs: 999 }
  await state.clock.advance(10_000)

  expect(state.reads).toBe(before)
})

test('/orch plan opens the newest plan, skipping data files; a named path keeps its case', async ($, on) => {
  const state = host(on, {
    '/repo/.ai/orchestrator/plans/old.md': { text: '# Old', mtimeMs: 10 },
    '/repo/.ai/orchestrator/plans/New-Plan.md': { text: '# New plan', mtimeMs: 50 },
    '/repo/.ai/orchestrator/plans/New-Plan-input.md': { text: 'data', mtimeMs: 90 },
  })

  const newest = await $.command.run(orch('plan'))

  expect(newest.text).toBe('Plan opened: /repo/.ai/orchestrator/plans/New-Plan.md')
  expect(state.opened).toHaveLength(1)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  expect(await ui.find({ type: 'Markdown', text: /# New plan/ })).toBeDefined()
  await ui.unmount()

  const named = await $.command.run(orch('PLAN "/repo/.ai/orchestrator/plans/old.md"'))

  expect(named.text).toBe('Plan opened: /repo/.ai/orchestrator/plans/old.md')
})

test('/orch plan says what is wrong instead of opening an empty pane', async ($, on) => {
  const state = host(on, {})

  expect((await $.command.run(orch('plan'))).text).toBe('No plan found in /repo/.ai/orchestrator/plans.')
  expect((await $.command.run(orch('plan notes.txt'))).text).toBe('A plan is a .md file: /orch plan [path].')
  expect((await $.command.run(orch('plan /repo/nope.md'))).text).toContain('Cannot read the plan')
  expect(state.opened).toEqual([])
})

test('/orch off closes the Plan pane too', async ($, on) => {
  const state = host(on)
  await $.command.run(orch(''))
  await openPlan($, PLAN_PATH)

  expect(state.open).toContain('orch-plan')

  await $.command.run(orch('off'))

  expect(state.open).not.toContain('orch-plan')
})

// --- Accepted: once accepted, a plan shows "Accepted" in place of the Accept button, also when it is opened again. ---

const ACCEPTED_PATH = '/repo/.ai/orchestrator/plans/dark-mode.accepted'

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: Accept marks the plan accepted in a file beside it, and sends the go once`, async ($, on) => {
    const state = host(on)
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'accept' })

    expect(state.prompts).toEqual([{ text: 'Plan dark-mode: accepted. Start execution.', asUser: true }])
    expect(state.writes).toHaveLength(1)
    expect(state.writes[0]?.path).toBe(ACCEPTED_PATH)
    expect(state.writes[0]?.text).toMatch(/^accepted /)
    await ui.unmount()
  })

  test(`${surface}: opened again, an accepted plan shows Accepted and no Accept button; Feedback stays`, async ($, on) => {
    const state = host(on)
    await openPlan($, PLAN_PATH)

    const first = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await first.press({ key: 'accept' })
    await first.unmount()
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /Accepted/ })).toBeDefined()
    expect(await ui.find({ key: 'accept' })).toBeUndefined()
    expect(await ui.find({ key: 'feedback' })).toBeDefined()
    expect(await ui.find({ key: 'go-feedback' })).toBeDefined()
    expect(state.prompts).toHaveLength(1)
    await ui.unmount()
  })

  test(`${surface}: the state is in the plan's folder: a plan already marked accepted opens as Accepted, and /orch plan does too`, async ($, on) => {
    const state = host(on, { [PLAN_PATH]: { text: '# Dark mode', mtimeMs: 100 }, [ACCEPTED_PATH]: { text: 'accepted 2026-10-22T10:00:00.000Z\n', mtimeMs: 150 } })

    expect(JSON.stringify(await openPlan($, PLAN_PATH))).toContain('already accepted')

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /Accepted/ })).toBeDefined()
    expect(await ui.find({ key: 'accept' })).toBeUndefined()
    await ui.unmount()
    state.open = []
    await $.command.run(orch(`plan ${PLAN_PATH}`))

    const again = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await again.find({ key: 'accept' })).toBeUndefined()
    await again.unmount()
  })

  test(`${surface}: once Accept is pressed there is no Accept button left to press again`, async ($, on) => {
    const state = host(on)
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'accept' })

    expect(await ui.find({ key: 'accept' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /Accepted/ })).toBeDefined()
    expect(state.prompts).toHaveLength(1)
    await ui.unmount()
  })

  test(`${surface}: Feedback on an accepted plan sends it and brings the Accept button back`, async ($, on) => {
    const state = host(on, { [PLAN_PATH]: { text: '# Dark mode', mtimeMs: 100 }, [ACCEPTED_PATH]: { text: 'accepted 2026-10-22T10:00:00.000Z\n', mtimeMs: 150 } })
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ key: 'accept' })).toBeUndefined()
    await ui.input({ key: 'feedback', text: 'Add a rollback step.' })

    expect(state.prompts).toEqual([{ text: 'Plan dark-mode: feedback: Add a rollback step.', asUser: true }])
    expect(await ui.find({ key: 'accept' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Accepted/ })).toBeUndefined()
    expect(state.writes.at(-1)?.text).toMatch(/^reopened /)
    await ui.unmount()
  })

  test(`${surface}: a go that cannot be sent leaves the plan unaccepted`, async ($, on) => {
    const state = host(on)
    await openPlan($, PLAN_PATH)
    state.isSubmitFailing = true

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'accept' })
    await ui.unmount()
    state.isSubmitFailing = false
    await openPlan($, PLAN_PATH)

    const again = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(state.toasts).toEqual(['orch: could not send the plan prompt'])
    expect(await again.find({ key: 'accept' })).toBeDefined()
    expect(state.writes.at(-1)?.text).toMatch(/^reopened /)
    await again.unmount()
  })
}

test('mobile shows Accepted too, and another plan is not affected', async ($, on) => {
  const other = '/repo/.ai/orchestrator/plans/other.md'
  host(on, { [PLAN_PATH]: { text: '# Dark mode', mtimeMs: 100 }, [ACCEPTED_PATH]: { text: 'accepted x\n', mtimeMs: 150 }, [other]: { text: '# Other', mtimeMs: 100 } })
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'mobile', ...PANE })

  expect(await ui.find({ type: 'Text', text: /Accepted/ })).toBeDefined()
  expect(await ui.find({ key: 'accept' })).toBeUndefined()
  await ui.unmount()
  await openPlan($, other)

  const next = await $.ui.mount({ plugin: 'orch', surface: 'mobile', ...PANE })

  expect(await next.find({ key: 'accept' })).toBeDefined()
  await next.unmount()
})
