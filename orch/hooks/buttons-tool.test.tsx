import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { ButtonSet, ButtonState, SavedButton, TestButton } from '../types'
import { NEW_BUTTON_STATE } from './buttons'
import { afterTry, buttonSetOf, isClosedBy, notedRunOf, listOf, testVariablesOf, tryCommandOf, usesOf } from './buttons-tool'

const ROOT = '/repo'
const DIR = `${ROOT}/.ai/orchestrator/buttons`
const FOLDER = '/home/u/.cache/orch-opener/shop_12'
const COMMIT = 'a'.repeat(40)
/** The first line of a script's file: what `$ORCH_TEST_NAME` and `$ORCH_TEST_FOLDER` are during the test. */
const VARIABLES = `export ORCH_TEST_NAME=orch_test_shop_12 ORCH_TEST_FOLDER=${FOLDER}\n`
const SHOWN = `folder: ${FOLDER}\nrepo: ${ROOT}\napp: process\nstart: \`./serve\`\nready: log "ready"\ndata: folder\nbuttons may use: \`./tools/poke\`, \`./mailbox\`\n`

/** How a press left a button. */
const PRESSED: ButtonState = { isRunning: false, onSince: null, lastRun: { at: 3, isOk: true, output: 'ok' }, okCount: 1 }

/** The path of `orch-test-run`, as the mod last called it. */
let testRun = ''

/** What Bash's record holds for a command that ended well. */
const DONE = { stdout: 'ok', stderr: '', interrupted: false }

type Host = {
  /** The files by path; `links` are those that are a link. */
  files: Record<string, string>
  links: string[]
  isWriteFailing: boolean
  /** What `$.store` holds, by key. */
  stored: Record<string, unknown>
  /** What `orch-test-run show` answers, and the folders it was asked for. */
  show: { exitCode: number; stdout: string; stderr: string }
  shownFolders: string[]
  /** The commit of the test checkout; null when git cannot read it. */
  head: string | null
  /** Why Claude Code refuses a call, from its tool and input; null when it lets it run. */
  refuse: (tool: string, input: Record<string, unknown>) => string | null
  /** The Bash commands that ran, and what a command does: its record, or the text of its error. */
  ran: string[]
  bash: (command: string) => Record<string, unknown> | string
  started: number
  /** Makes the engine refuse to start an agent. */
  isSpawnDenied: boolean
  /** The buttons as the plugin last wrote them to `$.state`. */
  set: ButtonSet | undefined
  clock: ReturnType<typeof mock.clock>
}

