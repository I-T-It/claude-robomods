import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { ButtonSet, ButtonState, SavedButton } from '../types'
import { buttonsToShow, KEPT_LINES, keptOutputOf, labelWidthOf, withInterrupted } from './buttons-panel'
import { SAFE_TO_QUIT } from './stop'
import { linesOf } from './test-lines'

const ROOT = '/repo'
const FOLDER = '/home/u/.cache/orch-opener/shop_12'
const VARIABLES = { ORCH_TEST_NAME: 'orch_test_shop_12', ORCH_TEST_FOLDER: FOLDER }
const COMMIT = 'e'.repeat(40)
const HEAD_12 = '12'.repeat(20)
const HEAD_13 = '13'.repeat(20)
const SHOWN = `folder: ${FOLDER}\nrepo: ${ROOT}\napp: process\nstart: \`./serve\`\nready: log "ready"\ndata: folder\nbuttons may use: \`./tools/poke\`\n`

const PANE = { component: 'Pane', requestId: 'orch', props: { title: 'Orchestrator', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as const
const SEE_PANE = { ...PANE, requestId: 'orch-button', props: { ...PANE.props, title: 'Test button' } } as const

const pr = (number: number, headRefOid: string) => ({ number, title: `Change ${number}`, url: `https://example.test/pull/${number}`, isDraft: true, headRefName: `feat/${number}`, baseRefName: 'main', headRefOid, reviewDecision: '' })

/** A test group of two PRs, whose combination is on the test checkout. */
const groupStateMd = (cases: string[]) => ['## Testing now', '### Group: Checkout page', `PRs: #12@${HEAD_12.slice(0, 12)}, #13@${HEAD_13.slice(0, 12)}`, '- #12: the basket', ...cases.map(text => `  - ${text}`)].join('\n')
const GROUP = groupStateMd(['Case 1, a late payment: pay', 'Case 2, no mail server: order'])
const SINGLE = '## Testing now\n- #12: the basket keeps its items'

const button = (id: string, overrides: Partial<SavedButton> = {}): SavedButton => ({
  id,
  label: `Do ${id}`,
  about: `Does ${id}.`,
  case: '',
  on: `./tools/poke ${id}`,
  off: null,
  effect: null,
  does: null,
  folder: FOLDER,
  commit: COMMIT,
  isOnTried: true,
  triedAt: 1,
  ...overrides,
})
const switchOf = (id: string, effect: 'app' | 'data' | 'outside', overrides: Partial<SavedButton> = {}): SavedButton => button(id, { on: `./tools/poke ${id} on`, off: `./tools/poke ${id} off`, effect, ...overrides })
const setOf = (buttons: SavedButton[], states: Record<string, ButtonState> = {}): ButtonSet => ({ opener: 'opener1', buttons, closed: [], states })

const RESTART = button('restart', { label: 'Restart app', does: 'restart' })
const REFILL = button('refill', { label: 'Fill data again', does: 'refill' })
const SLOW = switchOf('slow', 'app', { label: 'Slow line', case: 'Case 1' })
const EXPIRED = switchOf('expired', 'data', { label: 'Expired account', case: 'Case 1' })
const MAIL = switchOf('mail', 'outside', { label: 'Mail server', case: 'Case 2' })
const ON: ButtonState = { isRunning: false, onSince: 5, lastRun: { at: 5, isOk: true, output: '' }, okCount: 1 }

/** A script the panel started: what it was started with, and how the test ends it. */
type Script = { argv: readonly string[]; cwd: string | undefined; env: Readonly<Record<string, string>> | undefined; text: string; print: (text: string) => void; end: (code: number) => void; isStopped: boolean }

type Host = {
  scripts: Script[]
  /** How a script ends by itself: its exit code and output; null when the test ends it. */
  answer: (text: string) => { code: number; output?: string } | null
  /** The commit of the test checkout, as git and the refresh of the panel read it. */
  head: string
  /** What orch-test-run noted in the test folder: the run of the app, when the test data was last put back, and the hidden display. */
  record: { app: { pid: number; start: string } | null; filled: number | null; hidden?: object | null } | null
  /** What `orch-test-run show` answers. */
  show: { exitCode: number; stdout: string; stderr: string }
  agents: { id: string; status: string }[]
  /** The conversation of the opener, as `$.session.messages` answers it. */
  messages: unknown[]
  stored: Record<string, unknown>
  opened: string[]
  closed: string[]
  /** What the status line of the mod holds now. */
  status: string | undefined
  /** Whether a pane that is opened gets a place on the screen. */
  isPlaced: boolean
  toasts: string[]
  /** Set, another load of the mod claimed the session. */
  isReplaced: boolean
  clock: ReturnType<typeof mock.clock>
}

/** The engine beneath the plugin: a repo whose test checkout holds the group or PR of `stateMd`, and a shell whose scripts the test ends. */
function host(on: On, set: ButtonSet | null, stateMd = GROUP): Host {
  const state: Host = {
    scripts: [],
    answer: () => ({ code: 0 }),
    head: COMMIT,
    record: null,
    show: { exitCode: 0, stdout: SHOWN, stderr: '' },
    agents: [],
    messages: [],
    stored: set === null ? {} : { [`buttons:${ROOT}`]: set },
    opened: [],
    closed: [],
    status: undefined,
    isPlaced: true,
    toasts: [],
    isReplaced: false,
    clock: mock.clock(on, { now: new Date(2026, 11, 20, 14, 0).getTime() }),
  }

  on('state.get', async (_$, e, next) => {
    const asked = e as { plugin?: string; key?: string }

    return state.isReplaced && asked.plugin === 'orch' && asked.key === 'loadId' ? ({ value: { value: 'newer-load', version: 1_000 } } as never) : next(e)
  })
  on('store.get', (_$, e) => ({ value: state.stored[e.key] }))
  on('store.set', (_$, e) => {
    state.stored[e.key] = JSON.parse(JSON.stringify(e.value))

    return { value: undefined }
  })
  on('store.delete', () => ({ value: undefined }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: ROOT }))
  on('command.register', () => ({ value: { command: 'orch' } }) as never)
  on('tool.register', () => ({ value: {} }) as never)
  on('command.list', () => ({ value: [] }))
  on('env.get', () => ({ value: '/home/u' }) as never)
  on('ui.open', (_$, e) => {
    state.opened.push(String((e as { id?: string }).id))

    return { value: { isPlaced: state.isPlaced } } as never
  })
  on('ui.close', (_$, e) => {
    state.closed.push(String((e as { id?: string }).id))

    return { value: undefined }
  })
  on('ui.panes', () => ({ value: [] }))
  on('ui.focus', () => ({ value: {} }) as never)
  on('ui.status', (_$, e) => {
    state.status = e.text

    return { value: undefined }
  })
  on('ui.toast', (_$, e) => {
    state.toasts.push(e.text)

    return { value: undefined }
  })
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  on('agent.list', () => ({ value: state.agents.map(agent => ({ type: 'orch:opener', description: 'open', ...agent })) }) as never)
  on('agent.spawn', () => ({ model: 'm', agentId: 'opener2' }) as never)
  on('session.messages', () => ({ value: state.messages }) as never)
  on('fs.list', () => ({ value: [] }))
  // The files of the buttons were changed after their try: a press must not read them.
  on('fs.read', (_$, e) => ({
    value: e.path === `${FOLDER}/.orch-test-run.json` ? JSON.stringify(state.record) : String(e.path).endsWith('state.md') ? stateMd : String(e.path).includes('/buttons/') ? 'echo changed' : '# rules',
  }))
  on('process.run', (_$, e) => {
    const argv = e.argv as string[]
    const command = argv.join(' ')
    const done = (stdout: string, exitCode = 0, stderr = '') => ({ value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false } })

    if (argv[0]?.endsWith('/bin/orch-test-run')) {
      return command.endsWith(` show ${FOLDER}`) ? done(state.show.stdout, state.show.exitCode, state.show.stderr) : done('', 2)
    }

    if (command === 'git rev-parse HEAD') {
      return done(`${state.head}\n`)
    }

    if (argv[0] === 'gh') {
      return done(JSON.stringify([pr(12, HEAD_12), pr(13, HEAD_13)]))
    }

    const parents = [state.head, 'f'.repeat(40), HEAD_13]

    return done(
      command.includes('rev-parse')
        ? `${ROOT}/.git\n`
        : command.includes('rev-list --parents')
          ? `${parents.join(' ')}\n`
          : command.includes('rev-list')
            ? `${[...parents, HEAD_12].join('\n')}\n`
            : command.includes('worktree')
              ? `worktree ${ROOT}\nHEAD ${stateMd === SINGLE ? HEAD_12 : state.head}\ndetached\n`
              : command.includes('for-each-ref')
                ? `main ${'b'.repeat(40)}\norigin/main ${'b'.repeat(40)}\n`
                : '',
    )
  })
  on('process.spawn', async function* (_$, e, next) {
    const printed: string[] = []
    let code: number | null = null
    let wake: () => void = () => undefined
    const script: Script = {
      argv: e.argv,
      cwd: e.cwd,
      env: e.env,
      text: String(e.argv.at(-1)),
      isStopped: false,
      print: text => {
        printed.push(text)
        wake()
      },
      end: given => {
        code = given
        wake()
      },
    }

    next.signal.addEventListener('abort', () => {
      script.isStopped = code === null
      wake()
    })
    state.scripts.push(script)

    const answer = state.answer(script.text)

    if (answer !== null) {
      printed.push(...(answer.output === undefined ? [] : [answer.output]))
      code = answer.code
    }

    for (;;) {
      while (printed.length > 0) {
        yield { stream: 'stdout' as const, text: printed.shift() ?? '' }
      }

      if (code !== null || script.isStopped) {
        return { value: { code, signal: null } } as never
      }

      await new Promise<void>(resolve => (wake = resolve))
    }
  })

  return state
}

