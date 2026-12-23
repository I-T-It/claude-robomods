import { describe, expect, mock, test } from 'claude-code/testing'
import type { EngineInterface, On } from 'claude-code'

import type { Draft, Folds, LiveTest, News, Reaction, Snapshot } from '../types'
import { collect, collectAgain, collectAllOk, liveTestIn, loadKept, markSeen, pressFold, pruneFolds, readBriefingFiles, takeReactionBack } from './briefing-actions'
import { NO_DRAFT } from './draft'
import { loadBriefing, pickOption, sendBriefing, testAcceptsOf } from './register'

const ROOT = '/repo'
const DIR = `${ROOT}/.ai/orchestrator`
const HEAD_21 = 'a'.repeat(40)
const HEAD_22 = 'b'.repeat(40)
const HEAD_30 = 'c'.repeat(40)

const PRS = [
  { number: 21, title: 'Messages in the basket', url: 'https://example.com/pull/21', isDraft: true, headRefName: 'basket', baseRefName: 'main', headRefOid: HEAD_21, reviewDecision: '' },
  { number: 22, title: 'Loading in the basket', url: 'https://example.com/pull/22', isDraft: true, headRefName: 'loading', baseRefName: 'basket', headRefOid: HEAD_22, reviewDecision: '' },
  { number: 30, title: 'Faster search', url: 'https://example.com/pull/30', isDraft: false, headRefName: 'search', baseRefName: 'main', headRefOid: HEAD_30, reviewDecision: '' },
]

const TEST_FILE = (round = 1, results: Record<string, string> = {}): string =>
  [
    '---',
    'title: Messages in the basket',
    `prs: #21@${HEAD_21.slice(0, 12)}, #22@${HEAD_22.slice(0, 12)}`,
    `round: ${round}`,
    '---',
    ...['c1', 'c2'].flatMap(id => ['', `## ${id} Case ${id} of the basket`, 'pr: 21', ...(results[id] === undefined ? [] : [`result: ${results[id]}`]), '', '1. Add a book.', '', 'See: the message closes.']),
  ].join('\n')
const APPROVAL_FILE = (action = 'merge the stop commands into main'): string => ['---', 'label: The new stop commands', `approve: ${action}`, '---', 'They were reviewed.'].join('\n')
const BLOCKING_FILE = ['---', 'label: Where the total goes', 'blocking: true', '---', 'The total can go in two places.', '', '- a) Above the list (recommended)', '- b) Below the list'].join('\n')

const STATE_MD = ['## To do', '1. Look at #30 on a small screen', '', '## Up next', '- Discount codes', '', '## Only you', '- Renew the certificate'].join('\n')

/** The files the plugin finds, by absolute path. */
type Files = Record<string, string>

const listIn = (files: Files, dir: string) => {
  const names = Object.keys(files).filter(path => path.startsWith(`${dir}/`)).map(path => path.slice(dir.length + 1))

  if (names.length === 0) {
    throw new Error('ENOENT')
  }

  return names.filter(name => !name.includes('/')).map(name => ({ name, kind: 'file', size: 1, mtimeMs: 1, isLink: false }))
}

type Host = {
  clock: ReturnType<typeof mock.clock>
  files: Files
  stored: Record<string, unknown>
  /** The panes on screen. */
  panes: { id: string; isShown: boolean }[]
  prompts: string[]
  statuses: (string | undefined)[]
  /** Every `$.ui.notify`, what it answers, and every `notify-send` with its exit code (null: there is none). */
  notified: { text: string; title: string | undefined }[]
  notifyAnswer: { isSent: true; channel: 'kitty' } | { isSent: false; reason: 'no-channel' | 'no-surface' | 'disabled' | 'refused' }
  desktop: string[][]
  desktopExit: number | null
  /** The commits on the test checkout that are not on main, newest first; its head is the first. */
  commits: string[]
  isGhFailing: boolean
  ran: string[]
  /** What the plugin last wrote to its state, by key. */
  state: Record<string, any>
}

