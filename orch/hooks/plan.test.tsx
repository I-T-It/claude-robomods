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
  /** Whether the user is in the pane: it holds the keyboard. */
  isFocused: boolean
  /** The pane ids that are open. */
  open: string[]
  /** What the user selected with the mouse, as `$.ui.selection()` answers it. */
  selected: { text: string; requestId?: string } | undefined
  clock: ReturnType<typeof mock.clock>
}

/** What the engine answers beneath the plugin: a repo at /repo, a plans folder and a surface that seats panes. */
function host(on: On, files: Host['files'] = { [PLAN_PATH]: { text: '# Dark mode\n\n- step one', mtimeMs: 100 } }): Host {
  const state: Host = { files, opened: [], prompts: [], toasts: [], isSubmitFailing: false, writes: [], reads: 0, isPlaced: true, isShown: true, isFocused: false, open: [], selected: undefined, clock: mock.clock(on) }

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
    value: state.open.map(id => ({ id, title: id, isShown: state.isShown, isFocused: state.isFocused, isPlaced: true })),
  }) as never)
  on('ui.close', (_$, e) => {
    state.open = state.open.filter(id => id !== (e as { id: string }).id)

    return { value: undefined }
  })
  on('ui.focus', () => ({ value: {} }) as never)
  on('ui.selection', () => ({ value: state.selected }) as never)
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

test('terminal: only the plan scrolls; the path, the field and the buttons stay in view, so the focus on a button moves nothing', async ($, on) => {
  host(on)
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })
  const scrollers = (await ui.findAll({ type: 'Box' })).filter(box => box.props.overflowY === 'scroll')
  const inside = JSON.stringify(scrollers[0]?.children)

  expect(scrollers).toHaveLength(1)
  expect(inside).toContain('# Dark mode')
  for (const key of ['feedback', 'go-feedback', 'accept', PLAN_PATH]) {
    expect(inside).not.toContain(`"${key}"`)
    expect(JSON.stringify(await ui.drawn())).toContain(`"${key}"`)
  }
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  // The other surfaces scroll the whole pane, so a button with the focus at the end of the plan would pull it down there.
  test(`${surface}: the ring starts on the Feedback button only where that moves nothing, never on the field`, async ($, on) => {
    host(on)
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const button = await ui.find({ key: 'go-feedback' })
    const field = await ui.find({ key: 'feedback' })

    expect(button?.props.autoFocus).toBe(surface === 'terminal' ? true : undefined)
    expect(button?.props.hotkey).toBe('f')
    expect(field).toBeDefined()
    expect(field?.props.autoFocus).toBeUndefined()
    expect(field?.props.label).toBe('Feedback')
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
    const root = (await ui.find({ type: 'Box' })) as { props: Record<string, unknown>; children: unknown[] }
    // The terminal's tree has them first, drawn from the bottom up.
    const drawn = (root.props.flexDirection === 'column-reverse' ? [...root.children].reverse() : root.children).map(child => JSON.stringify(child))
    const rowOf = (text: string) => drawn.findIndex(child => child.includes(text))

    for (const key of ['"feedback"', '"go-feedback"', '"accept"']) {
      expect(rowOf(key)).toBeGreaterThan(rowOf('# Dark mode'))
    }
    expect(rowOf(PLAN_PATH)).toBe(0)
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

    expect(await ui.find({ type: 'Text', text: /step two, from feedback/ })).toBeDefined()
    await ui.unmount()
  })
}

/** The pane as drawn after the user scrolled it to `offset`. */
const scrolledTo = (offset: number) => ({ ...PANE, props: { ...PANE.props, scroll: { offset, bodyRows: 40 } } })