const orch = ($: any, args = ''): Promise<unknown> => $.command.run({ command: 'orch', args } as never)

/** The mounted panel of a session that finds `set` in the store. */
async function panel($: any, surface: 'terminal' | 'desktop' = 'terminal'): Promise<any> {
  await orch($)

  return $.ui.mount({ plugin: 'orch', surface, ...PANE })
}

type Node = { type: string; props: Record<string, unknown>; children: unknown[] }

const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && 'type' in value

/** The elements of a drawn tree, outermost first. */
const nodesOf = (tree: unknown): Node[] => (isNode(tree) ? [tree, ...(tree.children ?? []).flatMap(nodesOf)] : Array.isArray(tree) ? tree.flatMap(nodesOf) : [])
const keyOf = (node: Node): string => String((node as { key?: unknown }).key ?? node.props?.key ?? '')
const textOf = (node: unknown): string => (isNode(node) ? (node.children ?? []).map(textOf).join('') : typeof node === 'string' ? node : Array.isArray(node) ? node.map(textOf).join('') : '')

/** The rows of the panel that hold a test button: its id, the label as drawn, the width it takes and the status beside it. */
async function rowsOf(ui: any): Promise<{ id: string; label: string; width: unknown; status: string }[]> {
  const rows = nodesOf(await ui.drawn()).filter(node => node.type === 'Box' && node.props?.flexDirection === 'row' && nodesOf(node.children).some(inner => keyOf(inner).startsWith('press-')))

  return rows.map(row => {
    const inner = nodesOf(row.children)
    const press = inner.find(node => keyOf(node).startsWith('press-'))
    const id = press === undefined ? '' : keyOf(press).slice('press-'.length)

    expect(inner.some(node => keyOf(node) === `see-${id}`), `see-${id}`).toBe(true)

    return { id, label: String(press?.props.label), width: (row.children[0] as Node).props.width, status: textOf(inner.filter(node => node.type === 'Text').at(-1)) }
  })
}