/** The engine beneath the plugin: a repo at /repo with a `Test run` list, a store, files in memory, a permission check and a shell. */
function host(on: On): Host {
  const state: Host = {
    files: {},
    links: [],
    isWriteFailing: false,
    stored: {},
    show: { exitCode: 0, stdout: SHOWN, stderr: '' },
    shownFolders: [],
    head: COMMIT,
    refuse: () => null,
    ran: [],
    bash: () => DONE,
    started: 0,
    isSpawnDenied: false,
    set: undefined,
    clock: mock.clock(on, { now: 1_000 }),
  }

  on('state.set', async (_$, e, next) => {
    const answer = await next(e)

    if (e.plugin === 'orch' && e.key === 'buttons') {
      state.set = (e.value as Record<string, ButtonSet>)[ROOT]
    }

    return answer
  })
  on('store.get', (_$, e) => ({ value: state.stored[e.key] }))
  on('store.set', (_$, e) => {
    state.stored[e.key] = e.value

    return { value: undefined }
  })
  on('store.delete', (_$, e) => {
    delete state.stored[e.key]

    return { value: undefined }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.panes', () => ({ value: [] }))
  on('ui.status', () => ({ value: undefined }))
  on('command.list', () => ({ value: [] }))
  on('session.cwd', () => ({ value: ROOT }))
  on('env.get', () => ({ value: '/home/u' }) as never)
  on('agent.list', () => ({ value: [] }))
  on('fs.list', () => ({ value: [] }))
  on('fs.read', (_$, e) => {
    const text = state.files[String(e.path)]

    if (text === undefined) {
      throw new Error(`fs.read failed: ENOENT`)
    }

    return { value: text }
  })
  on('fs.stat', (_$, e) => {
    const path = String(e.path)

    if (!state.links.includes(path) && !Object.keys(state.files).some(file => file === path || file.startsWith(`${path}/`))) {
      throw new Error('fs.stat failed: ENOENT')
    }

    return { value: { kind: path in state.files ? 'file' : 'directory', size: 1, mtimeMs: 1, isLink: state.links.includes(path), version: 1 } } as never
  })
  on('fs.remove', (_$, e) => {
    const path = String(e.path)

    if (!(path in state.files)) {
      throw new Error('fs.remove failed: ENOENT')
    }

    delete state.files[path]

    return { value: undefined } as never
  })
  on('fs.write', (_$, e) => {
    const path = String(e.path)

    if (state.isWriteFailing) {
      throw new Error('fs.write failed: EACCES')
    }

    // As `$.fs.write` with `ifVersion: 0`: only a file that is not there is written.
    if ((e as { ifVersion?: number }).ifVersion === 0 && path in state.files) {
      return { value: { isSet: false, version: 1 } } as never
    }

    state.files[path] = String((e as { text?: string }).text)

    return { value: { isSet: true, version: 1 } } as never
  })
  on('process.run', (_$, e) => {
    const argv = e.argv as string[]
    const done = (stdout: string, exitCode = 0, stderr = '') => ({ value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false } })

    if (argv[0]?.endsWith('/bin/orch-test-run') && argv[1] === 'show') {
      testRun = argv[0]
      state.shownFolders.push(argv[2] ?? '')

      return done(state.show.stdout, state.show.exitCode, state.show.stderr)
    }

    if (argv.join(' ') === 'git rev-parse HEAD') {
      return state.head === null ? done('', 128) : done(`${state.head}\n`)
    }

    return argv[0] === 'git' && argv[1] === 'rev-parse' ? done('/repo/.git\n') : done('')
  })
  // A refusal by a rule and one by auto mode reach a hook the same way: the call answers an error, and `tool.run` never fires.
  on('tool.check', (_$, e) => {
    const reason = state.refuse(e.tool, e.input as Record<string, unknown>)

    return reason === null ? { decision: 'allow' } : { decision: 'deny', reason }
  })
  on('tool.run', { tool: 'Bash' }, (_$, e) => {
    const command = String((e as { command?: string }).command)
    const answer = state.bash(command)

    state.ran.push(command)

    return (typeof answer === 'string' ? { isError: true, result: `Error: ${answer}`, text: answer } : { result: answer, text: 'ok' }) as never
  })
  on('agent.spawn', () => {
    if (state.isSpawnDenied) {
      return { deny: 'too many agents' } as never
    }

    state.started += 1

    return { model: 'm', agentId: `s${state.started}` } as never
  })

  return state
}

const spawn = async ($: any, subagentType = 'orch:opener', overrides: Record<string, unknown> = {}): Promise<string> =>
  (await $.agent.spawn({ tool_use_id: 'toolu_1', prompt: 'open it', description: 'open', subagentType, provider: { plugin: 'orch', tier: 'user' }, parentModel: 'm', background: true, fork: false, ...overrides } as never)).agentId

const POKE = { folder: FOLDER, id: 'poke', label: 'Poke it', about: 'Pokes the app once.', case: 'Case 1', on: './tools/poke once' }
const MAIL = { folder: FOLDER, id: 'mail', label: 'Mail server', about: 'Starts the mail server.', case: 'Case 2', on: './mailbox start', off: './mailbox stop', effect: 'outside' }
const SLOW = { folder: FOLDER, id: 'slow', label: 'Slow line', about: 'Slows the line down.', case: 'Case 3', on: './tools/poke slow 8', off: './tools/poke slow off', effect: 'app' }

type Answer = { deny?: string; text?: string; result?: unknown; isError?: boolean; context?: readonly string[] }

const save = ($: any, agentId: string | undefined, input: Record<string, unknown>): Promise<Answer> => $.tool.call({ tool: 'mcp__orch__test_button', ...input, ...(agentId === undefined ? {} : { agentId }) } as never)
const bash = ($: any, agentId: string | undefined, command: string, input: Record<string, unknown> = {}): Promise<Answer> => $.tool.call({ tool: 'Bash', command, ...input, ...(agentId === undefined ? {} : { agentId }) } as never)

const refusalOf = (answer: Answer): string => (answer.isError === true || answer.deny !== undefined ? (answer.deny ?? answer.text ?? '') : '')
const contextOf = (answer: Answer): string => (answer.context ?? []).join('\n')
const tryOf = (file: string): string => tryCommandOf(testRun, `${DIR}/${file}`)

/** The ids of the buttons the panel may show. */
const shown = (state: Host): string[] => (state.set?.buttons ?? []).filter(button => button.triedAt !== null).map(button => button.id)

test('an action the opener saved and ran once is a button, with the text it tried', async ($, on) => {
  const state = host(on)
  const opener = await spawn($)
  const answer = await save($, opener, POKE)

  expect(refusalOf(answer)).toBe('')
  expect(String(answer.result)).toContain(tryOf('poke.sh'))
  expect(state.files).toEqual({ [`${DIR}/poke.sh`]: `${VARIABLES}${POKE.on}` })
  expect(state.shownFolders).toEqual([FOLDER])
  expect(shown(state)).toEqual([])

  const tried = await bash($, opener, tryOf('poke.sh'), { description: 'Try the button', timeout: 60_000 })

  expect(contextOf(tried)).toContain('"Poke it" is a button now')
  expect(state.set).toEqual({
    opener,
    closed: [],
    states: {},
    buttons: [{ id: 'poke', label: 'Poke it', about: 'Pokes the app once.', case: 'Case 1', on: POKE.on, off: null, effect: null, does: null, folder: FOLDER, commit: COMMIT, isOnTried: true, triedAt: 1_000 }],
  })
})

test('a switch is a button once its on and then its off ran; an outside one saves its off as the cleanup file', async ($, on) => {
  const state = host(on)
  const opener = await spawn($)
  const answer = String((await save($, opener, MAIL)).result)

  expect(answer).toContain(tryOf('mail.sh'))
  expect(answer.indexOf(tryOf('mail.cleanup.sh'))).toBeGreaterThan(answer.indexOf(tryOf('mail.sh')))
  await save($, opener, SLOW)
  expect(state.files).toEqual({
    [`${DIR}/mail.sh`]: `${VARIABLES}${MAIL.on}`,
    [`${DIR}/mail.cleanup.sh`]: `${VARIABLES}${MAIL.off}`,
    [`${DIR}/slow.sh`]: `${VARIABLES}${SLOW.on}`,
    [`${DIR}/slow.off.sh`]: `${VARIABLES}${SLOW.off}`,
  })

  expect(contextOf(await bash($, opener, tryOf('mail.cleanup.sh')))).toContain('try its "on" first')
  expect(shown(state)).toEqual([])
  expect(contextOf(await bash($, opener, tryOf('mail.sh')))).toContain(tryOf('mail.cleanup.sh'))
  expect(shown(state), 'only "on" tried').toEqual([])
  await bash($, opener, tryOf('mail.cleanup.sh'))
  expect(shown(state)).toEqual(['mail'])

  // Switched on again it is on, while the panel would show it off: the off has to follow.
  await bash($, opener, tryOf('mail.sh'))
  expect(shown(state)).toEqual([])
})

describe('who may call it', () => {
  test('the main session, another agent and an opener that a newer one replaced are refused', async ($, on) => {
    const state = host(on)

    expect(refusalOf(await save($, undefined, POKE)), 'no opener yet').toContain('Only the orch:opener')

    const older = await spawn($)
    const worker = await spawn($, 'orch:worker')
    const fork = await spawn($, 'fork', { fork: true, parentAgentId: older })

    for (const agentId of [undefined, worker, fork, 'unseen']) {
      expect(refusalOf(await save($, agentId, POKE)), String(agentId)).toContain('Only the orch:opener')
    }

    await save($, older, POKE)
    const newer = await spawn($)

    expect(refusalOf(await save($, older, POKE))).toContain('Only the orch:opener')
    expect(refusalOf(await save($, newer, POKE))).toBe('')
    expect(Object.keys(state.files)).toEqual([`${DIR}/poke.sh`])
  })

  test('only the opener\'s own run counts as the try', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)
    const worker = await spawn($, 'orch:worker')

    await save($, opener, POKE)
    await bash($, undefined, tryOf('poke.sh'))
    await bash($, worker, tryOf('poke.sh'))

    expect(shown(state)).toEqual([])
  })
})

