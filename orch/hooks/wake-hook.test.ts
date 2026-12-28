import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const MINUTE = 60_000
const START = 1_000 * MINUTE
const RUNNING = 'test result: running\n'

const launched = (id: string, path: string) => `Command running in background with ID: ${id}. Output is being written to: ${path}. You will be notified when it completes.`
const call = (id: string, tool: string, input: Record<string, unknown>, text?: string) => ({ tool_use_id: id, tool, input, ...(text === undefined ? {} : { text }) })
const said = (text: string, ...toolUses: ReturnType<typeof call>[]) => ({ role: 'assistant', text, toolUses })

/** The mod keeps what it saw of an agent and its files for as long as it is loaded, so each test has its own. */
let hosts = 0

type Host = {
  clock: ReturnType<typeof mock.clock>
  /** The one agent: its id, what the host lists it as, its conversation, and the output files of its commands. */
  id: string
  agent: { id: string; type: string; description: string; status: string }
  conversation: unknown[]
  path: string
  other: string
  agents: unknown[]
  /** Each agent's own conversation, by agent id; an agent left out is denied. */
  messages: Record<string, unknown[]>
  /** The files there are, with what they hold and when they were written. */
  files: Record<string, { text: string; mtimeMs: number }>
  /** What went to agents with `$.session.send`. */
  sent: { to: string; text: string }[]
  /** What `$.session.send` answers. */
  delivery: { isDelivered: boolean; reason?: string }
  /** The prompts the plugin submitted to the main session. */
  prompts: { text: string; asUser: boolean }[]
  /** Makes the engine drop a submitted prompt, as after the user stopped the session. */
  isPromptDropped: boolean
  /** The rows the plugin appended to the main conversation. */
  appended: () => string[]
}