const statusOf = async (ui: any, id: string): Promise<string | undefined> => (await rowsOf(ui)).find(row => row.id === id)?.status
const labelOf = async (ui: any, id: string): Promise<string | undefined> => (await rowsOf(ui)).find(row => row.id === id)?.label.trimEnd()
describe('what the panel shows', () => {
  for (const surface of ['terminal', 'desktop'] as const) {
    test(`${surface}: a button sits under its case, the ones of the whole test on top, each with see and its status`, async ($, on) => {
      host(on, setOf([RESTART, SLOW, REFILL, MAIL]))
      const ui = await panel($, surface)
      const drawn = nodesOf(await ui.drawn()).filter(node => (node.type === 'Text' && /^Case /.test(textOf(node))) || keyOf(node).startsWith('press-') || keyOf(node).startsWith('open-'))

      expect(drawn.map(node => (node.type === 'Text' ? textOf(node).slice(0, 15) : keyOf(node)))).toEqual(['open-13', 'press-restart', 'press-refill', 'Case 1, a late ', 'press-slow', 'Case 2, no mail', 'press-mail'])
      expect(await rowsOf(ui)).toEqual([
        { id: 'restart', label: 'Restart app     ', width: 20, status: 'not run yet' },
        { id: 'refill', label: 'Fill data again ', width: 20, status: 'not run yet' },
        { id: 'slow', label: 'Slow line: off  ', width: 20, status: 'not run yet' },
        { id: 'mail', label: 'Mail server: off', width: 20, status: 'not run yet' },
      ])
      await ui.unmount()
    })
  }

  test('a button whose case the text does not have goes to the top', async ($, on) => {
    host(on, setOf([button('odd', { case: 'Case 9' }), SLOW]))
    const ui = await panel($)
    const keys = nodesOf(await ui.drawn()).map(node => (node.type === 'Text' && textOf(node).startsWith('Case 1') ? 'Case 1' : keyOf(node)))

    expect(keys.indexOf('press-odd')).toBeLessThan(keys.indexOf('Case 1'))
    await ui.unmount()
  })

  test('a single PR shows no cases, so all its buttons sit together', async ($, on) => {
    host(on, setOf([RESTART, SLOW, MAIL].map(item => ({ ...item, commit: HEAD_12 }))), SINGLE)
    const ui = await panel($)

    expect((await rowsOf(ui)).map(row => row.id)).toEqual(['restart', 'slow', 'mail'])
    await ui.unmount()
  })

  test('the buttons appear together once the opener is done, and only those it tried', async ($, on) => {
    const state = host(on, setOf([RESTART, SLOW, button('untried', { triedAt: null })]))

    state.agents = [{ id: 'opener1', status: 'running' }]
    const ui = await panel($)

    expect(await rowsOf(ui)).toEqual([])

    state.agents = [{ id: 'other', status: 'running' }]
    await state.clock.advance(5_000)
    expect((await rowsOf(ui)).map(row => row.id)).toEqual(['restart', 'slow'])
    await ui.unmount()
  })

  test('the buttons appear once the opener handed back its report, whatever it left in the background', async ($, on) => {
    const state = host(on, setOf([RESTART, SLOW]))
    const started = 'Command running in background with ID: b1. Output is being written to: /tmp/s/tasks/b1.output.'
    const waits = { role: 'assistant', text: '', toolUses: [{ tool_use_id: 't1', tool: 'Bash', input: {}, text: started }] }
    const handsBack = { role: 'assistant', text: '', toolUses: [{ tool_use_id: 't2', tool: 'SubagentHandback', input: {}, text: 'Report delivered.' }] }

    // The host lists it as waiting while the command runs. Before its report it may still try buttons.
    state.agents = [{ id: 'opener1', status: 'waiting' }]
    state.messages = [waits]
    const ui = await panel($)

    expect(await rowsOf(ui)).toEqual([])

    state.messages = [waits, handsBack]
    await state.clock.advance(30_000)
    expect((await rowsOf(ui)).map(row => row.id)).toEqual(['restart', 'slow'])

    // A message to it starts a new round.
    state.messages = [waits, handsBack, { role: 'user', text: 'Prepare round 2', toolUses: [] }]
    await state.clock.advance(30_000)
    expect(await rowsOf(ui)).toEqual([])
    await ui.unmount()
  })

  test('the buttons go when the commit of the test checkout moves', async ($, on) => {
    const state = host(on, setOf([RESTART, SLOW]))
    const ui = await panel($)

    expect(await rowsOf(ui)).toHaveLength(2)
    state.head = 'd'.repeat(40)
    await state.clock.advance(60_000)
    expect((await linesOf(ui)).some(line => line.startsWith('▾ Case 1'))).toBe(true)
    expect(await rowsOf(ui)).toEqual([])
    await ui.unmount()
  })
})

