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
  /** Makes sending a prompt fail, or the engine refuse it, as it does after the user stopped the session. */
  isSubmitFailing: boolean
  isStopped: boolean
  /** The files the plugin wrote, in order. */
  writes: { path: string; text: string }[]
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
  const state: Host = { files, opened: [], prompts: [], toasts: [], isSubmitFailing: false, isStopped: false, writes: [], isPlaced: true, isShown: true, isFocused: false, open: [], selected: undefined, clock: mock.clock(on) }

  mock.store(on)
  on('session.cwd', () => ({ value: '/repo' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '/repo/.git\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.read', (_$, e) => {
    const found = state.files[String(e.path)]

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
  on('fs.exists', (_$, e) => ({ value: state.files[String((e as { path?: string }).path)] !== undefined }) as never)
  on('fs.list', (_$, e) => ({
    value: Object.entries(state.files)
      .filter(([path]) => path.replace(/\/[^/]+$/, '') === String((e as { path?: string }).path))
      .map(([path, file]) => ({ name: path.split('/').pop() ?? path, kind: 'file', size: file.text.length, mtimeMs: file.mtimeMs, isLink: false })),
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
  on('turn.start', (_$, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', (_$, e) => ({ text: e.answer }) as never)
  on('prompt.submit', (_$, e) => {
    if (state.isSubmitFailing) {
      throw new Error('busy')
    }

    if (state.isStopped) {
      return { drop: 'the session was stopped' }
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

const plans = (name: string) => `/repo/.ai/orchestrator/plans/${name}`

test('/orch plan opens the newest file that is a plan, not the notes beside it; a named path keeps its case', async ($, on) => {
  const state = host(on, {
    [plans('old.md')]: { text: 'Slug: old\n\n# Old', mtimeMs: 10 },
    [plans('New-Plan.md')]: { text: 'Slug: New-Plan\n\n# New plan', mtimeMs: 50 },
    [plans('review-631.md')]: { text: '# Review of #631', mtimeMs: 90 },
  })

  expect((await $.command.run(orch('plan'))).text).toBe(`Plan opened: ${plans('New-Plan.md')}`)
  expect(state.opened).toHaveLength(1)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  expect(await ui.find({ type: 'Markdown', text: /# New plan/ })).toBeDefined()
  await ui.unmount()
  expect((await $.command.run(orch(`PLAN "${plans('old.md')}"`))).text).toBe(`Plan opened: ${plans('old.md')}`)
})

test('/orch plan opens the plan opened last, though another file is newer; once that plan is gone, the newest plan', async ($, on) => {
  const state = host(on, { [PLAN_PATH]: { text: 'Slug: dark-mode', mtimeMs: 10 }, [plans('newer.md')]: { text: 'Slug: newer', mtimeMs: 50 } })

  await openPlan($, PLAN_PATH)
  state.open = []
  expect((await $.command.run(orch('plan'))).text).toBe(`Plan opened: ${PLAN_PATH}`)

  delete state.files[PLAN_PATH]
  expect((await $.command.run(orch('plan'))).text).toBe(`Plan opened: ${plans('newer.md')}`)
})

test('/orch plan with only notes in the folder says there is no plan', async ($, on) => {
  host(on, { [plans('notes.md')]: { text: '# Notes', mtimeMs: 10 } })

  expect((await $.command.run(orch('plan'))).text).toBe('No plan found in /repo/.ai/orchestrator/plans: a plan starts with a line "Slug: <name>". /orch plan <path> opens any .md file.')
})

test('/orch plan says what is wrong instead of opening an empty pane', async ($, on) => {
  const state = host(on, {})

  expect((await $.command.run(orch('plan'))).text).toContain('No plan found in /repo/.ai/orchestrator/plans')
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

// --- Versions: each turn of the orchestrator that changes the plan makes one; an older one shows the plan with what differs. ---

const V1 = '# Dark mode\n\n## Scope\n\n- one\n- two\n\n## Tests\n\nRun all of them.'
const V2 = '# Dark mode\n\n## Scope\n\n- one\n- two\n- three\n\n## Tests\n\nRun all of them.'
const V3 = '# Dark mode\n\n## Scope\n\n- one\n- two\n- three\n\n## Tests\n\nRun all of them twice.'
const versionPath = (version: number) => plans(`versions/dark-mode.v${version}.md`)
/** The versions on disk, the first one first. */
const kept = (state: Host) => [1, 2, 3, 4].map(version => state.files[versionPath(version)]?.text).filter(text => text !== undefined)
const withVersions = (...texts: string[]): Host['files'] => ({
  [PLAN_PATH]: { text: texts.at(-1) ?? '', mtimeMs: 9 },
  ...Object.fromEntries(texts.map((text, at) => [versionPath(at + 1), { text, mtimeMs: at }])),
})

const startTurn = ($: any, agentId?: string) => $.turn.start({ text: 'go', turnId: 'turn-1', ...(agentId === undefined ? {} : { agentId }) })
const endTurn = ($: any, agentId?: string) =>
  $.turn.complete({ answer: '', durationMs: 1, isAborted: false, reason: 'answer', turnId: 'turn-1', ...(agentId === undefined ? {} : { agentId }) })

/** A turn of the orchestrator that gives the plan file these texts, one after the other. */
async function revise($: any, state: Host, ...texts: string[]): Promise<void> {
  await startTurn($)

  for (const text of texts) {
    state.files[PLAN_PATH] = { text, mtimeMs: (state.files[PLAN_PATH]?.mtimeMs ?? 0) + 1 }
    await state.clock.advance(5_000)
  }

  await endTurn($)
}

/** The plan as the pane draws it: markdown as it is, a row of the diff after its `-`, `+` or space. */
async function drawn(ui: any): Promise<string[]> {
  const texts = (await ui.findAll({})).filter((found: { type: string }) => found.type === 'Markdown' || found.type === 'Text') as { type: string; text: string }[]

  return texts.flatMap((found, at) => (found.type === 'Markdown' ? [found.text] : ['- ', '+ ', '  '].includes(found.text) ? [`${found.text}${texts[at + 1]?.text}`] : []))
}

for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
  test(`${surface}: the newest version is the plan alone; an older one shows the whole plan with what the next one changed, old and new lines`, async ($, on) => {
    host(on, withVersions(V1, V2, V3))
    await openPlan($, PLAN_PATH)

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await drawn(ui)).toEqual([V3])
    expect((await ui.find({ key: 'version-3' }))?.props.label).toBe('● v3')
    expect((await ui.find({ key: 'version-1' }))?.props).toMatchObject({ label: 'v1', hotkey: '1' })
    expect(await ui.find({ key: 'next-change' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /An older version shows what the next one changed/ })).toBeDefined()

    await ui.press({ key: 'version-1' })
    expect(await drawn(ui)).toEqual(['# Dark mode\n\n## Scope\n\n- one\n- two', '+ • three', '## Tests\n\nRun all of them.'])
    expect(await ui.find({ type: 'Text', text: /v1 → v2: 1 change$/ })).toBeDefined()
    expect((await ui.find({ key: 'version-1' }))?.props.label).toBe('● v1')

    await ui.press({ key: 'version-2' })
    expect(await drawn(ui)).toEqual(['# Dark mode\n\n## Scope\n\n- one\n- two\n- three\n\n## Tests', '- Run all of them.', '+ Run all of them twice.'])
    expect(await ui.find({ type: 'Text', text: /v2 → v3: 1 change$/ })).toBeDefined()
    expect((await ui.find({ key: 'version-2' }))?.props.label).toBe('● v2')

    await ui.press({ key: 'version-3' })
    expect(await drawn(ui)).toEqual([V3])
    await ui.unmount()
  })
}

test('the words that differ in a reworded line are marked, on the old line and on the new one', async ($, on) => {
  host(on, withVersions(V2, V3))
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  await ui.press({ key: 'version-1' })

  const marked = (await ui.findAll({ type: 'Text' })).filter(found => /Word$/.test(String(found.props.backgroundColor))).map(found => [found.text, found.props.backgroundColor])

  expect(marked).toEqual([
    ['them.', 'diffRemovedWord'],
    ['them twice.', 'diffAddedWord'],
  ])
  await ui.unmount()
})

test('a version is what one turn made of the file: several edits are one, a turn that changed nothing or an agent\'s turn is none', async ($, on) => {
  const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
  await openPlan($, PLAN_PATH)
  expect(kept(state)).toEqual([V1])

  await revise($, state, 'half of it', V2)
  expect(kept(state)).toEqual([V1, V2])

  await revise($, state)
  expect(kept(state)).toEqual([V1, V2])

  state.files[PLAN_PATH] = { text: V3, mtimeMs: 90 }
  await endTurn($, 'agent-1')
  expect(kept(state)).toEqual([V1, V2])

  // The pane is closed: the versions go on.
  state.open = []
  await state.clock.advance(5_000)
  await revise($, state, V3)
  expect(kept(state)).toEqual([V1, V2, V3])
})

test('a plan written, opened and then changed in one turn is one version, which the pane shows as the turn left it', async ($, on) => {
  const state = host(on, withVersions(V1))
  await startTurn($)
  state.files[PLAN_PATH] = { text: 'half of it', mtimeMs: 20 }
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  expect(await drawn(ui)).toEqual(['half of it'])
  state.files[PLAN_PATH] = { text: V2, mtimeMs: 21 }
  await endTurn($)
  expect(kept(state)).toEqual([V1, V2])
  expect(await drawn(ui)).toEqual([V2])

  await revise($, state, V3)
  expect(kept(state)).toEqual([V1, V2, V3])
  await ui.unmount()
})

test('a version that comes while the user reads moves nothing: the pane says it is there, and opens it when asked', async ($, on) => {
  const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...scrolledTo(12) })

  await revise($, state, V2)
  expect(await drawn(ui)).toEqual([V1])
  expect((await ui.find({ key: 'place-0' }))?.props.top).toBe(0)
  expect((await ui.find({ key: 'version-2' }))?.props).toMatchObject({ label: 'v2 is new', variant: 'primary' })
  expect(await ui.find({ type: 'Text', text: /^v1 shows what v2 changed, v2 the plan alone\.$/ })).toBeDefined()

  // Opened again by the orchestrator while it is open: still where the user is.
  await openPlan($, PLAN_PATH)
  expect(await drawn(ui)).toEqual([V1])

  await ui.press({ key: 'version-2' })
  expect(await drawn(ui)).toEqual([V2])
  expect((await ui.find({ key: 'version-2' }))?.props.label).toBe('● v2')
  await ui.unmount()
})

test('a diff stays on its two versions when a newer one comes, also when its version is pressed again; the newer one is new until it is on screen', async ($, on) => {
  const state = host(on, withVersions(V1, V2))
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })
  const labels = async () => Promise.all([1, 2, 3].map(async version => (await ui.find({ key: `version-${version}` }))?.props.label))

  await ui.press({ key: 'version-1' })
  await revise($, state, V3)
  await ui.press({ key: 'version-1' })
  expect(await ui.find({ type: 'Text', text: /v1 → v2: 1 change$/ })).toBeDefined()
  expect(await labels()).toEqual(['● v1', 'v2', 'v3 is new'])

  // v2 with what v3 changed puts the text of v3 on screen: back on v1 it is not new any more.
  await ui.press({ key: 'version-2' })
  expect(await labels()).toEqual(['v1', '● v2', 'v3'])
  await ui.press({ key: 'version-1' })
  expect(await labels()).toEqual(['● v1', 'v2', 'v3'])
  await ui.unmount()
})

test('a plan opened after the pane was closed starts at the top of its newest version, or where the user was without a new one', async ($, on) => {
  const state = host(on, withVersions(V1, V2))
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...scrolledTo(12) })

  await ui.press({ key: 'version-1' })
  state.open = []
  await openPlan($, PLAN_PATH)
  expect(await ui.find({ type: 'Text', text: /v1 → v2/ })).toBeDefined()

  state.open = []
  await revise($, state, V3)
  await openPlan($, PLAN_PATH)
  expect(await drawn(ui)).toEqual([V3])
  expect((await ui.find({ key: 'place-0' }))?.props.top).toBe(0)

  // v3 was on screen, so an older diff opens again as it was left.
  await ui.press({ key: 'version-1' })
  state.open = []
  await openPlan($, PLAN_PATH)
  expect(await ui.find({ type: 'Text', text: /v1 → v2/ })).toBeDefined()
  await ui.unmount()
})

test('each version keeps its own place, and starts at its top', async ($, on) => {
  host(on, withVersions(V1, V2))
  await openPlan($, PLAN_PATH)

  const newest = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...scrolledTo(70) })

  await newest.press({ key: 'version-1' })
  expect((await newest.find({ key: 'place-0' }))?.props.top).toBe(0)
  await newest.unmount()

  const older = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...scrolledTo(12) })

  await older.press({ key: 'version-2' })
  expect((await older.find({ key: 'place-70' }))?.props.top).toBe(70)
  await older.press({ key: 'version-1' })
  expect((await older.find({ key: 'place-12' }))?.props.top).toBe(12)
  await older.unmount()
})

test('Next and Previous go from change to change and say which one; they stop at the last and the first', async ($, on) => {
  host(on, withVersions(V1, V3))
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })
  const at = async () => (await ui.find({ type: 'Text', text: /v1 → v2/ }))?.text

  await ui.press({ key: 'version-1' })
  expect((await ui.find({ key: 'next-change' }))?.props.hotkey).toBe('n')
  expect((await ui.find({ key: 'previous-change' }))?.props.hotkey).toBe('p')
  expect(await ui.find({ key: 'change-0' })).toBeDefined()
  expect(await at()).toBe('v1 → v2: 2 changes')
  await ui.press({ key: 'next-change' })
  expect(await at()).toBe('v1 → v2: change 1 of 2')
  await ui.press({ key: 'next-change' })
  await ui.press({ key: 'next-change' })
  expect(await at()).toBe('v1 → v2: change 2 of 2')
  await ui.press({ key: 'previous-change' })
  await ui.press({ key: 'previous-change' })
  expect(await at()).toBe('v1 → v2: change 1 of 2')
  await ui.unmount()
})

test('Accept asks first when a newer version came that the user did not open', async ($, on) => {
  const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  await revise($, state, V2)
  await ui.press({ key: 'accept' })
  expect(await ui.find({ type: 'Text', text: /v2 not opened yet\. Accept anyway\?/ })).toBeDefined()
  expect(state.prompts).toEqual([])

  // With every version opened, Accept asks nothing, from an older diff either.
  await ui.press({ key: 'version-2' })
  await revise($, state, V3)
  await ui.press({ key: 'version-3' })
  await ui.press({ key: 'version-1' })
  await ui.press({ key: 'accept' })
  expect(state.prompts).toHaveLength(1)
  await ui.unmount()
})

test('a file outside the plans folder has no versions: the pane shows it as it is, and nothing is written beside it', async ($, on) => {
  const path = '/repo/docs/notes.md'
  const state = host(on, { [path]: { text: V1, mtimeMs: 1 } })
  await $.command.run(orch(`plan ${path}`))

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  state.files[path] = { text: V2, mtimeMs: 2 }
  await startTurn($)
  await endTurn($)
  expect(await drawn(ui)).toEqual([V2])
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
    await comment(state, ui, 'Run all of them.', 'How?')
    expect((await ui.find({ key: 'send-feedback' }))?.props.label).toBe('Send (2 comments)')
    await ui.input({ key: 'feedback', text: 'Nearly there.', kind: 'change' })
    expect(state.prompts).toEqual([])
    await ui.press({ key: 'send-feedback' })

    expect(state.prompts).toEqual([
      {
        text: [
          'Plan dark-mode: feedback: Nearly there.',
          'Comment 1 of 2, on v1, in section "Scope", line 6:\n> two\n\nWhy two?',
          'Comment 2 of 2, on v1, in section "Tests", line 10:\n> Run all of them.\n\nHow?',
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

test('a prompt the engine refuses, as after Esc, was not sent: comments and feedback stay, the plan is not accepted, and the pane says why', async ($, on) => {
  const state = host(on, { [PLAN_PATH]: { text: V1, mtimeMs: 1 } })
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  await comment(state, ui, 'two', 'Why two?')
  state.isStopped = true
  await ui.press({ key: 'send-feedback' })
  expect(await ui.find({ type: 'Text', text: /Why two\?/ })).toBeDefined()
  expect(state.toasts).toEqual(['orch: could not send the plan prompt: the session was stopped'])

  await ui.press({ key: 'accept' })
  await ui.press({ key: 'accept-yes' })
  await openPlan($, PLAN_PATH)
  expect(await ui.find({ key: 'accept' })).toBeDefined()
  await ui.unmount()
})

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
  expect(await ui.find({ type: 'Text', text: /not have this text/ })).toBeUndefined()

  await revise($, state, V1.replace('- two', '- 2'))
  await ui.press({ key: 'version-2' })
  expect(await ui.find({ type: 'Text', text: /Why two\?/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /v2 does not have this text/ })).toBeDefined()
  // The diff has the text, on a removed line: the comment is there.
  await ui.press({ key: 'version-1' })
  expect(await ui.find({ type: 'Text', text: /not have this text/ })).toBeUndefined()
  expect(await ui.find({ key: 'edit-comment-1' })).toBeDefined()
  expect((await ui.find({ key: 'feedback' }))?.props.value).toBe('Half a sent')
  await ui.unmount()
})

test('in a diff new and removed text can be commented on; the prompt says which version the quoted text is from', async ($, on) => {
  const state = host(on, withVersions('## Scope\n\n- one\n- drop this\n\nSee it now.', '## Scope\n\n- one\n\nSee it later.'))
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  await ui.press({ key: 'version-1' })
  await comment(state, ui, '- • drop this', 'Why gone?')
  await comment(state, ui, 'it later', 'When?')

  const order = (await ui.findAll({})).map(found => found.key ?? (found.type === 'Text' ? found.text : ''))

  expect(order.indexOf('edit-comment-1')).toBeGreaterThan(order.indexOf('• drop this'))
  expect(order.indexOf('edit-comment-1')).toBeLessThan(order.indexOf('See it now.'))
  expect(order.indexOf('edit-comment-2')).toBeGreaterThan(order.indexOf('See it later.'))

  await ui.press({ key: 'send-feedback' })
  expect(state.prompts[0]?.text).toBe(
    [
      'Plan dark-mode: feedback: 2 comments on the plan.',
      'Comment 1 of 2, on v1 (v2 no longer has this text), in section "Scope", line 4:\n> drop this\n\nWhy gone?',
      'Comment 2 of 2, on v2, in section "Scope", line 5:\n> it later\n\nWhen?',
    ].join('\n\n'),
  )
  await ui.unmount()
})

test('a comment in the diff of two older versions is on the version its text is from; the prompt says when the newest has it no more', async ($, on) => {
  const state = host(on, withVersions('## Scope\n\n- one\n- drop this', '## Scope\n\n- one\n- add that\n- and more', '## Scope\n\n- zero\n- one\n- and more'))
  await openPlan($, PLAN_PATH)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })
  const cards = async () => (await ui.findAll({ type: 'Text' })).map(found => found.text).filter(text => /“|not have this text/.test(text))

  await comment(state, ui, 'zero', 'Zero?')
  await ui.press({ key: 'version-1' })
  await comment(state, ui, 'drop this', 'Why gone?')
  await comment(state, ui, 'add that', 'Keep it.')
  await comment(state, ui, 'and more', 'More?')
  expect(await cards()).toEqual(['v3: “zero”', 'v2 does not have this text.', 'v1: “drop this”', '“add that”', '“and more”'])

  await ui.press({ key: 'send-feedback' })
  expect(state.prompts[0]?.text).toBe(
    [
      'Plan dark-mode: feedback: 4 comments on the plan.',
      'Comment 1 of 4, on v3, in section "Scope", line 3:\n> zero\n\nZero?',
      'Comment 2 of 4, on v1 (v3 no longer has this text), in section "Scope", line 4:\n> drop this\n\nWhy gone?',
      'Comment 3 of 4, on v2 (v3 no longer has this text), in section "Scope", line 4:\n> add that\n\nKeep it.',
      'Comment 4 of 4, on v2, in section "Scope", line 5:\n> and more\n\nMore?',
    ].join('\n\n'),
  )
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

  expect(await focusables(ui)).toEqual([...steady, 'version-1'])
  await select(state, 'one')
  expect(await focusables(ui)).toEqual([...steady, 'comment', 'version-1'])
  await ui.press({ key: 'comment' })
  expect(await focusables(ui)).toEqual(['comment-text', 'cancel-comment', 'version-1'])
  await ui.input({ key: 'comment-text', text: 'Why one?' })
  await revise($, state, V2)
  await ui.press({ key: 'version-1' })
  await select(state, 'three')
  expect(await focusables(ui)).toEqual([...steady, 'comment', 'edit-comment-1', 'delete-comment-1', 'version-1', 'version-2', 'previous-change', 'next-change'])
  await ui.press({ key: 'accept' })
  expect((await focusables(ui)).slice(0, 6)).toEqual([...steady, 'accept-no', 'accept-yes'])
  await ui.unmount()
})