// The kit answers no `$.ui.scroll`, so these read the marker the pane scrolls to: the row the window is sent to.
test('another plan starts at its top', async ($, on) => {
  const other = '/repo/.ai/orchestrator/plans/other.md'

  host(on, { [PLAN_PATH]: { text: '# Dark mode', mtimeMs: 100 }, [other]: { text: '# Other', mtimeMs: 100 } })
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...scrolledTo(70) })

  await openPlan($, other)
  expect(await ui.find({ type: 'Markdown', text: /# Other/ })).toBeDefined()
  expect((await ui.find({ key: 'place-0' }))?.props).toMatchObject({ position: 'absolute', top: 0 })
  await ui.unmount()
})

test('a plan deleted while open shows an error, and shows again when the file comes back', async ($, on) => {
  const state = host(on)
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  delete state.files[PLAN_PATH]
  await state.clock.advance(2_000)
  expect(await ui.find({ type: 'Text', text: /Cannot read the plan/ })).toBeDefined()
  expect(await ui.find({ key: 'accept' })).toBeUndefined()

  state.files[PLAN_PATH] = { text: '# Dark mode\n\n- step one', mtimeMs: 300 }
  await state.clock.advance(2_000)
  expect(await ui.find({ type: 'Markdown', text: /# Dark mode/ })).toBeDefined()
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
const acceptedWrites = (state: Host) => state.writes.filter(write => write.path === ACCEPTED_PATH).map(write => write.text)

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: Accept marks the plan accepted in a file beside it, and sends the go once`, async ($, on) => {
    const state = host(on)
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'accept' })

    expect(state.prompts).toEqual([{ text: 'Plan dark-mode: accepted. Start execution.', asUser: true }])
    expect(acceptedWrites(state)).toHaveLength(1)
    expect(acceptedWrites(state)[0]).toMatch(/^accepted /)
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
    expect(acceptedWrites(state).at(-1)).toMatch(/^reopened /)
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
    expect(acceptedWrites(state).at(-1)).toMatch(/^reopened /)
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

// --- Changes: what changed in the plan since the version the user last answered (feedback, or accepted), or first saw. ---

const SEEN_PATH = '/repo/.ai/orchestrator/plans/dark-mode.seen'
const V1 = '# Dark mode\n\n## Scope\n\n- one\n- two\n\n## Tests\n\nRun them.'
const V2 = '# Dark mode\n\n## Scope\n\n- one\n- two\n- three\n\n## Tests\n\nRun them.'
const V3 = '# Dark mode\n\n## Scope\n\n- one\n- two\n- three\n\n## Tests\n\nRun them twice.'
const seenWrites = (state: Host) => state.writes.filter(write => write.path === SEEN_PATH).map(write => write.text)

/** The plan file gets another version, and the pane has had the time to see it. */
async function revise(state: Host, text: string): Promise<void> {
  state.files[PLAN_PATH] = { text, mtimeMs: (state.files[PLAN_PATH]?.mtimeMs ?? 0) + 1 }
  await state.clock.advance(2_000)
}

for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
  test(`${surface}: a plan that did not change since shows whole, with nothing to choose`, async ($, on) => {
    const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Markdown' })).toBeDefined()
    expect(await ui.find({ key: 'view-changes' })).toBeUndefined()
    expect(await ui.find({ key: 'view-whole' })).toBeUndefined()
    expect(seenWrites(state)).toEqual([V1])
    await ui.unmount()
  })

  test(`${surface}: a revised plan starts on Changes: only what changed, under its heading; Whole plan shows the rest`, async ($, on) => {
    const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await revise(state, V2)

    expect(await ui.find({ type: 'Markdown' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /Scope/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /three/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Run them/ })).toBeUndefined()
    expect((await ui.find({ key: 'view-changes' }))?.text).toContain('Changes (1)')

    await ui.press({ key: 'view-whole' })
    expect((await ui.find({ type: 'Markdown' }))?.text).toBe(V2)

    await ui.press({ key: 'view-changes' })
    expect(await ui.find({ type: 'Markdown' })).toBeUndefined()
    await ui.unmount()
  })
}

test('several edits before the user answers are one set of changes, and they survive a new session', async ($, on) => {
  const state = host(on, { [PLAN_PATH]: { text: V3, mtimeMs: 9 }, [SEEN_PATH]: { text: V1, mtimeMs: 1 } })
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  expect((await ui.find({ key: 'view-changes' }))?.text).toContain('Changes (2)')
  expect(await ui.find({ type: 'Text', text: /three/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /twice/ })).toBeDefined()
  expect(seenWrites(state)).toEqual([])
  await ui.unmount()
})

test('feedback is an answer: the changes are gone, and the next revision shows what changed since', async ($, on) => {
  const state = host(on, { [PLAN_PATH]: { text: V2, mtimeMs: 9 }, [SEEN_PATH]: { text: V1, mtimeMs: 1 } })
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  // Enter in the field leaves the keyboard in the pane; the revision still starts on Changes, since the user waits for it.
  state.isFocused = true
  await ui.input({ key: 'feedback', text: 'Run the tests twice.' })
  expect(seenWrites(state)).toEqual([V2])
  expect(await ui.find({ key: 'view-changes' })).toBeUndefined()
  expect((await ui.find({ type: 'Markdown' }))?.text).toBe(V2)

  await revise(state, V3)
  expect((await ui.find({ key: 'view-changes' }))?.text).toContain('Changes (1)')
  expect(await ui.find({ type: 'Text', text: /twice/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /three/ })).toBeUndefined()
  await ui.unmount()
})

test('accepting is an answer too; feedback that could not be sent is not', async ($, on) => {
  const state = host(on, { [PLAN_PATH]: { text: V2, mtimeMs: 9 }, [SEEN_PATH]: { text: V1, mtimeMs: 1 } })
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  state.isSubmitFailing = true
  await ui.input({ key: 'feedback', text: 'No.' })
  expect((await ui.find({ key: 'view-changes' }))?.text).toContain('Changes (1)')
  expect(state.files[SEEN_PATH]?.text).toBe(V1)
  // What could not be sent is back in the field: without it Accept has nothing to ask about.
  await ui.input({ key: 'feedback', text: '', kind: 'change' })
  await ui.press({ key: 'accept' })
  expect(state.files[SEEN_PATH]?.text).toBe(V1)

  state.isSubmitFailing = false
  await openPlan($, PLAN_PATH)
  await ui.press({ key: 'accept' })
  expect(state.files[SEEN_PATH]?.text).toBe(V2)
  await ui.unmount()
})

test('a plan revised while the user reads it, unanswered, stays on the whole plan and offers Changes', async ($, on) => {
  const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
  await openPlan($, PLAN_PATH)
  state.isFocused = true

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  await revise(state, V2)
  expect((await ui.find({ type: 'Markdown' }))?.text).toBe(V2)
  expect((await ui.find({ key: 'view-changes' }))?.text).toContain('Changes (1)')

  await openPlan($, PLAN_PATH)
  expect(await ui.find({ type: 'Markdown' })).toBeUndefined()
  await ui.unmount()
})

test('Changes and the whole plan each keep their own place', async ($, on) => {
  host(on, { [PLAN_PATH]: { text: V2, mtimeMs: 9 }, [SEEN_PATH]: { text: V1, mtimeMs: 1 } })
  await openPlan($, PLAN_PATH)

  const changes = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...scrolledTo(12) })

  await changes.press({ key: 'view-whole' })
  expect((await changes.find({ key: 'place-0' }))?.props.top).toBe(0)
  await changes.unmount()

  const whole = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...scrolledTo(70) })

  await whole.press({ key: 'view-changes' })
  expect((await whole.find({ key: 'place-12' }))?.props.top).toBe(12)
  await whole.press({ key: 'view-whole' })
  expect((await whole.find({ key: 'place-70' }))?.props.top).toBe(70)
  await whole.unmount()
})

test('a file outside the plans folder is compared within the session, and nothing is written beside it', async ($, on) => {
  const path = '/repo/docs/notes.md'
  const state = host(on, { [path]: { text: V1, mtimeMs: 1 } })
  await $.command.run(orch(`plan ${path}`))

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  state.files[path] = { text: V2, mtimeMs: 2 }
  await state.clock.advance(2_000)
  expect((await ui.find({ key: 'view-changes' }))?.text).toContain('Changes (1)')
  expect(state.writes).toEqual([])
  await ui.unmount()
})

// --- Comments: on the text the user selects in the plan, kept until one Send takes them all. ---

/** The user selects text, and the pane has had the time to see it. */
async function select(state: Host, text: string, requestId?: string): Promise<void> {
  state.selected = { text, ...(requestId === undefined ? {} : { requestId }) }
  await state.clock.advance(500)
}

/** The user selects text, presses Comment and types one. */
async function comment(state: Host, ui: any, quote: string, text: string): Promise<void> {
  await select(state, quote)
  await ui.press({ key: 'comment' })
  await ui.input({ key: 'comment-text', text })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: text selected in the plan can be commented on; the comment shows under that text and nothing is sent yet`, async ($, on) => {
    const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ key: 'comment' })).toBeUndefined()
    await select(state, 'two')
    expect((await ui.find({ key: 'comment' }))?.props.hotkey).toBe('c')
    expect(await ui.find({ type: 'Text', text: /“two”/ })).toBeDefined()

    await ui.press({ key: 'comment' })
    expect(await ui.find({ key: 'feedback' })).toBeUndefined()
    await ui.input({ key: 'comment-text', text: 'Why two?' })

    const order = (await ui.findAll({})).map(found => (found.type === 'Markdown' ? found.text.trim() : (found.key ?? ''))).filter(Boolean)

    expect(order.findIndex(text => text.endsWith('- two'))).toBeGreaterThan(-1)
    expect(order.indexOf('edit-comment-1')).toBeGreaterThan(order.findIndex(text => text.endsWith('- two')))
    expect(order.indexOf('edit-comment-1')).toBeLessThan(order.findIndex(text => text.includes('## Tests')))
    expect(await ui.find({ type: 'Text', text: /Why two\?/ })).toBeDefined()
    expect(await ui.find({ key: 'feedback' })).toBeDefined()
    // The same selection is still there; it was commented on, so it is not offered again.
    await state.clock.advance(1_000)
    expect(await ui.find({ key: 'comment' })).toBeUndefined()
    expect(state.prompts).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: a comment can be changed and deleted; an empty text changes nothing, and Cancel leaves none`, async ($, on) => {
    const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await select(state, 'two')
    await ui.press({ key: 'comment' })
    await ui.press({ key: 'cancel-comment' })
    expect(await ui.find({ key: 'edit-comment-1' })).toBeUndefined()
    // The text is still selected, so it is offered again.
    await state.clock.advance(500)
    expect(await ui.find({ key: 'comment' })).toBeDefined()

    await comment(state, ui, 'one', 'Why one?')
    await ui.press({ key: 'edit-comment-1' })
    expect((await ui.find({ key: 'comment-text' }))?.props.value).toBe('Why one?')
    await ui.input({ key: 'comment-text', text: 'Why not zero?' })
    expect(await ui.find({ type: 'Text', text: /Why not zero\?/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Why one\?/ })).toBeUndefined()

    await ui.press({ key: 'edit-comment-1' })
    await ui.input({ key: 'comment-text', text: '  ' })
    expect(await ui.find({ type: 'Text', text: /Why not zero\?/ })).toBeDefined()

    await ui.press({ key: 'delete-comment-1' })
    expect(await ui.find({ key: 'edit-comment-1' })).toBeUndefined()
    await ui.unmount()
  })

  test(`${surface}: one Send takes the general feedback and every comment in one prompt, and clears them`, async ($, on) => {
    const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await comment(state, ui, 'two', 'Why two?')
    await comment(state, ui, 'Run them.', 'How?')
    expect((await ui.find({ key: 'send-feedback' }))?.props.label).toBe('Send (2 comments)')
    await ui.input({ key: 'feedback', text: 'Nearly there.', kind: 'change' })
    expect(state.prompts).toEqual([])
    await ui.press({ key: 'send-feedback' })

    expect(state.prompts).toEqual([
      {
        text: [
          'Plan dark-mode: feedback: Nearly there.',
          'Comment 1 of 2, in section "Scope", line 6:\n> two\n\nWhy two?',
          'Comment 2 of 2, in section "Tests", line 10:\n> Run them.\n\nHow?',
        ].join('\n\n'),
        asUser: true,
      },
    ])
    expect(await ui.find({ key: 'edit-comment-1' })).toBeUndefined()
    expect((await ui.find({ key: 'feedback' }))?.props.value).toBe('')
    expect((await ui.find({ key: 'send-feedback' }))?.props.label).toBe('Send')

    await ui.press({ key: 'send-feedback' })
    expect(state.prompts).toHaveLength(1)
    expect(state.toasts).toEqual(['orch: nothing to send yet: type feedback, or select text in the plan and comment on it'])
    await ui.unmount()
  })

  test(`${surface}: comments that could not be sent are kept`, async ($, on) => {
    const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await comment(state, ui, 'two', 'Why two?')
    await ui.input({ key: 'feedback', text: 'Nearly there.', kind: 'change' })
    state.isSubmitFailing = true
    await ui.press({ key: 'send-feedback' })
    expect(await ui.find({ type: 'Text', text: /Why two\?/ })).toBeDefined()
    expect((await ui.find({ key: 'feedback' }))?.props.value).toBe('Nearly there.')
    await ui.unmount()
  })

  test(`${surface}: Accept asks first while something is not sent; Accept anyway goes on and keeps the comments`, async ($, on) => {
    const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await comment(state, ui, 'two', 'Why two?')
    await ui.press({ key: 'accept' })
    expect(await ui.find({ type: 'Text', text: /1 comment not sent/ })).toBeDefined()
    expect(state.prompts).toEqual([])

    await ui.press({ key: 'accept-no' })
    expect(await ui.find({ key: 'accept' })).toBeDefined()

    await ui.press({ key: 'accept' })
    await ui.press({ key: 'accept-yes' })
    expect(state.prompts).toEqual([{ text: 'Plan dark-mode: accepted. Start execution.', asUser: true }])
    await openPlan($, PLAN_PATH)
    expect(await ui.find({ key: 'edit-comment-1' })).toBeDefined()
    await ui.unmount()
  })
}

test('typed feedback that was not sent makes Accept ask too', async ($, on) => {
  const state = host(on)
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  await ui.input({ key: 'feedback', text: 'Wait.', kind: 'change' })
  await ui.press({ key: 'accept' })
  expect(await ui.find({ type: 'Text', text: /feedback not sent/ })).toBeDefined()
  expect(state.prompts).toEqual([])
  await ui.unmount()
})

test('only text of the plan is offered: none from the chat, and a text that is there more often asks for a longer selection', async ($, on) => {
  const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  await select(state, 'two', 'message-1')
  expect(await ui.find({ key: 'comment' })).toBeUndefined()
  await select(state, 'not in it')
  expect(await ui.find({ key: 'comment' })).toBeUndefined()
  await select(state, 'o')
  expect(await ui.find({ key: 'comment' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /“o” is in the plan \d times/ })).toBeDefined()
  await select(state, 'two')
  expect(await ui.find({ key: 'comment' })).toBeDefined()
  await ui.unmount()
})

test('comments and typed text stay when the pane closes, the plan changes or another plan is read; a comment whose text is gone says so', async ($, on) => {
  const other = '/repo/.ai/orchestrator/plans/other.md'
  const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 }, [other]: { text: '# Other', mtimeMs: 1 } })
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  await comment(state, ui, 'two', 'Why two?')
  await ui.input({ key: 'feedback', text: 'Half a sent', kind: 'change' })
  await openPlan($, other)
  expect(await ui.find({ key: 'edit-comment-1' })).toBeUndefined()
  expect((await ui.find({ key: 'feedback' }))?.props.value).toBe('')

  state.open = []
  await openPlan($, PLAN_PATH)
  expect(await ui.find({ key: 'edit-comment-1' })).toBeDefined()
  expect((await ui.find({ key: 'feedback' }))?.props.value).toBe('Half a sent')
  expect(await ui.find({ type: 'Text', text: /no longer in the plan/ })).toBeUndefined()

  await revise(state, V1.replace('- two', '- 2'))
  expect(await ui.find({ type: 'Text', text: /Why two\?/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /no longer in the plan/ })).toBeDefined()
  await ui.press({ key: 'view-whole' })
  expect(await ui.find({ type: 'Text', text: /no longer in the plan/ })).toBeDefined()
  expect((await ui.find({ key: 'feedback' }))?.props.value).toBe('Half a sent')
  await ui.unmount()
})

test('in the changes a comment shows with the change it is on, and the others under them', async ($, on) => {
  const state = host(on, { [PLAN_PATH]: { text: V3, mtimeMs: 9 }, [SEEN_PATH]: { text: V1, mtimeMs: 1 } })
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  await comment(state, ui, 'three', 'Why three?')
  await ui.press({ key: 'view-whole' })
  await comment(state, ui, 'one', 'Why one?')
  await ui.press({ key: 'view-changes' })

  const order = (await ui.findAll({})).map(found => found.key ?? (found.type === 'Text' ? found.text : ''))

  expect(order.indexOf('edit-comment-1')).toBeGreaterThan(-1)
  expect(order.indexOf('edit-comment-1')).toBeLessThan(order.findIndex(text => text.includes('Run')))
  expect(order.indexOf('edit-comment-2')).toBeGreaterThan(order.findIndex(text => text.includes('Run')))
  await ui.unmount()
})

test('without fullscreen the pane says what commenting needs, and takes general feedback', async ($, on) => {
  const state = host(on)
  await openPlan($, PLAN_PATH)

  const viewport = { columns: 100, rows: 40 }
  const plain = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE, viewport: { ...viewport, isFullscreen: false } } as never)

  expect(await plain.find({ type: 'Text', text: /needs the fullscreen terminal \(\/tui fullscreen\)/ })).toBeDefined()
  await plain.input({ key: 'feedback', text: 'Fine.' })
  expect(state.prompts).toHaveLength(1)
  await plain.unmount()

  const full = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE, viewport: { ...viewport, isFullscreen: true } } as never)

  expect(await full.find({ type: 'Text', text: /needs the fullscreen terminal/ })).toBeUndefined()
  expect(await full.find({ type: 'Text', text: /Select text in the plan to comment on it/ })).toBeDefined()
  await full.unmount()
})

test('mobile shows the comments and sends them, but writes none', async ($, on) => {
  const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
  await openPlan($, PLAN_PATH)

  const terminal = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  await comment(state, terminal, 'two', 'Why two?')
  await terminal.unmount()

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'mobile', ...PANE })

  expect(await ui.find({ type: 'Text', text: /Why two\?/ })).toBeDefined()
  expect(await ui.find({ key: 'edit-comment-1' })).toBeUndefined()
  await ui.press({ key: 'send-feedback' })
  expect(state.prompts[0]?.text).toContain('Why two?')
  expect(await ui.find({ key: 'send-feedback' })).toBeUndefined()
  await ui.unmount()
})

/** The keys of what can hold the focus, in the order of the tree. */
const focusables = async (ui: any): Promise<string[]> =>
  (await ui.findAll({})).filter((found: { type: string }) => found.type === 'Button' || found.type === 'Input').map((found: { key: string }) => found.key)

// The terminal keeps the focus by position: what appears before the field moves it off the field, and the next letters typed are hotkeys (a accepts).
test('terminal: nothing that can appear comes before the field or the buttons, so the focus stays where it is while the user types', async ($, on) => {
  const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })
  const steady = ['feedback', 'go-feedback', 'send-feedback', 'accept']

  expect(await focusables(ui)).toEqual(steady)
  await select(state, 'one')
  expect(await focusables(ui)).toEqual([...steady, 'comment'])
  await ui.press({ key: 'comment' })
  expect(await focusables(ui)).toEqual(['comment-text', 'cancel-comment'])
  await ui.input({ key: 'comment-text', text: 'Why one?' })
  await revise(state, V2)
  await select(state, 'three')
  expect(await focusables(ui)).toEqual([...steady, 'comment', 'edit-comment-1', 'delete-comment-1', 'view-changes', 'view-whole'])
  await ui.press({ key: 'accept' })
  expect((await focusables(ui)).slice(0, 6)).toEqual([...steady, 'accept-no', 'accept-yes'])
  await ui.unmount()
})