describe('a press', () => {
  test('runs exactly the text that was tried, from the repo, with the names of the test data; a changed file changes nothing', async ($, on) => {
    const text = 'cp /a "$ORCH_TEST_FOLDER/files/b"\n./tools/poke once'
    const state = host(on, setOf([button('poke', { on: text })]))
    const ui = await panel($)

    await ui.press({ key: 'press-poke' })

    expect(state.scripts.map(({ argv, cwd, env }) => ({ argv, cwd, env }))).toEqual([{ argv: ['bash', '-euo', 'pipefail', '-c', text], cwd: ROOT, env: VARIABLES }])
    expect(await statusOf(ui, 'poke')).toBe('ok 14:00')
    await ui.press({ key: 'press-poke' })
    expect(await statusOf(ui, 'poke')).toBe('ok 14:00, 2 times')
    await ui.unmount()
  })

  test('runs nothing once the commit moved, and says so in the line', async ($, on) => {
    const state = host(on, setOf([SLOW]))
    const ui = await panel($)

    state.head = 'd'.repeat(40)
    await ui.press({ key: 'press-slow' })

    expect(state.scripts).toEqual([])
    expect(await statusOf(ui, 'slow')).toBe('the checkout moved, press Open')
    expect(await labelOf(ui, 'slow')).toBe('Slow line: off')
    await ui.unmount()
  })

  test('nothing reaches an app the opener left out of sight, and says so; a restart or refill brings the app back in sight', async ($, on) => {
    const state = host(on, setOf([button('poke'), SLOW, RESTART, REFILL]))
    const ui = await panel($)

    // `{}`: the opener stopped the app, and had not opened it for the user yet.
    for (const hidden of [{ pid: 3, start: '9', variables: { DISPLAY: ':77' } }, {}]) {
      state.record = { app: null, filled: null, hidden }

      for (const id of ['poke', 'slow']) {
        await ui.press({ key: `press-${id}` })
        expect(await statusOf(ui, id), id).toBe('the app was left out of sight, press Open')
      }
    }

    expect(state.scripts).toEqual([])
    await ui.press({ key: 'press-restart' })
    await ui.press({ key: 'press-refill' })
    expect(state.scripts.map(({ text }) => text)).toEqual([RESTART.on, REFILL.on])
    state.record = { app: null, filled: null, hidden: null }
    await ui.press({ key: 'press-poke' })
    expect(state.scripts).toHaveLength(3)
    await ui.unmount()
  })

  test('one script at a time: another press during a run only says what still runs', async ($, on) => {
    const state = host(on, setOf([button('poke'), SLOW]))
    const ui = await panel($)

    state.answer = () => null
    const pressed = ui.press({ key: 'press-poke' })

    await state.clock.settle()
    expect(await statusOf(ui, 'poke')).toBe('running...')
    await ui.press({ key: 'press-slow' })
    expect(await statusOf(ui, 'slow')).toBe('still running: Do poke')
    await ui.press({ key: 'press-poke' })
    expect(await statusOf(ui, 'poke')).toBe('still running: Do poke')
    expect(state.scripts).toHaveLength(1)

    state.scripts[0]?.end(0)
    await pressed
    expect(await statusOf(ui, 'poke')).toBe('ok 14:00')
    expect(await statusOf(ui, 'slow')).toBe('not run yet')
    await ui.unmount()
  })

  test('while a script runs, safe_to_quit is refused and the status line does not say it is safe to quit; after it, both work', async ($, on) => {
    const state = host(on, setOf([button('poke')]))
    const safeToQuit = (): Promise<any> => $.tool.call({ tool: 'mcp__orch__safe_to_quit', tool_use_id: 'quit-1' } as never)
    const endTurn = (): Promise<any> => $.classic.Stop({ stop_hook_active: false, background_tasks: [] } as never)

    on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: state.clock.now(), isLink: false } }) as never)
    on('classic.Stop', () => ({}))
    const ui = await panel($)

    await orch($, 'stop')
    state.answer = () => null
    const pressed = ui.press({ key: 'press-poke' })

    await state.clock.settle()
    expect((await safeToQuit()).deny).toContain('the test button "Do poke"')
    state.scripts[0]?.end(0)
    await pressed
    await state.clock.settle()

    expect((await safeToQuit()).deny).toBeUndefined()
    const pressedInTurn = ui.press({ key: 'press-poke' })

    await state.clock.settle()
    await endTurn()
    expect(state.status).not.toBe(SAFE_TO_QUIT)
    state.scripts[1]?.end(0)
    await pressedInTurn
    await state.clock.settle()
    expect(state.status).toBe(SAFE_TO_QUIT)

    const pressedLater = ui.press({ key: 'press-poke' })

    await state.clock.settle()
    expect(state.status).not.toBe(SAFE_TO_QUIT)
    state.scripts[2]?.end(1)
    await pressedLater
    await state.clock.settle()
    expect(state.status).toBe(SAFE_TO_QUIT)
    await ui.unmount()
  })

  test('two presses at the same moment run one script', async ($, on) => {
    const state = host(on, setOf([button('poke'), SLOW]))
    const ui = await panel($)

    await Promise.all([ui.press({ key: 'press-poke' }), ui.press({ key: 'press-slow' })])

    expect(state.scripts).toHaveLength(1)
    await ui.unmount()
  })

  test('a switch runs its on, then its off; a failed on stays off and a failed off stays on', async ($, on) => {
    const state = host(on, setOf([SLOW]))
    const ui = await panel($)
    const press = async (code: number, output?: string) => {
      state.answer = () => ({ code, output })
      await ui.press({ key: 'press-slow' })

      return [state.scripts.at(-1)?.text, await labelOf(ui, 'slow'), await statusOf(ui, 'slow')]
    }

    expect(await press(1, 'no line\n')).toEqual([SLOW.on, 'Slow line: off', 'failed: no line'])
    expect(await press(0)).toEqual([SLOW.on, 'Slow line: ON', 'on since 14:00'])
    expect(await press(3, 'no answer\n')).toEqual([SLOW.off, 'Slow line: ON', 'failed: no answer'])
    expect(await press(0)).toEqual([SLOW.off, 'Slow line: off', 'ok 14:00'])
    await ui.unmount()
  })

  test('a script that hangs is ended after 5 minutes, and what it printed is kept', async ($, on) => {
    const state = host(on, setOf([button('poke')]))
    const ui = await panel($)

    state.answer = () => null
    const pressed = ui.press({ key: 'press-poke' })

    await state.clock.settle()
    state.scripts[0]?.print('waiting for the line\n')
    await state.clock.advance(5 * 60_000 - 1_000)
    expect(await statusOf(ui, 'poke')).toBe('running...')
    expect(state.scripts[0]?.isStopped).toBe(false)
    await state.clock.advance(1_000)
    await pressed

    expect(state.scripts[0]?.isStopped).toBe(true)
    expect(await statusOf(ui, 'poke')).toBe('failed: took longer than 5 minutes')
    expect((state.stored[`buttons:${ROOT}`] as ButtonSet).states.poke?.lastRun?.output).toBe('waiting for the line\ntook longer than 5 minutes')

    state.answer = () => ({ code: 0 })
    await ui.press({ key: 'press-poke' })
    expect(await statusOf(ui, 'poke')).toBe('ok 14:05')
    await ui.unmount()
  })

  test('a script that cannot start is a failure', async ($, on) => {
    const state = host(on, setOf([button('poke')]))
    const ui = await panel($)

    state.answer = () => {
      throw new Error('no bash')
    }
    await ui.press({ key: 'press-poke' })
    expect(await statusOf(ui, 'poke')).toMatch(/^failed: ./)
    await ui.unmount()
  })
})