/** The engine beneath the plugin: a repo at /repo with PR #22 (on #21) on the test checkout, and #30 ready for its code review. */
function host(on: On, extra: Partial<Host> = {}): Host {
  const state: Host = {
    clock: mock.clock(on, { now: new Date(2026, 11, 23, 14, 0).getTime() }),
    files: { [`${DIR}/state.md`]: STATE_MD },
    stored: {},
    panes: [{ id: 'orch', isShown: true }],
    prompts: [],
    statuses: [],
    notified: [],
    notifyAnswer: { isSent: true, channel: 'kitty' },
    desktop: [],
    desktopExit: 0,
    commits: [HEAD_22, HEAD_21],
    isGhFailing: false,
    ran: [],
    state: {},
    ...extra,
  }
  const done = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

  on('state.set', async (_$, e, next) => {
    const answer = await next(e)

    if (e.plugin === 'orch') {
      state.state[e.key] = e.value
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
  on('ui.close', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: state.panes }) as never)
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', (_$, e) => {
    state.statuses.push(e.text)

    return { value: undefined }
  })
  on('ui.notify', (_$, e) => {
    state.notified.push({ text: e.text, title: e.title })

    return { value: state.notifyAnswer } as never
  })
  on('command.list', () => ({ value: [] }))
  on('session.cwd', () => ({ value: ROOT }))
  on('env.get', () => ({ value: '/home/u' }) as never)
  on('agent.list', () => ({ value: [{ id: 'a1', type: 'orch:worker', description: 'build the search', status: 'running' }] }) as never)
  on('prompt.submit', (_$, e) => {
    state.prompts.push(e.text)

    return { text: e.text }
  })
  on('turn.complete', (_$, e) => ({ text: e.answer }) as never)
  on('fs.exists', (_$, e) => ({ value: Object.keys(state.files).some(path => path === e.path || path.startsWith(`${e.path}/`)) }))
  on('fs.list', (_$, e) => ({ value: listIn(state.files, String(e.path)) }) as never)
  on('fs.read', (_$, e) => {
    const text = state.files[String(e.path)]

    if (text === undefined) {
      throw new Error('ENOENT')
    }

    return { value: text }
  })
  on('process.run', (_$, e) => {
    const argv = [...e.argv]
    const command = argv.join(' ')

    state.ran.push(command)

    if (argv[0] === 'notify-send') {
      state.desktop.push(argv)

      if (state.desktopExit === null) {
        throw new Error('ENOENT: notify-send')
      }

      return done('', state.desktopExit)
    }

    if (argv[0] === 'gh') {
      return state.isGhFailing ? done('', 1) : done(JSON.stringify(PRS))
    }

    return command.includes('--git-common-dir')
      ? done(`${ROOT}/.git\n`)
      : command.includes('worktree')
        ? done(`worktree ${ROOT}\nHEAD ${state.commits[0]}\ndetached\n`)
        : command.includes('rev-list --ignore-missing')
          ? done(`${state.commits.join('\n')}\n`)
          : done('')
  })

  return state
}

type Answer = { text?: string; context?: readonly string[]; isTextDisplayOnly?: true }

const orch = ($: any, args: string): Promise<Answer> => $.command.run({ command: 'orch', args } as never)
const news = async ($: any, items: unknown, agentId?: string): Promise<{ deny?: string; result?: unknown }> =>
  $.tool.call({ tool: 'mcp__orch__news', tool_use_id: 'news-1', items, ...(agentId === undefined ? {} : { agentId }) } as never)
/** The end of a turn of the main session, or of an agent's loop, and what it sets off. */
const endTurn = async ($: any, state: Host, agentId?: string): Promise<void> => {
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, reason: 'answer', turnId: 'turn-1', ...(agentId === undefined ? {} : { agentId }) })
  await state.clock.settle()
}
/** The mode on, with what the command itself sends out of the way. */
const turnOn = async ($: any, state: Host): Promise<void> => {
  await orch($, '')
  await state.clock.advance(1)
  state.prompts = []
}

describe('the news tool', () => {
  test('keeps what the orchestrator reports, for the session and in the store', async ($, on) => {
    const state = host(on)
    await turnOn($, state)

    expect(await news($, [{ about: '#30', text: 'passed its review' }, { about: 'q4', text: 'answered itself' }])).toMatchObject({ result: 'Noted: 2 items.' })
    expect((state.stored[`news:${ROOT}`] as News).fresh).toEqual([
      { about: '#30', text: 'passed its review', urgent: null, at: state.clock.now() },
      { about: 'q4', text: 'answered itself', urgent: null, at: state.clock.now() },
    ])
    expect(state.state.news[ROOT]).toEqual(state.stored[`news:${ROOT}`])
  })

  test('says when the panel is not on screen, so that the orchestrator tells the user how to open it', async ($, on) => {
    const state = host(on, { panes: [{ id: 'orch', isShown: false }] })
    await turnOn($, state)
    const hidden = await news($, [{ about: '#30', text: 'passed its review' }])

    expect(hidden.result).toContain('Noted: 1 item.')
    expect(hidden.result).toContain('`/orch panel` opens it')
  })

  test('is refused for an agent, for news that is not as it should be, and while the mode is off', async ($, on) => {
    const state = host(on)

    expect((await news($, [{ about: '#30', text: 'passed its review' }])).deny).toContain('Orchestrator mode is off')

    await turnOn($, state)

    expect((await news($, [{ about: '#30', text: 'passed its review' }], 'a1')).deny).toContain('Only the orchestrator')
    expect((await news($, [{ about: '#30', text: 'x'.repeat(201) }])).deny).toContain('item 1, text: at most 200 characters (this has 201)')
    expect(state.stored[`news:${ROOT}`]).toBeUndefined()
  })
})