describe('what does not count as a try', () => {
  test('no run, and any other command than the exact one', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    await save($, opener, POKE)
    expect(shown(state)).toEqual([])

    for (const command of [POKE.on, `bash -e ${DIR}/poke.sh`, `bash -euo pipefail ${DIR}/poke.sh`, `${tryOf('poke.sh')} || true`, `${tryOf('poke.sh')}; true`, tryOf('other.sh')]) {
      expect(contextOf(await bash($, opener, command)), command).toBe('')
    }

    expect(shown(state)).toEqual([])
  })

  test('a run in the background, asked for or not, one that was cut and one that failed', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    await save($, opener, POKE)

    for (const [answer, input, why] of [
      [{ ...DONE, backgroundTaskId: 'b1' }, { run_in_background: true }, 'in the background'],
      [{ ...DONE, backgroundTaskId: 'b2', timedOutAfterMs: 120_000 }, {}, 'in the background'],
      [{ ...DONE, interrupted: true }, {}, 'it failed'],
      ['Exit code 3\nno such order', {}, 'it failed'],
    ] as const) {
      state.bash = () => answer
      expect(contextOf(await bash($, opener, tryOf('poke.sh'), input))).toContain(why)
      expect(shown(state)).toEqual([])
    }

    // A failure closes nothing: it may be tried again.
    state.bash = () => DONE
    await bash($, opener, tryOf('poke.sh'))
    expect(shown(state)).toEqual(['poke'])
  })

  test('a file that changed since it was saved, also while the permission question was open', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    await save($, opener, POKE)
    state.files[`${DIR}/poke.sh`] = './tools/poke twice'
    expect(contextOf(await bash($, opener, tryOf('poke.sh')))).toContain('changed since it was saved')

    state.files[`${DIR}/poke.sh`] = `${VARIABLES}${POKE.on}`
    state.refuse = tool => {
      if (tool === 'Bash') {
        state.files[`${DIR}/poke.sh`] = './tools/poke twice'
      }

      return null
    }
    await bash($, opener, tryOf('poke.sh'))
    delete state.files[`${DIR}/poke.sh`]
    await bash($, opener, tryOf('poke.sh'))

    expect(shown(state)).toEqual([])
  })

  test('a button saved again has to be tried again', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    await save($, opener, MAIL)
    await bash($, opener, tryOf('mail.sh'))
    await bash($, opener, tryOf('mail.cleanup.sh'))
    await save($, opener, POKE)
    await save($, opener, { ...MAIL, off: undefined, effect: undefined, on: './mailbox send' })

    expect(shown(state)).toEqual([])
    expect(state.set?.buttons.map(button => button.id)).toEqual(['mail', 'poke'])
    expect(Object.keys(state.files).sort(), 'the off of the switch it was is gone').toEqual([`${DIR}/mail.sh`, `${DIR}/poke.sh`])
  })
})