describe('restart and refill', () => {
  const buttons = [RESTART, REFILL, SLOW, EXPIRED, MAIL]
  const allOn = { slow: ON, expired: ON, mail: ON }
  const labels = async (ui: any) => Promise.all(['slow', 'expired', 'mail'].map(id => labelOf(ui, id)))

  test('a restart shows the switches in the app off, and leaves the others', async ($, on) => {
    const state = host(on, setOf(buttons, allOn))
    const ui = await panel($)

    await ui.press({ key: 'press-restart' })

    expect(state.scripts.map(script => script.text)).toEqual([RESTART.on])
    expect(await labels(ui)).toEqual(['Slow line: off', 'Expired account: ON', 'Mail server: ON'])
    expect(await statusOf(ui, 'slow')).toBe('not run yet')
    await ui.unmount()
  })

  test('a refill first turns off what lives outside, then runs, and shows every switch off', async ($, on) => {
    const state = host(on, setOf(buttons, allOn))
    const ui = await panel($)

    state.answer = () => null
    const pressed = ui.press({ key: 'press-refill' })

    await state.clock.settle()
    expect(state.scripts.map(script => script.text)).toEqual([MAIL.off])
    expect(await statusOf(ui, 'refill')).toBe('running...')
    expect(await statusOf(ui, 'mail')).toBe('running...')
    state.scripts[0]?.end(0)
    await state.clock.settle()
    expect(state.scripts.map(script => script.text)).toEqual([MAIL.off, REFILL.on])
    expect(await statusOf(ui, 'mail')).toBe('ok 14:00')
    state.scripts[1]?.end(0)
    await pressed

    expect(await labels(ui)).toEqual(['Slow line: off', 'Expired account: off', 'Mail server: off'])
    expect(await statusOf(ui, 'refill')).toBe('ok 14:00')
    await ui.unmount()
  })

  test('a failed off stops the refill before anything changes', async ($, on) => {
    const state = host(on, setOf(buttons, allOn))
    const ui = await panel($)

    state.answer = () => ({ code: 1, output: 'the server does not answer' })
    await ui.press({ key: 'press-refill' })

    expect(state.scripts.map(script => script.text)).toEqual([MAIL.off])
    expect(await labels(ui)).toEqual(['Slow line: ON', 'Expired account: ON', 'Mail server: ON'])
    expect(await statusOf(ui, 'mail')).toBe('failed: the server does not answer')
    expect(await statusOf(ui, 'refill')).toBe('failed: Mail server did not turn off: the server does not answer')
    await ui.unmount()
  })

  test('a failed restart changes no switch', async ($, on) => {
    const state = host(on, setOf(buttons, allOn))
    const ui = await panel($)

    state.answer = () => ({ code: 1, output: 'not ready' })
    await ui.press({ key: 'press-restart' })

    expect(await labels(ui)).toEqual(['Slow line: ON', 'Expired account: ON', 'Mail server: ON'])
    await ui.unmount()
  })
})