describe('the commands that print', () => {
  const FILES: Files = {
    [`${DIR}/state.md`]: STATE_MD,
    [`${DIR}/tests/basket.md`]: TEST_FILE(),
    [`${DIR}/questions/q4-total.md`]: BLOCKING_FILE,
    [`${DIR}/questions/q5-stop.md`]: APPROVAL_FILE(),
  }

  for (const isModeOn of [true, false]) {
    test(`each prints the state for the user alone and starts no turn, with the mode ${isModeOn ? 'on' : 'off'}`, async ($, on) => {
      const state = host(on, { files: { ...FILES } })

      if (isModeOn) {
        await turnOn($, state)
      }

      for (const args of ['briefing', 'questions', 'testcases', ' Briefing ']) {
        const answer = await orch($, args)
        await state.clock.advance(1_000)

        expect(answer.isTextDisplayOnly).toBe(true)
        expect(answer.context).toBeUndefined()
      }

      expect(state.prompts).toEqual([])
    })
  }

  test('the briefing has what is new, the live test and what waits for the user, in order', async ($, on) => {
    const state = host(on, { files: { ...FILES } })
    await turnOn($, state)
    await news($, [{ about: '#30', text: 'passed its review' }])
    const text = (await orch($, 'briefing')).text ?? ''
    const order = ['passed its review', 'Messages in the basket: 2 of 2 to do', 'c1 Case c1', 'q4 Where the total goes (blocks work)', 'q5 The new stop commands', 'Faster search: ready for code review', 'on a small screen', '1 agent, 3 open PRs']

    expect(order.map(part => text.indexOf(part)).every((at, index, all) => at > (all[index - 1] ?? -1))).toBe(true)
    expect(text).toContain('[#30](https://example.com/pull/30)')
  })

  test('the files are read fresh, and with the mode off so is everything else', async ($, on) => {
    const state = host(on, { files: { ...FILES }, stored: { [`news:${ROOT}`]: { fresh: [{ about: '#8', text: 'was merged', urgent: null, at: 5 }], earlier: [] } } })

    expect((await orch($, 'briefing')).text).toContain('was merged')
    expect((await orch($, 'briefing')).text).toContain('Faster search: ready for code review')

    delete state.files[`${DIR}/questions/q4-total.md`]

    expect((await orch($, 'questions')).text).not.toContain('Where the total goes')
    expect((await orch($, 'questions')).text).toContain('Yes does: merge the stop commands into main')

    state.files[`${DIR}/tests/basket.md`] = TEST_FILE(2, { c1: 'accepted 2026-12-22' })

    expect((await orch($, 'testcases')).text).toContain('round 2: 1 of 2 to do')
    expect((await orch($, 'testcases')).text).toContain('(on the test checkout)')
  })

  test('cases that are still in state.md are printed from there', async ($, on) => {
    const state = host(on, { files: { [`${DIR}/state.md`]: '## Testing now\n- #22: loading shows\n  - Case 1: add a book  -- accepted\n\n## To do\n- nothing' } })
    await turnOn($, state)

    expect((await orch($, 'testcases')).text).toBe('**Test cases**\n\n- [#22](https://example.com/pull/22): loading shows  \n  - Case 1: add a book  -- accepted')
    expect((await orch($, 'briefing')).text).toContain('**Live testing** `/orch testcases` prints the cases.\n- [#22](https://example.com/pull/22) Loading in the basket\n')
  })

  test('a question that was answered with Send waits for nobody', async ($, on) => {
    const state = host(on, { files: { ...FILES }, stored: { [`draft:${ROOT}`]: { collected: [{ reaction: { kind: 'approval', question: 'q5-stop', action: 'merge the stop commands into main', isYes: true }, sent: 7 }], changed: [] } } })
    await turnOn($, state)

    expect((await orch($, 'questions')).text).not.toContain('The new stop commands')
    expect((await orch($, 'briefing')).text).not.toContain('The new stop commands')
  })

  test('an answer that was still on its way when the last session ended was not given', async ($, on) => {
    host(on, { files: { ...FILES }, stored: { [`draft:${ROOT}`]: { collected: [{ reaction: { kind: 'approval', question: 'q5-stop', action: 'merge the stop commands into main', isYes: true }, sent: 'sending' }], changed: [] } } })

    expect((await orch($, 'questions')).text).toContain('The new stop commands')
  })

  test('each starts with a title, as the engine writes the name of the plugin in front of the first line', async ($, on) => {
    host(on, { files: { ...FILES } })

    expect((await orch($, 'briefing')).text).toStartWith('**repo**\n\n')
    expect((await orch($, 'questions')).text).toStartWith('**Questions**\n\n### q4 ')
    expect((await orch($, 'testcases')).text).toStartWith('**Test cases**\n\n### Messages in the basket')
  })

  test('outside a git repository they say so', async ($, on) => {
    on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    on('session.cwd', () => ({ value: '/tmp' }))

    expect(await orch($, 'briefing')).toEqual({ text: 'Not in a git repository, so there is nothing to print.', isTextDisplayOnly: true })
  })
})