describe('refused stays refused', () => {
  const RULE = 'Permission to use Bash with command x has been denied.'
  const AUTO = 'Permission for this action was denied by the Claude Code auto mode classifier. Reason: risky.'

  for (const [by, reason] of [['a permission rule', RULE], ['auto mode', AUTO]] as const) {
    test(`a save that ${by} refuses closes the button and its case`, async ($, on) => {
      const state = host(on)
      const opener = await spawn($)

      state.refuse = tool => (tool === 'mcp__orch__test_button' ? reason : null)
      const refused = await save($, opener, MAIL)

      expect(refusalOf(refused)).toContain(reason)
      expect(contextOf(refused)).toContain('no button: Case 2: refused')
      expect(state.files).toEqual({})

      state.refuse = () => null

      for (const again of [MAIL, { ...MAIL, on: './mailbox start --quiet' }, { ...MAIL, id: 'mail2', label: 'Mail two' }, { ...POKE, case: 'case 2, mail:' }, { ...POKE, id: 'mail' }, { ...POKE, label: 'Mail server' }]) {
        expect(refusalOf(await save($, opener, again)), JSON.stringify(again)).toContain('was refused')
      }

      expect(refusalOf(await save($, opener, { ...POKE, case: 'Case 23' })), 'another case').toBe('')
      expect(Object.keys(state.files)).toEqual([`${DIR}/poke.sh`])
    })

    test(`a try that ${by} refuses closes the button and its case, with every button of that case`, async ($, on) => {
      const state = host(on)
      const opener = await spawn($)

      await save($, opener, { ...POKE, case: 'Case 2' })
      await bash($, opener, tryOf('poke.sh'))
      await save($, opener, SLOW)
      await bash($, opener, tryOf('slow.sh'))
      await bash($, opener, tryOf('slow.off.sh'))
      await save($, opener, MAIL)
      await bash($, opener, tryOf('mail.sh'))
      expect(shown(state)).toEqual(['poke', 'slow'])

      state.refuse = tool => (tool === 'Bash' ? reason : null)
      const refused = await bash($, opener, tryOf('mail.cleanup.sh'))

      expect(refusalOf(refused)).toContain(reason)
      expect(contextOf(refused)).toContain('no button: Case 2: refused')
      expect(shown(state)).toEqual(['slow'])
      expect(Object.keys(state.files), 'nobody runs the refused script as a cleanup').not.toContain(`${DIR}/mail.cleanup.sh`)

      state.refuse = () => null
      expect(refusalOf(await save($, opener, { ...MAIL, off: './mailbox stop now' }))).toContain('was refused')
      expect(contextOf(await bash($, opener, tryOf('mail.sh')))).toBe('')
      expect(shown(state)).toEqual(['slow'])
    })
  }

  test('a permission rule on a command inside a script closes the button too, as it would not see that command in the try', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    state.refuse = (tool, input) => (tool === 'Bash' && String(input.command).startsWith('./mailbox stop') ? RULE : null)
    const refused = await save($, opener, MAIL)

    expect(refusalOf(refused)).toContain(`off: ${RULE}`)
    expect(refusalOf(refused)).toContain('no button: Case 2: refused')
    expect(state.files).toEqual({})
    expect(refusalOf(await save($, opener, { ...MAIL, id: 'm', label: 'M', off: './mailbox  stop' }))).toContain('was refused')
    expect(refusalOf(await save($, opener, POKE))).toBe('')
  })

  test('a button that was already tried closes too when a later run of it is refused', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    await save($, opener, POKE)
    await bash($, opener, tryOf('poke.sh'))
    state.refuse = () => RULE
    await bash($, opener, tryOf('poke.sh'))

    expect(state.set).toEqual({ opener, buttons: [], closed: [{ id: 'poke', label: 'Poke it', case: 'Case 1', does: null }], states: {} })
    expect(state.stored[`buttons:${ROOT}`]).toEqual(state.set)
  })

  test('another command of the opener that is refused, and a refused call of another agent, close nothing', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    await save($, opener, POKE)
    state.refuse = () => RULE
    await bash($, opener, 'ls')
    await bash($, undefined, tryOf('poke.sh'))
    await save($, undefined, MAIL)

    expect(state.set?.closed).toEqual([])
  })

  test('a refused save with an id that is a path deletes nothing', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    state.files['/repo/keep.sh'] = 'keep'
    state.refuse = () => RULE
    await save($, opener, { ...POKE, id: '../../../keep' })

    expect(Object.keys(state.files)).toEqual(['/repo/keep.sh'])
  })

  test('a new opener starts with nothing closed', async ($, on) => {
    const state = host(on)

    state.refuse = () => RULE
    await save($, await spawn($), POKE)
    state.refuse = () => null

    expect(refusalOf(await save($, await spawn($), POKE))).toBe('')
  })
})