/** The engine beneath the plugin: a repo at /repo, one waiting agent that runs `cargo test` in the background. */
function host(on: On): Host {
  hosts += 1
  const id = `a${hosts}`
  const path = `/tmp/claude/repo/session-${hosts}/tasks/b1.output`
  const launch = said('', call('t1', 'Bash', { command: 'cargo test', run_in_background: true }, launched('b1', path)))
  const conversation = [{ role: 'user', text: 'Fix the login', toolUses: [] }, launch, said('I wait for the tests.')]
  const agent = { id, type: 'orch:worker', description: 'fix the login', status: 'waiting' }
  const session = mock.session(on)
  const state: Host = {
    clock: mock.clock(on, { now: START }),
    id,
    agent,
    conversation,
    path,
    other: `/tmp/claude/repo/session-${hosts}/tasks/b2.output`,
    agents: [agent],
    messages: { [id]: conversation },
    files: { [path]: { text: RUNNING, mtimeMs: START } },
    sent: [],
    delivery: { isDelivered: true },
    prompts: [],
    isPromptDropped: false,
    appended: () => session.appended().map(row => JSON.stringify(row.message)),
  }

  mock.store(on)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.close', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('command.list', () => ({ value: [] }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('process.run', (_$, e) => ({
    value: { exitCode: 0, stdout: e.argv.includes('rev-parse') ? '/repo/.git\n' : e.argv[0] === 'gh' ? '[]' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('fs.list', () => ({ value: [] }))
  on('fs.read', (_$, e) => ({ value: state.files[String(e.path)]?.text ?? '# rules' }))
  on('fs.stat', (_$, e) => {
    const file = state.files[String((e as { path?: string }).path)]

    if (file === undefined) {
      throw new Error('ENOENT')
    }

    return { value: { kind: 'file', size: file.text.length, mtimeMs: file.mtimeMs, isLink: false } } as never
  })
  on('agent.list', () => ({ value: state.agents }) as never)
  on('session.messages', (_$, e) => {
    const agentId = (e as { agentId?: string }).agentId ?? ''

    return { value: state.messages[agentId] ?? { deny: `no agent ${agentId}` } } as never
  })
  on('session.send', (_$, e) => {
    state.sent.push({ to: e.to, text: e.text })

    return state.delivery as never
  })
  on('prompt.submit', (_$, e) => {
    if (state.isPromptDropped) {
      return { drop: 'stopped' }
    }

    state.prompts.push({ text: e.text, asUser: (e.origin as { asUser?: boolean }).asUser === true })

    return { text: e.text }
  })
  on('turn.start', (_$, e) => ({ turnId: e.turnId }) as never)
  on('turn.complete', (_$, e) => ({ text: e.answer }) as never)

  return state
}

const orch = ($: any, args: string) => $.command.run({ command: 'orch', args } as never)
const startRun = ($: any, agentId: string) => $.turn.start({ text: 'go', turnId: `turn-${agentId}`, agentId })
const endRun = ($: any, agentId: string) => $.turn.complete({ answer: 'done', durationMs: 1, isAborted: false, reason: 'answer', turnId: `turn-${agentId}`, agentId })

/** The command of `path` ends now, with `closing` as the engine's last line in its output. */
function finish(state: Host, path = state.path, closing = '[exited with code 0]'): void {
  state.files[path] = { text: `${state.files[path]?.text ?? ''}\n${closing}\n`, mtimeMs: state.clock.now() }
}

/** The notes of the mod that an agent stood still, among all it submitted. */
const notes = (state: Host) => state.prompts.filter(prompt => prompt.text.includes('Agent stood still'))

/** Turns the mode on, has the agent run its one turn and end it to wait, and ends the command ten minutes later. */
async function fallAsleep($: any, state: Host): Promise<void> {
  await orch($, '')
  await startRun($, state.id)
  await state.clock.advance(MINUTE)
  await endRun($, state.id)
  await state.clock.advance(9 * MINUTE)
  finish(state)
}

/** What must hold when nothing is wrong with the agent: nothing is sent, to it or to the orchestrator, however long it takes. */
async function expectQuiet(state: Host): Promise<void> {
  await state.clock.advance(30 * MINUTE)

  expect(state.sent).toEqual([])
  expect(notes(state)).toEqual([])
  expect(state.appended().filter(row => row.includes('Agent stood still'))).toEqual([])
}

describe('an agent that slept through the end of its command', () => {
  test('it is sent that the command ended, and the orchestrator gets one note, two to three minutes after the end', async ($, on) => {
    const state = host(on)
    await fallAsleep($, state)

    await state.clock.advance(2 * MINUTE - 5_000)

    expect(state.sent).toEqual([])
    expect(notes(state)).toEqual([])

    await state.clock.advance(45_000)

    expect(state.sent).toEqual([
      {
        to: state.id,
        text: `orch mod (automatic, not your orchestrator): your background command ended (exited with code 0) and nothing woke you: \`cargo test\`. Its output is in ${state.path}. Read it and go on with your task.`,
      },
    ])
    expect(notes(state)).toEqual([
      {
        text: `orch mod: Agent stood still. Agent ${state.id} ("fix the login") did not wake when its background command ended (exited with code 0): \`cargo test\`. The mod has sent it that the command ended, so send it nothing.`,
        asUser: false,
      },
    ])
  })

  test('once for that command, also when the agent stays asleep; a later command it sleeps through counts again', async ($, on) => {
    const state = host(on)
    await fallAsleep($, state)
    await state.clock.advance(60 * MINUTE)

    expect(state.sent.length).toBe(1)
    expect(notes(state).length).toBe(1)

    // It woke for the message, started another command and slept through that one too.
    await startRun($, state.id)
    state.files[state.other] = { text: RUNNING, mtimeMs: state.clock.now() }
    state.messages[state.id] = [...state.conversation, said('', call('t2', 'Bash', { command: 'pnpm test' }, launched('b2', state.other))), said('I wait again.')]
    await state.clock.advance(MINUTE)
    await endRun($, state.id)
    await state.clock.advance(MINUTE)
    finish(state, state.other, '[exited with code 1]')
    await state.clock.advance(60 * MINUTE)

    expect(state.sent.length).toBe(2)
    expect(notes(state).length).toBe(2)
    expect(notes(state)[1]?.text).toContain('(exited with code 1): `pnpm test`')
  })

  test('the orchestrator is told to send it itself when the mod cannot reach the agent', async ($, on) => {
    const state = host(on)
    state.delivery = { isDelivered: false, reason: 'the agent is gone' }
    await fallAsleep($, state)
    await state.clock.advance(3 * MINUTE)

    expect(notes(state).map(note => note.text)).toEqual([
      `orch mod: Agent stood still. Agent ${state.id} ("fix the login") did not wake when its background command ended (exited with code 0): \`cargo test\`. The mod could not reach it (the agent is gone): \`SendMessage\` it that the command ended.`,
    ])
  })

  test('a note the engine drops stays in the conversation for the next turn', async ($, on) => {
    const state = host(on)
    state.isPromptDropped = true
    await fallAsleep($, state)
    await state.clock.advance(3 * MINUTE)

    expect(state.appended().filter(row => row.includes('Agent stood still')).length).toBe(1)
  })

  test('an agent whose run was on when the command ended gets two minutes from where that run ended', async ($, on) => {
    const state = host(on)
    await orch($, '')
    await startRun($, state.id)
    await state.clock.advance(MINUTE)
    finish(state)
    // The host lists it as running for as long as that turn takes.
    state.agents = [{ ...state.agent, status: 'running' }]
    await state.clock.advance(10 * MINUTE)

    expect(state.sent).toEqual([])

    await endRun($, state.id)
    state.agents = [state.agent]
    await state.clock.advance(2 * MINUTE - 5_000)

    expect(state.sent).toEqual([])

    await state.clock.advance(45_000)

    expect(state.sent.length).toBe(1)
  })

  test('also when a command of it printed the line of another launch, as one that reads this mod does', async ($, on) => {
    const state = host(on)
    state.messages[state.id] = [...state.conversation, said('', call('t2', 'Bash', { command: 'cat hooks/status.test.ts' }, `const text = '${launched('b9', '/tmp/s/tasks/b9.output')}'`))]
    await fallAsleep($, state)
    await state.clock.advance(3 * MINUTE)

    expect(state.sent.length).toBe(1)
    expect(notes(state)[0]?.text).toContain('`cargo test`')
  })

  test('after a reload, which knows no runs, the two minutes since the end are enough', async ($, on) => {
    const state = host(on)
    finish(state)
    await state.clock.advance(5 * MINUTE)
    await orch($, '')
    await state.clock.advance(MINUTE)

    expect(state.sent.length).toBe(1)
    expect(notes(state).length).toBe(1)
  })
})

describe('nothing is sent about an agent that', () => {
  test('waits on a command that still runs', async ($, on) => {
    const state = host(on)
    await orch($, '')
    await expectQuiet(state)
  })

  test('waits on one of two commands', async ($, on) => {
    const state = host(on)
    state.files[state.other] = { text: RUNNING, mtimeMs: START }
    state.messages[state.id] = [...state.conversation, said('', call('t2', 'Bash', { command: 'pnpm test' }, launched('b2', state.other)))]
    await fallAsleep($, state)
    await expectQuiet(state)
  })

  test('waits on a subagent of its own', async ($, on) => {
    const state = host(on)
    state.agents = [state.agent, { id: 'c1', type: 'Explore', description: 'look around', status: 'running', parentId: state.id }]
    await fallAsleep($, state)
    await expectQuiet(state)
  })

  test('started a Monitor', async ($, on) => {
    const state = host(on)
    state.messages[state.id] = [...state.conversation, said('', call('t2', 'Monitor', { command: 'tail -f log' }, 'Monitor started (task b9).'))]
    await fallAsleep($, state)
    await expectQuiet(state)
  })

  test('has a call without an answer: a permission prompt, or a long command in the foreground', async ($, on) => {
    const state = host(on)
    state.messages[state.id] = [...state.conversation, said('', call('t2', 'Bash', { command: 'sudo make install' }))]
    await fallAsleep($, state)
    await expectQuiet(state)
  })

  test('is in a turn', async ($, on) => {
    const state = host(on)
    state.agents = [{ ...state.agent, status: 'running' }]
    await fallAsleep($, state)
    await expectQuiet(state)
  })

  test('woke for the end, and now waits on something else', async ($, on) => {
    const state = host(on)
    await fallAsleep($, state)
    await state.clock.advance(5_000)
    await startRun($, state.id)
    await state.clock.advance(MINUTE)
    await endRun($, state.id)
    await expectQuiet(state)
  })

  test('handed back its report', async ($, on) => {
    const state = host(on)
    state.messages[state.id] = [...state.conversation, said('', call('t2', 'SubagentHandback', { message: 'done' }, 'Report delivered.'))]
    await fallAsleep($, state)
    await expectQuiet(state)
  })

  test('was stopped', async ($, on) => {
    const state = host(on)
    state.agents = [{ ...state.agent, status: 'killed' }]
    await fallAsleep($, state)
    await expectQuiet(state)
  })

  test('has a conversation that cannot be read', async ($, on) => {
    const state = host(on)
    state.messages = {}
    await fallAsleep($, state)
    await expectQuiet(state)
  })

  test('sleeps while the orchestrator mode is off', async ($, on) => {
    const state = host(on)
    await fallAsleep($, state)
    await orch($, 'off')
    await expectQuiet(state)
  })

  for (const command of ['stop', 'stop now']) {
    test(`sleeps during /orch ${command}; /orch continue picks it up`, async ($, on) => {
      const state = host(on)
      await fallAsleep($, state)
      await orch($, command)
      await expectQuiet(state)

      await orch($, 'continue')
      await state.clock.advance(MINUTE)

      expect(state.sent.length).toBe(1)
      expect(notes(state).length).toBe(1)
    })
  }
})