describe('the refresh', () => {
  test('reads the tests and finds the live one, also for a PR under the top one of a stack', async ($, on) => {
    const single = `---\ntitle: Only the lower one\nprs: #21@${HEAD_21.slice(0, 12)}\n---\n## c9 It works\n\n1. Look.`
    const state = host(on, { files: { [`${DIR}/state.md`]: STATE_MD, [`${DIR}/tests/a-lower.md`]: single, [`${DIR}/tests/b-broken.md`]: 'no test', [`${DIR}/tests/done/old.md`]: single } })
    await turnOn($, state)
    const data = state.state.snapshot as Snapshot

    expect(data.tests?.map(item => item.id)).toEqual(['a-lower'])
    expect(data.brokenTests?.map(item => item.id)).toEqual(['b-broken'])
    expect(data.liveTest).toBe('a-lower')
  })

  test('asks git for the commits of the checkout only when there is a test', async ($, on) => {
    const state = host(on)
    await turnOn($, state)

    expect(state.ran.some(command => command.includes('--ignore-missing'))).toBe(false)
    expect((state.state.snapshot as Snapshot).liveTest).toBeNull()
  })

  test('drops what was collected on another round, and keeps everything when GitHub cannot be reached', async ($, on) => {
    const reactions: Reaction[] = [
      { kind: 'case', test: 'basket', round: 1, case: 'c1', problem: null },
      { kind: 'review', pr: 30, sha: HEAD_30.slice(0, 12), isMarked: false },
    ]
    const state = host(on, {
      isGhFailing: true,
      files: { [`${DIR}/state.md`]: STATE_MD, [`${DIR}/tests/basket.md`]: TEST_FILE() },
      stored: { [`draft:${ROOT}`]: { collected: reactions.map(reaction => ({ reaction, sent: null })), changed: [] } },
    })
    await turnOn($, state)

    expect((state.state.draft[ROOT] as Draft).collected).toHaveLength(2)

    state.files[`${DIR}/tests/basket.md`] = TEST_FILE(2)
    await orch($, 'refresh')

    expect(state.stored[`draft:${ROOT}`]).toEqual({ collected: [{ reaction: reactions[1], sent: null }], changed: ['case/basket/c1'] })
  })

  test('what a session was still sending when it ended is collected again in the next one', async ($, on) => {
    const reaction: Reaction = { kind: 'approval', question: 'q5-stop', action: 'merge the stop commands into main', isYes: true }
    const state = host(on, {
      files: { [`${DIR}/state.md`]: STATE_MD, [`${DIR}/questions/q5-stop.md`]: APPROVAL_FILE() },
      stored: { [`draft:${ROOT}`]: { collected: [{ reaction, sent: 'sending' }], changed: [] }, [`folds:${ROOT}`]: { next: false } },
    })
    await turnOn($, state)

    expect((state.state.draft[ROOT] as Draft).collected).toEqual([{ reaction, sent: null }])
    expect(state.state.folds[ROOT]).toEqual({ next: false })
  })
})