describe('the tool\'s own check', () => {
  test('a script with an unknown or a forbidden command is not saved, and may be corrected', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    expect(refusalOf(await save($, opener, { ...POKE, on: 'docker ps' }))).toContain('on: not in the how-to: docker ps')
    expect(refusalOf(await save($, opener, { ...MAIL, off: 'sudo ./mailbox stop' }))).toContain('off: never in a button (act as administrator)')
    expect(refusalOf(await save($, opener, { ...POKE, on: 'touch /etc/x' }))).toContain('not a full path inside the test folder: /etc/x')
    expect(state.files).toEqual({})
    expect(refusalOf(await save($, opener, { ...POKE, on: `touch ${FOLDER}/x` }))).toBe('')
  })

  test('without a list the how-to script can read, or with a folder it does not know, nothing is saved', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    state.show = { exitCode: 1, stdout: '', stderr: 'not a test folder written out in full: /home/u\n' }
    expect(refusalOf(await save($, opener, { ...POKE, folder: '/home/u' }))).toContain('not a test folder written out in full: /home/u')

    // A usage text, as for `--help`, is no answer about the folder.
    state.show = { exitCode: 0, stdout: 'usage\nbuttons may use: `./tools/poke`\n', stderr: '' }
    expect(refusalOf(await save($, opener, { ...POKE, folder: '--help' }))).toContain('--help is not a test folder of /repo')
    expect(state.files).toEqual({})
  })

  test('a test folder of another repo is refused, also when that repo has a list of its own', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    for (const other of ['/other', `${ROOT}/sub`, '']) {
      state.show = { exitCode: 0, stdout: SHOWN.replace(`repo: ${ROOT}\n`, other === '' ? '' : `repo: ${other}\n`), stderr: '' }
      expect(refusalOf(await save($, opener, POKE)), other).toContain(`is not a test folder of ${ROOT}`)
    }

    expect(state.files).toEqual({})
  })

  test('a list the user did not approve gives no button', async ($, on) => {
    const state = host(on)

    state.show = { exitCode: 1, stdout: '', stderr: 'the user has not approved the `Test run` list of /repo\n' }
    expect(refusalOf(await save($, await spawn($), POKE))).toBe('Not saved: the user has not approved the `Test run` list of /repo')
    expect(state.files).toEqual({})
  })

  test('without a commit to hold it to, nothing is saved', async ($, on) => {
    const state = host(on)

    state.head = null
    expect(refusalOf(await save($, await spawn($), POKE))).toContain('commit')
    expect(state.files).toEqual({})
  })

  test('the parts of a button that are missing or wrong are named together', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    for (const [input, why] of [
      [{ ...POKE, id: '../x' }, 'id:'],
      [{ ...POKE, id: undefined }, 'id:'],
      [{ ...POKE, label: 'x'.repeat(25) }, 'label:'],
      [{ ...POKE, label: 'two\nlines' }, 'label:'],
      [{ ...POKE, about: '' }, 'about:'],
      [{ ...POKE, case: 'Case 1\nCase 2' }, 'case:'],
      [{ ...POKE, case: 2 }, 'case:'],
      [{ ...POKE, on: ['./tools/poke'] }, 'on:'],
      [{ ...POKE, off: './tools/poke off' }, 'effect:'],
      [{ ...POKE, effect: 'app' }, 'effect:'],
      [{ ...MAIL, effect: 'somewhere' }, 'effect:'],
      [{ ...POKE, does: 'reboot' }, 'does:'],
    ] as const) {
      expect(refusalOf(await save($, opener, input)), JSON.stringify(input)).toContain(why)
    }

    const both = refusalOf(await save($, opener, { ...POKE, id: 'A', label: '' }))

    expect(both).toContain('id:')
    expect(both).toContain('label:')
    expect(state.files).toEqual({})
    expect(refusalOf(await save($, opener, { ...POKE, label: 'é'.repeat(24), case: '', off: '', effect: null, does: 'refill' }))).toBe('')
    expect(state.set?.buttons[0]).toMatchObject({ case: '', off: null, effect: null, does: 'refill' })
  })

  test('a fourth button for one case is refused, a new version of one of the three is not, and the test as a whole has no limit', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)
    const button = (id: string, caseName: string) => ({ ...POKE, id, label: `Button ${id}`, case: caseName })

    for (let i = 1; i <= 4; i++) {
      for (const [n, caseName] of [`Case ${i}`, `Case ${i}, poke:`, `case ${i}`].entries()) {
        expect(refusalOf(await save($, opener, button(`b${i}-${n}`, caseName))), `${i}-${n}`).toBe('')
      }
    }

    expect(refusalOf(await save($, opener, button('b2-3', 'Case 2')))).toContain('a case has at most 3 buttons')
    expect(refusalOf(await save($, opener, { ...button('b2-3', 'Case 2'), does: 'restart' })), 'a restart for a case counts').toContain('at most 3')
    expect(refusalOf(await save($, opener, button('b2-1', 'Case 2')))).toBe('')
    expect(state.set?.buttons).toHaveLength(12)
  })

  test('"Restart app" and "Fill data again" do not count; the other buttons without a case count together', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)
    const button = (id: string, does?: string) => ({ ...POKE, id, label: `Button ${id}`, case: '', does })

    for (const [id, does] of [['a'], ['restart', 'restart'], ['b'], ['c'], ['refill', 'refill']] as const) {
      expect(refusalOf(await save($, opener, button(id, does))), id).toBe('')
    }

    expect(refusalOf(await save($, opener, button('d')))).toContain('at most 3')
    expect(refusalOf(await save($, opener, { ...POKE, id: 'e', label: 'E' }))).toBe('')
    expect(state.set?.buttons).toHaveLength(6)
  })

  test('it writes through no link, and says when it cannot write', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    state.links = [DIR]
    expect(refusalOf(await save($, opener, POKE))).toContain('is a link')
    expect(state.files).toEqual({})

    state.links = []
    state.files[`${DIR}/poke.sh`] = 'an older one'
    expect(refusalOf(await save($, opener, POKE))).toBe('')
    expect(state.files[`${DIR}/poke.sh`]).toBe(`${VARIABLES}${POKE.on}`)

    state.isWriteFailing = true
    expect(refusalOf(await save($, opener, MAIL))).toContain('Not saved: ')
    expect(state.set?.buttons.map(button => button.id)).toEqual(['poke'])
  })
})

