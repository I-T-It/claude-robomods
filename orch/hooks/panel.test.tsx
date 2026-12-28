import { describe, expect, mock, test } from 'claude-code/testing'
import type { Mounted } from 'claude-code/testing'
import type { EngineInterface, On, RenderElement } from 'claude-code'

import type { SavedButton } from '../types'
import { keepFocus, noteFocus } from './panel'
import { linesOf, titlesOf, under } from './test-lines'

const ROOT = '/repo'
const DIR = `${ROOT}/.ai/orchestrator`
const HEAD_21 = 'a'.repeat(40)
const HEAD_22 = 'b'.repeat(40)
const HEAD_30 = 'c'.repeat(40)
const HEAD_40 = 'd'.repeat(40)
const OLD_40 = '4'.repeat(40)
const MAIN = 'e'.repeat(40)

const pr = (number: number, title: string, headRefOid: string, isDraft = true) => ({ number, title, url: `https://example.com/pull/${number}`, isDraft, headRefName: `b${number}`, baseRefName: 'main', headRefOid, reviewDecision: '' })
const PRS = [pr(21, 'Messages in the basket', HEAD_21), pr(22, 'Loading in the basket', HEAD_22), pr(30, 'Faster search', HEAD_30, false), pr(40, 'Print a receipt', HEAD_40)]

/** A case as written in a test file, its texts named after its id. */
const caseText = (id: string, result?: string): string =>
  ['', `## ${id} Title of ${id}`, 'pr: 21', ...(result === undefined ? [] : [`result: ${result}`]), `start: the page of ${id}`, `data: a book for ${id}`, '', `1. First step of ${id}.`, `2. Second step of ${id}.`, '', `See: what ${id} shows.`].join('\n')
const testText = (title: string, prs: string, cases: string[], { round = 1, extra = [] as string[], summary = '' } = {}): string =>
  ['---', `title: ${title}`, `prs: ${prs}`, `round: ${round}`, ...extra, '---', summary, ...cases].join('\n')
const at = (number: number, head: string): string => `#${number}@${head.slice(0, 12)}`
const GROUP_PRS = `${at(21, HEAD_21)}, ${at(22, HEAD_22)}`
const BASKET = testText('The basket', GROUP_PRS, [caseText('c1'), caseText('c2', 'accepted 2026-12-20'), caseText('c3', 'retest the message stayed'), caseText('c4')], { summary: 'The basket speaks up.' })
const RECEIPT = testText('A printed receipt', at(40, HEAD_40), [caseText('c1'), caseText('c2')])

const STOP = ['---', 'label: The new stop commands', 'approve: merge the stop commands into main', '---', 'They were reviewed.'].join('\n')
const LAUNCH = ['---', 'label: Put it online', 'approve: publish version 2', 'typed: true', '---', 'Nothing can undo it.'].join('\n')
const TOTAL = ['---', 'label: Where the total goes', 'blocking: true', '---', 'The total can go in two places.', '', '- a) Above the list (recommended)', '- b) Below the list'].join('\n')

const STATE_MD = ['## To do', '1. Look at #30 on a small screen', '', '## Up next', '- Discount codes', '', '## Only you', '- Renew the certificate', '', '## Saved for later', '- A dark theme'].join('\n')

const file = (kind: 'tests' | 'questions', name: string): string => `${DIR}/${kind}/${name}.md`

const PROJECT = `${ROOT}/.claude/orch-project.md`
const NO_REVIEW = '# This project\n\nCode review by the user: no\n'
const ready = (number: number, title: string, extra: object = {}) => ({ ...pr(number, title, 'f'.repeat(40), false), ...extra })
const checks = (status: string, conclusion = '') => ({ statusCheckRollup: [{ __typename: 'CheckRun', name: 'CI', status, conclusion }] })

type Host = {
  clock: ReturnType<typeof mock.clock>
  files: Record<string, string>
  stored: Record<string, any>
  prompts: string[]
  statuses: (string | undefined)[]
  /** The open PRs `gh` lists, and the `--json` fields it was asked for. */
  prs: object[]
  ghFields: string[]
  /** The slash commands there are, and the worktrees besides the root, as `git worktree list --porcelain` prints them. */
  commands: string[]
  worktrees: string
  /** The commits on the test checkout that are not on main, newest first; its head is the first. */
  commits: string[]
  /** The parents of the checkout's head, when it is a local merge. */
  parents: string[]
}