describe('the notifications', () => {
  const QUESTION = `${DIR}/questions/q4-total.md`
  const TEST = `${DIR}/tests/basket.md`

  test('everything that came up in a turn is one notification, and none of it comes twice', async ($, on) => {
    const state = host(on)
    await turnOn($, state)
    state.files[QUESTION] = BLOCKING_FILE
    state.files[TEST] = TEST_FILE()
    await news($, [{ about: 'backup', text: 'the backup is gone', urgent: 'damage' }])
    await endTurn($, state)

    expect(state.notified).toEqual([{ title: 'Orchestrator: repo', text: 'Damage: backup the backup is gone. 1 question blocks work, 1 test is ready: Messages in the basket' }])

    await endTurn($, state)
    expect(state.notified).toHaveLength(1)

    state.files[TEST] = TEST_FILE(2)
    await endTurn($, state)
    expect(state.notified.at(-1)?.text).toBe('1 test is ready: Messages in the basket')
    expect(state.notified).toHaveLength(2)
    expect(state.desktop).toEqual([])
  })

  test('what is there when the mode turns on gives none, and neither does the end of an agent or a turn with the mode off', async ($, on) => {
    const state = host(on)
    state.files[QUESTION] = BLOCKING_FILE
    await endTurn($, state)
    await turnOn($, state)
    await endTurn($, state)
    state.files[TEST] = TEST_FILE()
    await endTurn($, state, 'a1')

    expect(state.notified).toEqual([])
  })

  test('what came up while the mode was off gives none when it is turned on again', async ($, on) => {
    const state = host(on)
    await turnOn($, state)
    await orch($, 'off')
    state.files[QUESTION] = BLOCKING_FILE
    await turnOn($, state)
    await endTurn($, state)

    expect(state.notified).toEqual([])
  })

  test('a terminal without a channel gets it through notify-send, with what markup would swallow written out', async ($, on) => {
    const state = host(on, { notifyAnswer: { isSent: false, reason: 'no-channel' } })
    await turnOn($, state)
    await news($, [{ about: 'login', text: 'a <token> & a key were in a log', urgent: 'security' }])
    await endTurn($, state)
    await endTurn($, state)

    expect(state.desktop).toEqual([['notify-send', '--app-name=Claude Code', '--', 'Orchestrator: repo', 'Security: login a &lt;token&gt; &amp; a key were in a log.']])
    expect(state.state.cannotNotify ?? false).toBe(false)
  })

  for (const desktopExit of [1, null]) {
    test(`with ${desktopExit === null ? 'no notify-send' : 'a notify-send that fails'} either, the state says that nothing can be sent, and it is not tried again`, async ($, on) => {
      const state = host(on, { notifyAnswer: { isSent: false, reason: 'no-channel' }, desktopExit })
      await turnOn($, state)
      state.files[QUESTION] = BLOCKING_FILE
      await endTurn($, state)
      await endTurn($, state)

      expect(state.desktop).toHaveLength(1)
      expect(state.state.cannotNotify).toBe(true)
    })
  }

  test('with nothing on screen to notify it is tried again after the next turn', async ($, on) => {
    const state = host(on, { notifyAnswer: { isSent: false, reason: 'no-surface' } })
    await turnOn($, state)
    state.files[QUESTION] = BLOCKING_FILE
    await endTurn($, state)
    state.notifyAnswer = { isSent: true, channel: 'kitty' }
    await endTurn($, state)
    await endTurn($, state)

    expect(state.notified.map(({ text }) => text)).toEqual(['1 question blocks work', '1 question blocks work'])
    expect(state.desktop).toEqual([])
  })

  test('notifications the user turned off stay off', async ($, on) => {
    const state = host(on, { notifyAnswer: { isSent: false, reason: 'disabled' } })
    await turnOn($, state)
    state.files[QUESTION] = BLOCKING_FILE
    await endTurn($, state)
    await endTurn($, state)

    expect(state.notified).toHaveLength(1)
    expect(state.desktop).toEqual([])
    expect(state.state.cannotNotify ?? false).toBe(false)
  })
})

/** What `$.prompt.submit` was given. */
type Sent = { text: string; asUser?: true; consent?: string }

/**
 * An engine the functions of the panel are called with, as a press in it would: the panel does not draw their buttons yet, and
 * the test kit shows no hook the `consent` of a prompt. The state and the store are in memory.
 */
function engine(files: Files, stored: Record<string, unknown> = {}) {
  const values = new Map<string, { value: unknown; version: number }>()
  const sent: Sent[] = []
  const toasts: string[] = []
  const world = {
    files,
    stored,
    sent,
    toasts,
    now: 1_000,
    /** Ends the wait of the oldest prompt that is on its way: with why it did not go in, or with none. */
    answers: [] as ((drop?: string) => void)[],
    get: (key: string): any => values.get(key)?.value,
    $: {
      state: {
        get: async ({ key }: { key: string }) => values.get(key) ?? { value: undefined, version: 0 },
        set: async ({ key }: { key: string }, value: unknown, { ifVersion }: { ifVersion?: number } = {}) => {
          const version = values.get(key)?.version ?? 0

          if (ifVersion !== undefined && ifVersion !== version) {
            return { isSet: false, version }
          }

          values.set(key, { value: JSON.parse(JSON.stringify(value)), version: version + 1 })

          return { isSet: true, version: version + 1 }
        },
      },
      store: {
        get: async (key: string) => stored[key],
        set: async (key: string, value: unknown) => void (stored[key] = JSON.parse(JSON.stringify(value))),
        delete: async (key: string) => void delete stored[key],
      },
      fs: {
        exists: async (path: string) => Object.keys(files).some(file => file === path || file.startsWith(`${path}/`)),
        list: async (path: string) => listIn(files, path),
        read: async (path: string) => files[path] ?? Promise.reject(new Error('ENOENT')),
      },
      clock: { now: async () => world.now },
      session: { cwd: async () => ROOT },
      process: { run: async () => ({ exitCode: 0, stdout: `${ROOT}/.git\n`, stderr: '' }) },
      ui: { toast: (text: string) => void toasts.push(text), status: () => undefined, close: async () => undefined },
      prompt: {
        submit: (input: Sent) => {
          sent.push(input)

          return new Promise(resolve => world.answers.push(drop => resolve(drop === undefined ? { text: input.text } : { drop })))
        },
      },
    } as unknown as EngineInterface,
    /** A new session: only the store is left. */
    restart: () => values.clear(),
    put: (key: string, value: unknown) => void values.set(key, { value, version: (values.get(key)?.version ?? 0) + 1 }),
  }

  return world
}