describe('how long the buttons live', () => {
  test('a new opener clears the old set but leaves its cleanup files to run; a message to the opener or another agent clears nothing', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    await save($, opener, MAIL)
    await bash($, opener, tryOf('mail.sh'))
    await bash($, opener, tryOf('mail.cleanup.sh'))
    await spawn($, 'orch:worker')
    await spawn($, 'orch:opener', { resume: { agentId: opener } })
    expect(shown(state)).toEqual(['mail'])
    expect((state.stored[`buttons:${ROOT}`] as ButtonSet).buttons).toHaveLength(1)

    const newer = await spawn($)

    expect(state.set).toEqual({ opener: newer, buttons: [], closed: [], states: {} })
    expect(state.stored[`buttons:${ROOT}`]).toEqual({ opener: newer, buttons: [], closed: [], states: {} })
    expect(Object.keys(state.files)).toContain(`${DIR}/mail.cleanup.sh`)
  })

  test('a button saved or tried anew starts over; the others keep what their presses did', async ($, on) => {
    const state = host(on)

    state.stored[`buttons:${ROOT}`] = { opener: 's1', closed: [], buttons: [savedOf({ triedAt: 5 }), savedOf({ id: 'other', label: 'Other', case: 'Case 2', triedAt: 5 })], states: { poke: PRESSED, other: PRESSED } }
    await $.command.run({ command: 'orch', args: '' } as never)
    state.files[`${DIR}/poke.sh`] = `${VARIABLES}./tools/poke`
    await bash($, 's1', tryOf('poke.sh'))
    expect(state.set?.states, 'tried').toEqual({ other: PRESSED })
    await save($, 's1', { ...POKE, id: 'other', label: 'Other', case: 'Case 2' })
    expect(state.set?.states, 'saved').toEqual({})
  })

  test('an opener that was not started clears nothing', async ($, on) => {
    const state = host(on)
    const opener = await spawn($)

    await save($, opener, POKE)
    state.isSpawnDenied = true
    await spawn($)

    expect(state.set?.opener).toBe(opener)
  })

  test('a new session finds the buttons in the store; what the session already has wins', async ($, on) => {
    const state = host(on)
    const kept: ButtonSet = { opener: 'old', closed: [], states: { poke: PRESSED }, buttons: [{ ...afterTry(savedOf(), 'on', 5) }] }

    state.stored[`buttons:${ROOT}`] = kept
    await $.command.run({ command: 'orch', args: '' } as never)
    expect(state.set).toEqual(kept)

    const opener = await spawn($)

    state.stored[`buttons:${ROOT}`] = kept
    await $.command.run({ command: 'orch', args: '' } as never)
    expect(state.set?.opener).toBe(opener)
  })
})