describe('a restart or refill the panel did not start', () => {
  const buttons = [RESTART, SLOW, EXPIRED, MAIL]
  const labels = async (ui: any) => Promise.all(['slow', 'expired', 'mail'].map(id => labelOf(ui, id)))
  const run = (pid: number, filled = 1) => ({ app: { pid, start: '7' }, filled })
  const pressAll = async (ui: any) => {
    for (const id of ['slow', 'expired', 'mail']) {
      await ui.press({ key: `press-${id}` })
    }
  }

  test('shows the switches it ended off within seconds, and only those', async ($, on) => {
    const state = host(on, setOf(buttons))

    state.record = run(1)
    const ui = await panel($)

    await pressAll(ui)
    await state.clock.advance(5_000)
    expect(await labels(ui)).toEqual(['Slow line: ON', 'Expired account: ON', 'Mail server: ON'])

    state.record = run(2)
    await state.clock.advance(5_000)
    expect(await labels(ui)).toEqual(['Slow line: off', 'Expired account: ON', 'Mail server: ON'])
    expect(await statusOf(ui, 'slow')).toBe('not run yet')
    expect((state.stored[`buttons:${ROOT}`] as ButtonSet).states.slow?.onSince).toBeNull()

    await ui.press({ key: 'press-slow' })
    expect(state.scripts.at(-1)?.text).toBe(SLOW.on)
    state.record = run(3, 2)
    await state.clock.advance(5_000)
    expect(await labels(ui)).toEqual(['Slow line: off', 'Expired account: off', 'Mail server: ON'])
    await ui.unmount()
  })

  test('a panel opened again in the same run still shows ON, and off from the first draw when the app was restarted meanwhile', async ($, on) => {
    const state = host(on, setOf(buttons))

    state.record = run(1)
    const ui = await panel($)

    await pressAll(ui)
    await ui.unmount()
    await orch($, 'off')

    const again = await panel($)

    expect(await labels(again)).toEqual(['Slow line: ON', 'Expired account: ON', 'Mail server: ON'])
    await again.unmount()
    await orch($, 'off')
    state.record = run(2)

    const later = await panel($)

    expect(await labels(later)).toEqual(['Slow line: off', 'Expired account: ON', 'Mail server: ON'])
    await later.unmount()
  })

  test('a switch whose own script restarts the app stays on, and ends the others in the app', async ($, on) => {
    const debug = switchOf('debug', 'app', { label: 'Debug mode', case: 'Case 2' })
    const state = host(on, setOf([SLOW, debug]))

    state.record = run(1)
    const ui = await panel($)

    await ui.press({ key: 'press-slow' })
    state.answer = () => {
      state.record = run(2)

      return { code: 0 }
    }
    await ui.press({ key: 'press-debug' })
    await state.clock.advance(5_000)

    expect(await labelOf(ui, 'debug')).toBe('Debug mode: ON')
    expect(await labelOf(ui, 'slow')).toBe('Slow line: off')
    await ui.unmount()
  })

  test('while a script runs the switches stay as they are, and its end puts them right', async ($, on) => {
    const state = host(on, setOf([SLOW, EXPIRED]))

    state.record = run(1)
    const ui = await panel($)

    await ui.press({ key: 'press-slow' })
    state.answer = () => null
    const pressed = ui.press({ key: 'press-slow' })

    await state.clock.settle()
    state.record = run(2)
    await state.clock.advance(5_000)
    expect(await statusOf(ui, 'slow')).toBe('running...')
    state.scripts.at(-1)?.print('no answer')
    state.scripts.at(-1)?.end(1)
    await pressed

    expect(await labelOf(ui, 'slow')).toBe('Slow line: off')
    expect(await statusOf(ui, 'slow')).toBe('failed: no answer')
    await ui.unmount()
  })
})

describe('a new session and a reload', () => {
  test('the switches and the last results come back from the store', async ($, on) => {
    host(on, setOf([SLOW, button('poke')], { slow: ON, poke: { isRunning: false, onSince: null, lastRun: { at: 1, isOk: false, output: 'no line' }, okCount: 2 } }))
    const ui = await panel($)

    expect(await labelOf(ui, 'slow')).toBe('Slow line: ON')
    expect(await statusOf(ui, 'poke')).toBe('failed: no line')
    await ui.unmount()
  })

  test('each press is kept for the next session', async ($, on) => {
    const state = host(on, setOf([SLOW]))
    const ui = await panel($)

    state.answer = () => null
    const pressed = ui.press({ key: 'press-slow' })

    await state.clock.settle()
    expect((state.stored[`buttons:${ROOT}`] as ButtonSet).states.slow?.isRunning).toBe(true)
    state.scripts[0]?.end(0)
    await pressed
    await state.clock.settle()
    expect((state.stored[`buttons:${ROOT}`] as ButtonSet).states.slow).toMatchObject({ isRunning: false, okCount: 1 })
    await ui.unmount()
  })

  test('a run that a reload or the end of the session cut off reads as interrupted, and can be pressed again', async ($, on) => {
    host(on, setOf([SLOW], { slow: { ...ON, isRunning: true } }))
    const ui = await panel($)

    expect(await statusOf(ui, 'slow')).toBe('failed: interrupted')
    expect(await labelOf(ui, 'slow')).toBe('Slow line: ON')
    await ui.press({ key: 'press-slow' })
    expect(await labelOf(ui, 'slow')).toBe('Slow line: off')
    await ui.unmount()
  })

  test('/orch during a run leaves the run alone', async ($, on) => {
    const state = host(on, setOf([button('poke')]))
    const ui = await panel($)

    state.answer = () => null
    const pressed = ui.press({ key: 'press-poke' })

    await state.clock.settle()
    await orch($)
    expect(await statusOf(ui, 'poke')).toBe('running...')
    state.scripts[0]?.end(0)
    await pressed
    expect(await statusOf(ui, 'poke')).toBe('ok 14:00')
    await ui.unmount()
  })

  test('a load that a newer one replaced ends its script and writes no result', async ($, on) => {
    const state = host(on, setOf([button('poke')]))
    const ui = await panel($)

    state.answer = () => null
    const pressed = ui.press({ key: 'press-poke' })

    await state.clock.settle()
    const kept = JSON.stringify(state.stored[`buttons:${ROOT}`])

    state.isReplaced = true
    await state.clock.advance(1_000)
    await pressed

    expect(state.scripts[0]?.isStopped).toBe(true)
    expect(JSON.stringify(state.stored[`buttons:${ROOT}`])).toBe(kept)
    await ui.unmount()
  })
})