type World = ReturnType<typeof engine>

const FILES = (): Files => ({ [`${DIR}/tests/basket.md`]: TEST_FILE(), [`${DIR}/questions/q4-total.md`]: BLOCKING_FILE, [`${DIR}/questions/q5-stop.md`]: APPROVAL_FILE() })
const OK = (id: string, round = 1): Reaction => ({ kind: 'case', test: 'basket', round, case: id, problem: null })
const YES: Reaction = { kind: 'approval', question: 'q5-stop', action: 'merge the stop commands into main', isYes: true }
const draftOf = (world: World): Draft => world.get('draft')?.[ROOT] ?? NO_DRAFT
const marksOf = (world: World) => draftOf(world).collected.map(item => item.sent)
/** What a finished prompt sets off runs behind it. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 50; turn++) {
    await Promise.resolve()
  }
}

/** Lets every prompt that is still on its way go in: the module counts them, also for the next test. */
const finish = async (world: World): Promise<void> => {
  world.answers.forEach(answer => answer())
  await settle()
}

/** A panel that shows the files, with the user's PRs. */
async function shown(world: World): Promise<Snapshot> {
  const { questions, tests, broken } = await readBriefingFiles(world.$, ROOT)
  const data = { repoRoot: ROOT, repoName: 'repo', pullRequests: PRS, worktrees: [], testCheckout: null, questionFiles: questions, tests, brokenTests: broken, errors: [] } as unknown as Snapshot
  world.put('snapshot', data)

  return data
}

const acceptsShown = async (world: World, data: Snapshot) => testAcceptsOf(world.$, ROOT, draftOf(world), data.tests ?? [], data.pullRequests)