/** The engine beneath the plugin: a repo at /repo whose test checkout holds #22 on #21, unless `commits` says otherwise. */
function host(on: On, extra: Partial<Host> = {}): Host {
  const state: Host = {
    clock: mock.clock(on, { now: new Date(2026, 11, 23, 14, 0).getTime() }),
    files: { [`${DIR}/state.md`]: STATE_MD, [file('tests', 'basket')]: BASKET, [file('questions', 'q4-total')]: TOTAL, [file('questions', 'q5-stop')]: STOP },
    stored: {},
    prompts: [],
    statuses: [],
    prs: PRS,
    ghFields: [],
    commands: [],
    worktrees: '',
    commits: [HEAD_22, HEAD_21],
    parents: [],
    ...extra,
  }

  on('store.get', (_$, e) => ({ value: state.stored[e.key] }))
  on('store.set', (_$, e) => {
    state.stored[e.key] = JSON.parse(JSON.stringify(e.value))

    return { value: undefined }
  })
  on('store.delete', (_$, e) => {
    delete state.stored[e.key]

    return { value: undefined }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.close', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [{ id: 'orch', isShown: true }] }) as never)
  on('ui.toast', () => ({ value: undefined }))
  on('ui.focus', () => ({ value: {} }) as never)
  on('ui.status', (_$, e) => {
    state.statuses.push(e.text)

    return { value: undefined }
  })
  on('command.list', () => ({ value: state.commands.map(name => ({ name })) }) as never)
  on('session.cwd', () => ({ value: ROOT }))
  on('env.get', () => ({ value: '/home/u' }) as never)
  on('agent.list', () => ({ value: [{ id: 'a1', type: 'orch:worker', description: 'build the search', status: 'running' }] }) as never)
  on('prompt.submit', (_$, e) => {
    state.prompts.push(e.text)

    return { text: e.text }
  })
  on('fs.exists', (_$, e) => ({ value: Object.keys(state.files).some(path => path === e.path || path.startsWith(`${e.path}/`)) }))
  on('fs.list', (_$, e) => {
    const names = Object.keys(state.files)
      .filter(path => path.startsWith(`${e.path}/`))
      .map(path => path.slice(String(e.path).length + 1))

    if (names.length === 0) {
      throw new Error('ENOENT')
    }

    return { value: names.filter(name => !name.includes('/')).map(name => ({ name, kind: 'file', size: 1, mtimeMs: 1, isLink: false })) } as never
  })
  on('fs.read', (_$, e) => {
    const text = state.files[String(e.path)]

    if (text === undefined) {
      throw new Error('ENOENT')
    }

    return { value: text }
  })
  on('process.run', (_$, e) => {
    const command = [...e.argv].join(' ')
    const done = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

    if (e.argv[0] === 'gh') {
      state.ghFields.push(command.split('--json ')[1] ?? '')
    }

    return e.argv[0] === 'gh'
      ? done(JSON.stringify(state.prs))
      : command.includes('--git-common-dir')
        ? done(`${ROOT}/.git\n`)
        : command.includes('worktree')
          ? done(`worktree ${ROOT}\nHEAD ${state.commits[0]}\ndetached\n${state.worktrees}`)
          : command.includes('rev-list --parents') && !command.includes('--not')
            ? done(`${state.commits[0]} ${state.parents.join(' ')}\n`)
            : command.includes('rev-list --ignore-missing')
            ? done(`${state.commits.join('\n')}\n`)
            : command.includes('for-each-ref')
              ? done(`main ${MAIN}\norigin/main ${MAIN}\n`)
              : done('')
  })

  return state
}

type Panel = Pick<Mounted, 'drawn' | 'find' | 'findAll' | 'press' | 'input' | 'redraw' | 'unmount'>
type Surface = 'terminal' | 'desktop'

const PROPS = { title: 'Orchestrator', isFocused: true, bodyColumns: 120, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } as const

/** The panel of a session that just turned the mode on, with what the command itself sends out of the way. */
async function panel($: any, state: Host, surface: Surface = 'terminal', bodyColumns = 120): Promise<Panel> {
  await $.command.run({ command: 'orch', args: '' } as never)
  await state.clock.advance(1)
  state.prompts = []

  return $.ui.mount({ plugin: 'orch', surface, component: 'Pane', requestId: 'orch', props: { ...PROPS, bodyColumns } })
}

const news = ($: any, ...items: { about: string; text: string }[]) => $.tool.call({ tool: 'mcp__orch__news', tool_use_id: 'news-1', items } as never)
const keysOf = async (ui: Panel): Promise<string[]> => (await ui.findAll({})).filter(({ type }) => type === 'Button' || type === 'Input').map(({ key }) => String(key))
/** What the bottom of the panel says, and the button beside it. */
const sendLine = async (ui: Panel): Promise<string | undefined> => (await linesOf(ui)).find(line => /(^| )\[ Send.*\]$/.test(line))
const send = async (ui: Panel, state: Host): Promise<void> => {
  await ui.press({ key: 'send' })
  await state.clock.advance(1)
}
/** The lines of an item under a section, from its title up to the next one. */
const itemLines = async (ui: Panel, section: string, title: string): Promise<string[]> => {
  const lines = await under(ui, section)
  const start = lines.findIndex(line => line.slice(2).startsWith(title))
  const end = lines.findIndex((line, index) => index > start && /^[▾▸] /.test(line))

  return start === -1 ? [] : lines.slice(start, end === -1 ? undefined : end)
}

for (const surface of ['terminal', 'desktop'] as const) {
  describe(`${surface}: the sections`, () => {
    test('stand in their order, what the user needs open and the rest folded', async ($, on) => {
      const state = host(on)
      const ui = await panel($, state, surface)
      await news($, { about: '#30', text: 'passed its review' })

      expect(await titlesOf(ui)).toEqual([
        '▾ NEW since 14:00 (1) [ Seen ]',
        '▾ LIVE TESTING The basket 3 of 4 to do',
        '▾ FOR YOU (4)',
        '▸ WORK 1 agent, 4 PRs',
        '▸ UP NEXT (1)',
        '▸ ONLY YOU (1)',
        '▸ SAVED FOR LATER (1)',
      ])
      expect((await linesOf(ui)).slice(-2)).toEqual(['Write: <>', 'nothing to send yet [ Send ]'])
      await ui.unmount()
    })

    test('each folds and unfolds, and stays so in the next session', async ($, on) => {
      const state = host(on)
      const ui = await panel($, state, surface)
      const folds = (await keysOf(ui)).filter(key => /^fold-[a-z]+$/.test(key))

      expect(folds).toEqual(['fold-new', 'fold-live', 'fold-you', 'fold-work', 'fold-next', 'fold-only', 'fold-saved'])

      for (const key of folds) {
        await ui.press({ key })
      }

      expect((await titlesOf(ui)).map(title => title[0])).toEqual(['▸', '▸', '▸', '▾', '▾', '▾', '▾'])
      expect(await under(ui, 'LIVE TESTING')).toEqual([])
      expect(await under(ui, 'UP NEXT')).toEqual(['▸ 1. Discount codes remark'])
      expect(state.stored[`folds:${ROOT}`]).toEqual({ new: true, live: true, you: true, work: false, next: false, only: false, saved: false })
      await ui.unmount()

      const again = await panel($, state, surface)

      expect((await titlesOf(again)).map(title => title[0])).toEqual(['▸', '▸', '▸', '▾', '▾', '▾', '▾'])
      await again.unmount()
    })

    test('every item in them folds to its one line, and unfolds', async ($, on) => {
      const state = host(on, { stored: { [`folds:${ROOT}`]: { work: false, next: false, only: false, saved: false } } })
      state.files[file('tests', 'receipt')] = RECEIPT
      const ui = await panel($, state, surface)
      await news($, { about: '#30', text: 'passed its review' })
      const before = await linesOf(ui)
      const items = (await keysOf(ui)).filter(key => /^fold-[a-z]+\//.test(key))
      const markOf = async (key: string): Promise<string | undefined> => (await ui.find({ key }))?.text.trim()[0]

      // The news, four cases, the approval, the review and the to-do, the agent, the other test, and one in each of the three lists.
      expect(items.length).toBe(13)

      for (const key of items) {
        const before = await markOf(key)

        await ui.press({ key })
        expect(await markOf(key), key).toBe(before === '▾' ? '▸' : '▾')
        await ui.press({ key })
      }

      expect(await linesOf(ui)).toEqual(before)
      await ui.unmount()
    })
  })

  describe(`${surface}: the live test`, () => {
    test('of a group shows every open case in full in the order of the file, and an accepted one folded at the end', async ($, on) => {
      const ui = await panel($, host(on), surface)

      expect(await under(ui, 'LIVE TESTING')).toEqual([
        '#21 #22 [ Open ] [ All OK ]',
        'The basket speaks up.',
        '▾ c1 Title of c1 [ OK ] [ Problem ]',
        'Start: the page of c1. Data: a book for c1.',
        '1. First step of c1.',
        '2. Second step of c1.',
        'You should see: what c1 shows.',
        '▾ c3 Title of c3 (again) [ OK ] [ Problem ]',
        'test again: the message stayed',
        'Start: the page of c3. Data: a book for c3.',
        '1. First step of c3.',
        '2. Second step of c3.',
        'You should see: what c3 shows.',
        '▾ c4 Title of c4 [ OK ] [ Problem ]',
        'Start: the page of c4. Data: a book for c4.',
        '1. First step of c4.',
        '2. Second step of c4.',
        'You should see: what c4 shows.',
        '▸ c2 Title of c2 accepted 20 Dec',
      ])
      await ui.unmount()
    })

    test('of a single PR shows its cases in full too, and Open asks for that PR', async ($, on) => {
      const state = host(on, { commits: [HEAD_40] })
      state.files[file('tests', 'receipt')] = RECEIPT
      const ui = await panel($, state, surface)

      expect(await titlesOf(ui)).toContain('▾ LIVE TESTING A printed receipt 2 of 2 to do')
      expect(await itemLines(ui, 'LIVE TESTING', 'c2')).toEqual([
        '▾ c2 Title of c2 [ OK ] [ Problem ]',
        'Start: the page of c2. Data: a book for c2.',
        '1. First step of c2.',
        '2. Second step of c2.',
        'You should see: what c2 shows.',
      ])

      await ui.press({ key: 'open-test' })
      await state.clock.advance(1)

      expect(state.prompts).toEqual([expect.stringContaining('PR #40:')])
      await ui.unmount()
    })

    test('on a head that moved since says which PR has newer commits', async ($, on) => {
      const state = host(on)
      state.files[file('tests', 'basket')] = testText('The basket', `${at(21, HEAD_21)}, #40@${OLD_40.slice(0, 12)}`, [caseText('c1')])
      state.commits = [OLD_40, HEAD_21]
      const ui = await panel($, state, surface)

      expect((await under(ui, 'LIVE TESTING'))[0]).toBe('#21 #40 has newer commits [ Open ] [ All OK ]')
      await ui.unmount()
    })
  })

  describe(`${surface}: a test that waits`, () => {
    const WAITS = { extra: ['waits: the click-through'] }
    const HELD = 'Nothing to test now: the test on the test checkout waits (under Work).'
    const workOpen = { stored: { [`folds:${ROOT}`]: { work: false } } }
    /** The buttons that would offer a test, or take an answer on one. */
    const offers = async (ui: Panel): Promise<string[]> => (await keysOf(ui)).filter(key => /^(ok-|problem-|all-ok|open-|test-|accept-now|accept-test)/.test(key))

    test('off the checkout stands under Waiting with what it waits for, is not counted under To test, and can be read', async ($, on) => {
      const state = host(on, workOpen)
      state.files[file('tests', 'receipt')] = RECEIPT
      state.files[file('tests', 'window')] = testText('The window', at(30, HEAD_30), [caseText('c7'), caseText('c8')], WAITS)
      const ui = await panel($, state, surface)

      expect((await under(ui, 'LIVE TESTING')).join(' ')).not.toContain('The window')
      expect(await under(ui, 'WORK')).toEqual([
        'Running (1)',
        '▸ ● build the search',
        'To test (1)',
        '▸ A printed receipt 2 of 2 to do [ Test this ]',
        'Waiting (1)',
        '▸ The window',
        'Waits: the click-through',
      ])

      await ui.press({ key: 'fold-work/test window' })
      await ui.press({ key: 'fold-work/c7' })

      expect((await under(ui, 'WORK')).slice(5)).toEqual([
        '▾ The window',
        'Waits: the click-through',
        '#30',
        '▾ c7 Title of c7',
        'Start: the page of c7. Data: a book for c7.',
        '1. First step of c7.',
        '2. Second step of c7.',
        'You should see: what c7 shows.',
        '▸ c8 Title of c8',
      ])
      // Those of the live test and of the ready one, none of the waiting one.
      expect(await offers(ui)).toEqual(['open-test', 'all-ok', 'ok-c1', 'problem-c1', 'ok-c3', 'problem-c3', 'ok-c4', 'problem-c4', 'test-file-receipt'])
      await ui.unmount()
    })

    test('on the checkout leaves nothing to test there, with the next test that is ready', async ($, on) => {
      const state = host(on, workOpen)
      state.files[file('tests', 'basket')] = testText('The basket', GROUP_PRS, [caseText('c1')], { extra: ['waits: the parcel service is down'] })
      state.files[file('tests', 'receipt')] = RECEIPT
      const ui = await panel($, state, surface)

      expect(await titlesOf(ui)).toContain('▾ LIVE TESTING')
      expect(await under(ui, 'LIVE TESTING')).toEqual([HELD, 'Next: A printed receipt [ Test this ]'])
      expect((await under(ui, 'WORK')).slice(-3)).toEqual(['Waiting (1)', '▸ The basket', 'Waits: the parcel service is down'])
      expect(await offers(ui)).toEqual(['test-next', 'test-file-receipt'])
      await ui.unmount()
    })

    test('that the user has begun keeps every answer readable there, Send takes them, and they are back when it is ready', async ($, on) => {
      const cases = [caseText('c1'), caseText('c2', 'accepted 2026-12-20'), caseText('c3', 'problem 2026-12-22: it stayed'), caseText('c4'), caseText('c5')]
      const state = host(on)
      state.files[file('tests', 'basket')] = testText('The basket', GROUP_PRS, cases)
      const ui = await panel($, state, surface)
      const caseRows = async (section: string) => (await under(ui, section)).filter(line => /^[▾▸] c\d/.test(line))

      await ui.press({ key: 'ok-c1' })
      await ui.press({ key: 'problem-c4' })
      await ui.input({ key: 'words', text: 'The message stays.' })

      state.files[file('tests', 'basket')] = testText('The basket', GROUP_PRS, cases, { extra: ['waits: a fix in #21'] })
      await state.clock.advance(60_000)
      await ui.press({ key: 'fold-work' })
      await ui.press({ key: 'fold-work/test basket' })

      expect(await caseRows('WORK')).toEqual(['▸ c1 Title of c1 ✓', '▸ c4 Title of c4 ✗', '▸ c5 Title of c5', '▸ c3 Title of c3 being fixed', '▸ c2 Title of c2 accepted 20 Dec'])

      await ui.press({ key: 'fold-work/c4' })

      expect(await itemLines(ui, 'WORK', 'c4')).toContain('You saw: The message stays.')
      expect(await sendLine(ui)).toBe('2 answers ready [ Send ]')

      await send(ui, state)

      expect(state.prompts).toHaveLength(1)
      expect(state.prompts[0]).toContain('The message stays.')
      expect((await caseRows('WORK')).slice(0, 2)).toEqual(['▸ c1 Title of c1 sent 14:01', '▾ c4 Title of c4 sent 14:01'])

      state.files[file('tests', 'basket')] = testText('The basket', GROUP_PRS, cases)
      await state.clock.advance(60_000)

      expect((await caseRows('LIVE TESTING')).slice(0, 2)).toEqual(['▸ c1 Title of c1 sent 14:01', '▸ c4 Title of c4 sent 14:01'])
      await ui.unmount()
    })

    test('that names the PR on the checkout at another head offers nothing there either', async ($, on) => {
      const state = host(on, { commits: [HEAD_40] })
      state.files[file('tests', 'receipt')] = testText('A printed receipt', at(40, OLD_40), [caseText('c1')], WAITS)
      const ui = await panel($, state, surface)

      expect(await under(ui, 'LIVE TESTING')).toEqual([HELD, 'Next: The basket [ Test this ]'])
      await ui.unmount()
    })
  })

  describe(`${surface}: with no test on the checkout`, () => {
    test('it says where the checkout is, and offers the next test', async ($, on) => {
      const state = host(on, { commits: [MAIN] })
      state.files[file('tests', 'receipt')] = RECEIPT
      const ui = await panel($, state, surface)

      expect(await under(ui, 'LIVE TESTING')).toEqual(['Nothing to test now: the test checkout is on main.', 'Next: The basket [ Test this ]'])

      await ui.press({ key: 'test-next' })
      await state.clock.advance(1)

      expect(state.prompts).toEqual([expect.stringContaining('Group "The basket": test the group')])
      await ui.unmount()
    })

    test('a PR there whose cases were not written yet says so, and a file that is no test is named with what it lacks', async ($, on) => {
      const state = host(on, { commits: [HEAD_40] })
      state.files[file('tests', 'receipt')] = testText('A printed receipt', '', [])
      const ui = await panel($, state, surface)
      const lines = await under(ui, 'LIVE TESTING')

      expect(lines.slice(0, 3)).toEqual(['PR #40 [ Open ]', 'Print a receipt', 'No cases written yet.'])
      expect(lines[3]).toStartWith('receipt.md is no test yet, it lacks: ')
      await ui.unmount()
    })

    test('a project that has its cases in state.md gets them from there, each with its own fold, and Accept and Problem found send at once', async ($, on) => {
      const state = host(on, { commits: [HEAD_40] })
      state.files = { [`${DIR}/state.md`]: ['## Testing now', '- #40: a receipt is printed', '  - Case 1, one book: buy a book', '  - Case 2, no paper: take the paper out (changed)'].join('\n') }
      const ui = await panel($, state, surface)

      expect(await under(ui, 'LIVE TESTING')).toEqual([
        'PR #40 [ Open ] [ Accept ] [ Problem found ]',
        'a receipt is printed',
        '▾ Case 1, one book: buy a book',
        '▾ Case 2, no paper: take the paper out changed',
      ])

      await ui.press({ key: 'accept-now-40' })
      await state.clock.advance(1)

      expect(state.prompts).toEqual([expect.stringContaining('PR #40: tested')])
      expect((await under(ui, 'LIVE TESTING'))[0]).toBe('PR #40 [ Open ] accepted at ddddddd [ Problem found ]')
      await ui.unmount()
    })
  })

  describe(`${surface}: the answers on a test`, () => {
    test('OK and Problem are marked and counted, the same press takes one back, and nothing is sent before Send', async ($, on) => {
      const state = host(on)
      const ui = await panel($, state, surface)

      await ui.press({ key: 'ok-c1' })

      expect((await itemLines(ui, 'LIVE TESTING', 'c1'))[0]).toBe('▸ c1 Title of c1 ✓ [ OK ] [ Problem ]')
      expect(await titlesOf(ui)).toContain('▾ LIVE TESTING The basket 2 of 4 to do')
      expect(await sendLine(ui)).toBe('1 answer ready [ Send ]')

      await ui.press({ key: 'fold-live/c1' })
      await ui.press({ key: 'ok-c1' })

      expect((await itemLines(ui, 'LIVE TESTING', 'c1'))[0]).toBe('▾ c1 Title of c1 [ OK ] [ Problem ]')

      await ui.press({ key: 'ok-c1' })

      expect(await itemLines(ui, 'LIVE TESTING', 'c1')).toEqual(['▸ c1 Title of c1 ✓ [ OK ] [ Problem ]'])

      await ui.press({ key: 'ok-c1' })

      expect(await sendLine(ui)).toBe('nothing to send yet [ Send ]')

      await send(ui, state)

      expect(state.prompts).toEqual([])
      await ui.unmount()
    })

    test('Problem writes in the one field below, and what was seen stands under the case', async ($, on) => {
      const state = host(on)
      const ui = await panel($, state, surface)

      await ui.press({ key: 'problem-c1' })

      expect(await linesOf(ui)).toContain('On c1: <>')

      await ui.input({ key: 'words', text: 'The message stays.' })

      expect(await itemLines(ui, 'LIVE TESTING', 'c1')).toEqual(['▸ c1 Title of c1 ✗ [ OK ] [ Problem ]'])

      await ui.press({ key: 'fold-live/c1' })

      expect((await itemLines(ui, 'LIVE TESTING', 'c1')).slice(0, 2)).toEqual(['▾ c1 Title of c1 ✗ [ OK ] [ Problem ]', 'You saw: The message stays.'])

      await ui.press({ key: 'fold-live/c1' })

      expect(await linesOf(ui)).toContain('Write: <>')
      expect(state.prompts).toEqual([])

      await send(ui, state)

      expect(state.prompts).toHaveLength(1)
      expect(state.prompts[0]).toContain('The message stays.')
      expect(await itemLines(ui, 'LIVE TESTING', 'c1')).toEqual(['▸ c1 Title of c1 sent 14:00'])
      await ui.unmount()
    })

    test('words that were typed but not kept go along with Send', async ($, on) => {
      const state = host(on)
      const ui = await panel($, state, surface)

      await ui.press({ key: 'problem-c1' })
      await ui.input({ key: 'words', text: 'The message stays.', kind: 'change' })
      await send(ui, state)

      expect(state.prompts).toHaveLength(1)
      expect(state.prompts[0]).toContain('The message stays.')
      await ui.unmount()
    })

    test('All OK answers what is left, Send names the PRs it accepts, and with one problem it accepts none', async ($, on) => {
      const state = host(on)
      const ui = await panel($, state, surface)

      await ui.press({ key: 'problem-c1' })
      await ui.input({ key: 'words', text: 'The message stays.' })
      await ui.press({ key: 'all-ok' })

      expect(await sendLine(ui)).toBe('3 answers ready [ Send ]')
      expect(await titlesOf(ui)).toContain('▾ LIVE TESTING The basket 0 of 4 to do')

      await ui.press({ key: 'ok-c1' })

      expect(await sendLine(ui)).toBe('3 answers ready [ Send and accept #21, #22 ]')

      await send(ui, state)

      expect(state.prompts).toHaveLength(1)
      expect(state.prompts[0]).toContain('#21')
      expect((await under(ui, 'LIVE TESTING'))[0]).toBe('#21 #22 [ Open ] accepted')
      expect(await sendLine(ui)).toBe('nothing to send yet [ Send ]')
      expect(state.stored[`accepts:${ROOT}`].map(({ pr, kind }: { pr: number; kind: string }) => [pr, kind])).toEqual([
        [21, 'tested'],
        [22, 'tested'],
      ])
      await ui.unmount()
    })

    test('a new round drops an answer that was not sent, says so at the case, and has the case open again', async ($, on) => {
      const state = host(on)
      const ui = await panel($, state, surface)

      await ui.press({ key: 'ok-c1' })
      state.files[file('tests', 'basket')] = testText('The basket', GROUP_PRS, [caseText('c1', 'retest fixed again')], { round: 2 })
      await state.clock.advance(60_000)

      expect((await itemLines(ui, 'LIVE TESTING', 'c1')).slice(0, 3)).toEqual(['▾ c1 Title of c1 (again) [ OK ] [ Problem ]', 'Changed since your answer, which was dropped.', 'test again: fixed again'])
      expect(await sendLine(ui)).toBe('nothing to send yet [ Send ]')
      await ui.unmount()
    })
  })

  describe(`${surface}: where the user reviews no code`, () => {
    const workOpen = { [`folds:${ROOT}`]: { work: false } }

    test('a ready PR waits under Work and not under For you, and a UI test keeps its buttons', async ($, on) => {
      const state = host(on, { stored: workOpen, commands: ['walkthrough'] })
      state.files[PROJECT] = NO_REVIEW
      const ui = await panel($, state, surface)

      expect(await titlesOf(ui)).toContain('▾ FOR YOU (3)')
      expect((await under(ui, 'FOR YOU')).join(' ')).not.toContain('Faster search')
      expect(state.statuses.at(-1)).toContain('3 for you')
      expect((await $.command.run({ command: 'orch', args: 'briefing' } as never)).text).not.toContain('code review')

      const work = await under(ui, 'WORK')
      expect(work.slice(work.indexOf('To merge (1)'), work.indexOf('To merge (1)') + 2)).toEqual(['To merge (1)', '▸ #30 Faster search merges by itself'])

      await ui.press({ key: 'fold-work/#30' })
      await ui.press({ key: 'fold-work/#40' })
      const keys = await keysOf(ui)

      expect(keys.filter(key => /^(accept-review|accept-marked|walk)-30$/.test(key))).toEqual([])
      expect(keys).toEqual(expect.arrayContaining(['test-40', 'accept-test-40', 'walk-40']))
      await ui.unmount()
    })

    test('each ready PR says what it waits for: a hold, the PR below it, its checks or nothing', async ($, on) => {
      const state = host(on, {
        stored: workOpen,
        prs: [
          ready(31, 'Slow', checks('IN_PROGRESS')),
          ready(32, 'Broken', checks('COMPLETED', 'FAILURE')),
          ready(33, 'Green', checks('COMPLETED', 'SUCCESS')),
          ready(34, 'On top', { baseRefName: 'b33' }),
          ready(35, 'Parked'),
        ],
      })
      state.files[PROJECT] = NO_REVIEW
      state.files[`${DIR}/state.md`] = `${STATE_MD}\n\n## Hold\n- #35: waiting on the server`
      const ui = await panel($, state, surface)

      expect((await under(ui, 'WORK')).filter(line => /^▸ #3\d /.test(line))).toEqual([
        '▸ #31 Slow checks running',
        '▸ #32 Broken checks failed',
        '▸ #33 Green merges by itself',
        '▸ #34 On top waits for #33',
        '▸ #35 Parked on hold',
      ])
      expect(state.ghFields.join(' ')).toContain('statusCheckRollup')
      await ui.unmount()
    })

    test('a ready PR an agent works on has no walk', async ($, on) => {
      const state = host(on, { stored: workOpen, commands: ['walkthrough'], worktrees: `\nworktree ${ROOT}/.claude/worktrees/agent-a1\nHEAD ${HEAD_30}\nbranch refs/heads/b30\n` })
      state.files[PROJECT] = NO_REVIEW
      const ui = await panel($, state, surface)

      await ui.press({ key: 'fold-work/#30' })

      expect(await under(ui, 'WORK')).toContain('In progress (1)')
      expect(await keysOf(ui)).toEqual(expect.arrayContaining(['status-30', 'stop-30']))
      expect(await keysOf(ui)).not.toContain('walk-30')
      await ui.unmount()
    })

    test('the next refresh reads the line: a sent accept of a code review goes from For you too', async ($, on) => {
      const state = host(on)
      const ui = await panel($, state, surface)

      await ui.press({ key: 'accept-review-30' })
      await send(ui, state)
      expect(state.ghFields.join(' ')).not.toContain('statusCheckRollup')

      state.files[PROJECT] = NO_REVIEW
      await state.clock.advance(60_000)

      expect((await under(ui, 'FOR YOU')).join(' ')).not.toContain('Ready for code review')
      expect(await titlesOf(ui)).toContain('▾ FOR YOU (3)')
      await ui.unmount()
    })

    test('an accept collected before the line was there is not sent', async ($, on) => {
      const state = host(on)
      const ui = await panel($, state, surface)

      await ui.press({ key: 'accept-review-30' })
      expect(await sendLine(ui)).toBe('1 answer ready [ Send ]')

      state.files[PROJECT] = NO_REVIEW
      await state.clock.advance(60_000)

      expect(await sendLine(ui)).toBe('nothing to send yet [ Send ]')
      await ui.unmount()
    })

    test('any other line leaves the review rows as they are', async ($, on) => {
      const state = host(on)
      state.files[PROJECT] = 'Write `Code review by the user: no` here to leave the reviews out.'
      const ui = await panel($, state, surface)

      expect(await keysOf(ui)).toContain('accept-review-30')
      await ui.unmount()
    })
  })

  describe(`${surface}: what waits for the user`, () => {
    test('a question is one row with its mark and Answer: nothing of its text, and nothing to unfold', async ($, on) => {
      const ui = await panel($, host(on), surface)
      const [first, second] = await under(ui, 'FOR YOU')

      expect(first).toBe('q4 Where the total goes blocks work [ Answer ]')
      expect(second).toStartWith('▸ q5 ')
      expect(await keysOf(ui)).not.toContain('fold-you/q4')
      expect((await linesOf(ui)).join(' ')).not.toMatch(/two places|Above the list|recommended/)
      await ui.unmount()
    })

    test('an approval is folded and still says what Yes does, and Yes or No goes along with Send', async ($, on) => {
      const state = host(on)
      const ui = await panel($, state, surface)

      expect(await itemLines(ui, 'FOR YOU', 'q5')).toEqual(['▸ q5 Approve: The new stop commands [ Yes ] [ No ]', 'Yes does: merge the stop commands into main'])

      await ui.press({ key: 'fold-you/q5' })
      const open = ['▾ q5 Approve: The new stop commands [ Yes ] [ No ]', 'Yes does: merge the stop commands into main', 'They were reviewed.', 'remark']
      expect(await itemLines(ui, 'FOR YOU', 'q5')).toEqual(open)

      // The next refresh leaves it open.
      await state.clock.advance(60_000)
      expect(await itemLines(ui, 'FOR YOU', 'q5')).toEqual(open)
      await ui.press({ key: 'fold-you/q5' })

      await ui.press({ key: 'no-q5-stop' })
      expect((await itemLines(ui, 'FOR YOU', 'q5'))[0]).toContain('✗ [ Yes ] [ No ]')
      await ui.press({ key: 'yes-q5-stop' })
      expect((await itemLines(ui, 'FOR YOU', 'q5'))[0]).toContain('✓ [ Yes ] [ No ]')
      await send(ui, state)

      expect(state.prompts).toHaveLength(1)
      expect(state.prompts[0]).toContain('merge the stop commands into main')
      expect(await itemLines(ui, 'FOR YOU', 'q5')).toEqual(['▸ q5 Approve: The new stop commands sent 14:01'])
      expect(await titlesOf(ui)).toContain('▾ FOR YOU (3)')

      await ui.press({ key: 'fold-you/q5' })
      expect(await itemLines(ui, 'FOR YOU', 'q5')).toContain('Yes does: merge the stop commands into main')
      await ui.unmount()
    })

    test('a folded approval says that its answer was dropped', async ($, on) => {
      const state = host(on)
      const ui = await panel($, state, surface)

      await ui.press({ key: 'yes-q5-stop' })
      state.files[file('questions', 'q5-stop')] = STOP.replace('into main', 'into the release branch')
      await state.clock.advance(60_000)

      expect(await itemLines(ui, 'FOR YOU', 'q5')).toEqual([
        '▸ q5 Approve: The new stop commands [ Yes ] [ No ]',
        'Changed since your answer, which was dropped.',
        'Yes does: merge the stop commands into the release branch',
      ])
      await ui.unmount()
    })

    test('an answer picked in the Questions pane shows on the row, goes out once with the one Send, and can be given again', async ($, on) => {
      const state = host(on)
      const ui = await panel($, state, surface)
      const row = async () => (await under(ui, 'FOR YOU'))[0]

      await ui.press({ key: 'question-q4-total' })
      const pane = await $.ui.mount({ plugin: 'orch', surface, component: 'Pane', requestId: 'orch-questions', props: { ...PROPS, title: 'Questions' } })
      await pane.press({ key: 'option-q4-total-0' })
      await ui.press({ key: 'ok-c1' })

      expect(await row()).toBe('q4 Where the total goes blocks work answered [ Answer ]')
      expect(await sendLine(ui)).toBe('2 answers ready [ Send ]')

      await ui.press({ key: 'send' })
      await ui.press({ key: 'send' })
      await state.clock.advance(1)

      expect(state.prompts).toHaveLength(1)
      expect(state.prompts[0]).toContain('a) Above the list')
      expect(await row()).toBe('q4 Where the total goes blocks work sent 14:00 [ Answer again ]')

      await ui.press({ key: 'again-q4-total' })

      expect(await row()).toEndWith('[ Answer ]')
      await pane.unmount()
      await ui.unmount()
    })

    test('an approval that has to be typed says what to type and has no Yes', async ($, on) => {
      const state = host(on)
      state.files[file('questions', 'q6-online')] = LAUNCH
      const ui = await panel($, state, surface)

      expect(await itemLines(ui, 'FOR YOU', 'q6')).toEqual(['▸ q6 Approve: Put it online [ No ]', 'Yes does: publish version 2', 'Type in chat: yes q6'])
      expect(await keysOf(ui)).not.toContain('yes-q6-online')
      await ui.unmount()
    })

    test('a sent item stays until it is handled, and Send again takes it along with the next Send', async ($, on) => {
      const state = host(on)
      const ui = await panel($, state, surface)

      await ui.press({ key: 'yes-q5-stop' })
      await send(ui, state)
      await ui.press({ key: 'fold-you/q5' })
      await ui.press({ key: 'again-approval/q5-stop' })

      expect(await sendLine(ui)).toBe('1 answer ready [ Send ]')
      await send(ui, state)
      expect(state.prompts).toHaveLength(2)

      delete state.files[file('questions', 'q5-stop')]
      await state.clock.advance(60_000)

      expect(await itemLines(ui, 'FOR YOU', 'q5')).toEqual([])
      await ui.unmount()
    })

    test('a remark on anything goes along with Send', async ($, on) => {
      const state = host(on)
      const ui = await panel($, state, surface)

      await ui.press({ key: 'remark/To do/Look at #30 on a small screen' })
      await ui.input({ key: 'words', text: 'It looks fine.' })

      expect((await under(ui, 'FOR YOU')).at(-1)).toContain('It looks fine.')
      await send(ui, state)
      expect(state.prompts[0]).toContain('It looks fine.')
      await ui.unmount()
    })
  })
}

describe('news', () => {
  test('is on top, oldest first with the newest last, until Seen, which moves it to Earlier', async ($, on) => {
    const state = host(on)
    const ui = await panel($, state)

    await news($, { about: '#30', text: 'passed its review' })
    await state.clock.advance(60_000)
    await news($, { about: '#40', text: 'is ready to test' })

    expect(await under(ui, 'NEW')).toEqual(['▾ 14:00 #30 passed its review remark [ Seen ]', '▾ 14:01 #40 is ready to test remark [ Seen ]'])
    expect(state.statuses.at(-1)).toBe('orch · 1 running · 4 for you · 2 new')

    await ui.press({ key: 'seen' })

    expect((await titlesOf(ui))[0]).toBe('▾ NEW nothing new')
    expect(await under(ui, 'NEW')).toEqual(['▸ Earlier (2)'])
    expect(state.statuses.at(-1)).toBe('orch · 1 running · 4 for you · 0 new')

    await ui.press({ key: 'fold-new/Earlier' })

    expect(await under(ui, 'NEW')).toEqual(['▾ Earlier (2)', '▸ 14:01 #40 is ready to test remark', '▸ 14:00 #30 passed its review remark'])
    await ui.unmount()
  })

  test('each item has its own Seen, which moves that item to Earlier and leaves the others, and the one on the header moves the rest', async ($, on) => {
    const state = host(on)
    const ui = await panel($, state)
    const seenKeys = async () => (await keysOf(ui)).filter(key => key.startsWith('seen-'))

    await news($, { about: '#30', text: 'passed its review' }, { about: '#40', text: 'is ready to test' })
    await state.clock.advance(60_000)
    await news($, { about: '#50', text: 'is merged' })

    const [oldest, middle, newest] = await seenKeys()

    expect(await seenKeys()).toHaveLength(3)
    expect(oldest).toContain('#30')
    expect(middle).toContain('#40')
    expect(newest).toContain('#50')

    await ui.press({ key: middle ?? '' })

    expect(await under(ui, 'NEW')).toEqual(['▾ 14:00 #30 passed its review remark [ Seen ]', '▾ 14:01 #50 is merged remark [ Seen ]', '▸ Earlier (1)'])
    expect((await titlesOf(ui))[0]).toBe('▾ NEW since 14:00 (2) [ Seen ]')
    expect(state.statuses.at(-1)).toBe('orch · 1 running · 4 for you · 2 new')

    await ui.press({ key: 'fold-new/Earlier' })

    expect((await under(ui, 'NEW')).slice(-2)).toEqual(['▾ Earlier (1)', '▸ 14:00 #40 is ready to test remark'])

    await ui.press({ key: 'seen' })

    expect((await titlesOf(ui))[0]).toBe('▾ NEW nothing new')
    expect(await under(ui, 'NEW')).toEqual(['▾ Earlier (3)', '▸ 14:01 #50 is merged remark', '▸ 14:00 #30 passed its review remark', '▸ 14:00 #40 is ready to test remark'])
    expect(await seenKeys()).toEqual([])
    await ui.unmount()
  })

  test('an urgent item has its own Seen too, and stays in its place by its time', async ($, on) => {
    const state = host(on)
    const ui = await panel($, state)

    await $.tool.call({ tool: 'mcp__orch__news', tool_use_id: 'news-1', items: [{ about: '#30', text: 'lost work', urgent: 'damage' }] } as never)
    await state.clock.advance(60_000)
    await news($, { about: '#40', text: 'is ready to test' })

    expect(await under(ui, 'NEW')).toEqual(['▾ 14:00 damage: #30 lost work remark [ Seen ]', '▾ 14:01 #40 is ready to test remark [ Seen ]'])
    await ui.unmount()
  })

  test('that arrives while the user types leaves the field, its place and the words alone', async ($, on) => {
    const state = host(on)
    const ui = await panel($, state)
    const typing = (keys: string[]) => keys.indexOf('words')

    await ui.press({ key: 'problem-c1' })
    await ui.input({ key: 'words', text: 'The mess', kind: 'change' })
    const place = typing(await keysOf(ui))

    await news($, { about: '#30', text: 'passed its review' })
    await state.clock.advance(1)

    expect(await under(ui, 'NEW')).toHaveLength(1)
    expect(await linesOf(ui)).toContain('On c1: <The mess>')
    expect(typing(await keysOf(ui))).toBe(place)
    await ui.unmount()
  })

  test('that puts a row above the button with the focus gives the focus back to that button, and to no other', async () => {
    const focused: string[] = []
    const engine = { clock: { after: (_ms: number, run: () => void) => run() }, ui: { focus: async ({ key }: { key: string }) => void focused.push(key) } } as unknown as EngineInterface
    const draw = (keys: string[], isFocused = true) => keepFocus(engine, { type: 'Box', props: {}, children: keys.map(key => ({ type: 'Button', props: { key }, children: [] })) } as unknown as RenderElement, isFocused)

    noteFocus('ok-c1')
    draw(['words', 'send', 'ok-c1', 'ok-c2'])
    draw(['words', 'send', 'ok-c1', 'ok-c2', 'ok-c3'])

    expect(focused).toEqual([])

    draw(['words', 'send', 'seen', 'ok-c1', 'ok-c2'])

    expect(focused).toEqual(['ok-c1'])

    // The button is gone, or the keyboard is somewhere else: the focus is nobody's to give back.
    draw(['words', 'send', 'seen', 'ok-c2'])
    draw(['words', 'send', 'ok-c1'])
    noteFocus('ok-c1')
    draw(['words', 'send', 'seen', 'ok-c1'], false)

    expect(focused).toEqual(['ok-c1'])
    noteFocus(undefined)
  })

  test('that arrives while the user reads further down waits at the end of NEW, so that the text stays where it is', async ($, on) => {
    const state = host(on)
    const ui = await panel($, state)
    const scrolled = (offset: number) => ui.redraw({ ...PROPS, scroll: { offset, bodyRows: 40 } } as never)

    await news($, { about: '#30', text: 'passed its review' })
    await linesOf(ui)
    await scrolled(12)
    await state.clock.advance(1)
    await news($, { about: '#40', text: 'is ready to test' })

    expect(await under(ui, 'NEW')).toEqual(['▾ 14:00 #30 passed its review remark [ Seen ]'])
    expect((await linesOf(ui))[0]).toEndWith('1 more new, at the bottom of NEW')

    await scrolled(0)

    expect(await under(ui, 'NEW')).toEqual(['▾ 14:00 #30 passed its review remark [ Seen ]', '▾ 14:00 #40 is ready to test remark [ Seen ]'])
    expect((await linesOf(ui))[0]).not.toContain('more new')
    await ui.unmount()
  })

  test('the Seen of an item on screen while the user reads further down takes that item off, and the items that waited come in', async ($, on) => {
    const state = host(on)
    const ui = await panel($, state)
    const scrolled = (offset: number) => ui.redraw({ ...PROPS, scroll: { offset, bodyRows: 40 } } as never)

    await news($, { about: '#30', text: 'passed its review' })
    await linesOf(ui)
    await scrolled(12)
    await state.clock.advance(1)
    await news($, { about: '#40', text: 'is ready to test' })
    await ui.press({ key: (await keysOf(ui)).find(key => key.startsWith('seen-')) ?? '' })

    expect(await under(ui, 'NEW')).toEqual(['▾ 14:00 #40 is ready to test remark [ Seen ]', '▸ Earlier (1)'])
    expect((await linesOf(ui))[0]).not.toContain('more new')
    await ui.unmount()
  })

  test('a remark on a line that newer news replaced stays, and can be taken back', async ($, on) => {
    const state = host(on)
    const ui = await panel($, state)

    await news($, { about: '#30', text: 'passed its review' })
    await ui.press({ key: 'remark/#30/passed its review' })
    await ui.input({ key: 'words', text: 'Which one?' })
    await news($, { about: '#30', text: 'is merged' })

    expect(await under(ui, 'NEW')).toEqual(['▾ 14:00 #30 is merged remark [ Seen ]', 'Your remark on #30: Which one? [ Take back ]'])

    await ui.press({ key: (await keysOf(ui)).find(key => key.startsWith('back-')) ?? '' })

    expect(await under(ui, 'NEW')).toHaveLength(1)
    expect(await sendLine(ui)).toBe('nothing to send yet [ Send ]')
    await ui.unmount()
  })
})

describe('a narrow terminal', () => {
  const twenty = Array.from({ length: 20 }, (_, index) => `c${index + 1}`)

  test('with twenty cases every button is drawn at 40, 60 and 100 columns, and Send always fits', async ($, on) => {
    const state = host(on)
    state.files[file('tests', 'basket')] = testText('The basket', GROUP_PRS, twenty.map(id => caseText(id)))
    const ui = await panel($, state)
    const wide = await keysOf(ui)

    await ui.press({ key: 'all-ok' })
    expect(twenty.every(id => wide.includes(`ok-${id}`) && wide.includes(`problem-${id}`))).toBe(true)

    for (const [columns, label] of [
      [40, '[ Send and accept #21, #22 ]'],
      [60, '[ Send and accept #21, #22 ]'],
      [100, '[ Send and accept #21, #22 ]'],
    ] as const) {
      await ui.redraw({ ...PROPS, bodyColumns: columns } as never)

      expect(await keysOf(ui), `${columns}`).toEqual(wide)
      expect(await sendLine(ui)).toEndWith(label)
    }

    await ui.unmount()
  })

  test('every item of NEW keeps its Seen at 40, 60 and 100 columns, and the Seen of the header', async ($, on) => {
    const state = host(on)
    const ui = await panel($, state)

    await news($, { about: '#30', text: 'passed its review and waits for your code review before it can be merged' }, { about: '#40', text: 'is ready to test' })

    for (const columns of [40, 60, 100]) {
      await ui.redraw({ ...PROPS, bodyColumns: columns } as never)

      const seenKeys = (await keysOf(ui)).filter(key => key.startsWith('seen'))

      expect(seenKeys, `${columns}`).toHaveLength(3)
      expect(seenKeys[0], `${columns}`).toBe('seen')
    }

    await ui.unmount()
  })

  test('a question stays one row down to 40 columns, its label cut and not its mark', async ($, on) => {
    const label = 'Where the total of a basket goes when it holds more than one book'
    const state = host(on)
    state.files[file('questions', 'q4-total')] = TOTAL.replace('Where the total goes', label)
    const ui = await panel($, state)

    for (const columns of [40, 60, 100]) {
      await ui.redraw({ ...PROPS, bodyColumns: columns } as never)

      expect((await under(ui, 'FOR YOU'))[0], `${columns}`).toBe(`q4 ${label} blocks work [ Answer ]`)
      expect((await ui.find({ type: 'Text', text: /^q4 / }))?.props).toMatchObject({ wrap: 'truncate-end' })
      expect((await ui.find({ type: 'Text', text: 'blocks work' }))?.text).toBe('blocks work')
    }

    await ui.unmount()
  })

  test('a sent question has its button below the label at 40 columns, and beside it at 60', async ($, on) => {
    const state = host(on)
    const ui = await panel($, state)

    await ui.press({ key: 'question-q4-total' })
    const pane = await $.ui.mount({ plugin: 'orch', surface: 'terminal', component: 'Pane', requestId: 'orch-questions', props: { ...PROPS, title: 'Questions' } })
    await pane.press({ key: 'option-q4-total-0' })
    await send(ui, state)

    await ui.redraw({ ...PROPS, bodyColumns: 40 } as never)
    expect((await under(ui, 'FOR YOU')).slice(0, 2)).toEqual(['q4 Where the total goes blocks work', 'sent 14:00 [ Answer again ]'])

    await ui.redraw({ ...PROPS, bodyColumns: 60 } as never)
    expect((await under(ui, 'FOR YOU'))[0]).toBe('q4 Where the total goes blocks work sent 14:00 [ Answer again ]')
    await pane.unmount()
    await ui.unmount()
  })

  test('an approval keeps its mark when its title is cut off', async ($, on) => {
    const state = host(on)
    state.files[file('questions', 'q5-stop')] = STOP.replace('approve:', 'blocking: true\napprove:')
    const ui = await panel($, state, 'terminal', 40)
    const lines = await itemLines(ui, 'FOR YOU', 'q5')

    expect(lines.slice(0, 2)).toEqual(['▸ q5 Approve: The new stop commands blocks work', '[ Yes ] [ No ]'])
    expect((await ui.find({ type: 'Text', text: /^q5 Approve/ }))?.text).not.toContain('blocks work')
    await ui.unmount()
  })

  test('what is ready to send is said whole, shorter, or not at all, but never cut off', async ($, on) => {
    const state = host(on)
    const ui = await panel($, state)

    await ui.press({ key: 'all-ok' })

    for (const [columns, line] of [
      [60, '3 answers ready [ Send and accept #21, #22 ]'],
      [40, '3 ready [ Send and accept #21, #22 ]'],
      [34, '[ Send and accept #21, #22 ]'],
    ] as const) {
      await ui.redraw({ ...PROPS, bodyColumns: columns } as never)
      expect(await sendLine(ui)).toBe(line)
    }

    await ui.unmount()
  })

  test('the buttons of a case go on a line of their own when its title would get no room', async ($, on) => {
    const ui = await panel($, host(on), 'terminal', 40)

    expect((await itemLines(ui, 'LIVE TESTING', 'c1')).slice(0, 2)).toEqual(['▾ c1 Title of c1', '[ OK ] [ Problem ]'])
    await ui.unmount()
  })
})

describe('the buttons the opener made', () => {
  const button = (id: string, label: string, forCase: string): SavedButton => ({ id, label, about: `Does ${id}.`, case: forCase, on: './poke', off: null, effect: null, does: null, folder: '/home/u/test', commit: HEAD_22, isOnTried: true, triedAt: 1 })

  test('sit in the case they are for, also when it has another place, and those of the whole test above the cases', async ($, on) => {
    const buttons = [button('restart', 'Restart app', ''), button('slow', 'Slow line', 'c4'), button('mail', 'Mail server', 'Case 3')]
    const ui = await panel($, host(on, { stored: { [`buttons:${ROOT}`]: { opener: 'opener1', buttons, closed: [], states: {} } } }))
    const lines = await under(ui, 'LIVE TESTING')

    expect(lines[2]).toBe('[ Restart app ] see not run yet')
    expect(await itemLines(ui, 'LIVE TESTING', 'c4')).toContain('[ Slow line ] see not run yet')
    expect(await itemLines(ui, 'LIVE TESTING', 'c3')).toContain('[ Mail server ] see not run yet')
    expect(await itemLines(ui, 'LIVE TESTING', 'c1')).not.toContain('see')
    await ui.unmount()
  })
})

describe('the tests that are not on the checkout', () => {
  test('are under Work with their progress and their cases, which can be read there but not answered', async ($, on) => {
    const state = host(on, { stored: { [`folds:${ROOT}`]: { work: false, 'work/test receipt': false, 'work/c1': false } } })
    state.files[file('tests', 'receipt')] = RECEIPT
    const ui = await panel($, state)
    const lines = await under(ui, 'WORK')

    expect(lines).toContain('To test (1)')
    expect(lines).toContain('▾ A printed receipt 2 of 2 to do [ Test this ]')
    expect(lines).toContain('▾ c1 Title of c1')
    expect(lines).toContain('1. First step of c1.')

    await ui.press({ key: 'test-file-receipt' })
    await state.clock.advance(1)

    expect(state.prompts).toEqual([expect.stringContaining('PR #40:')])
    await ui.unmount()
  })
})

/** The texts drawn in italics, each with how far the box around it stands in. */
function italicsIn(node: unknown, indent = 0): { words: string; indent: number; wrap: unknown }[] {
  if (Array.isArray(node)) {
    return node.flatMap(part => italicsIn(part, indent))
  }

  if (typeof node !== 'object' || node === null || !('type' in node)) {
    return []
  }

  const { type, props = {}, children = [] } = node as { type: string; props?: Record<string, unknown>; children?: unknown[] }
  const wordsOf = (part: unknown): string =>
    typeof part === 'string' ? part : Array.isArray(part) ? part.map(wordsOf).join('') : wordsOf((part as { props?: { label?: string }; children?: unknown[] }).props?.label ?? (part as { children?: unknown[] }).children ?? [])

  return props.italic === true ? [{ words: wordsOf(children), indent, wrap: props.wrap }] : italicsIn(children, type === 'Box' ? Number(props.paddingLeft ?? 0) : indent)
}

const LONG_CHECK = 'You should see both orders, the newest first, in a file that opens at once and is named after the month you picked in the list on the left.'
const CHECKED_STEPS = [
  '1. Press Export.',
  `   *${LONG_CHECK}*`,
  '2. Press * on the keypad: *.csv is listed.',
  '3. Press Export again.',
  '   *You should see 3 * 4 = 12 in #21.*',
  '',
  '*Before the fix the file was empty.*',
].join('\n')

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: what to see stands in italics under its step, without its asterisks, and an old file keeps its See line`, async ($, on) => {
    const state = host(on)
    state.files[file('tests', 'basket')] = testText('The basket', GROUP_PRS, [['', '## c1 Saving', 'pr: 21', '', CHECKED_STEPS].join('\n'), caseText('c2')])
    const ui = await panel($, state, surface)

    expect(await itemLines(ui, 'LIVE TESTING', 'c1')).toEqual([
      '▾ c1 Saving [ OK ] [ Problem ]',
      '1. Press Export.',
      LONG_CHECK,
      '2. Press * on the keypad: *.csv is listed.',
      '3. Press Export again.',
      'You should see 3 * 4 = 12 in #21.',
      'Before the fix the file was empty.',
    ])
    expect(await itemLines(ui, 'LIVE TESTING', 'c2')).toContain('You should see: what c2 shows.')
    // The indent is the box's, so that a wrapped line keeps it.
    expect(italicsIn(await ui.drawn())).toEqual([
      { words: LONG_CHECK, indent: 3, wrap: 'wrap' },
      { words: 'You should see 3 * 4 = 12 in #21.', indent: 3, wrap: 'wrap' },
      { words: 'Before the fix the file was empty.', indent: 0, wrap: 'wrap' },
    ])
    await ui.unmount()
  })
}

const MERGE = '9'.repeat(40)
const MARKED_READY = [pr(21, 'Messages in the basket', HEAD_21, false), pr(22, 'Loading in the basket', HEAD_22, false), ...PRS.slice(2)]
const LEFT_BUTTON: SavedButton = { id: 'restart', label: 'Restart app', about: 'Restarts it.', case: '', on: './poke', off: null, effect: null, does: null, folder: '/home/u/test', commit: MERGE, isOnTried: true, triedAt: 1 }

/** The checkout left on a local merge of #21 and #22 after their test was accepted: its file is in done/, both PRs are ready. */
function leftOnAccepted(on: On, extra: Partial<Host> = {}): Host {
  const state = host(on, {
    commits: [MERGE, HEAD_22, HEAD_21],
    parents: [HEAD_21, HEAD_22],
    prs: MARKED_READY,
    stored: { [`buttons:${ROOT}`]: { opener: 'opener1', buttons: [LEFT_BUTTON], closed: [], states: {} } },
    ...extra,
  })
  state.files = { [`${DIR}/state.md`]: STATE_MD, [file('tests', 'done/basket')]: BASKET }

  return state
}

const textOf = async ($: any, args: string): Promise<string> => (await $.command.run({ command: 'orch', args } as never)).text

for (const surface of ['terminal', 'desktop'] as const) {
  describe(`${surface}: a checkout with nothing left to test`, () => {
    test('after the accept says so, with no Open, no buttons of that test and nothing beside the heading', async ($, on) => {
      const ui = await panel($, leftOnAccepted(on), surface)

      expect(await under(ui, 'LIVE TESTING')).toEqual(['Nothing to test now.'])
      expect(await titlesOf(ui)).toContain('▾ LIVE TESTING')
      expect(await textOf($, 'briefing')).toContain('**Live testing** Nothing to test now.\n')
      expect(await textOf($, 'testcases')).toBe('**Test cases**\n\nNothing to test now.')
      await ui.unmount()
    })

    test('offers the next ready test', async ($, on) => {
      const state = leftOnAccepted(on)
      state.files[file('tests', 'receipt')] = RECEIPT
      const ui = await panel($, state, surface)

      expect(await under(ui, 'LIVE TESTING')).toEqual(['Nothing to test now.', 'Next: A printed receipt [ Test this ]'])
      expect(await textOf($, 'briefing')).toContain('**Live testing** Nothing to test now. Next: A printed receipt\n')
      expect(await textOf($, 'testcases')).not.toContain('no cases written')
      await ui.unmount()
    })

    test('holds for a PR in a finished test that is still a draft, and for a ready PR in no test file', async ($, on) => {
      const state = leftOnAccepted(on, { prs: [PRS[0] as object, pr(22, 'Loading in the basket', HEAD_22, false), ...PRS.slice(2)] })
      state.files[file('tests', 'done/basket')] = testText('The basket', at(21, OLD_40), [caseText('c1', 'accepted 2026-12-20')])
      const ui = await panel($, state, surface)

      expect(await under(ui, 'LIVE TESTING')).toEqual(['Nothing to test now.'])
      await ui.unmount()
    })

    test('but a draft in no test file, open or finished, still has its cases to be written', async ($, on) => {
      const state = leftOnAccepted(on, { commits: [MERGE, HEAD_40, HEAD_21], parents: [HEAD_21, HEAD_40], stored: {} })
      const ui = await panel($, state, surface)

      expect(await under(ui, 'LIVE TESTING')).toEqual(['PR #40 [ Open ]', 'Print a receipt', 'No cases written yet.'])
      expect(await titlesOf(ui)).toContain('▾ LIVE TESTING #40')
      expect(await textOf($, 'testcases')).toBe('**Test cases**\n\n[#40](https://example.com/pull/40) Print a receipt: no cases written yet')
      expect(await textOf($, 'briefing')).toContain('**Live testing**\n- [#40](https://example.com/pull/40) Print a receipt: no cases written yet\n')
      await ui.unmount()
    })
  })
}