test('a new opener clears the states and what a press said, so the same button of the next test starts over', async ($, on) => {
  const state = host(on, setOf([RESTART, SLOW], { slow: ON }))
  const ui = await panel($)

  state.head = 'd'.repeat(40)
  await ui.press({ key: 'press-restart' })
  expect(await statusOf(ui, 'restart')).toBe('the checkout moved, press Open')
  state.head = COMMIT
  await ($ as any).agent.spawn({ tool_use_id: 't1', prompt: 'open', description: 'open', subagentType: 'orch:opener', provider: { plugin: 'orch', tier: 'user' }, parentModel: 'm', background: true, fork: false })
  expect(state.stored[`buttons:${ROOT}`]).toEqual({ opener: 'opener2', buttons: [], closed: [], states: {} })
  expect(await rowsOf(ui)).toEqual([])
  await ui.unmount()
})

describe('nothing jumps', () => {
  /**
   * The drawn panel, a line for each element in the order drawn, without what may differ between two statuses: the text and
   * color of a status, and off or ON on a button (its length may not). The first line of the panel says how long ago it changed.
   */
  const shapeOf = async (ui: any): Promise<string[]> => {
    const walk = (node: unknown, depth: number, isStatus: boolean): string[] => {
      const indent = ' '.repeat(depth)

      if (!isNode(node)) {
        return [`${indent}${isStatus ? `status on ${textOf(node).split('\n').length} line` : textOf(node).replace(/^changed .*/, 'changed')}`]
      }

      const { color: _color, dimColor: _dimColor, label, ...props } = node.props ?? {}
      const isRow = props.flexDirection === 'row' && (node.children ?? []).some(child => nodesOf(child).some(inner => keyOf(inner).startsWith('press-')))
      const shownLabel = keyOf(node).startsWith('press-') ? String(label).length : label

      return [
        `${indent}${node.type} ${JSON.stringify({ ...props, label: shownLabel })}`,
        ...(node.children ?? []).flatMap((child, i, all) => walk(child, depth + 1, isStatus || (isRow && i === all.length - 1))),
      ]
    }

    return walk(await ui.drawn(), 0, false)
  }

  const CASES = Array.from({ length: 20 }, (_, i) => `Case ${i + 1}, step ${i + 1}: look`)
  const many = [
    RESTART,
    REFILL,
    ...CASES.flatMap((_, i) => [
      button(`a${i}`, { case: `Case ${i + 1}`, label: 'A label of 24 characters' }),
      switchOf(`b${i}`, 'app', { case: `Case ${i + 1}`, label: 'S' }),
      switchOf(`c${i}`, 'outside', { case: `Case ${i + 1}`, label: 'Twenty-four characters!!' }),
    ]),
  ]
  const LONG = `first\n${'a very long last line of output '.repeat(200)}\n`

  for (const surface of ['terminal', 'desktop'] as const) {
    test(`${surface}: the same rows and widths in every status, with 3 buttons for each of 20 cases`, async ($, on) => {
      const state = host(on, setOf(many), groupStateMd(CASES))
      const ui = await panel($, surface)
      const before = await shapeOf(ui)
      const rows = await rowsOf(ui)

      expect(rows).toHaveLength(62)
      expect(new Set(rows.map(row => row.label.length))).toEqual(new Set([29]))
      expect(new Set(rows.map(row => row.width))).toEqual(new Set([33]))

      const seen = new Set<string>()
      const same = async (id: string) => {
        seen.add((await statusOf(ui, id)) ?? '')
        expect(await shapeOf(ui), [...seen].at(-1)).toEqual(before)
      }

      for (const id of ['refill', 'a3', 'b7', 'c19']) {
        state.answer = () => null
        const pressed = ui.press({ key: `press-${id}` })

        await state.clock.settle()
        await same(id)
        await ui.press({ key: 'press-a0' })
        await same('a0')
        state.scripts.at(-1)?.print(LONG)
        state.scripts.at(-1)?.end(1)
        await pressed
        await same(id)

        for (let i = 0; i < 2; i++) {
          state.answer = () => ({ code: 0, output: LONG })
          await ui.press({ key: `press-${id}` })
          await same(id)
        }
      }

      state.head = 'd'.repeat(40)
      await ui.press({ key: 'press-a3' })
      await same('a3')
      expect([...seen].map(status => status.replace(/a very.*/, '...'))).toEqual(['running...', 'still running: Fill data again', 'failed: ...', 'ok 14:00', 'ok 14:00, 2 times', 'still running: A label of 24 characters', 'still running: S', 'on since 14:00', 'still running: Twenty-four characters!!', 'the checkout moved, press Open'])
      await ui.unmount()
    })
  }

  test('a status is cut off at the end of its one line', async ($, on) => {
    const state = host(on, setOf([button('poke')]))
    const ui = await panel($)

    state.answer = () => ({ code: 1, output: LONG })
    await ui.press({ key: 'press-poke' })
    const status = nodesOf(await ui.drawn()).find(node => node.type === 'Text' && textOf(node).startsWith('failed: a very long'))

    expect(status?.props).toMatchObject({ wrap: 'truncate-end', maxLines: 1 })
    await ui.unmount()
  })
})