describe('Send', () => {
  test('one prompt has everything, as what the user did, and its items are on sending until it went in', async () => {
    const world = engine(FILES())
    const data = await shown(world)
    await collectAllOk(world.$, ROOT, data.tests?.[0] as LiveTest)
    await collect(world.$, ROOT, YES)
    await pickOption(world.$, 'q4-total', 'a')
    const accepts = await acceptsShown(world, data)
    expect(accepts.map(accept => accept.pullRequests.map(pr => pr.number))).toEqual([[21, 22]])

    await sendBriefing(world.$, accepts)

    expect(world.sent).toHaveLength(1)
    expect(world.sent[0]?.asUser).toBe(true)
    expect(world.sent[0]?.text).toStartWith('Briefing: my reactions to 5 items.')
    expect(world.sent[0]?.text).toContain(`#21 at ${HEAD_21.slice(0, 12)}, #22 at ${HEAD_22.slice(0, 12)}`)
    expect(world.sent[0]?.text).toContain('Picked: a) Above the list')
    expect(world.sent[0]?.consent).toContain('The user pressed Send in the Orchestrator panel, with: Yes to q5: merge the stop commands into main')
    expect(marksOf(world)).toEqual(['sending', 'sending', 'sending'])
    expect(world.get('questionsSent')[ROOT]).toEqual({ 'q4-total': 'sending' })
    expect(world.get('accepts')).toBeUndefined()

    await sendBriefing(world.$, accepts)
    expect(world.sent).toHaveLength(1)
    expect(await acceptsShown(world, data)).toEqual([])

    world.now = 2_000
    world.answers[0]?.()
    await settle()

    expect(marksOf(world)).toEqual([2_000, 2_000, 2_000])
    expect(world.get('questionsSent')[ROOT]).toEqual({ 'q4-total': 2_000 })
    expect(world.get('accepts')[ROOT]).toEqual([
      { pr: 21, kind: 'tested', sha: HEAD_21.slice(0, 12), at: 2_000 },
      { pr: 22, kind: 'tested', sha: HEAD_22.slice(0, 12), at: 2_000 },
    ])
    expect(world.get('questionPicks')[ROOT]).toEqual({})
    expect(world.toasts).toEqual([])
    expect(await acceptsShown(world, data)).toEqual([])
  })

  test('two presses at once send one prompt', async () => {
    const world = engine(FILES())
    await shown(world)
    await collect(world.$, ROOT, YES)
    await pickOption(world.$, 'q4-total', 'a')
    await Promise.all([sendBriefing(world.$, []), sendBriefing(world.$, [])])

    expect(world.sent).toHaveLength(1)
    await finish(world)
  })

  test('a remark that went out before stays on sent', async () => {
    const world = engine(FILES(), { [`draft:${ROOT}`]: { collected: [{ reaction: { kind: 'remark', about: '#30', line: 'Faster search', text: 'how much faster?' }, sent: 5 }], changed: [] } })
    await shown(world)
    await collect(world.$, ROOT, YES)
    await sendBriefing(world.$, [])

    expect(marksOf(world)).toEqual([5, 'sending'])
    await finish(world)
  })

  test('a code review that went out is accepted at the head the user saw', async () => {
    const world = engine(FILES())
    await shown(world)
    await collect(world.$, ROOT, { kind: 'review', pr: 30, sha: HEAD_30.slice(0, 12), isMarked: true })
    await sendBriefing(world.$, [])
    world.answers[0]?.()
    await settle()

    expect(world.sent[0]?.text).toContain('PR #30: code review accepted')
    expect(world.get('accepts')[ROOT]).toEqual([{ pr: 30, kind: 'review', sha: HEAD_30.slice(0, 12), at: 1_000 }])
  })

  for (const [how, answer] of [['refused', (world: World) => world.answers[0]?.('a Stop stands')], ['that fails', (world: World) => void (world.$.prompt.submit = () => Promise.reject(new Error('gone')))]] as const) {
    test(`a prompt ${how} keeps everything, and says so`, async () => {
      const world = engine(FILES())
      const data = await shown(world)
      await collectAllOk(world.$, ROOT, data.tests?.[0] as LiveTest)
      await pickOption(world.$, 'q4-total', 'b')

      if (how === 'that fails') {
        answer(world)
      }

      const accepts = await acceptsShown(world, data)
      expect(accepts).toHaveLength(1)
      await sendBriefing(world.$, accepts)
      answer(world)
      await settle()

      expect(marksOf(world)).toEqual([null, null])
      expect(world.get('questionsSent')[ROOT]).toEqual({})
      expect(world.get('questionPicks')[ROOT]).toEqual({ 'q4-total': 'b' })
      expect(world.get('accepts')).toBeUndefined()
      expect(await acceptsShown(world, data)).toEqual(accepts)
      expect(world.toasts).toHaveLength(1)
      expect(world.toasts[0]).toContain('everything is kept')
    })
  }

  test('what is collected while a prompt waits goes with the next one, and each keeps its own mark', async () => {
    const world = engine(FILES())
    await shown(world)
    await collect(world.$, ROOT, OK('c1'))
    await sendBriefing(world.$, [])
    await collect(world.$, ROOT, OK('c2'))
    await sendBriefing(world.$, [])

    expect(world.sent[1]?.text).toStartWith('Briefing: my reactions to 1 item.')
    expect(world.sent[1]?.text).toContain('c2')

    world.answers[0]?.()
    await settle()
    expect(marksOf(world)).toEqual([1_000, 'sending'])

    world.answers[1]?.('a Stop stands')
    await settle()
    expect(marksOf(world)).toEqual([1_000, null])
  })

  test('what changed since is left out: a new round, another action, and the accept that came with it', async () => {
    const world = engine(FILES())
    const data = await shown(world)
    await collectAllOk(world.$, ROOT, data.tests?.[0] as LiveTest)
    await collect(world.$, ROOT, YES)
    await collect(world.$, ROOT, { kind: 'remark', about: '#30', line: 'Faster search', text: 'how much faster?' })
    const accepts = await acceptsShown(world, data)
    world.files[`${DIR}/tests/basket.md`] = TEST_FILE(2)
    world.files[`${DIR}/questions/q5-stop.md`] = APPROVAL_FILE('merge and delete the old branch')
    await sendBriefing(world.$, accepts)

    expect(world.sent[0]?.text).toStartWith('Briefing: my reactions to 1 item.')
    expect(world.sent[0]?.text).not.toContain('tested')
    expect(world.sent[0]?.consent).toBe('The user pressed Send in the Orchestrator panel, with: a remark on #30.')
    expect(draftOf(world).changed).toEqual(['case/basket/c1', 'case/basket/c2', 'approval/q5-stop'])
    expect(world.toasts[0]).toContain('4 items changed since your answer and were left out')
    await finish(world)
  })

  test('an accept the button did not name is not sent', async () => {
    const world = engine(FILES())
    const data = await shown(world)
    await collect(world.$, ROOT, OK('c1'))
    const accepts = await acceptsShown(world, data)
    world.files[`${DIR}/tests/basket.md`] = TEST_FILE(1, { c2: 'accepted 2026-12-23' })
    await sendBriefing(world.$, accepts)

    expect(accepts).toEqual([])
    expect(world.sent[0]?.text).toStartWith('Briefing: my reactions to 1 item.')
    await finish(world)
  })

  test('a prompt the mod was reloaded under is collected again, and one that is still on its way is not', async () => {
    const world = engine(FILES())
    await shown(world)
    world.put('draft', { [ROOT]: { collected: [{ reaction: YES, sent: 'sending' }], changed: [] } })
    world.put('acceptsSending', { [ROOT]: [`21@${HEAD_21}`] })
    await loadBriefing(world.$)
    expect(marksOf(world)).toEqual([null])
    expect(world.get('acceptsSending')[ROOT]).toEqual([])

    await sendBriefing(world.$, [])
    await loadBriefing(world.$)
    expect(marksOf(world)).toEqual(['sending'])

    world.answers[0]?.()
    await settle()
    expect(marksOf(world)).toEqual([1_000])
  })

  test('with nothing collected nothing is sent', async () => {
    const world = engine(FILES())
    await shown(world)
    await sendBriefing(world.$, [])

    expect(world.sent).toEqual([])
    expect(world.toasts).toEqual([])
  })
})

