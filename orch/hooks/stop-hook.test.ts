import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const STATE_PATH = '/repo/.ai/orchestrator/state.md'
const SAFE = "It's safe to quit"
const MERGE = { id: 'bmerge1', type: 'shell', status: 'running', description: 'Merge #9', command: '/mods/orch/bin/orch-merge 9 abc1234' }
const AGENT = { id: 'a1', type: 'orch:worker', description: 'build the panel', status: 'running' }

type Host = {
  clock: ReturnType<typeof mock.clock>
  /** What the status line of the mod holds now. */
  status: string | undefined
  /** `state.md` and when it was written, in milliseconds; null: there is none. */
  stateMd: { text: string; mtimeMs: number } | null
  agents: unknown[]
  /** Makes the engine refuse to start an agent. */
  isSpawnDenied: boolean
  /** What a Stop hook beneath the plugin answers. */
  stopAnswer: { block?: string }
  /** What a tool answers beneath the plugin. */
  toolAnswer: { result: unknown; isError?: true }
  /** What happens in the session while the plugin reads `state.md`, once. */
  duringRead: (() => Promise<unknown>) | null
}

/** The engine beneath the plugin: a repo at /repo with a `state.md` written long ago, no PR, no agent, the clock at 1000. */
function host(on: On): Host {
  const state: Host = {
    clock: mock.clock(on, { now: 1_000 }),
    status: undefined,
    stateMd: { text: '# state', mtimeMs: 1 },
    agents: [],
    isSpawnDenied: false,
    stopAnswer: {},
    toolAnswer: { result: {} },
    duringRead: null,
  }

  mock.store(on)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.close', () => ({ value: undefined }))
  on('ui.status', (_$, e) => {
    state.status = e.text

    return { value: undefined }
  })
  on('command.list', () => ({ value: [] }))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }) as never)
  on('process.run', (_$, e) => ({
    value: { exitCode: 0, stdout: e.argv.includes('rev-parse') ? '/repo/.git\n' : e.argv[0] === 'gh' ? '[]' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('fs.list', () => ({ value: [] }))
  on('fs.read', async (_$, e) => {
    if (e.path !== STATE_PATH) {
      return { value: '# rules' }
    }

    const during = state.duringRead

    state.duringRead = null
    await during?.()

    if (state.stateMd === null) {
      throw new Error('ENOENT')
    }

    return { value: state.stateMd.text }
  })
  on('fs.stat', (_$, e) => {
    if (e.path !== STATE_PATH || state.stateMd === null) {
      throw new Error('ENOENT')
    }

    return { value: { kind: 'file', size: state.stateMd.text.length, mtimeMs: state.stateMd.mtimeMs, isLink: false } } as never
  })
  on('agent.list', () => ({ value: state.agents }) as never)
  on('agent.spawn', (_$, e) => (state.isSpawnDenied ? { deny: 'no' } : { model: 'claude-opus-5-5', agentId: e.resume?.agentId ?? 'new' }) as never)
  on('turn.start', (_$, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', (_$, e) => ({ text: e.answer }) as never)
  on('classic.Stop', () => state.stopAnswer)
  on('tool.call', () => state.toolAnswer as never)

  return state
}

const orch = ($: any, args: string) => $.command.run({ command: 'orch', args } as never)
const startTurn = ($: any, agentId?: string) => $.turn.start({ text: 'go', turnId: 'turn-1', ...(agentId === undefined ? {} : { agentId }) })
const safeToQuit = ($: any, agentId?: string) => $.tool.call({ tool: 'mcp__orch__safe_to_quit', tool_use_id: 'quit-1', ...(agentId === undefined ? {} : { agentId }) } as never)
const spawn = ($: any, overrides: Record<string, unknown> = {}) =>
  $.agent.spawn({ tool_use_id: 'toolu_1', prompt: 'build it', description: 'build', subagentType: 'orch:worker', provider: { plugin: 'orch', tier: 'user' }, parentModel: 'm', background: true, fork: false, ...overrides } as never)

const tool = ($: any, name: string, input: Record<string, unknown> = {}) => $.tool.call({ tool: name, tool_use_id: 'toolu_2', ...input } as never)

/** The engine tells the session that a background task or agent is done: between turns, or in the turn that runs. */
const notify = ($: any, id: string) =>
  $.prompt.submit({ text: `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n</task-notification>`, origin: { kind: 'task-notification' }, wait: false } as never)

/** A loop with an agent id ends: an agent's, or one of the engine's own. */
const endLoop = ($: any, agentId: string) => $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, reason: 'answer', turnId: 'turn-9', agentId })

/** An agent of the session ends its work: the engine lists it as completed then. */
async function finishAgent($: any, state: Host, agentId: string): Promise<void> {
  state.agents = [{ ...AGENT, id: agentId, status: 'completed' }]
  await endLoop($, agentId)
}

/** The end of a turn of the main session, with the background tasks the engine lists then. */
async function endTurn($: any, tasks: unknown[] = []): Promise<{ block?: string }> {
  const answer = await $.classic.Stop({ stop_hook_active: false, background_tasks: tasks })

  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, reason: 'answer', turnId: 'turn-1' })

  return answer
}

/** The model writes `state.md`, a moment later. */
async function write(state: Host, text: string): Promise<void> {
  await state.clock.advance(10)
  state.stateMd = { text, mtimeMs: state.clock.now() }
  await state.clock.advance(10)
}

/** A stop from the command to the end of its turn: the handover is written and nothing runs. */
async function stopped($: any, state: Host, command = 'stop'): Promise<void> {
  await orch($, '')
  await orch($, command)
  await startTurn($)
  await write(state, '# handover')
  await safeToQuit($)
  await endTurn($)
}

for (const command of ['stop', 'stop now']) {
  test(`/orch ${command}: the status line says it is safe to quit once the handover is written and the turn ended with nothing running`, async ($, on) => {
    const state = host(on)
    await orch($, '')
    expect(state.status).toBe('orch · 0 running · 0 for you · 0 new')

    await orch($, command)
    await startTurn($)
    expect(state.status).toBe('orch · 0 running · 0 for you · 0 new')

    await write(state, '# handover')
    const answer = await safeToQuit($)
    expect(answer.deny).toBeUndefined()
    expect(state.status).toBe('orch · 0 running · 0 for you · 0 new')

    expect((await endTurn($)).block).toBeUndefined()
    expect(state.status).toBe(SAFE)

    // The refreshes that run on a timer leave it there.
    await state.clock.advance(3 * 60_000)
    expect(state.status).toBe(SAFE)
  })
}

test('the tool is refused without a stop, from a subagent, and until state.md was written after the stop', async ($, on) => {
  const state = host(on)
  await orch($, '')
  expect((await safeToQuit($)).deny).toContain('No /orch stop')

  await orch($, 'stop')
  expect((await safeToQuit($)).deny).toContain(STATE_PATH)
  state.stateMd = null
  expect((await safeToQuit($)).deny).toContain(STATE_PATH)

  await write(state, '# handover')
  expect((await safeToQuit($, 'a1')).deny).toContain('orchestrator')
  await endTurn($)
  expect(state.status).not.toBe(SAFE)

  expect((await safeToQuit($)).deny).toBeUndefined()
})

test('a merge that still runs after /orch stop now sends the model back once, and the message waits for the next call', async ($, on) => {
  const state = host(on)
  await orch($, '')
  await orch($, 'stop now')
  await write(state, '# handover, task bmerge1')
  await safeToQuit($)

  const first = await endTurn($, [MERGE])
  expect(first.block).toContain('task bmerge1')
  expect(first.block).toContain('safe_to_quit')
  expect(state.status).not.toBe(SAFE)

  expect((await endTurn($, [MERGE])).block).toBeUndefined()
  expect((await endTurn($)).block).toBeUndefined()
  expect(state.status).not.toBe(SAFE)

  await write(state, '# handover, task bmerge1 is stopped')
  await safeToQuit($)
  await endTurn($)
  expect(state.status).toBe(SAFE)
})

test('/orch stop: an agent at work sends the model back; a merge the handover names does not', async ($, on) => {
  const state = host(on)
  await orch($, '')
  await orch($, 'stop')
  state.agents = [AGENT]
  await write(state, '# handover, task bmerge1')
  await safeToQuit($)
  expect((await endTurn($, [MERGE])).block).toContain('build the panel')
  expect(state.status).not.toBe(SAFE)

  await finishAgent($, state, 'a1')
  await write(state, '# handover, task bmerge1, the panel is built')
  await safeToQuit($)
  expect((await endTurn($, [MERGE])).block).toBeUndefined()
  expect(state.status).toBe(SAFE)
})

test('an agent that finishes after state.md was written, before the turn ends, makes the handover outdated until it is written again', async ($, on) => {
  const state = host(on)
  await orch($, '')
  await orch($, 'stop')
  state.agents = [AGENT]
  await write(state, '# handover, the agent of the panel still runs')
  await safeToQuit($)
  await finishAgent($, state, 'a1')
  expect((await endTurn($)).block).toContain('agent a1 finished after state.md was written')
  expect(state.status).not.toBe(SAFE)

  expect((await safeToQuit($)).deny).toContain('agent a1 finished')
  await endTurn($)
  expect(state.status).not.toBe(SAFE)

  await write(state, '# handover, the panel is built')
  await safeToQuit($)
  await endTurn($)
  expect(state.status).toBe(SAFE)
})

test('an agent that finishes while the end of the turn looks what runs keeps the message away', async ($, on) => {
  const state = host(on)
  await orch($, '')
  await orch($, 'stop')
  await write(state, '# handover')
  await safeToQuit($)
  state.duringRead = () => finishAgent($, state, 'a1')
  await endTurn($)
  expect(state.duringRead).toBeNull()
  expect(state.status).not.toBe(SAFE)
})

test("a loop of the engine's own that ends (a fork for compaction or memory) is no agent and leaves the message; a started agent the list no longer has does not", async ($, on) => {
  const state = host(on)
  await stopped($, state)
  await endLoop($, 'fork-1')
  expect(state.status).toBe(SAFE)
  await startTurn($)
  await endLoop($, 'fork-1')
  expect((await endTurn($)).block).toBeUndefined()
  expect(state.status).toBe(SAFE)

  await orch($, '')
  await spawn($)
  await stopped($, state)
  await endLoop($, 'new')
  expect(state.status).not.toBe(SAFE)

  await stopped($, state)
  await finishAgent($, state, 'a1')
  expect(state.status).not.toBe(SAFE)
})

test('a report the model reads only after it wrote state.md makes the handover outdated, though the agent finished before', async ($, on) => {
  const state = host(on)
  await orch($, '')
  await orch($, 'stop')
  await finishAgent($, state, 'a1')
  await write(state, '# handover, the agent of the panel still runs')
  await notify($, 'a1')
  expect((await safeToQuit($)).deny).toContain('a1')
  await endTurn($)
  expect(state.status).not.toBe(SAFE)
})

test('/orch stop: a merge the handover names that ends takes the message away, also when the model leaves state.md alone', async ($, on) => {
  const state = host(on)
  const stoppedWithMerge = async () => {
    await orch($, '')
    await orch($, 'stop')
    await write(state, '# handover, task bmerge1')
    await safeToQuit($)
    await endTurn($, [MERGE])
    expect(state.status).toBe(SAFE)
  }

  await stoppedWithMerge()
  await notify($, 'bmerge1')
  expect(state.status).not.toBe(SAFE)
  await startTurn($)
  expect((await endTurn($)).block).toBeUndefined()
  expect(state.status).not.toBe(SAFE)
  expect((await safeToQuit($)).deny).toContain('bmerge1')

  await write(state, '# handover, #9 is merged')
  await safeToQuit($)
  await endTurn($)
  expect(state.status).toBe(SAFE)

  // Ended without a word, as when the user ends it in the task list: the end of the next turn sees that it is gone.
  await stoppedWithMerge()
  await startTurn($)
  await endTurn($)
  expect(state.status).not.toBe(SAFE)
})

test('a merge that ends between the handover and the end of the turn sends the model back', async ($, on) => {
  const state = host(on)
  await orch($, '')
  await endTurn($, [MERGE])
  await orch($, 'stop')
  await write(state, '# handover, task bmerge1')
  await safeToQuit($)
  expect((await endTurn($)).block).toContain('task bmerge1 ended')
  expect(state.status).not.toBe(SAFE)
})

test('a task ended or started once state.md was written makes the handover outdated; one ended before does not', async ($, on) => {
  const state = host(on)
  await orch($, '')
  await endTurn($, [MERGE])

  await orch($, 'stop now')
  await tool($, 'TaskStop', { task_id: 'bmerge1' })
  await write(state, '# handover')
  expect((await safeToQuit($)).deny).toBeUndefined()
  expect((await endTurn($)).block).toBeUndefined()
  expect(state.status).toBe(SAFE)

  await orch($, 'stop now')
  await write(state, '# handover')
  await tool($, 'TaskStop', { task_id: 'bmerge1' })
  expect((await safeToQuit($)).deny).toContain('task bmerge1')

  // A command moved to the background, over again before the turn ends.
  for (const [name, result] of [['Bash', { backgroundTaskId: 'bnew1' }], ['Monitor', { taskId: 'bnew1' }]] as const) {
    await orch($, 'stop')
    await write(state, '# handover')
    await safeToQuit($)
    state.toolAnswer = { result }
    await tool($, name, { command: 'make' })
    expect((await endTurn($)).block).toContain('task bnew1')
    expect(state.status).not.toBe(SAFE)
  }

  // A plain command changes nothing.
  await orch($, 'stop')
  await write(state, '# handover')
  state.toolAnswer = { result: { stdout: 'ok' } }
  await tool($, 'Bash', { command: 'git status' })
  await safeToQuit($)
  await endTurn($)
  expect(state.status).toBe(SAFE)
})

test("an agent's own background task that ends with its agent is no change of its own", async ($, on) => {
  const state = host(on)
  await orch($, '')
  state.agents = [AGENT]
  state.toolAnswer = { result: { backgroundTaskId: 'bagent1' } }
  await tool($, 'Bash', { command: 'pnpm dev', agentId: 'a1' })
  await endTurn($, [{ id: 'bagent1', type: 'shell', status: 'running', description: 'pnpm dev', command: 'pnpm dev' }])

  await orch($, 'stop now')
  state.toolAnswer = { result: {} }
  await tool($, 'TaskStop', { task_id: 'a1' })
  await finishAgent($, state, 'a1')
  await write(state, '# handover')
  await safeToQuit($)
  expect((await endTurn($)).block).toBeUndefined()
  expect(state.status).toBe(SAFE)
})

test('a turn that another Stop hook keeps going is not over: the message waits for its real end', async ($, on) => {
  const state = host(on)
  await orch($, '')
  await orch($, 'stop')
  await write(state, '# handover')
  await safeToQuit($)
  state.stopAnswer = { block: 'run the checks' }
  expect((await $.classic.Stop({ stop_hook_active: false, background_tasks: [] })).block).toBe('run the checks')
  expect(state.status).not.toBe(SAFE)

  state.stopAnswer = {}
  await endTurn($)
  expect(state.status).toBe(SAFE)
})

test('a turn takes the message away while it runs, and it is back after one that changed nothing', async ($, on) => {
  const state = host(on)
  await stopped($, state)

  await startTurn($, 'a1')
  expect(state.status).toBe(SAFE)

  await startTurn($)
  expect(state.status).not.toBe(SAFE)

  await endTurn($)
  expect(state.status).toBe(SAFE)
})

test('a turn that changed state.md, or left a merge running the handover does not name, ends without the message', async ($, on) => {
  const state = host(on)

  await stopped($, state)
  await startTurn($)
  await write(state, '# handover, and more')
  expect((await endTurn($)).block).toBeUndefined()
  expect(state.status).not.toBe(SAFE)

  await stopped($, state)
  await startTurn($)
  expect((await endTurn($, [MERGE])).block).toBeUndefined()
  expect(state.status).not.toBe(SAFE)

  // The merge ending does not bring it back: the handover does not know what became of it.
  await startTurn($)
  await endTurn($)
  expect(state.status).not.toBe(SAFE)
})

test('an agent that starts, also one resumed by a message typed into its transcript, takes the message away for good; a refused start does not', async ($, on) => {
  const state = host(on)

  await stopped($, state)
  state.isSpawnDenied = true
  await spawn($)
  expect(state.status).toBe(SAFE)

  state.isSpawnDenied = false
  await spawn($)
  expect(state.status).not.toBe(SAFE)
  await startTurn($)
  await endTurn($)
  expect(state.status).not.toBe(SAFE)

  await stopped($, state)
  await spawn($, { resume: { agentId: 'a1' } })
  expect(state.status).not.toBe(SAFE)
})

test('between turns, a changed state.md or an agent the host lists takes it away within seconds', async ($, on) => {
  const state = host(on)

  await stopped($, state)
  state.stateMd = { text: '# edited by hand', mtimeMs: state.clock.now() }
  await state.clock.advance(5_000)
  expect(state.status).not.toBe(SAFE)

  await stopped($, state)
  state.agents = [AGENT]
  await state.clock.advance(5_000)
  expect(state.status).toBe('orch · 1 running · 0 for you · 0 new')
})

for (const command of ['', 'continue', 'stop', 'stop now']) {
  test(`/orch ${command} takes the message away at once`.replace('  ', ' '), async ($, on) => {
    const state = host(on)
    await stopped($, state)
    expect(state.status).toBe(SAFE)

    await orch($, command)
    expect(state.status).toBe('orch · 0 running · 0 for you · 0 new')
    await startTurn($)
    await endTurn($)
    expect(state.status).not.toBe(SAFE)
  })
}

test('after /orch off the line is empty, and the mode turned on again does not bring the message back', async ($, on) => {
  const state = host(on)
  await stopped($, state)

  await orch($, 'off')
  expect(state.status).toBeUndefined()

  await orch($, '')
  await startTurn($)
  await endTurn($)
  expect(state.status).toBe('orch · 0 running · 0 for you · 0 new')
})

test('a session that ends (/clear, a resume of another one) takes the message with it, though state.md is the same handover', async ($, on) => {
  const state = host(on)
  await stopped($, state)

  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  expect(state.status).not.toBe(SAFE)
  await startTurn($)
  await endTurn($)
  expect(state.status).not.toBe(SAFE)
  expect((await safeToQuit($)).deny).toContain('No /orch stop')
})

test('a new session that finds an old handover shows nothing of it', async ($, on) => {
  const state = host(on)
  state.stateMd = { text: '# handover', mtimeMs: 999 }
  await orch($, '')
  await startTurn($)
  await endTurn($)
  expect(state.status).toBe('orch · 0 running · 0 for you · 0 new')
})