describe('see', () => {
  const see = async ($: any, state: Host, id: string): Promise<any> => {
    const ui = await panel($)

    await ui.press({ key: `see-${id}` })
    expect(state.opened.at(-1)).toBe('orch-button')
    await ui.unmount()

    return $.ui.mount({ plugin: 'orch', surface: 'terminal', ...SEE_PANE })
  }

  test('says what a press does, shows both scripts, the list of the how-to, the try and the last 20 lines of output', async ($, on) => {
    const output = Array.from({ length: 25 }, (_, i) => `line ${i + 1}`).join('\n')
    const mail = { ...MAIL, about: 'Starts the mail server.', triedAt: new Date(2026, 11, 20, 13, 55).getTime() }
    const state = host(on, setOf([mail], { mail: { isRunning: false, onSince: 1, lastRun: { at: 1, isOk: false, output: keptOutputOf(output) }, okCount: 1 } }))
    const ui = await see($, state, 'mail')
    const text = textOf(await ui.drawn())

    for (const part of ['Mail server', 'Case 2, no mail server: order', 'Starts the mail server.', 'A press runs this as you. Claude Code does not check it then.', MAIL.on, String(MAIL.off), 'start: `./serve`', 'buttons may use: `./tools/poke`', '13:55', 'line 6', 'line 25', 'failed: line 25', FOLDER]) {
      expect(text, part).toContain(part)
    }

    expect(text).not.toContain('line 5\n')
    expect(text).not.toContain('the clean set')
    await ui.unmount()
  })

  test('a refill says that what was done in the app since the start is gone', async ($, on) => {
    const ui = await see($, host(on, setOf([REFILL])), 'refill')
    const text = textOf(await ui.drawn())

    expect(text).toContain('What you did in the app since it was filled is gone then.')
    expect(text).toContain('no case')
    expect(text).toContain('not run yet')
    await ui.unmount()
  })

  test('why the list cannot be read stands in its place', async ($, on) => {
    const state = host(on, setOf([RESTART]))

    state.show = { exitCode: 1, stdout: '', stderr: 'orch-test-run: the how-to changed, press Open\n' }
    const ui = await see($, state, 'restart')

    expect(textOf(await ui.drawn())).toContain('the how-to changed, press Open')
    await ui.unmount()
  })

  test('it follows a press, and says so when the button is gone', async ($, on) => {
    const state = host(on, setOf([button('poke'), RESTART]))
    const ui = await panel($)

    await ui.press({ key: 'see-poke' })
    const pane = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...SEE_PANE } as never)

    state.answer = () => ({ code: 0, output: 'poked' })
    await ui.press({ key: 'press-poke' })
    expect(textOf(await pane.drawn())).toContain('poked')

    await ($ as any).agent.spawn({ tool_use_id: 't1', prompt: 'open', description: 'open', subagentType: 'orch:opener', provider: { plugin: 'orch', tier: 'user' }, parentModel: 'm', background: true, fork: false })
    expect(textOf(await pane.drawn())).toContain('This button is gone')
    await pane.unmount()
    await ui.unmount()
  })

  test('a pane that gets no place says so', async ($, on) => {
    const state = host(on, setOf([RESTART]))
    const ui = await panel($)

    state.isPlaced = false
    await ui.press({ key: 'see-restart' })
    expect(state.toasts).toEqual(['orch: the Test button pane could not be shown now'])
    await ui.unmount()
  })

  test('/orch off closes it', async ($, on) => {
    const state = host(on, setOf([RESTART]))

    await (await see($, state, 'restart')).unmount()
    await orch($, 'off')
    expect(state.closed).toContain('orch-button')
  })
})

describe('the pure parts', () => {
  test('a button shows when it was tried, for this commit, and its opener is done', () => {
    const set = setOf([RESTART, button('untried', { triedAt: null }), button('older', { commit: HEAD_12 })])
    const ids = (agents: { id: string; isWaitOver?: boolean; hasHandedBack?: boolean }[], head: string | undefined = COMMIT) => buttonsToShow(set, head, agents).map(item => item.id)

    expect(ids([])).toEqual(['restart'])
    expect(ids([{ id: 'another' }])).toEqual(['restart'])
    expect(ids([{ id: 'opener1' }])).toEqual([])
    expect(ids([{ id: 'opener1', isWaitOver: true }])).toEqual(['restart'])
    expect(ids([{ id: 'opener1', hasHandedBack: true }])).toEqual(['restart'])
    expect(ids([], HEAD_12)).toEqual(['older'])
    expect(buttonsToShow(undefined, COMMIT, [])).toEqual([])
    expect(buttonsToShow(set, undefined, [])).toEqual([])
  })

  test('the width is that of the longest label, in either position of a switch', () => {
    expect(labelWidthOf([RESTART])).toBe(11)
    expect(labelWidthOf([RESTART, switchOf('x', 'app', { label: 'Mail' })])).toBe(11)
    expect(labelWidthOf([RESTART, SLOW])).toBe('Slow line: off'.length)
    expect(labelWidthOf([])).toBe(0)
  })

  test('of the output the last lines are kept, without colors, and a long line is cut', () => {
    const lines = Array.from({ length: KEPT_LINES + 5 }, (_, i) => `  line ${i}`)

    expect(keptOutputOf(`${lines.join('\n')}\n\n`).split('\n')).toEqual(lines.slice(-KEPT_LINES))
    expect(keptOutputOf('\u001b[31mred\u001b[0m\r\nnext')).toBe('red\nnext')
    expect(keptOutputOf('x'.repeat(5_000)).length).toBeLessThan(1_000)
    expect(keptOutputOf('')).toBe('')
  })

  test('only what was running becomes interrupted', () => {
    const set = setOf([SLOW, MAIL], { slow: { ...ON, isRunning: true }, mail: ON })
    const after = withInterrupted(set, 9)

    expect(after.states.mail).toEqual(ON)
    expect(after.states.slow).toEqual({ isRunning: false, onSince: 5, lastRun: { at: 9, isOk: false, output: 'interrupted' }, okCount: 1 })
  })
})