describe('what is kept', () => {
  test('reactions and folds are there after a reload and in a new session', async () => {
    const world = engine(FILES())
    await collect(world.$, ROOT, OK('c1'))
    await collect(world.$, ROOT, YES)
    await takeReactionBack(world.$, ROOT, 'approval/q5-stop')
    await pressFold(world.$, ROOT, 'next', true)
    await pressFold(world.$, ROOT, 'live/c1', false)
    const [draft, folds] = [draftOf(world), world.get('folds')[ROOT] as Folds]
    expect(draft.collected.map(item => item.reaction)).toEqual([OK('c1')])
    expect(folds).toEqual({ next: false, 'live/c1': true })

    await loadKept(world.$, ROOT)
    expect(draftOf(world)).toEqual(draft)

    world.restart()
    await loadKept(world.$, ROOT)
    expect(draftOf(world)).toEqual(draft)
    expect(world.get('folds')[ROOT]).toEqual(folds)

    await pruneFolds(world.$, ROOT, {})
    expect(world.stored[`folds:${ROOT}`]).toEqual({ next: false })
  })

  test('Seen moves what was on screen to Earlier, and an item on sent can go along again', async () => {
    const item = { about: '#8', text: 'was merged', urgent: null, at: 900 }
    const world = engine(FILES(), { [`news:${ROOT}`]: { fresh: [{ ...item, about: '#9' }, item], earlier: [] }, [`draft:${ROOT}`]: { collected: [{ reaction: YES, sent: 5 }], changed: [] } })
    await markSeen(world.$, ROOT, [item as never])
    await collectAgain(world.$, ROOT, 'approval/q5-stop')

    expect(world.get('news')[ROOT]).toEqual({ fresh: [{ ...item, about: '#9' }], earlier: [{ ...item, seenAt: 1_000 }] })
    expect(marksOf(world)).toEqual([null])
  })

  test('a store that cannot be written keeps it for this session, and says so', async () => {
    const world = engine(FILES())
    world.$.store.set = (() => Promise.reject(new Error('disk full'))) as unknown as EngineInterface['store']['set']
    await collect(world.$, ROOT, YES)

    expect(draftOf(world).collected).toHaveLength(1)
    expect(world.toasts[0]).toContain('next session')
  })
})

describe('the files', () => {
  test('a folder that is not there is empty, and one that cannot be read is not', async () => {
    const world = engine({ [`${DIR}/tests/basket.md`]: TEST_FILE() })

    expect(await readBriefingFiles(world.$, ROOT)).toMatchObject({ questions: [], isRead: { questions: true, tests: true } })

    world.$.fs.list = () => Promise.reject(new Error('EACCES'))

    expect(await readBriefingFiles(world.$, ROOT)).toMatchObject({ tests: [], isRead: { questions: true, tests: false } })
  })

  test('on main nothing is live', async () => {
    const world = engine(FILES())
    const { tests } = await readBriefingFiles(world.$, ROOT)

    expect(await liveTestIn(world.$, ROOT, { branch: 'main', head: HEAD_21, isOnMain: true, pullRequest: null }, tests)).toBeUndefined()
    expect(await liveTestIn(world.$, ROOT, null, tests)).toBeUndefined()
  })
})