function savedOf(overrides: Partial<SavedButton> = {}): SavedButton {
  return { id: 'poke', label: 'Poke it', about: 'Pokes.', case: 'Case 1', on: './tools/poke', off: null, effect: null, does: null, folder: FOLDER, commit: COMMIT, isOnTried: false, triedAt: null, ...overrides }
}

describe('the pure parts', () => {
  test('the commands a button may use are read from what orch-test-run shows', () => {
    expect(usesOf(SHOWN)).toEqual(['./tools/poke', './mailbox'])
    expect(usesOf('folder: /x\nbuttons may use: `` ./say `hi` ``, `./db has`\n')).toEqual(['./say `hi`', './db has'])
    expect(usesOf('folder: /x\nstart: `echo buttons may use: x`\n')).toEqual([])
  })

  test('the list of the how-to is what stands behind the folder and the repo', () => {
    expect(listOf(SHOWN)).toBe('app: process\nstart: `./serve`\nready: log "ready"\ndata: folder\nbuttons may use: `./tools/poke`, `./mailbox`')
  })

  test('a script gets the name of the test data and the test folder', () => {
    expect(testVariablesOf(FOLDER)).toEqual({ ORCH_TEST_NAME: 'orch_test_shop_12', ORCH_TEST_FOLDER: FOLDER })
  })

  test('the command of a try holds for a path with a space or a quote in it', () => {
    expect(tryCommandOf('/mods/orch/bin/orch-test-run', "/home/u/my 'repo'/a.sh")).toBe("/mods/orch/bin/orch-test-run try '/home/u/my '\\''repo'\\''/a.sh'")
  })

  test('a refused button closes its id, its label and its case; without a case also what it does', () => {
    const button = (overrides: Partial<TestButton>): TestButton => savedOf({ id: 'x', label: 'X', case: '', ...overrides })
    const restart = button({ id: 'restart', label: 'Restart app', does: 'restart' })

    expect(isClosedBy(restart, button({ id: 'again', label: 'Start again', does: 'restart' }))).toBe(true)
    expect(isClosedBy(restart, button({ does: 'restart', case: 'Case 4' }))).toBe(false)
    expect(isClosedBy(restart, button({ does: 'refill' }))).toBe(false)
    expect(isClosedBy(restart, button({}))).toBe(false)
    expect(isClosedBy(button({ id: 'a', label: 'A' }), button({}))).toBe(false)
    expect(isClosedBy(button({ id: 'a', label: 'A', case: 'Case 2, mail: x' }), button({ case: 'Case 2' }))).toBe(true)
    expect(isClosedBy(button({ id: 'a', label: 'A', case: 'Case 2' }), button({ case: 'Case 23' }))).toBe(false)
  })

  test('the run of the app and the state of the data are read from the record of orch-test-run', () => {
    const record = { repo: ROOT, app: { pid: 12, start: '99' }, filled: 5 }
    const noted = notedRunOf(JSON.stringify(record))

    expect(noted).toEqual({ app: '{"pid":12,"start":"99"}', data: '5' })
    expect(notedRunOf(JSON.stringify({ ...record, blocked: 'x' }))).toEqual(noted)
    expect(notedRunOf(JSON.stringify({ ...record, app: { pid: 12, start: '100' } }))).toEqual({ app: '{"pid":12,"start":"100"}', data: '5' })
    expect(notedRunOf(JSON.stringify({ ...record, app: null, filled: undefined })), 'an app that is never started, a record without `filled`').toEqual({ app: 'null', data: 'null' })
    expect(notedRunOf(JSON.stringify({ ...record, hidden: null }))).toEqual(noted)
    expect(notedRunOf(JSON.stringify({ ...record, hidden: {} }))).toEqual({ ...noted, isHidden: true })

    for (const text of ['', '# rules', '[]', 'null', '{}', '{"app": {"pid"']) {
      expect(notedRunOf(text), text).toBeNull()
    }
  })

  test('what the store holds is taken only when it is a set of buttons', () => {
    const set: ButtonSet = { opener: 'a', buttons: [savedOf()], closed: [{ id: 'm', label: 'M', case: '', does: null }], states: { poke: PRESSED } }

    expect(buttonSetOf(set)).toEqual(set)

    for (const value of [undefined, null, 'x', [], {}, { opener: 'a' }, { opener: 1, buttons: [], closed: [] }]) {
      expect(buttonSetOf(value), JSON.stringify(value)).toBe(null)
    }

    expect(buttonSetOf({ ...set, states: undefined })?.states).toEqual({})
    expect(buttonSetOf({ ...set, states: { a: null, b: { ...PRESSED, lastRun: { at: 1 } }, c: {}, poke: PRESSED, d: NEW_BUTTON_STATE, e: { ...PRESSED, during: 1 }, f: { ...PRESSED, during: 'x' } } })?.states).toEqual({ poke: PRESSED, d: NEW_BUTTON_STATE, f: { ...PRESSED, during: 'x' } })
    expect(buttonSetOf({ ...set, buttons: [null, { id: 'x' }, { ...savedOf(), off: 1 }, savedOf()] })?.buttons).toEqual([savedOf()])
  })
})
