import { expect, mock, test } from 'claude-code/testing'
import type { Mounted } from 'claude-code/testing'
import type { On } from 'claude-code'

import { linesOf, titlesOf, under } from './test-lines'

const PANE = {
  component: 'Pane',
  requestId: 'orch',
  props: { title: 'Orchestrator', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

/** `/orch <args>` as typed at the prompt. */
const orch = (args: string) => ({ command: 'orch', args }) as never

const PRS = JSON.stringify([
  { number: 12, title: 'Panel', url: 'https://github.com/o/r/pull/12', isDraft: true, headRefName: 'feat/panel', baseRefName: 'main', headRefOid: 'aaaa', reviewDecision: '' },
  { number: 9, title: 'Fix the login', url: 'https://github.com/o/r/pull/9', isDraft: false, headRefName: 'fix/x', baseRefName: 'main', headRefOid: 'bbbb', reviewDecision: '' },
])

const STATE_MD = [
  '## Testing now',
  '- #12: a size toggle and a hidden colours switch have been added',
  '## Questions',
  '- Merge #9 first?',
  '## Saved for later',
  '- Dark mode for the panel',
  '  detail that stays out of the panel',
].join('\n')

/** Someone else's open PR, which only the all-authors `gh pr list` lists. */
const THEIR_PR = JSON.stringify([
  { number: 30, title: 'Their change', url: 'https://github.com/o/r/pull/30', isDraft: false, headRefName: 'theirs', baseRefName: 'main', headRefOid: 'dddd', reviewDecision: '' },
])

/** The folds of a panel whose every section, PR, agent and group is open, as most tests look at what those hold. */
const UNFOLDED = (pullRequests: string, agents: unknown[]): Record<string, boolean> =>
  Object.fromEntries(
    [
      'work',
      'candidates',
      'next',
      'only',
      'saved',
      ...(JSON.parse(pullRequests) as { number: number }[]).map(pr => `work/#${pr.number}`),
      ...(agents as { id: string }[]).map(agent => `work/${agent.id}`),
      'work/group Deck loading',
      'work/group Search',
    ].map(key => [key, false]),
  )

/**
 * What the host answers beneath the plugin: a repo whose root checkout is detached at `head`
 * (PR #12's head by default), `main` at bbbb, one worktree on feat/panel.
 */
function host(
  on: On,
  options: {
    head?: string
    stateMd?: string
    agents?: unknown[]
    progress?: unknown
    /** The walkthrough mod's `walked` state, as it would hold it; left out of `options`, no such mod is installed. */
    walked?: unknown
    /** The slash commands the session lists; `throws` for a listing that fails. Default: the built-ins and `/orch`. */
    commands?: string[] | 'throws'
    /** Collects the commands the plugin runs on its own. */
    ran?: { command: string; args: string }[]
    /** Makes running a command of another plugin fail. */
    isRunFailing?: boolean
    /** Collects the toasts. */
    toasts?: string[]
    /** Collects every status line text the plugin sets (`undefined` when it clears the line). */
    statuses?: (string | undefined)[]
    /** The parents `git rev-list --parents` answers for the root checkout's head, as when it is a local merge; default none, an ordinary commit. */
    mergeParents?: string[]
    /** The commits `git rev-list <head> --not origin/<base>` answers for a local merge, its own commits off the base; default the head and its parents. */
    mergeCommits?: string[]
    /** The lines `git rev-list --parents <head> --not origin/<base>` answers, `<sha> <parents>` each: the commits off the base of an ordinary commit at the tip; default the head's own line. */
    offBase?: string[]
    /** The commits in the history of the root checkout's head, as full shas, for `git rev-list --max-count=1 <heads> --not <head>`; default none. */
    history?: string[]
    /** Commits git knows that are not in that history; a head in neither list is unknown to git, and the command fails. */
    elsewhere?: string[]
    /** The branch checked out in the one worktree, `agent-a1`'s; default `feat/panel`. */
    worktreeBranch?: string
    /** Files the plugin can read besides the rules and state.md, by absolute path (CLAUDE.md and the like). */
    files?: Record<string, string>
    /** The open PRs `gh pr list --author` answers, as JSON; default `PRS`. */
    pullRequests?: string
    /** Collects the prompts the plugin submits, with whether they were sent as the user's own words. */
    prompts?: { text: string; asUser: boolean }[]
    /** Makes sending a prompt fail. */
    isSubmitFailing?: boolean
    /** Where the clock starts, in milliseconds; default 0. */
    now?: number
    /** What `$.store` holds, by key, from an earlier session; the plugin's writes land in it too, so a test reads them back. */
    store?: Record<string, unknown>
    /** Makes reading the folds, or writing and deleting them or the accepts, throw in the store; the rest of the store works. */
    brokenStore?: 'get' | 'set' | 'accepts'
    /** The repository root `git rev-parse` answers; default `/repo`. */
    root?: string
    /** Makes `gh pr list` fail (a non-zero exit), as when gh is not logged in. */
    isGhFailing?: boolean
    /** Reads the panel's snapshot as it was kept before a reload that added Up next and Only you: with the older `overview` and without them. */
    isSnapshotOld?: boolean
    /** Called with each command line the plugin runs, before it is answered. */
    onRun?: (command: string) => void
    /** The patch-id `orch-patch-id` prints for a rev (the accepted sha as the panel asks, or a head), by rev; a rev left out fails, as when its objects are missing. */
    patchIds?: Record<string, string>
    /** Each agent's own conversation `$.session.messages({ agentId })` answers, by agent id; an agent left out is denied. */
    messages?: Record<string, unknown[]>
    /** What `orch-memory` answers: its stdout, or its whole answer; `never` for one that hangs, `late` for one stopped at its time limit. Default: nothing to say. */
    memory?: string | { exitCode: number; stdout: string; stderr: string } | 'never' | 'late'
    /** The modification time `$.fs.stat` answers for a file of `files`, by absolute path; any other path is missing. */
    stats?: Record<string, number>
  } = {},
): ReturnType<typeof mock.clock> {
  const clock = mock.clock(on, { now: options.now ?? 0 })
  if (options.isSnapshotOld) {
    on('state.get', async ($, e, next) => {
      const result = (await next(e)) as { value?: { value?: Record<string, unknown> | null; version: number } }
      const asked = e as { plugin?: string; key?: string }

      if (asked.plugin !== 'orch' || asked.key !== 'snapshot' || !result.value?.value) {
        return result as never
      }

      const { upNext: _upNext, onlyYou: _onlyYou, ...old } = result.value.value
      const overview = { done: { date: '2026-10-22', items: ['Linux packages merged'] }, running: ['Old running job'], next: { note: null, items: ['Old next'] }, onlyYou: ['Old only you'] }

      return { value: { ...result.value, value: { ...old, overview } } } as never
    })
  }
  // The store, in memory like `mock.store`, over a record the test can read; the panel's folds can be made to fail on their own.
  const stored = options.store ?? {}
  stored[`folds:${options.root ?? '/repo'}`] ??= UNFOLDED(options.pullRequests ?? PRS, options.agents ?? [{ id: 'a1' }])
  const failsFold = (key: string, call: 'get' | 'set') =>
    (key.startsWith('folds:') && options.brokenStore === call) || (key.startsWith('accepts:') && options.brokenStore === 'accepts' && call === 'set')
  on('store.get', (_$, e) => {
    if (failsFold(e.key, 'get')) {
      throw new Error('store unavailable')
    }

    return { value: stored[e.key] }
  })
  on('store.set', (_$, e) => {
    if (failsFold(e.key, 'set')) {
      throw new Error('store unavailable')
    }

    stored[e.key] = e.value

    return { value: undefined }
  })
  on('store.delete', (_$, e) => {
    if (failsFold(e.key, 'set')) {
      throw new Error('store unavailable')
    }

    delete stored[e.key]

    return { value: undefined }
  })
  on('store.keys', () => ({ value: Object.keys(stored) }))
  if ('walked' in options) {
    on('state.get', async ($, e, next) => {
      const asked = e as { plugin?: string; key?: string }

      if (asked.plugin !== 'walkthrough' || asked.key !== 'walked') {
        return next(e)
      }

      if (options.walked === 'throws') {
        throw new Error('no such plugin')
      }

      return { value: { value: options.walked, version: 1 } } as never
    })
  }
  on('command.list', () => {
    if (options.commands === 'throws') {
      throw new Error('no command list')
    }

    return { value: (options.commands ?? ['orch', 'compact']).map(name => ({ name, description: '', source: 'plugin' })) } as never
  })
  on('command.run', (_$, e) => {
    options.ran?.push({ command: e.command, args: e.args })

    if (options.isRunFailing) {
      throw new Error('cannot run')
    }

    return { text: '' }
  })
  // The progress mod's `agents` state, as it would hold it; left out of `options`, no such mod is installed.
  if ('progress' in options) {
    on('state.get', async ($, e, next) => {
      if ((e as { plugin?: string }).plugin !== 'progress') {
        return next(e)
      }

      if (options.progress === 'throws') {
        throw new Error('no such plugin')
      }

      // An answer without the `{ value, version }` shape: reading `.value` off it fails in the plugin.
      if (options.progress === 'no answer') {
        return { value: undefined } as never
      }

      return { value: { value: options.progress, version: 1 } } as never
    })
  }
  if ('messages' in options) {
    on('session.messages', (_$, e) => {
      const agentId = (e as { agentId?: string }).agentId ?? ''
      const rows = options.messages?.[agentId]

      return { value: rows ?? { deny: `no agent ${agentId}` } } as never
    })
  }
  if ('stats' in options) {
    on('fs.stat', (_$, e) => {
      const path = String((e as { path?: string }).path)
      const mtimeMs = options.stats?.[path]

      if (mtimeMs === undefined) {
        throw new Error(`ENOENT: ${path}`)
      }

      return { value: { kind: 'file', size: (options.files?.[path] ?? '').length, mtimeMs, isLink: false } } as never
    })
  }
  on('session.cwd', () => ({ value: options.root ?? '/repo' }))
  on('process.run', ($, e) => {
    const command = e.argv.join(' ')
    options.onRun?.(command)

    if (command.includes('orch-memory')) {
      if (options.memory === 'late') {
        throw new Error('timed out')
      }

      if (options.memory === 'never') {
        return new Promise<never>(() => undefined)
      }

      const answer = typeof options.memory === 'object' ? options.memory : { exitCode: 0, stdout: options.memory ?? '', stderr: '' }

      return { value: { ...answer, isStdoutTruncated: false, isStderrTruncated: false } }
    }

    if (command.includes('orch-patch-id')) {
      const id = options.patchIds?.[e.argv.at(-1) ?? '']

      return { value: { exitCode: id === undefined ? 1 : 0, stdout: id === undefined ? '' : `${id}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }

    if (command.startsWith('git rev-list --max-count=1 ')) {
      const heads = e.argv.slice(3, e.argv.indexOf('--not'))
      const isIn = (list: string[] | undefined, head: string) => (list ?? []).some(sha => sha.startsWith(head))
      const unknown = heads.some(head => !isIn(options.history, head) && !isIn(options.elsewhere, head))
      const outside = heads.filter(head => !isIn(options.history, head))

      return {
        value: {
          exitCode: unknown ? 128 : 0,
          stdout: unknown || outside.length === 0 ? '' : `${outside[0]}\n`,
          stderr: unknown ? 'fatal: bad revision\n' : '',
          isStdoutTruncated: false,
          isStderrTruncated: false,
        },
      }
    }

    const stdout = command.includes('rev-parse')
      ? `${options.root ?? '/repo'}/.git\n`
      : command.includes('rev-list --parents') && command.includes('--not')
        ? `${(options.offBase ?? [[options.head ?? 'aaaa', ...(options.mergeParents ?? [])].join(' ')]).join('\n')}\n`
        : command.includes('rev-list --parents')
          ? `${[options.head ?? 'aaaa', ...(options.mergeParents ?? [])].join(' ')}\n`
          : command.includes('rev-list')
            ? `${(options.mergeCommits ?? [options.head ?? 'aaaa', ...(options.mergeParents ?? [])]).join('\n')}\n`
            : command.includes('worktree')
              ? `worktree /repo\nHEAD ${options.head ?? 'aaaa'}\ndetached\n\nworktree /repo/.claude/worktrees/agent-a1\nHEAD cccc\nbranch refs/heads/${options.worktreeBranch ?? 'feat/panel'}\n`
              : command.includes('for-each-ref')
                ? 'main bbbb\norigin/main bbbb\n'
                : command.includes('--author')
                  ? (options.pullRequests ?? PRS)
                  : THEIR_PR
    const exitCode = options.isGhFailing && command.startsWith('gh ') ? 1 : 0

    return { value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.read', ($, e) => {
    const path = String(e.path)

    if (options.files !== undefined && path in options.files) {
      return { value: options.files[path] ?? '' }
    }

    return { value: path.endsWith('state.md') ? (options.stateMd ?? STATE_MD) : path.endsWith('walkthrough.md') ? '# walkthrough rules' : '# orch rules' }
  })
  on('prompt.submit', (_$, e) => {
    if (options.isSubmitFailing) {
      throw new Error('busy')
    }

    options.prompts?.push({ text: e.text, asUser: (e.origin as { asUser?: boolean }).asUser === true })

    return { text: e.text }
  })
  on('agent.list', () => ({
    value: (options.agents ?? [{ id: 'a1', type: 'orch:worker', description: 'build the panel', status: 'running' }]) as never,
  }))
  on('agent.offer', () => ({ isOffered: true }))
  on('attribution.text', ($, e) => ({ text: e.text }))
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.focus', () => ({ value: {} }) as never)
  on('ui.close', () => ({ value: undefined }))
  on('ui.status', (_$, e) => {
    options.statuses?.push(e.text)

    return { value: undefined }
  })
  on('ui.toast', (_$, e) => {
    options.toasts?.push(e.text)

    return { value: undefined }
  })

  return clock
}

const offer = (agent: string) => ({ agent, description: '', source: 'plugin', provider: { plugin: 'orch', tier: 'user' } }) as never

test('the orch agents and the blank attribution exist only while the mode is on', async ($, on) => {
  host(on)

  expect((await $.agent.offer(offer('orch:worker'))).isOffered).toBe(false)
  expect((await $.agent.offer(offer('Explore'))).isOffered).toBe(true)
  expect((await $.attribution.text({ kind: 'commit', text: 'Co-Authored-By: x' })).text).toBe('Co-Authored-By: x')

  const on1 = await $.command.run(orch(''))

  expect(on1.text).toBe('Orchestrator mode on.')
  expect(on1.context?.[0]).toContain('# orch rules')
  expect((await $.agent.offer(offer('orch:worker'))).isOffered).toBe(true)
  expect((await $.attribution.text({ kind: 'commit', text: 'Co-Authored-By: x' })).text).toBe('')

  await $.command.run(orch('off'))

  expect((await $.agent.offer(offer('orch:worker'))).isOffered).toBe(false)
})

test('/orch stop hands the model the stop steps and leaves the mode on; with the mode off there is nothing to stop', async ($, on) => {
  host(on)

  const idle = await $.command.run(orch('stop'))

  expect(idle.text).toContain('nothing to stop')
  expect(idle.context).toBeUndefined()

  await $.command.run(orch(''))

  const stopped = await $.command.run(orch('stop'))

  expect(stopped.text).toContain('finish their jobs')
  expect(stopped.text).toContain("It's safe to quit")
  expect(stopped.context).toHaveLength(1)
  expect(stopped.context?.[0]).toContain('The user ran /orch stop.')
  expect(stopped.context?.[0]).toContain('/rules/orch.md')
  expect(stopped.context?.[0]).toContain('finish the job it started')
  expect(stopped.context?.[0]).not.toContain('TaskStop')
  expect(stopped.context?.[0]).toContain('full handover')
  expect(stopped.context?.[0]).toContain('safe to quit')
  expect((await $.agent.offer(offer('orch:worker'))).isOffered).toBe(true)
})

test('/orch stop now, in any case and spacing, hands the model the immediate stop steps and leaves the mode on', async ($, on) => {
  host(on)

  const idle = await $.command.run(orch('stop now'))

  expect(idle.text).toContain('nothing to stop')
  expect(idle.context).toBeUndefined()

  await $.command.run(orch(''))

  for (const args of ['stop now', ' Stop   NOW ']) {
    const stopped = await $.command.run(orch(args))

    expect(stopped.text).toContain('Stopping now')
    expect(stopped.text).toContain("It's safe to quit")
    expect(stopped.context).toHaveLength(1)
    expect(stopped.context?.[0]).toContain('The user ran /orch stop now.')
    expect(stopped.context?.[0]).toContain('TaskStop every running agent')
  }

  expect((await $.agent.offer(offer('orch:worker'))).isOffered).toBe(true)
})

test('a word after stop other than now is an unknown argument and starts no turn', async ($, on) => {
  const prompts: { text: string; asUser: boolean }[] = []
  const clock = host(on, { prompts })

  await $.command.run(orch(''))
  await clock.advance(1)

  for (const args of ['stop later', 'stop now please', 'stopnow']) {
    const answer = await $.command.run(orch(args))
    await clock.advance(1)

    expect(answer.text).toContain(`Unknown argument "${args}"`)
    expect(answer.context).toBeUndefined()
  }

  expect(prompts).toHaveLength(1)
})

test('/orch continue turns the mode on with the rules and the continue steps; with the mode already on it adds the steps alone', async ($, on) => {
  host(on)

  const started = await $.command.run(orch('continue'))

  expect(started.text).toBe('Orchestrator mode on. Continuing.')
  expect(started.context).toHaveLength(2)
  expect(started.context?.[0]).toContain('# orch rules')
  expect(started.context?.[1]).toContain('/orch continue')
  expect(started.context?.[1]).toContain('/rules/orch.md')
  expect(started.context?.[1]).toContain('## In flight')
  expect((await $.agent.offer(offer('orch:worker'))).isOffered).toBe(true)
  expect((await $.attribution.text({ kind: 'commit', text: 'Co-Authored-By: x' })).text).toBe('')

  const again = await $.command.run(orch('continue'))

  expect(again.text).toBe('Continuing.')
  expect(again.context).toEqual([started.context?.[1]])
  expect((await $.agent.offer(offer('orch:worker'))).isOffered).toBe(true)
})

test('/orch, /orch stop, /orch stop now and /orch continue start a turn that runs their steps; off, panel and a stop with the mode off start none', async ($, on) => {
  const prompts: { text: string; asUser: boolean }[] = []
  const clock = host(on, { prompts })
  const run = async (args: string) => {
    await $.command.run(orch(args))
    await clock.advance(1)
  }

  await run('stop')
  await run('stop now')

  expect(prompts).toEqual([])

  await run('')

  expect(prompts).toEqual([{ text: 'Orchestrator mode is on: load the memory, run the sweep, then announce it.', asUser: true }])

  await run('panel')
  await run('stop')
  await run('stop now')

  expect(prompts.slice(1)).toEqual([
    { text: 'Stop the orchestrator work: run the /orch stop steps.', asUser: true },
    { text: 'Stop the orchestrator work: run the /orch stop now steps.', asUser: true },
  ])

  await run('off')
  await run('continue')

  expect(prompts.slice(3)).toEqual([{ text: 'Pick the orchestrator work up: run the /orch continue steps now.', asUser: true }])
})

test('the panel and /orch briefing read what comes next from next.md', async ($, on) => {
  host(on, { files: { '/repo/.ai/orchestrator/next.md': '## Up next\n- Start the website step\n\n## Saved for later\n- Offline mode\n- A print view\n' } })

  await $.command.run(orch(''))
  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })
  const drawn = JSON.stringify(await ui.drawn())

  expect(drawn).toContain('Start the website step')
  expect(drawn).toContain('Offline mode')
  expect(drawn).toContain('Dark mode for the panel')
  expect((await $.command.run(orch('briefing'))).text).toContain('1 up next')
  expect((await $.command.run(orch('briefing'))).text).toContain('3 saved for later')
})

const OPEN_MIGRATIONS = 'copy /repo/.ai/orchestrator/archive/before-0001-one\nopen /mods/orch/migrations/0001-one.md\nopen /mods/orch/migrations/0002-two.md\n'

test('/orch with open migrations hands them over after the rules, and its turn starts with them', async ($, on) => {
  const prompts: { text: string; asUser: boolean }[] = []
  const commands: string[] = []
  const clock = host(on, { prompts, memory: OPEN_MIGRATIONS, onRun: command => commands.push(command) })

  const started = await $.command.run(orch(''))
  await clock.advance(1)

  expect(started.text).toBe('Orchestrator mode on.')
  expect(started.context).toHaveLength(2)
  expect(started.context?.[0]).toContain('# orch rules')
  expect(started.context?.[1]).toContain('/mods/orch/migrations/0001-one.md, /mods/orch/migrations/0002-two.md')
  expect(prompts.map(prompt => prompt.text)).toEqual([expect.stringContaining('run the open migrations first')])
  expect(commands.filter(command => command.includes('orch-memory'))).toEqual([expect.stringMatching(/\/bin\/orch-memory start \/repo$/)])
})

test('/orch continue with open migrations runs them before it picks the work up', async ($, on) => {
  const prompts: { text: string; asUser: boolean }[] = []
  const clock = host(on, { prompts, memory: OPEN_MIGRATIONS })

  const started = await $.command.run(orch('continue'))
  await clock.advance(1)

  expect(started.context).toHaveLength(3)
  expect(started.context?.[1]).toContain('Open migrations')
  expect(started.context?.[2]).toContain('/orch continue')
  expect(prompts.map(prompt => prompt.text)).toEqual([expect.stringContaining('Run the open migrations first')])
})

test('a project used with a newer mod, or whose files cannot be copied, starts a turn that changes nothing', async ($, on) => {
  const prompts: { text: string; asUser: boolean }[] = []
  const options: Parameters<typeof host>[1] = { prompts, memory: 'newer 0099-later\n' }
  const clock = host(on, options)

  const newer = await $.command.run(orch(''))
  await clock.advance(1)

  options.memory = { exitCode: 1, stdout: 'problem the copy could not be made: disk full\n', stderr: '' }

  const uncopied = await $.command.run(orch('continue'))
  await clock.advance(1)

  expect(newer.context?.at(-1)).toContain('0099-later')
  expect(uncopied.context).toHaveLength(1)
  expect(uncopied.context?.[0]).toContain('disk full')
  expect(prompts).toHaveLength(2)

  for (const prompt of prompts) {
    expect(prompt.text).toContain('change nothing')
  }
})

test('what the tidy at the start moved is a toast, and nothing the model reads', async ($, on) => {
  const toasts: string[] = []
  host(on, { toasts, memory: 'moved 3 log entries of 2026-02 to archive/log-2026-02.md\n' })

  const started = await $.command.run(orch(''))

  expect(started.context).toHaveLength(1)
  expect(toasts).toEqual(['orch tidied its files: 3 log entries of 2026-02 to archive/log-2026-02.md'])
})

test('a check of the files that fails or crashes leaves the start as it is, and says so in a toast', async ($, on) => {
  const toasts: string[] = []
  host(on, { toasts, memory: { exitCode: 1, stdout: '', stderr: 'not supported here: python3\n' } })

  const started = await $.command.run(orch(''))

  expect(started.context).toHaveLength(1)
  expect(toasts).toEqual([expect.stringContaining('not supported here: python3')])
})

test('a check of the files that takes too long is left to the model, and the start goes on', async ($, on) => {
  const prompts: { text: string; asUser: boolean }[] = []
  const clock = host(on, { prompts, memory: 'late' })

  const started = await $.command.run(orch(''))
  await clock.advance(1)

  expect(started.context).toHaveLength(2)
  expect(started.context?.[1]).toContain('/bin/orch-memory start /repo')
  expect(prompts.map(prompt => prompt.text)).toEqual([expect.stringContaining('Orchestrator mode')])
})

test('a compaction tidies the files beside it: of the main conversation, while the mode is on, and without waiting for it', async ($, on) => {
  const commands: string[] = []
  const options: Parameters<typeof host>[1] = { onRun: command => commands.push(command) }
  const clock = host(on, options)

  const messages = [{ role: 'user', text: 'hello', toolUses: [] }]
  const compact = (more: Record<string, unknown>) => $.session.compact({ trigger: 'auto', messages, ...more } as never)
  const tidies = async () => {
    await clock.advance(5)

    return commands.filter(command => command.endsWith('/bin/orch-memory tidy /repo')).length
  }

  on('session.compact', () => ({ messages }) as never)

  await compact({})
  expect(await tidies()).toBe(0)

  await $.command.run(orch(''))
  await compact({ agentId: 'a1' })
  await compact({ trigger: 'precompute' })
  expect(await tidies()).toBe(0)

  options.memory = 'never'
  await compact({})
  expect(await tidies()).toBe(1)
})

test('/orch tidy hands the model its steps and starts a turn; with the mode off it does nothing', async ($, on) => {
  const prompts: { text: string; asUser: boolean }[] = []
  const clock = host(on, { prompts })

  const off = await $.command.run(orch('tidy'))
  await clock.advance(1)

  expect(off.text).toContain('Run /orch first')
  expect(off.context).toBeUndefined()
  expect(prompts).toHaveLength(0)

  await $.command.run(orch(''))

  const tidied = await $.command.run(orch('tidy'))
  await clock.advance(1)

  expect(tidied.context).toHaveLength(1)
  expect(tidied.context?.[0]).toContain('/rules/upkeep.md')
  expect(prompts.at(-1)?.text).toContain('/orch tidy steps')
})

test('/orch agents sets a count or edge, hands the model its note and starts a turn; with the mode off it does nothing', async ($, on) => {
  const prompts: { text: string; asUser: boolean }[] = []
  const clock = host(on, { prompts })
  const run = async (args: string) => {
    const answer = await $.command.run(orch(args))
    await clock.advance(1)

    return answer
  }

  const idle = await run('agents 5')

  expect(idle.text).toBe('Orchestrator mode is off. Run /orch first, then /orch agents 5.')
  expect(idle.context).toBeUndefined()
  expect(prompts).toEqual([])
  expect((await $.agent.offer(offer('orch:worker'))).isOffered).toBe(false)

  await run('')

  const raised = await run('agents 8')

  expect(raised.text).toBe('Agents: at most 8 at once.')
  expect(raised.context).toHaveLength(1)
  expect(raised.context?.[0]).toContain('/orch agents 8.')
  expect(raised.context?.[0]).toContain('/rules/orch.md')
  expect(raised.context?.[0]).toContain('with fewer than 8 agents running, dispatch more')
  expect(prompts.slice(1)).toEqual([{ text: 'The agent count changed: record it and act on it now.', asUser: true }])

  const lowered = await run('Agents  2')

  expect(lowered.text).toBe('Agents: at most 2 at once.')
  expect(lowered.context?.[0]).toContain('let every running agent finish and start nothing new until fewer than 2 run')
  expect(lowered.context?.[0]).toContain('Stop none.')

  const edge = await run('agents EDGE')

  expect(edge.text).toBe('Agents: edge, paced to the usage windows.')
  expect(edge.context).toHaveLength(1)
  expect(edge.context?.[0]).toContain('/orch agents edge.')
  expect(edge.context?.[0]).toContain('run unattended on orch-pace')
  expect(edge.context?.[0]).toContain('"dispatch: pause" start nothing new')
  expect(prompts).toHaveLength(4)
  expect((await $.agent.offer(offer('orch:worker'))).isOffered).toBe(true)
})

test('/orch agents with no count, zero, a negative or a word says how to use it and starts no turn', async ($, on) => {
  const prompts: { text: string; asUser: boolean }[] = []
  const clock = host(on, { prompts })

  await $.command.run(orch(''))
  await clock.advance(1)

  const usage = 'Use /orch agents <N> (1 or more) or /orch agents edge.'

  for (const [args, said] of [
    ['agents', 'No agent count given.'],
    ['agents 0', '"0" is no agent count.'],
    ['agents -3', '"-3" is no agent count.'],
    ['agents 2.5', '"2.5" is no agent count.'],
    ['agents many', '"many" is no agent count.'],
  ] as const) {
    const answer = await $.command.run(orch(args))
    await clock.advance(1)

    expect(answer.text).toBe(`${said} ${usage}`)
    expect(answer.context).toBeUndefined()
  }

  expect(prompts).toHaveLength(1)
})

for (const [line, shown] of [
  ['Agents: 5', 'Running (1/5)'],
  ['Agents: edge (since 2026-12-10)', 'Running (1, edge)'],
] as const) {
  test(`the Running heading reads the line "${line}" above the first heading of state.md as ${shown}`, async ($, on) => {
    host(on, { stateMd: `${line}\n${STATE_MD}` })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

    expect((await ui.findAll({ type: 'Text', text: /^Running/ })).map(item => item.text)).toEqual([shown])
  })
}

test('a turn that cannot be started leaves the command answer and its context, and says so in a toast', async ($, on) => {
  const toasts: string[] = []
  const clock = host(on, { isSubmitFailing: true, toasts })

  const answer = await $.command.run(orch('continue'))
  await clock.advance(1)

  expect(answer.text).toBe('Orchestrator mode on. Continuing.')
  expect(answer.context).toHaveLength(2)
  expect(toasts).toEqual(['orch: could not start a turn for /orch continue; send any message to go on'])
})

test('an unknown /orch argument lists stop, stop now, continue and agents', async ($, on) => {
  host(on)

  const answer = (await $.command.run(orch('halt'))).text

  expect(answer).toContain('Unknown argument "halt"')
  expect(answer).toContain('/orch stop [now]')
  expect(answer).toContain('/orch continue')
  expect(answer).toContain('/orch agents <N|edge>')
})

test('/orch on is in the description and the argument hint of the command, and in the answer to an unknown argument', async ($, on) => {
  host(on)
  let registered: { description: string; argumentHint?: string } | undefined
  on('command.register', (_$, e) => {
    registered = e as never

    return { value: { command: 'orch' } }
  })
  on('tool.register', () => ({ value: undefined }) as never)
  on('ui.panes', () => ({ value: [] }) as never)
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  expect(registered?.description).toContain('/orch or /orch on turns it on')
  expect(registered?.argumentHint).toContain('[on|off|')
  expect((await $.command.run(orch('halt'))).text).toContain('Use /orch, /orch on, /orch off,')
})

test('the panel shows the PR under test, running agents, PRs in progress, ready for code review and to test, worktrees, questions and saved items', async ($, on) => {
  host(on)
  await $.command.run(orch(''))

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await testingText(ui)).toContain('a size toggle and a hidden colours switch have been added')
    expect(await ui.find({ type: 'Text', text: /build the panel/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Fix the login/ })).toBeDefined()
    // #12 is checked out in the worktree of the running agent a1: in progress, not to test.
    expect(await ui.find({ type: 'Text', text: /^In progress \(1\)$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^To test/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /FOR YOU \(2\)/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Merge #9 first\?/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /SAVED FOR LATER \(1\)/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Dark mode for the panel/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /detail that stays out/ })).toBeUndefined()
    await ui.unmount()
  }
})

/** The PRs of the tests by number, as the panel names one that is ready for code review by its number alone. */
const TITLE_OF: Record<string, string> = { 9: 'Fix the login', 12: 'Panel', 30: 'Their change' }

/** The panel's PR rows by the group of Work they sit in, with its count; the PRs ready for code review are those under For you. */
async function prGroups(ui: Pick<Mounted, 'drawn'>): Promise<Record<string, { count: number; titles: string[] }>> {
  const ready = (await under(ui, 'FOR YOU')).flatMap(line => {
    const number = /^[▾▸] #(\d+) Ready for code review/.exec(line)?.[1]

    return number === undefined ? [] : [TITLE_OF[number] ?? number]
  })
  const none = { count: 0, titles: [] as string[] }
  const groups: Record<string, { count: number; titles: string[] }> = { 'In progress': none, 'Ready for code review': { count: ready.length, titles: ready }, 'To test': none }
  let current = ''

  for (const line of await under(ui, 'WORK')) {
    const heading = /^(Running|In progress|Accepted|To test|Waiting|Worktrees) \((\d+)/.exec(line)
    const title = /^[▾▸] #\d+ (.*?)(?: ◀ testing)?(?: \[| accepted at|$)/.exec(line)?.[1]

    if (heading !== null) {
      current = heading[1] ?? ''
      groups[current] = { count: Number(heading[2]), titles: [] }
    } else if (title !== undefined) {
      groups[current]?.titles.push(title)
    }
  }

  return groups
}

/** What stands under Live testing, on one line. */
const testingText = async (ui: Pick<Mounted, 'drawn'>): Promise<string> => (await under(ui, 'LIVE TESTING')).join(' ')

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a draft PR whose branch is in a running agent's worktree is in progress, not to test`, async ($, on) => {
    // Agent a1 runs in worktree agent-a1, which has feat/panel (PR #12, a draft) checked out.
    host(on)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const groups = await prGroups(ui)

    expect(groups['In progress']).toEqual({ count: 1, titles: ['Panel'] })
    expect(groups['To test']).toEqual({ count: 0, titles: [] })
    expect(groups['Ready for code review']).toEqual({ count: 1, titles: ['Fix the login'] })
    await ui.unmount()
  })

  test(`${surface}: a ready PR whose branch is in a running agent's worktree is in progress, not ready for code review`, async ($, on) => {
    // The same agent now has fix/x (PR #9, ready) checked out: it opened the PR and keeps working on it.
    host(on, { worktreeBranch: 'fix/x' })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const groups = await prGroups(ui)

    expect(groups['In progress']).toEqual({ count: 1, titles: ['Fix the login'] })
    expect(groups['Ready for code review']).toEqual({ count: 0, titles: [] })
    expect(groups['To test']).toEqual({ count: 1, titles: ['Panel'] })
    await ui.unmount()
  })

  test(`${surface}: Work has the agents first, then what they work on, and only the groups that hold something`, async ($, on) => {
    host(on)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect((await under(ui, 'WORK')).filter(line => /^[A-Z][a-z ]+ \(/.test(line))).toEqual(['Running (1)', 'In progress (1)', 'Worktrees (1)'])
    await ui.unmount()
  })

  test(`${surface}: with no agent running, or only one with another worktree, the ready and to-test split is as it was`, async ($, on) => {
    const options = { agents: [] as unknown[] }
    host(on, options)
    await $.command.run(orch(''))

    for (const agents of [[], [{ id: 'a2', type: 'orch:worker', description: 'another job', status: 'running' }]]) {
      options.agents = agents

      const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
      const groups = await prGroups(ui)

      expect(groups['In progress']).toEqual({ count: 0, titles: [] })
      expect(groups['Ready for code review']).toEqual({ count: 1, titles: ['Fix the login'] })
      expect(groups['To test']).toEqual({ count: 1, titles: ['Panel'] })
      await ui.unmount()
    }
  })

  for (const [branch, title, group] of [
    ['feat/panel', 'Panel', 'To test'],
    ['fix/x', 'Fix the login', 'Ready for code review'],
  ] as const) {
    test(`${surface}: ${title} goes back to ${group} once its agent has finished, and in progress again while it runs`, async ($, on) => {
      const running = { id: 'a1', type: 'orch:worker', description: 'build the panel', status: 'running' }
      const options = { worktreeBranch: branch, agents: [running] }
      const clock = host(on, options)
      await $.command.run(orch(''))

      const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

      expect((await prGroups(ui))['In progress']).toEqual({ count: 1, titles: [title] })

      // The agent reports: `$.agent.list()` still lists it for a while, as done, and the panel stops counting it.
      options.agents = [{ ...running, status: 'completed' }]
      await clock.advance(5_000)

      const finished = await prGroups(ui)

      expect(finished['In progress']).toEqual({ count: 0, titles: [] })
      expect(finished[group]?.titles).toContain(title)

      // Resumed with SendMessage, it runs again in the same worktree.
      options.agents = [running]
      await clock.advance(5_000)

      expect((await prGroups(ui))['In progress']).toEqual({ count: 1, titles: [title] })
      await ui.unmount()
    })
  }
}

/**
 * Agent a1 opened #9 from its worktree and ended its turn on a CI wait it sent to the background: the host lists it as
 * waiting until it wakes for that command's end. `output` is what the command has written so far.
 */
function waitingOnCi(output: string, overrides: { agents?: unknown[]; messages?: Record<string, unknown[]>; now?: number } = {}) {
  const path = '/tmp/claude/repo/session/tasks/b1.output'
  const started = `Command running in background with ID: b1. Output is being written to: ${path}. You will be notified when it completes.`

  return {
    path,
    options: {
      worktreeBranch: 'fix/x',
      agents: overrides.agents ?? [{ id: 'a1', type: 'orch:worker', description: 'fix the login', status: 'waiting' }],
      messages: overrides.messages ?? {
        a1: [
          { role: 'user', text: 'Fix the login', toolUses: [] },
          { role: 'assistant', text: '', toolUses: [{ tool_use_id: 't1', tool: 'Bash', input: { command: 'gh pr checks 9', run_in_background: true }, text: started }] },
          { role: 'assistant', text: 'Pushed; I report once CI is green.', toolUses: [] },
        ],
      },
      files: { [path]: output } as Record<string, string>,
      stats: { [path]: 0 } as Record<string, number>,
      now: overrides.now ?? 0,
    },
  }
}

const CI_DONE = 'Flatpak (x64)\tpass\n\n[exited with code 0]\n'

test('a waiting agent whose background command ended long ago and that never woke for it holds no PR in progress', async ($, on) => {
  // The command ended at 0 and it is an hour later: the agent's wake never came, so nothing will move #9 now.
  host(on, waitingOnCi(CI_DONE, { now: 60 * 60_000 }).options)
  await $.command.run(orch(''))

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })
  const groups = await prGroups(ui)

  expect(groups['In progress']).toEqual({ count: 0, titles: [] })
  expect(groups['Ready for code review']?.titles).toContain('Fix the login')
  await ui.unmount()
})

test('a waiting agent holds its PR in progress while its background command runs, and for a moment after it ends', async ($, on) => {
  const { path, options } = waitingOnCi('waiting for Flatpak\n')
  const clock = host(on, options)
  await $.command.run(orch(''))

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  expect((await prGroups(ui))['In progress']).toEqual({ count: 1, titles: ['Fix the login'] })

  // Still running ten minutes on.
  await clock.advance(10 * 60_000)

  expect((await prGroups(ui))['In progress']).toEqual({ count: 1, titles: ['Fix the login'] })

  // It ends: the engine wakes the agent for that in a moment, so the PR stays in progress a while.
  options.files[path] = CI_DONE
  options.stats[path] = 10 * 60_000
  await clock.advance(5_000)

  expect((await prGroups(ui))['In progress']).toEqual({ count: 1, titles: ['Fix the login'] })

  // No wake came: the wait is over.
  await clock.advance(5 * 60_000)

  const over = await prGroups(ui)

  expect(over['In progress']).toEqual({ count: 0, titles: [] })
  expect(over['Ready for code review']?.titles).toContain('Fix the login')
  await ui.unmount()
})

for (const [why, overrides] of [
  ['its conversation cannot be read', { messages: {} }],
  ['it sent nothing to the background, so it waits on something else', { messages: { a1: [{ role: 'assistant', text: 'Waiting.', toolUses: [] }] } }],
  [
    'an agent of its own still runs',
    {
      agents: [
        { id: 'a1', type: 'orch:worker', description: 'fix the login', status: 'waiting' },
        { id: 'c1', type: 'Explore', description: 'look around', status: 'running', parentId: 'a1' },
      ],
    },
  ],
] as const) {
  test(`a waiting agent keeps its PR in progress when ${why}`, async ($, on) => {
    host(on, waitingOnCi(CI_DONE, { ...overrides, now: 60 * 60_000 } as never).options)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

    expect((await prGroups(ui))['In progress']).toEqual({ count: 1, titles: ['Fix the login'] })
    await ui.unmount()
  })
}

test('the status line counts what waits for the user, without the PRs in progress', async ($, on) => {
  const statuses: (string | undefined)[] = []
  const running = { id: 'a1', type: 'orch:worker', description: 'build the panel', status: 'running' }
  const options = { statuses, worktreeBranch: 'fix/x', agents: [running] }
  const clock = host(on, options)

  await $.command.run(orch(''))

  // #9 is the only ready PR, and agent a1 is still working on it: only the question waits.
  expect(statuses.at(-1)).toBe('orch · 1 running · 1 for you · 0 new')

  options.agents = [{ ...running, status: 'completed' }]
  await clock.advance(5_000)

  expect(statuses.at(-1)).toBe('orch · 0 running · 2 for you · 0 new')

  options.agents = [running]
  await clock.advance(5_000)

  expect(statuses.at(-1)).toBe('orch · 1 running · 1 for you · 0 new')
})

test('the status line still counts a ready PR that no running agent works on, and a draft in progress is not counted either way', async ($, on) => {
  const statuses: (string | undefined)[] = []

  // a1 works on the draft #12; #9 is ready and nobody works on it.
  host(on, { statuses })
  await $.command.run(orch(''))

  expect(statuses.at(-1)).toBe('orch · 1 running · 2 for you · 0 new')
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the panel lists the to-do items numbered in the order written, after the PRs and the old questions, with PR numbers linked`, async ($, on) => {
    host(on, {
      stateMd: [
        STATE_MD,
        '## To do',
        '1. Test #12 on the test checkout: click the size toggle',
        '- Review and merge #9, then #77',
        '3) Answer question 1',
      ].join('\n'),
    })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const links = await ui.findAll({ type: 'Link', text: /^#/ })

    expect((await under(ui, 'FOR YOU')).filter(line => /^▾ \d/.test(line))).toEqual([
      '▾ 1. Merge #9 first? remark',
      '▾ 2. Test #12 on the test checkout: click the size toggle remark',
      '▾ 3. Review and merge #9, then #77 remark',
      '▾ 4. Answer question 1 remark',
    ])
    // The first is that of the PR ready for code review; #77 is no open PR and stays text.
    expect(links.slice(0, 4).map(link => [link.props.label, link.props.href])).toEqual([
      ['#9', 'https://github.com/o/r/pull/9'],
      ['#9', 'https://github.com/o/r/pull/9'],
      ['#12', 'https://github.com/o/r/pull/12'],
      ['#9', 'https://github.com/o/r/pull/9'],
    ])
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the panel links the PR under test and the PR of each worktree, and shows no directory`, async ($, on) => {
    host(on)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const links = await ui.findAll({ type: 'Link' })
    const prLinks = links.filter(link => String(link.props.label ?? '').startsWith('PR #'))

    expect(prLinks.map(link => [link.props.label, link.props.href])).toEqual([
      ['PR #12', 'https://github.com/o/r/pull/12'],
      ['PR #12', 'https://github.com/o/r/pull/12'],
    ])
    expect(await ui.find({ type: 'Text', text: /feat\/panel/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /worktrees\/agent-a1/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /Drafts|Station|detached/ })).toBeUndefined()
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the panel says nothing is under test when the root checkout is on main`, async ($, on) => {
    host(on, { head: 'bbbb' })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /Nothing to test now: the test checkout is on main/ })).toBeDefined()
    expect(await testingButtons(ui)).toEqual([])
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the PR under test can be someone else\'s, and a summary written for another PR is left out`, async ($, on) => {
    host(on, { head: 'dddd' })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const testing = await testingText(ui)

    expect(testing).toContain('Their change')
    expect(testing).not.toContain('size toggle')
    expect(await ui.find({ type: 'Link', text: 'PR #30' })).toBeDefined()
    await ui.unmount()
  })
}

/** The testing line's own buttons (Open, Accept and Problem found), by key: the rows of the PR groups carry others. */
const testingButtons = async (ui: Pick<Mounted, 'findAll'>) => (await buttonsOf(ui)).filter(button => /^(?:open|accept-now|problem)-/.test(button))

/** The state.md the orchestrator writes while it tests PRs #12 and #9 together: the Testing now line names `pr`. */
const testingTogether = (line: string) => ['## Testing now', line, '## Questions', '- Merge #9 first?'].join('\n')

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a root checkout detached at a local merge of PR heads shows the PR the Testing now line names, with its buttons`, async ($, on) => {
    // eeee is no PR's head; its parents are the heads of #12 (aaaa) and #9 (bbbb).
    host(on, { head: 'eeee', mergeParents: ['aaaa', 'bbbb'], stateMd: testingTogether('- #9: the login form has been fixed') })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const testing = await testingText(ui)

    expect(testing).toContain('the login form has been fixed')
    expect(testing).not.toContain('size toggle')
    expect(await ui.findAll({ type: 'Link', text: 'PR #9' })).toHaveLength(1)
    expect(await testingButtons(ui)).toEqual(['open-9:Open', 'accept-now-9:Accept', 'problem-9:Problem found'])
    expect(await ui.find({ type: 'Text', text: /Nothing to test now/ })).toBeUndefined()
    await ui.unmount()
  })

  test(`${surface}: a merge checkout with the Testing now line naming the first parent's PR shows that one`, async ($, on) => {
    host(on, { head: 'eeee', mergeParents: ['bbbb', 'aaaa'] })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    // STATE_MD names #12, the second parent: it wins over the first parent, #9.
    expect(await testingText(ui)).toContain('a size toggle and a hidden colours switch have been added')
    expect(await testingButtons(ui)).toEqual(['open-12:Open', 'accept-now-12:Accept', 'problem-12:Problem found'])
    await ui.unmount()
  })

  test(`${surface}: a merge checkout whose Testing now line names no parent's PR shows the first parent's PR with its title`, async ($, on) => {
    host(on, { head: 'eeee', mergeParents: ['aaaa', 'bbbb'], stateMd: testingTogether('- #77: left over from an earlier checkout') })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const testing = await testingText(ui)

    expect(testing).toContain('Panel')
    expect(testing).not.toContain('left over')
    expect(await testingButtons(ui)).toEqual(['open-12:Open', 'accept-now-12:Accept', 'problem-12:Problem found'])
    await ui.unmount()
  })

  test(`${surface}: a merge checkout of someone else's PR is found through the all-authors list`, async ($, on) => {
    host(on, { head: 'eeee', mergeParents: ['cccc', 'dddd'] })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await testingText(ui)).toContain('Their change')
    expect(await ui.find({ type: 'Link', text: 'PR #30' })).toBeDefined()
    await ui.unmount()
  })

  for (const [why, mergeParents] of [
    ['a merge whose parents are no PR head', ['cccc', 'ffff']],
    ['a commit with one parent', ['ffff']],
    ['a commit with no parent', []],
  ] as const) {
    test(`${surface}: ${why} is a checkout on no open PR`, async ($, on) => {
      host(on, { head: 'eeee', mergeParents: [...mergeParents] })
      await $.command.run(orch(''))

      const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

      expect(await ui.find({ type: 'Text', text: /Nothing to test now: the test checkout is on no open PR \(eeee\)/ })).toBeDefined()
      expect(await testingButtons(ui)).toEqual([])
      await ui.unmount()
    })
  }

  for (const [why, head] of [
    ['is a PR head', 'aaaa'],
    ['is on main', 'bbbb'],
  ] as const) {
    test(`${surface}: the parents are not read when the head ${why}`, async ($, on) => {
      const commands: string[] = []

      host(on, { head, mergeParents: ['cccc', 'dddd'], onRun: command => commands.push(command) })
      await $.command.run(orch(''))

      const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

      await ui.unmount()

      expect(commands.filter(command => command.includes('rev-list'))).toEqual([])
    })
  }

  test(`${surface}: a merge checkout reads its parents once, and its own commits off the base once, with local git commands`, async ($, on) => {
    const commands: string[] = []

    host(on, { head: 'eeee', mergeParents: ['aaaa', 'bbbb'], onRun: command => commands.push(command) })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.unmount()

    expect(commands.filter(command => command.includes('rev-list'))).toEqual(['git rev-list --parents -n1 eeee', 'git rev-list eeee --not origin/main'])
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the panel header says when the content last changed, not when it was last read`, async ($, on) => {
    const options = { stateMd: STATE_MD }
    const clock = host(on, options)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const header = () => ui.find({ type: 'Text', text: /^repo · changed / })

    expect((await header())?.text).toBe('repo · changed just now')

    // Refreshes at 60s, 120s, ... read the same git, gh and state.md: the header counts on from the first read.
    await clock.advance(5 * 60_000)

    expect((await header())?.text).toBe('repo · changed 5 min ago')

    await clock.advance(55 * 60_000)

    expect((await header())?.text).toBe('repo · changed 1 h ago')

    options.stateMd = `${STATE_MD}\n- Another thing to decide`
    await clock.advance(60_000)

    expect((await header())?.text).toBe('repo · changed just now')
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a change in the running agents also resets the header`, async ($, on) => {
    const options = { agents: [{ id: 'a1', type: 'orch:worker', description: 'build the panel', status: 'running' }] }
    const clock = host(on, options)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await clock.advance(10 * 60_000)

    expect((await ui.find({ type: 'Text', text: /^repo · / }))?.text).toBe('repo · changed 10 min ago')

    options.agents = []
    await clock.advance(5_000)

    expect((await ui.find({ type: 'Text', text: /^repo · / }))?.text).toBe('repo · changed just now')
    await ui.unmount()
  })
}

/**
 * The load under test made old by a newer load of the mod: once `replace()` is called, `orch.loadId` reads as the id
 * the newer load's `session.start` wrote after /reload-plugins. The engine keeps an old load running, timers and all,
 * while a hook of it is still in flight (an agent's long Bash call), so the old load is what these tests drive.
 * `writes` collects the orch values written from then on.
 */
function newerLoad(on: On): { replace: () => void; writes: string[] } {
  const writes: string[] = []
  let isReplaced = false

  on('state.get', async ($, e, next) => {
    const asked = e as { plugin?: string; key?: string }

    return isReplaced && asked.plugin === 'orch' && asked.key === 'loadId' ? ({ value: { value: 'newer-load', version: 1_000 } } as never) : next(e)
  })
  on('state.set', async ($, e, next) => {
    const written = e as { plugin?: string; key?: string }

    if (isReplaced && written.plugin === 'orch') {
      writes.push(String(written.key))
    }

    return next(e)
  })

  return { replace: () => void (isReplaced = true), writes }
}

test('a load that /reload-plugins replaced stops its refreshes, so it never writes its snapshot over the new load', async ($, on) => {
  const load = newerLoad(on)
  const options = { stateMd: STATE_MD, agents: [{ id: 'a1', type: 'orch:worker', description: 'build the panel', status: 'running' }] }
  const clock = host(on, options)
  await $.command.run(orch(''))

  load.replace()
  // Both kinds of refresh would have something to write: state.md and the running agents changed.
  options.stateMd = `${STATE_MD}\n- Another thing to decide`
  options.agents = []
  await clock.advance(5 * 60_000)

  expect(load.writes).toEqual([])
})

test('a refresh under way when a newer load takes over does not write what it read', async ($, on) => {
  const load = newerLoad(on)
  let isTakingOver = false
  // The newer load claims the session while this one waits on gh.
  const options = {
    stateMd: STATE_MD,
    onRun: (command: string) => {
      if (isTakingOver && command.includes('--author')) {
        load.replace()
      }
    },
  }
  const clock = host(on, options)
  await $.command.run(orch(''))

  isTakingOver = true
  options.stateMd = `${STATE_MD}\n- Another thing to decide`
  await clock.advance(60_000)

  expect(load.writes).toEqual([])
})

test('a brief block sent twice nudges the orchestrator once', async ($, on) => {
  host(on)
  const session = mock.session(on)
  on('tool.call', () => ({ result: { status: 'async_launched' } }) as never)
  await $.command.run(orch(''))
  const rule = 'Tests run on the throwaway database the setup command prints, never the shared testing database. Never restart the shared container; tell the orchestrator instead.'
  const dispatch = (task: string) =>
    $.tool.call({ tool: 'Agent', tool_use_id: task, description: task, prompt: `${task}\n\n${rule}`, subagent_type: 'orch:worker' } as never)

  await dispatch('one')
  await dispatch('two')
  await dispatch('three')

  const nudges = session.appended().filter(row => JSON.stringify(row.message).includes('Agent candidate'))

  expect(nudges).toHaveLength(1)
})

const BLOCK_A =
  'Captured audio never touches disk, not even in tests or debug builds. See PRIVACY.md for what that means for fixtures, logs and crash dumps, and how to build the test inputs in memory.'
const BLOCK_B =
  'PRs are squash-merged, so the PR title becomes the commit release-please reads. A PR that breaks the public API must mark it with an exclamation mark after the type, or the version bump is wrong.'
const BLOCK_C =
  'AI and agent helper files are never committed: CLAUDE.md, CLAUDE.local.md, AGENTS.md, .claude/ and anything similar. Exclude them locally through .git/info/exclude, never through .gitignore.'
const BLOCK_D =
  'Tests run on the throwaway database the setup command prints, never the shared testing database. Never restart the shared container; tell the orchestrator instead. Kill a stopped run inside it.'

/** Sends the same briefs to an agent; `Agent candidate` notes the orchestrator got are what the test reads. */
function dispatcher($: any, on: On, ...blocks: string[]) {
  const session = mock.session(on)
  on('tool.call', () => ({ result: { status: 'async_launched' } }) as never)

  return {
    nudges: () => session.appended().filter(row => JSON.stringify(row.message).includes('Agent candidate')),
    send: async (task: string, agent = 'walkthrough:guide') => {
      await $.tool.call({ tool: 'Agent', tool_use_id: task, description: task, prompt: `${task}\n\n${blocks.join('\n\n')}`, subagent_type: agent } as never)
    },
  }
}

test('blocks that are text of the repo CLAUDE.md, CLAUDE.local.md, an import or the user CLAUDE.md never become candidates', async ($, on) => {
  mock.env(on, { HOME: '/home/me' })
  host(on, {
    files: {
      '/repo/CLAUDE.md': `# Repo\n\n${BLOCK_A}\n\nSee @docs/rules.md for the rest.`,
      '/repo/docs/rules.md': `## Rules\n\n${BLOCK_B}`,
      '/repo/CLAUDE.local.md': BLOCK_C,
      '/home/me/.claude/CLAUDE.md': BLOCK_D,
    },
  })
  const { nudges, send } = dispatcher($, on, BLOCK_A, BLOCK_B, BLOCK_C, BLOCK_D)

  await $.command.run(orch(''))
  await send('one')
  await send('two')
  await send('three', 'orch:worker')

  expect(nudges()).toHaveLength(0)
})

test('a block that is not in any CLAUDE.md still nudges, next to ones that are', async ($, on) => {
  host(on, { files: { '/repo/CLAUDE.md': BLOCK_A } })
  const { nudges, send } = dispatcher($, on, BLOCK_A, BLOCK_D)

  await $.command.run(orch(''))
  await send('one', 'orch:worker')
  await send('two', 'orch:worker')

  const rows = nudges().map(row => JSON.stringify(row.message))

  expect(rows).toHaveLength(1)
  expect(rows[0]).toContain('Tests run on the throwaway database')
  expect(rows[0]).not.toContain('Captured audio')
})

test('a CLAUDE.md edited after a block was counted stops it counting, and /orch clears it from the panel', async ($, on) => {
  const options: { files: Record<string, string> } = { files: {} }
  host(on, options)
  const { nudges, send } = dispatcher($, on, BLOCK_A)

  await $.command.run(orch(''))
  await send('one', 'orch:worker')
  await send('two', 'orch:worker')

  expect(nudges()).toHaveLength(1)

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  expect(await ui.find({ type: 'Text', text: /AGENT CANDIDATES \(1\)/ })).toBeDefined()
  await ui.unmount()

  options.files = { '/repo/CLAUDE.md': BLOCK_A }
  await $.command.run(orch(''))

  const after = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANE })

  expect(await after.find({ type: 'Text', text: /AGENT CANDIDATES/ })).toBeUndefined()
  await after.unmount()
})

test('a CLAUDE.md that cannot be read, or an environment that cannot be asked, leaves counting as it was', async ($, on) => {
  host(on)
  const { nudges, send } = dispatcher($, on, BLOCK_D)

  await $.command.run(orch(''))
  await send('one', 'orch:worker')
  await send('two', 'orch:worker')

  expect(nudges()).toHaveLength(1)
})

/** S1's list at one moment of a real run, as the progress mod keeps it: `tasks` with `subject`, the fourth one running. */
const S1_TASKS = [
  { subject: 'Read plan; git init + .git/info/exclude', activeForm: 'Initialising repo and exclude list', status: 'completed' },
  { subject: 'Scaffold SvelteKit via sv into scratch, move in; adapter-static, base paths', activeForm: 'Scaffolding SvelteKit', status: 'completed' },
  { subject: 'Install deps; scripts incl. setup, build:company, build:personal, dev:personal', activeForm: 'Installing deps and scripts', status: 'completed' },
  { subject: 'app.css tokens, app.html (data-site + motion script), hooks', activeForm: 'Writing tokens, app.html, hooks', status: 'in_progress' },
  ...['Contracts', 'Stub sections', 'build-variant.mjs, CI, README', 'CLAUDE.md', 'Local checks', 'Commit and push', 'Watch CI', 'Final steps'].map(subject => ({
    subject,
    activeForm: `Doing ${subject}`,
    status: 'pending',
  })),
]
const S1 = { id: 'a9f72b74344c911c4', type: 'orch:worker', description: 'S1: repo init, scaffold, CI, dual deploy', status: 'running' }
const S2 = { id: 'a2', type: 'orch:worker', description: 'S2: another job', status: 'running' }

test('a running agent shows its current task and place in its progress list under its line', async ($, on) => {
  host(on, {
    agents: [S1, S2],
    progress: [
      { id: 'main', description: 'main', type: '', isDone: false, tasks: [{ subject: 'Brief S1', status: 'in_progress' }] },
      { id: S1.id, description: S1.description, type: S1.type, isDone: false, tasks: S1_TASKS },
    ],
  })
  await $.command.run(orch(''))

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    // S2 has no list, and main's list is no agent's line: neither adds a counter.
    expect((await under(ui, 'WORK')).slice(0, 7)).toEqual([
      'Running (2)',
      '▾ ● S1: repo init, scaffold, CI, dual deploy 4/12',
      'orch:worker · Writing tokens, app.html, hooks',
      'remark',
      '▾ ● S2: another job',
      'orch:worker',
      'remark',
    ])
    await ui.unmount()
  }
})

/** The agent's line and nothing from a task list: what the panel drew before it read the progress mod. */
async function expectNoTaskLines(ui: Pick<Mounted, 'find' | 'findAll'>): Promise<void> {
  expect(await ui.find({ type: 'Text', text: /build the panel/ })).toBeDefined()
  expect(await ui.findAll({ type: 'Text', text: /\d+\/\d+/ })).toHaveLength(0)
  expect(await ui.find({ type: 'Text', text: /Running \(1\)/ })).toBeDefined()
  expect((await ui.findAll({ type: 'Text' })).filter(item => item.props.color === 'error')).toHaveLength(0)
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the panel is as before while the progress mod is not installed`, async ($, on) => {
    // No `progress` option: nothing answers for that plugin's state, as in a session without the mod.
    host(on)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await expectNoTaskLines(ui)
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the panel is as before when the progress mod has no list for the agent, or its state is unreadable or of another shape`, async ($, on) => {
    const options: { progress?: unknown } = {}
    host(on, options)
    await $.command.run(orch(''))

    const cases = [
      undefined,
      [],
      [{ id: 'main', tasks: [{ subject: 'Brief', status: 'in_progress' }] }],
      [{ id: 'a1', tasks: [] }],
      [{ id: 'a1' }, { id: 'a1', tasks: 'x' }, null, 7],
      'garbage',
      { agents: [{ id: 'a1', tasks: [{ subject: 'One', status: 'in_progress' }] }] },
      'throws',
      'no answer',
    ]

    for (const progress of cases) {
      options.progress = progress

      const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

      await expectNoTaskLines(ui)
      await ui.unmount()
    }
  })
}

/** The walkthrough mod's `walked` state for the two PRs of `PRS` (#12 at aaaa, #9 at bbbb), keyed as that mod keys it. */
const WALKED = {
  '/repo#9': { repoRoot: '/repo', pr: 9, sha: 'bbbb', approvedSha: 'bbbb', at: 1 },
  '/repo#12': { repoRoot: '/repo', pr: 12, sha: 'old1', at: 1 },
}
const WITH_WALKTHROUGH = ['orch', 'compact', 'walkthrough']

/** The panel's words and buttons that belong to the walkthrough mod. */
async function walkSigns(ui: Pick<Mounted, 'findAll'>): Promise<{ marks: string[]; buttons: (string | undefined)[] }> {
  return {
    marks: (await ui.findAll({ type: 'Text', text: /^\s*walked/ })).map(item => item.text?.trim() ?? ''),
    buttons: (await ui.findAll({ type: 'Button', text: 'walk' })).map(item => item.key),
  }
}

test('with the walkthrough mod installed, each PR row shows walked or walked (stale) and a walk button that runs /walkthrough', async ($, on) => {
  const ran: { command: string; args: string }[] = []
  host(on, { walked: WALKED, commands: WITH_WALKTHROUGH, ran })
  await $.command.run(orch(''))

  for (const surface of ['terminal', 'desktop'] as const) {
    ran.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    // #9 is ready for code review and was walked at its head; #12 is in progress (agent a1 works on it), below it, and was walked at an older head.
    expect(await walkSigns(ui)).toEqual({ marks: ['walked', 'walked (stale)'], buttons: ['walk-9', 'walk-12'] })
    expect(await ui.find({ type: 'Text', text: /Fix the login/ })).toBeDefined()

    await ui.press({ key: 'walk-9' })
    await ui.press({ key: 'walk-12' })

    expect(ran).toEqual([
      { command: 'walkthrough', args: '9' },
      { command: 'walkthrough', args: '12' },
    ])
    await ui.unmount()
  }
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a PR walked at an older head whose patch is unchanged reads walked`, async ($, on) => {
    const same = 'a'.repeat(40)

    host(on, { walked: WALKED, commands: WITH_WALKTHROUGH, patchIds: { old1: same, aaaa: same } })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await walkSigns(ui)).toEqual({ marks: ['walked', 'walked'], buttons: ['walk-9', 'walk-12'] })
    await ui.unmount()
  })

  test(`${surface}: a PR walked at an older head whose patch changed stays walked (stale)`, async ($, on) => {
    host(on, { walked: WALKED, commands: WITH_WALKTHROUGH, patchIds: { old1: 'a'.repeat(40), aaaa: 'b'.repeat(40) } })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await walkSigns(ui)).toEqual({ marks: ['walked', 'walked (stale)'], buttons: ['walk-9', 'walk-12'] })
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a PR the walkthrough mod has no mark for gets the button and no mark`, async ($, on) => {
    host(on, { walked: {}, commands: WITH_WALKTHROUGH })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await walkSigns(ui)).toEqual({ marks: [], buttons: ['walk-9', 'walk-12'] })
    await ui.unmount()
  })
}

test('while the walkthrough mod is not installed the panel has no walk button and no mark', async ($, on) => {
  // No `walked` option and no `walkthrough` command: nothing answers for that plugin, as in a session without the mod.
  host(on)
  await $.command.run(orch(''))

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await walkSigns(ui)).toEqual({ marks: [], buttons: [] })
    expect((await ui.findAll({ type: 'Button' })).filter(item => item.key?.startsWith('walk-'))).toHaveLength(0)
    expect(await ui.find({ type: 'Text', text: /Fix the login/ })).toBeDefined()
    expect((await ui.findAll({ type: 'Text' })).filter(item => item.props.color === 'error')).toHaveLength(0)
    await ui.unmount()
  }
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: without the walkthrough command the panel ignores marks that are left over`, async ($, on) => {
    host(on, { walked: WALKED })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await walkSigns(ui)).toEqual({ marks: [], buttons: [] })
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a command list that cannot be read counts as no walkthrough mod, and the panel still draws`, async ($, on) => {
    host(on, { walked: WALKED, commands: 'throws' })
    const started = await $.command.run(orch(''))
    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(started.text).toBe('Orchestrator mode on.')
    expect(started.context?.[0]).not.toContain('# walkthrough rules')
    expect(await walkSigns(ui)).toEqual({ marks: [], buttons: [] })
    expect(await ui.find({ type: 'Text', text: /Fix the login/ })).toBeDefined()
    expect((await ui.findAll({ type: 'Text' })).filter(item => item.props.color === 'error')).toHaveLength(0)
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: with the walkthrough command but unreadable or misshapen marks, the rows have the button and no mark`, async ($, on) => {
    const options: { walked?: unknown; commands: string[] } = { commands: WITH_WALKTHROUGH }
    host(on, options)
    await $.command.run(orch(''))

    const cases = [undefined, null, [], 'garbage', 7, { '/repo#9': 'x' }, { '/repo#9': { sha: 3 } }, { '/other#9': { sha: 'bbbb' } }, 'throws']

    for (const walked of cases) {
      options.walked = walked

      const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

      expect(await walkSigns(ui)).toEqual({ marks: [], buttons: ['walk-9', 'walk-12'] })
      expect((await ui.findAll({ type: 'Text' })).filter(item => item.props.color === 'error')).toHaveLength(0)
      await ui.unmount()
    }
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the walk button appears once a refresh finds the walkthrough command, and goes when it is gone`, async ($, on) => {
    const options: { walked: unknown; commands: string[] } = { walked: WALKED, commands: ['orch', 'compact'] }
    const clock = host(on, options)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect((await walkSigns(ui)).buttons).toEqual([])

    // The walkthrough mod registers its command at its own session start, after orch's first read.
    options.commands = WITH_WALKTHROUGH
    await clock.advance(60_000)

    expect((await walkSigns(ui)).buttons).toEqual(['walk-9', 'walk-12'])

    options.commands = ['orch', 'compact']
    await clock.advance(60_000)

    expect(await walkSigns(ui)).toEqual({ marks: [], buttons: [] })
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a walk that cannot start says so in a toast`, async ($, on) => {
    const toasts: string[] = []
    host(on, { walked: WALKED, commands: WITH_WALKTHROUGH, isRunFailing: true, toasts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'walk-9' })

    expect(toasts).toEqual(['orch: could not start the walkthrough of #9'])
    await ui.unmount()
  })
}

test('/orch hands over the walkthrough rules only while the walkthrough command exists', async ($, on) => {
  const options: { commands: string[] } = { commands: WITH_WALKTHROUGH }
  host(on, options)

  const withMod = (await $.command.run(orch(''))).context ?? []

  expect(withMod).toHaveLength(1)
  expect(withMod[0]).toContain('# orch rules')
  expect(withMod[0]).toContain('# walkthrough rules')
  expect(withMod[0]?.indexOf('# orch rules')).toBeLessThan(withMod[0]?.indexOf('# walkthrough rules') ?? -1)

  options.commands = ['orch', 'compact']

  const without = (await $.command.run(orch(''))).context ?? []

  expect(without).toHaveLength(1)
  expect(without[0]).toContain('# orch rules')
  expect(without[0]).not.toContain('# walkthrough rules')
  expect(without[0]).not.toContain('walkthrough')
})

// --- The PR buttons: Accept, Test this, Problem found, Status and Stop, on a line of their own under the row. ---

const HEAD_12 = 'aaaaaaaaaaaa1111111111111111111111111111'
const HEAD_9 = 'bbbbbbbbbbbb2222222222222222222222222222'

/** `PRS` with full-length heads (a PR left out of `heads` has none). */
const withHeads = (heads: Record<number, string>) =>
  JSON.stringify((JSON.parse(PRS) as { number: number }[]).map(pr => ({ ...pr, headRefOid: heads[pr.number] ?? '' })))

const LONG_HEADS = withHeads({ 12: HEAD_12, 9: HEAD_9 })

/** The pane as the person drew it into the keyboard: its buttons can be tabbed to and Esc hands the keyboard back. */
const FOCUSED_PANE = { ...PANE, props: { ...PANE.props, isFocused: true } } as const
const WIDE_PANE = { ...PANE, props: { ...PANE.props, isFocused: true, bodyColumns: 120 } } as const

/** #12 (draft, the PR under test) is in progress while agent a1 works on it, #9 is ready for code review. */
const BUTTONS_IN_PROGRESS = { pullRequests: LONG_HEADS, head: HEAD_12 }
/** With no agent running #12 is to test, and still the PR under test. */
const BUTTONS_TO_TEST = { ...BUTTONS_IN_PROGRESS, agents: [] }

const HOLD_STATE_MD = ['## Testing now', '- #12: a size toggle and a hidden colours switch have been added', '## Hold', '- #9: waiting on #12 to be tested', '- #12: the migration PR is not merged'].join('\n')
/** #12 to test, and held. */
const HELD_TO_TEST = { ...BUTTONS_TO_TEST, stateMd: HOLD_STATE_MD }

const REVIEW_9 = `PR #9: code review accepted at ${HEAD_9.slice(0, 12)}; merge it in merge order (only if its head is still ${HEAD_9.slice(0, 12)}).`
const MARKED_9 = `PR #9: code review accepted at ${HEAD_9.slice(0, 12)}; post a comment marking it checked, then merge it in merge order (only if its head is still ${HEAD_9.slice(0, 12)}).`
/** The prompt of Send with this as its only item. */
const BRIEFED = (text: string) => `Briefing: my reactions to 1 item.\n\n${text}`
const TESTED_12 = `PR #12: tested and works as intended at ${HEAD_12.slice(0, 12)}; mark it ready.`

/** Each Button the panel draws, in document order, as `key:label`. */
async function buttonsOf(ui: Pick<Mounted, 'findAll'>): Promise<string[]> {
  return (await ui.findAll({ type: 'Button' })).filter(item => !/^(?:fold-|remark\/|send$)/.test(item.key ?? '')).map(item => `${item.key}:${item.props.label ?? item.text}`)
}

/** The ring moving onto the element keyed `element` of the panel, as the person does with Tab, the arrows or a click. */
const focusOn = ($: { ui: { focus: (input: never) => Promise<unknown> } }, element: string) =>
  $.ui.focus({ component: 'Pane', requestId: 'orch', element, origin: { kind: 'person' } } as never)

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: In progress rows get Status and Stop, Ready for code review rows both accepts, and the test on the checkout Accept and Problem found`, async ($, on) => {
    host(on, BUTTONS_IN_PROGRESS)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    // The panel reads top to bottom: Live testing, Ready for code review (#9), In progress (#12). No Accept on #12's row.
    expect(await buttonsOf(ui)).toEqual([
      'open-12:Open',
      'accept-now-12:Accept',
      'problem-12:Problem found',
      'accept-review-9:Accept',
      'accept-marked-9:Accept with mark',
      'status-12:Status',
      'stop-12:Stop',
    ])
    await ui.unmount()
  })

  test(`${surface}: To test rows get Test this and Accept`, async ($, on) => {
    host(on, BUTTONS_TO_TEST)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await buttonsOf(ui)).toEqual([
      'open-12:Open',
      'accept-now-12:Accept',
      'problem-12:Problem found',
      'accept-review-9:Accept',
      'accept-marked-9:Accept with mark',
      'test-12:Test this',
      'accept-test-12:Accept',
    ])
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a PR's buttons sit side by side on the line of its title, drawn as buttons, and walk in the body`, async ($, on) => {
    host(on, { ...BUTTONS_IN_PROGRESS, walked: WALKED, commands: WITH_WALKTHROUGH })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...WIDE_PANE })
    const lines = await linesOf(ui)

    expect(lines).toContain('PR #12 [ Open ] [ Accept ] [ Problem found ]')
    expect(lines).toContain('▾ #9 Ready for code review [ Accept ] [ Accept with mark ]')
    expect(lines).toContain('▾ #12 Panel ◀ testing [ Status ] [ Stop ]')
    expect(lines.filter(line => line === '[ walk ] remark')).toHaveLength(2)
    await ui.unmount()
  })

  test(`${surface}: Stop is drawn as a warning, unlike the other buttons`, async ($, on) => {
    host(on, BUTTONS_IN_PROGRESS)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const stop = await ui.find({ type: 'Button', key: 'stop-12' })
    const status = await ui.find({ type: 'Button', key: 'status-12' })
    const colours = (button: typeof stop) => JSON.stringify(button?.children).match(/"color":"[^"]+"/g) ?? []

    expect(colours(stop)).toEqual(['"color":"warning"'])
    expect(colours(status)).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: a PR with no known head gets no Accept`, async ($, on) => {
    // #12 has no head in the list, so it is not matched to the checkout either; #9 is ready with none.
    host(on, { pullRequests: withHeads({}), head: HEAD_12, agents: [] })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await buttonsOf(ui)).toEqual(['test-12:Test this'])
    await ui.unmount()
  })

  test(`${surface}: with nothing under test there is no Accept and no Problem found for it`, async ($, on) => {
    host(on, { ...BUTTONS_IN_PROGRESS, head: 'ffff' })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /Nothing to test now/ })).toBeDefined()
    expect(await buttonsOf(ui)).toEqual(['accept-review-9:Accept', 'accept-marked-9:Accept with mark', 'status-12:Status', 'stop-12:Stop'])
    await ui.unmount()
  })

  test(`${surface}: with the walkthrough mod, each row has walk under its other buttons`, async ($, on) => {
    host(on, { ...BUTTONS_TO_TEST, walked: WALKED, commands: WITH_WALKTHROUGH })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await buttonsOf(ui)).toEqual([
      'open-12:Open',
      'accept-now-12:Accept',
      'problem-12:Problem found',
      'accept-review-9:Accept',
      'accept-marked-9:Accept with mark',
      'walk-9:walk',
      'test-12:Test this',
      'accept-test-12:Accept',
      'walk-12:walk',
    ])
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: Test this and the To test Accept send their prompts as the user's own words`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...BUTTONS_TO_TEST, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'test-12' })
    await ui.press({ key: 'accept-test-12' })

    expect(prompts).toEqual([
      { text: 'PR #12: put it on the test checkout and give me the test steps.', asUser: true },
      { text: TESTED_12, asUser: true },
    ])
    await ui.unmount()
  })

  test(`${surface}: Problem found opens a text field and a Cancel button in its place, and sends nothing yet`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, { ...BUTTONS_TO_TEST, prompts })
    await $.command.run(orch(''))
    // The prompt of the turn /orch starts is not the panel's.
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ key: 'problem-input-12' })).toBeUndefined()

    await ui.press({ key: 'problem-12' })

    expect(await ui.find({ key: 'problem-input-12' })).toBeDefined()
    expect(await buttonsOf(ui)).toEqual([
      'open-12:Open',
      'accept-now-12:Accept',
      'problem-cancel-12:Cancel',
      'accept-review-9:Accept',
      'accept-marked-9:Accept with mark',
      'test-12:Test this',
      'accept-test-12:Accept',
    ])
    expect(prompts).toEqual([])

    // The field waits for what was seen: it is not an answer that lapses like Stop's.
    await clock.advance(30_000)

    expect(await ui.find({ key: 'problem-input-12' })).toBeDefined()
    expect(prompts).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: submitting the field sends the problem with the text as the user's own words, once, and closes the field`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...BUTTONS_TO_TEST, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'problem-12' })
    await ui.input({ key: 'problem-input-12', text: '  The size toggle does nothing.  ' })

    expect(prompts).toEqual([{ text: 'PR #12: the test found a problem: The size toggle does nothing.', asUser: true }])
    expect(await ui.find({ key: 'problem-input-12' })).toBeUndefined()
    expect(await buttonsOf(ui)).toContain('problem-12:Problem found')
    await ui.unmount()
  })

  test(`${surface}: an empty submit sends nothing and leaves the field open`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...BUTTONS_TO_TEST, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'problem-12' })
    await ui.input({ key: 'problem-input-12', text: '' })
    await ui.input({ key: 'problem-input-12', text: '   ' })

    expect(prompts).toEqual([])
    expect(await ui.find({ key: 'problem-input-12' })).toBeDefined()
    await ui.unmount()
  })

  test(`${surface}: Cancel closes the field, sends nothing, and brings Problem found back`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...BUTTONS_TO_TEST, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'problem-12' })
    await ui.press({ key: 'problem-cancel-12' })

    expect(prompts).toEqual([])
    expect(await ui.find({ key: 'problem-input-12' })).toBeUndefined()
    expect(await buttonsOf(ui)).toContain('problem-12:Problem found')
    await ui.unmount()
  })

  test(`${surface}: Esc or a click outside the panel, which take the keyboard off it, close the field and send nothing`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...BUTTONS_TO_TEST, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'problem-12' })
    // Still drawn while the panel holds the keyboard.
    await ui.redraw(FOCUSED_PANE.props as never)

    expect(await ui.find({ key: 'problem-input-12' })).toBeDefined()

    await ui.redraw({ ...FOCUSED_PANE.props, isFocused: false } as never)

    expect(await ui.find({ key: 'problem-input-12' })).toBeUndefined()
    expect(await buttonsOf(ui)).toContain('problem-12:Problem found')
    expect(prompts).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: moving the focus to another button closes the field, and onto the field or Cancel keeps it`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...BUTTONS_TO_TEST, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'problem-12' })
    await focusOn($, 'problem-cancel-12')
    await focusOn($, 'problem-input-12')

    expect(await ui.find({ key: 'problem-input-12' })).toBeDefined()

    await focusOn($, 'test-12')

    expect(await ui.find({ key: 'problem-input-12' })).toBeUndefined()
    expect(prompts).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: a problem that cannot be sent says so in a toast and keeps the field and its text`, async ($, on) => {
    const toasts: string[] = []
    host(on, { ...BUTTONS_TO_TEST, isSubmitFailing: true, toasts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'problem-12' })
    await ui.input({ key: 'problem-input-12', text: 'It crashes.' })

    expect(toasts).toEqual(['orch: could not send the prompt for #12'])
    expect(await ui.find({ key: 'problem-input-12' })).toBeDefined()
    await ui.unmount()
  })

  test(`${surface}: Status sends its prompt at once, without a second click`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const toasts: string[] = []
    host(on, { ...BUTTONS_IN_PROGRESS, prompts, toasts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'status-12' })

    expect(prompts).toEqual([{ text: 'PR #12: ask its agent where it stands.', asUser: true }])
    expect(toasts).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: a prompt that cannot be sent says so in a toast`, async ($, on) => {
    const toasts: string[] = []
    host(on, { ...BUTTONS_IN_PROGRESS, isSubmitFailing: true, toasts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'status-12' })

    expect(toasts).toEqual(['orch: could not send the prompt for #12'])
    await ui.unmount()
  })

  test(`${surface}: Stop asks to be pressed again; Confirm stop sends, and it goes back to Stop after 3 seconds`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, { ...BUTTONS_IN_PROGRESS, prompts })
    await $.command.run(orch(''))
    // The prompt of the turn /orch starts is not the panel's.
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const label = async () => (await buttonsOf(ui)).find(item => item.startsWith('stop-12:'))

    expect(await label()).toBe('stop-12:Stop')

    await ui.press({ key: 'stop-12' })

    expect(await label()).toBe('stop-12:Confirm stop')
    expect(prompts).toEqual([])

    await clock.advance(2_500)

    expect(await label()).toBe('stop-12:Confirm stop')

    await clock.advance(600)

    expect(await label()).toBe('stop-12:Stop')
    expect(prompts).toEqual([])

    // A press after the time ran out starts over: it asks again and sends nothing.
    await ui.press({ key: 'stop-12' })

    expect(await label()).toBe('stop-12:Confirm stop')
    expect(prompts).toEqual([])

    await ui.press({ key: 'stop-12' })

    expect(prompts).toEqual([{ text: 'PR #12: stop the agent working on it.', asUser: true }])
    expect(await label()).toBe('stop-12:Stop')

    // Nothing is left to run out later: the timer was cancelled by the confirmation.
    await clock.advance(10_000)

    expect(prompts).toHaveLength(1)
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  for (const [label, key, other, text] of [
    ['Accept', 'accept-review-9', 'accept-marked-9', REVIEW_9],
    ['Accept with mark', 'accept-marked-9', 'accept-review-9', MARKED_9],
  ] as const) {
    test(`${surface}: ${label} on a Ready for code review row is collected, the last one pressed counts, and Send sends it`, async ($, on) => {
      const prompts: { text: string; asUser: boolean }[] = []
      const clock = host(on, { ...BUTTONS_IN_PROGRESS, prompts })
      await $.command.run(orch(''))
      await clock.advance(1)
      prompts.length = 0

      const ui = await $.ui.mount({ plugin: 'orch', surface, ...WIDE_PANE })

      expect(await linesOf(ui)).toContain('nothing to send yet [ Send ]')

      await ui.press({ key: other })
      await ui.press({ key })

      expect(prompts).toEqual([])
      expect(await linesOf(ui)).toContain('▾ #9 Ready for code review ✓ [ Accept ] [ Accept with mark ]')
      expect(await linesOf(ui)).toContain('1 answer ready [ Send ]')

      await ui.press({ key: 'send' })
      await clock.advance(1)

      expect(prompts).toEqual([{ text: BRIEFED(text), asUser: true }])
      expect((await under(ui, 'FOR YOU'))[0]).toMatch(/^▸ #9 Ready for code review sent \d\d:\d\d$/)
      expect(await linesOf(ui)).toContain('nothing to send yet [ Send ]')
      await ui.unmount()
    })
  }

  test(`${surface}: the To test and testing-line Accept send at once, with no question`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...BUTTONS_TO_TEST, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-test-12' })

    expect(prompts).toEqual([{ text: TESTED_12, asUser: true }])
    expect((await buttonsOf(ui)).filter(button => button.startsWith('hold-'))).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: the question on a held PR lapses after 10 seconds and sends nothing`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, { ...HELD_TO_TEST, prompts })
    await $.command.run(orch(''))
    // The prompt of the turn /orch starts is not the panel's.
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-test-12' })
    await clock.advance(9_000)

    expect(await buttonsOf(ui)).toContain('hold-yes-12:Accept anyway')

    await clock.advance(1_500)

    expect(await buttonsOf(ui)).not.toContain('hold-yes-12:Accept anyway')
    expect(await buttonsOf(ui)).toContain('accept-test-12:Accept')
    expect(prompts).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: Esc or a click outside the panel, which take the keyboard off it, close the question`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...HELD_TO_TEST, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-test-12' })
    // Still drawn while the panel holds the keyboard.
    await ui.redraw(FOCUSED_PANE.props as never)

    expect(await buttonsOf(ui)).toContain('hold-yes-12:Accept anyway')

    await ui.redraw({ ...FOCUSED_PANE.props, isFocused: false } as never)

    expect(await buttonsOf(ui)).not.toContain('hold-yes-12:Accept anyway')
    expect(await buttonsOf(ui)).toContain('accept-test-12:Accept')
    expect(prompts).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: the question stays when the panel never held the keyboard, until an answer or the 10 seconds`, async ($, on) => {
    host(on, HELD_TO_TEST)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'accept-test-12' })
    await ui.redraw(PANE.props as never)

    expect(await buttonsOf(ui)).toContain('hold-yes-12:Accept anyway')
    await ui.unmount()
  })

  test(`${surface}: moving the focus to another button closes the question, and onto its own answers keeps it`, async ($, on) => {
    host(on, HELD_TO_TEST)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-test-12' })
    await focusOn($, 'hold-no-12')
    await focusOn($, 'hold-yes-12')

    expect(await buttonsOf(ui)).toContain('hold-yes-12:Accept anyway')

    await focusOn($, 'test-12')

    expect(await buttonsOf(ui)).not.toContain('hold-yes-12:Accept anyway')
    await ui.unmount()
  })

  test(`${surface}: only one question at a time: Stop's confirmation gives way to the Accept question, and back`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...BUTTONS_IN_PROGRESS, stateMd: HOLD_STATE_MD, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'stop-12' })
    await ui.press({ key: 'accept-now-12' })

    expect(await buttonsOf(ui)).toContain('stop-12:Stop')
    expect(await buttonsOf(ui)).toContain('hold-yes-now-12:Accept anyway')

    await ui.press({ key: 'stop-12' })

    expect(await buttonsOf(ui)).not.toContain('hold-yes-now-12:Accept anyway')
    expect(await buttonsOf(ui)).toContain('stop-12:Confirm stop')
    expect(prompts).toEqual([])
    await ui.unmount()
  })
}

// --- Hold: a PR the orchestrator holds back (`## Hold` in state.md) shows why in its row, and the accept of its test asks first. ---


for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a held PR shows its reason on a line under its row, and a PR that is not held shows none`, async ($, on) => {
    host(on, { ...BUTTONS_TO_TEST, stateMd: HOLD_STATE_MD })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const held = await ui.findAll({ type: 'Text', text: /held:/ })

    // #12 is under test as well as to test: its reason shows on the testing line and on its row.
    expect(held.map(item => item.text.trim())).toEqual(['held: the migration PR is not merged', 'held: waiting on #12 to be tested', 'held: the migration PR is not merged'])
    await ui.unmount()
  })

  test(`${surface}: without a Hold heading, or for a PR that is not open, the panel shows no hold`, async ($, on) => {
    host(on, { ...BUTTONS_TO_TEST, stateMd: '## Hold\n- #77: not open\n' })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.findAll({ type: 'Text', text: /held:/ })).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: a held Ready for code review row says Accept anyway with the reason below it, and a press collects it`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, { ...HELD_TO_TEST, prompts })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    expect((await under(ui, 'FOR YOU')).join(' ')).toStartWith('▾ #9 Ready for code review [ Accept anyway ] [ Accept with mark ] #9 Fix the login held: waiting on #12 to be tested')

    await ui.press({ key: 'accept-review-9' })

    expect(prompts).toEqual([])
    expect(await linesOf(ui)).toContain('1 answer ready [ Send ]')
    await ui.unmount()
  })

  test(`${surface}: Cancel on the hold question sends nothing and brings Accept back`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...HELD_TO_TEST, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-test-12' })
    await ui.press({ key: 'hold-no-12' })

    expect(prompts).toEqual([])
    expect(await buttonsOf(ui)).toContain('accept-test-12:Accept')
    expect(await buttonsOf(ui)).not.toContain('hold-yes-12:Accept anyway')
    await ui.unmount()
  })

  test(`${surface}: Accept on a held To test row, and on the testing line, shows the reason first and sends the tested prompt on Accept anyway`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...BUTTONS_TO_TEST, stateMd: HOLD_STATE_MD, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-test-12' })

    expect(prompts).toEqual([])
    // #12 is under test too: its testing line asks the same question, with answers of its own.
    expect(await buttonsOf(ui)).toEqual(expect.arrayContaining(['hold-yes-12:Accept anyway', 'hold-no-12:Cancel', 'hold-yes-now-12:Accept anyway', 'hold-no-now-12:Cancel']))
    expect((await under(ui, 'WORK')).join(' ')).toContain('▾ #12 Panel ◀ testing Held: the migration PR is not merged. Accept anyway? [ Accept anyway ] [ Cancel ]')

    await ui.press({ key: 'hold-yes-12' })

    // Sent, and accepted: both Accept buttons of #12 are gone.
    expect(prompts).toEqual([{ text: TESTED_12, asUser: true }])
    expect(await buttonsOf(ui)).not.toContain('accept-test-12:Accept')
    expect(await buttonsOf(ui)).not.toContain('accept-now-12:Accept')
    await ui.unmount()
  })

  test(`${surface}: Accept on a held testing line shows the reason first and sends the tested prompt on Accept anyway`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...BUTTONS_TO_TEST, stateMd: HOLD_STATE_MD, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-now-12' })
    await ui.press({ key: 'hold-no-now-12' })

    expect(prompts).toEqual([])
    expect(await buttonsOf(ui)).toContain('accept-now-12:Accept')

    await ui.press({ key: 'accept-now-12' })
    await ui.press({ key: 'hold-yes-now-12' })

    expect(prompts).toEqual([{ text: TESTED_12, asUser: true }])
    expect(await buttonsOf(ui)).not.toContain('accept-now-12:Accept')
    await ui.unmount()
  })

  test(`${surface}: Accept on a PR that is not held is as before`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...BUTTONS_TO_TEST, stateMd: '## Hold\n- #9: waiting\n', prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-test-12' })

    expect(prompts).toEqual([{ text: TESTED_12, asUser: true }])
    expect(await buttonsOf(ui)).not.toContain('hold-yes-12:Accept anyway')
    await ui.unmount()
  })
}

const OPEN_12 = 'PR #12: open the app for testing: build it, prepare the test data for every case and go to the screen of each case.'

/** The Open buttons of the panel, by key and label: only the testing line has one. */
const openButtons = async (ui: Pick<Mounted, 'findAll'>) => (await buttonsOf(ui)).filter(button => button.startsWith('open-'))

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: Open sends its prompt as the user's own words, and the button stays with no accepted mark and no question`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const store: Record<string, unknown> = {}
    const toasts: string[] = []
    const clock = host(on, { ...BUTTONS_TO_TEST, prompts, store, toasts })
    await $.command.run(orch(''))
    // The prompt of the turn /orch starts is not the panel's.
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const before = await buttonsOf(ui)

    await ui.press({ key: 'open-12' })

    expect(prompts).toEqual([{ text: OPEN_12, asUser: true }])
    expect(toasts).toEqual([])
    expect(await buttonsOf(ui)).toEqual(before)
    expect(await acceptedTexts(ui)).toEqual([])
    expect(store['accepts:/repo']).toBeUndefined()

    // Pressing it again sends the prompt again.
    await ui.press({ key: 'open-12' })

    expect(prompts).toEqual([
      { text: OPEN_12, asUser: true },
      { text: OPEN_12, asUser: true },
    ])
    await ui.unmount()
  })

  test(`${surface}: Open stays after the testing line's Accept is pressed`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, { ...BUTTONS_TO_TEST, prompts })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'accept-now-12' })

    expect(await openButtons(ui)).toEqual(['open-12:Open'])
    await ui.unmount()
  })

  test(`${surface}: only the testing line has Open: To test, Waiting, In progress and Ready for code review rows have none`, async ($, on) => {
    host(on, BUTTONS_TO_TEST)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    // #12 is on the test checkout and in To test, #9 is ready for code review: one Open, and it is the testing line's.
    expect(await openButtons(ui)).toEqual(['open-12:Open'])
    await ui.unmount()
  })

  for (const [why, options] of [
    ['a To test row and a Ready for code review row', { ...BUTTONS_TO_TEST, head: 'ffff' }],
    ['a Waiting row', { ...BUTTONS_TO_TEST, head: 'ffff', stateMd: HOLD_STATE_MD }],
    ['an In progress row', { ...BUTTONS_IN_PROGRESS, head: 'ffff' }],
  ] as const) {
    test(`${surface}: with nothing under test, ${why} has no Open`, async ($, on) => {
      host(on, options)
      await $.command.run(orch(''))

      const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

      expect(await ui.find({ type: 'Text', text: /Nothing to test now/ })).toBeDefined()
      expect(await openButtons(ui)).toEqual([])
      await ui.unmount()
    })
  }

  test(`${surface}: with the test checkout on main there is no Open`, async ($, on) => {
    host(on, { ...BUTTONS_TO_TEST, head: 'bbbb' })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /Nothing to test now: the test checkout is on main/ })).toBeDefined()
    expect(await openButtons(ui)).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: an Open that cannot be sent says so in a toast`, async ($, on) => {
    const toasts: string[] = []
    host(on, { ...BUTTONS_TO_TEST, isSubmitFailing: true, toasts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'open-12' })

    expect(toasts).toEqual(['orch: could not send the prompt for #12'])
    expect(await openButtons(ui)).toEqual(['open-12:Open'])
    await ui.unmount()
  })

  test(`${surface}: Open stays while Problem found asks what was seen, and while an Accept asks about a hold`, async ($, on) => {
    host(on, { ...BUTTONS_TO_TEST, stateMd: HOLD_STATE_MD })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'problem-12' })

    expect(await ui.find({ key: 'problem-input-12' })).toBeDefined()
    expect(await openButtons(ui)).toEqual(['open-12:Open'])

    await ui.press({ key: 'problem-cancel-12' })
    await ui.press({ key: 'accept-now-12' })

    expect(await buttonsOf(ui)).toContain('hold-yes-now-12:Accept anyway')
    expect(await openButtons(ui)).toEqual(['open-12:Open'])
    await ui.unmount()
  })
}

test('mobile shows Open, and sends its prompt as the user', async ($, on) => {
  const prompts: { text: string; asUser: boolean }[] = []
  host(on, { ...BUTTONS_TO_TEST, prompts })
  await $.command.run(orch(''))

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'mobile', ...PANE })

  expect((await buttonsOf(ui)).filter(button => /^(?:open|problem)-/.test(button))).toEqual(['open-12:Open'])

  prompts.length = 0
  await ui.press({ key: 'open-12' })

  expect(prompts).toEqual([{ text: OPEN_12, asUser: true }])
  await ui.unmount()
})

test('mobile has no text field: Problem found is left out, the other buttons stay', async ($, on) => {
  host(on, BUTTONS_TO_TEST)
  await $.command.run(orch(''))

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'mobile', ...PANE })

  expect(await buttonsOf(ui)).toEqual([
    'open-12:Open',
    'accept-now-12:Accept',
    'accept-review-9:Accept',
    'accept-marked-9:Accept with mark',
    'test-12:Test this',
    'accept-test-12:Accept',
  ])
  expect(await ui.findAll({ type: 'Button', text: 'remark' })).toEqual([])
  await ui.unmount()
})

// --- A local merge of several PRs on the test checkout: the testing line's Accept accepts them all, and asks no hold of theirs. ---

const HEAD_154 = '1541541541541111111111111111111111111111'
const HEAD_155 = '1551551551552222222222222222222222222222'
const HEAD_156 = '1561561561563333333333333333333333333333'

/** #155 and #156 are drafts stacked on #154, a draft on main; the test checkout is a local merge of #155 and #156. */
const STACKED = JSON.stringify([
  { number: 154, title: 'License keys', url: 'https://github.com/o/r/pull/154', isDraft: true, headRefName: 'feat/keys', baseRefName: 'main', headRefOid: HEAD_154, reviewDecision: '' },
  { number: 155, title: 'Shop closed', url: 'https://github.com/o/r/pull/155', isDraft: true, headRefName: 'feat/closed', baseRefName: 'feat/keys', headRefOid: HEAD_155, reviewDecision: '' },
  { number: 156, title: 'No order mails', url: 'https://github.com/o/r/pull/156', isDraft: true, headRefName: 'feat/mails', baseRefName: 'feat/keys', headRefOid: HEAD_156, reviewDecision: '' },
])

const MERGE_OF_155_156 = {
  pullRequests: STACKED,
  head: 'eeee',
  mergeParents: [HEAD_155, HEAD_156],
  // The merge's own commits off main: the merge, both heads, a commit of #155, and #154's head below them.
  mergeCommits: ['eeee', HEAD_156, HEAD_155, '1555', HEAD_154],
  agents: [],
  stateMd: ['## Testing now', '- #155: a closed shop shows a status', '## Hold', '- #155: test it together with #154 and #156'].join('\n'),
}

/** Tested accepts recorded in an earlier session, of `[pr, head]`. */
const testedAccepts = (...prs: [number, string][]) => prs.map(([pr, head]) => ({ pr, kind: 'tested', sha: head.slice(0, 12), at: 5 }))

const TESTED_TOGETHER = `PRs #154 at ${HEAD_154.slice(0, 12)}, #155 at ${HEAD_155.slice(0, 12)}, #156 at ${HEAD_156.slice(0, 12)}: tested together and work as intended; mark them ready.`

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the testing line of a local merge shows no hold of a PR in it, and its Accept accepts every PR in the test`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const store: Record<string, unknown> = {}
    const clock = host(on, { ...MERGE_OF_155_156, prompts, store })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    expect(await testingText(ui)).toContain('a closed shop shows a status')
    // The hold shows on #155's own row only.
    expect((await ui.findAll({ type: 'Text', text: /held:/ })).map(item => item.text.trim())).toEqual(['held: test it together with #154 and #156'])
    expect(await testingButtons(ui)).toEqual(['open-155:Open', 'accept-now-155:Accept', 'problem-155:Problem found'])

    await ui.press({ key: 'accept-now-155' })

    // No "Accept anyway?" first: one prompt, every PR with its head.
    expect(prompts).toEqual([{ text: TESTED_TOGETHER, asUser: true }])
    expect((await buttonsOf(ui)).filter(button => button.startsWith('hold-'))).toEqual([])
    expect((store['accepts:/repo'] as { pr: number; kind: string; sha: string }[]).map(record => [record.pr, record.kind, record.sha])).toEqual([
      [154, 'tested', HEAD_154.slice(0, 12)],
      [155, 'tested', HEAD_155.slice(0, 12)],
      [156, 'tested', HEAD_156.slice(0, 12)],
    ])
    // Every Accept of the three is gone: the testing line's and each row's (#155, held, sits under Waiting, below To test).
    expect((await buttonsOf(ui)).filter(button => button.startsWith('accept-'))).toEqual([])
    expect(await acceptedTexts(ui)).toEqual(['accepted at 1551551', 'accepted at 1541541', 'accepted at 1561561', 'accepted at 1551551'])
    await ui.unmount()
  })

  test(`${surface}: on a local merge Open sends the prompt of the PR the line shows, and Accept still sends the together prompt`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, { ...MERGE_OF_155_156, prompts })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'open-155' })
    await ui.press({ key: 'accept-now-155' })

    expect(prompts).toEqual([
      { text: 'PR #155: open the app for testing: build it, prepare the test data for every case and go to the screen of each case.', asUser: true },
      { text: TESTED_TOGETHER, asUser: true },
    ])
    expect(await openButtons(ui)).toEqual(['open-155:Open'])
    await ui.unmount()
  })

  test(`${surface}: a hold of a PR in the merge still asks on that PR's own row`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, { ...MERGE_OF_155_156, prompts })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-test-155' })

    expect(prompts).toEqual([])
    expect((await under(ui, 'WORK')).join(' ')).toContain('▾ #155 Shop closed ◀ testing Held: test it together with #154 and #156. Accept anyway? [ Accept anyway ] [ Cancel ]')
    // The testing line asks nothing of its own.
    expect(await testingButtons(ui)).toEqual(['open-155:Open', 'accept-now-155:Accept', 'problem-155:Problem found'])
    await ui.unmount()
  })

  test(`${surface}: the testing line of a local merge keeps Accept until every PR in the test is accepted`, async ($, on) => {
    // #155 was accepted alone before: #154 and #156 still wait.
    host(on, { ...MERGE_OF_155_156, store: { 'accepts:/repo': testedAccepts([155, HEAD_155]) } })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await testingButtons(ui)).toEqual(['open-155:Open', 'accept-now-155:Accept', 'problem-155:Problem found'])
    await ui.unmount()
  })

  test(`${surface}: the testing line of a local merge whose PRs are all accepted says accepted at <sha7>`, async ($, on) => {
    host(on, { ...MERGE_OF_155_156, store: { 'accepts:/repo': testedAccepts([154, HEAD_154], [155, HEAD_155], [156, HEAD_156]) } })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await testingButtons(ui)).toEqual(['open-155:Open', 'problem-155:Problem found'])
    expect((await acceptedTexts(ui))[0]).toBe('accepted at 1551551')
    await ui.unmount()
  })

  test(`${surface}: a local merge that tests one PR (with main) is a single-PR test: its hold shows and asks, and Accept sends the one PR's prompt`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, { ...MERGE_OF_155_156, mergeParents: [HEAD_155, 'bbbb'], mergeCommits: ['eeee', HEAD_155], prompts })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    expect((await ui.findAll({ type: 'Text', text: /held:/ })).map(item => item.text.trim())).toEqual([
      'held: test it together with #154 and #156',
      'held: test it together with #154 and #156',
    ])

    await ui.press({ key: 'accept-now-155' })
    await ui.press({ key: 'hold-yes-now-155' })

    expect(prompts).toEqual([{ text: `PR #155: tested and works as intended at ${HEAD_155.slice(0, 12)}; mark it ready.`, asUser: true }])
    await ui.unmount()
  })
}

// --- Waiting: a draft under Hold is not ready to test, so it leaves To test for a small group of its own. ---

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a draft PR under Hold sits in Waiting, below To test, and a ready PR under Hold stays ready for code review`, async ($, on) => {
    host(on, { ...BUTTONS_TO_TEST, stateMd: HOLD_STATE_MD })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const groups = await prGroups(ui)

    expect(groups['Waiting']).toEqual({ count: 1, titles: ['Panel'] })
    expect(groups['To test']).toEqual({ count: 0, titles: [] })
    expect(groups['Ready for code review']).toEqual({ count: 1, titles: ['Fix the login'] })
    await ui.unmount()
  })

  test(`${surface}: a waiting row shows why it is held, and has Accept but no Test this`, async ($, on) => {
    host(on, { ...BUTTONS_TO_TEST, stateMd: HOLD_STATE_MD })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await buttonsOf(ui)).not.toContain('test-12:Test this')
    expect((await under(ui, 'WORK')).slice(0, 5)).toEqual(['Waiting (1)', '▾ #12 Panel ◀ testing [ Accept ]', '#12 Panel', 'held: the migration PR is not merged', 'remark'])
    await ui.unmount()
  })

  test(`${surface}: Accept on a waiting row still shows the hold first, and Accept anyway sends the tested prompt`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...BUTTONS_TO_TEST, stateMd: HOLD_STATE_MD, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-test-12' })

    expect(prompts).toEqual([])
    expect(await buttonsOf(ui)).toEqual(expect.arrayContaining(['hold-yes-12:Accept anyway', 'hold-no-12:Cancel']))

    await ui.press({ key: 'hold-yes-12' })

    expect(prompts).toEqual([{ text: TESTED_12, asUser: true }])
    await ui.unmount()
  })

  test(`${surface}: with no draft under Hold there is no Waiting group, and To test is as it was`, async ($, on) => {
    host(on, { ...BUTTONS_TO_TEST, stateMd: '## Hold\n- #9: waiting on #12\n' })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const groups = await prGroups(ui)

    expect(groups['Waiting']).toBeUndefined()
    expect(groups['To test']).toEqual({ count: 1, titles: ['Panel'] })
    expect(await buttonsOf(ui)).toContain('test-12:Test this')
    await ui.unmount()
  })
}

// --- Up next and Only you, read from state.md, and what is kept of the folds. ---

const NOW = new Date(2026, 9, 22, 12, 0).getTime()

/**
 * A `state.md` with Up next and Only you, a To do list and a question, and the memory headings the panel no longer
 * shows (In flight, Done) with the pause line above them.
 */
const panelMd = (extra: string[] = []) =>
  [
    'Paused for the usage cap: back at 15:30 (the reset)',
    '## To do',
    '1. Test #12 on the test checkout',
    '## In flight',
    '- orch-merge #9: waiting for CI on 1514998',
    '  - handover: worktree /x, branch y',
    '- main CI watch on d33f5e2',
    '## Up next',
    '- Start the website step',
    '- Docs step after #9',
    '- Release the update',
    '## Done (2026-10-22)',
    '- Linux packages merged',
    '- Website live',
    '## Only you',
    '- Set the repo topics',
    '## Questions',
    '- Merge #9 first?',
    ...extra,
  ].join('\n')

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: there is no Overview: In flight and Done in state.md are not drawn`, async ($, on) => {
    host(on, { stateMd: panelMd(), now: NOW })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ text: /Overview|Done today|Linux packages merged|Website live|waiting for CI|CI watch/ })).toBeUndefined()
    expect(await ui.find({ type: 'Button', key: 'overview-toggle' })).toBeUndefined()
    // The pause line and the handover bullet stay out too, and the agents' own Running heading is the only one.
    expect(await ui.find({ type: 'Text', text: /Paused|usage cap|15:30|handover/ })).toBeUndefined()
    expect((await under(ui, 'WORK')).slice(0, 3)).toEqual(['Running (1)', '▾ ● build the panel', 'orch:worker'])
    await ui.unmount()
  })

  test(`${surface}: Up next and Only you list their items numbered in the order written`, async ($, on) => {
    host(on, { stateMd: panelMd(), now: NOW })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect((await titlesOf(ui)).slice(-2)).toEqual(['▾ UP NEXT (3)', '▾ ONLY YOU (1)'])
    expect(await under(ui, 'UP NEXT')).toEqual(['▸ 1. Start the website step remark', '▸ 2. Docs step after #9 remark', '▸ 3. Release the update remark'])
    expect(await under(ui, 'ONLY YOU')).toEqual(['▸ 1. Set the repo topics remark'])
    await ui.unmount()
  })

  test(`${surface}: a #<n> of an open PR in an unfolded item is a link, and one of a PR that is not open stays text`, async ($, on) => {
    const folds = { next: false, only: false, 'next/Docs step after #9': false, 'only/Look at #77': false }
    host(on, { stateMd: panelMd(['## Only you', '- Look at #77']).replace('## Only you\n- Set the repo topics\n', ''), now: NOW, store: { 'folds:/repo': folds } })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const links = (await ui.findAll({ type: 'Link', text: /^#/ })).map(link => [link.props.label, link.props.href])

    expect(await under(ui, 'UP NEXT')).toContain('▾ 2. Docs step after #9 remark')
    expect(await under(ui, 'ONLY YOU')).toEqual(['▾ 1. Look at #77 remark'])
    expect(links.at(-1)).toEqual(['#9', 'https://github.com/o/r/pull/9'])
    await ui.unmount()
  })

  test(`${surface}: without an Up next heading, the Next lines of an older state.md stand in for it, without what they wait for`, async ($, on) => {
    host(on, { stateMd: ["## Next (after the reset or the user's go)", '1. Start the website step', '- Docs step after #9'].join('\n'), now: NOW })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await under(ui, 'UP NEXT')).toEqual(['▸ 1. Start the website step remark', '▸ 2. Docs step after #9 remark'])
    expect(await ui.find({ text: /after the reset/ })).toBeUndefined()
    await ui.unmount()
  })

  test(`${surface}: an Up next heading wins over a Next heading in the same file`, async ($, on) => {
    host(on, { stateMd: ['## Next (after a merge)', '- old', '## Up next', '- new'].join('\n'), now: NOW })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await under(ui, 'UP NEXT')).toEqual(['▸ 1. new remark'])
    expect(await ui.find({ type: 'Text', text: /old/ })).toBeUndefined()
    await ui.unmount()
  })

  test(`${surface}: Up next and Only you are drawn only with items, and one does not need the other`, async ($, on) => {
    const options = { stateMd: ['## Up next', '', '## Only you', ''].join('\n'), now: NOW }
    host(on, options)
    await $.command.run(orch(''))

    for (const [stateMd, titles] of [
      [options.stateMd, []],
      ['## Up next\n- one\n- two', ['▾ UP NEXT (2)']],
      ['## Only you\n- x', ['▾ ONLY YOU (1)']],
      ['', []],
    ] as const) {
      options.stateMd = stateMd
      await $.command.run(orch('refresh'))

      const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

      expect((await titlesOf(ui)).filter(title => /UP NEXT|ONLY YOU/.test(title))).toEqual([...titles])
      await ui.unmount()
    }
  })

  test(`${surface}: pressing the title of a section folds it to one line with its count, and pressing it again unfolds`, async ($, on) => {
    host(on, { stateMd: panelMd(), now: NOW })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const before = await linesOf(ui)

    await ui.press({ key: 'fold-next' })

    expect(await titlesOf(ui)).toContain('▸ UP NEXT (3)')
    expect(await under(ui, 'UP NEXT')).toEqual([])
    // The rest of the panel is as it was.
    expect((await linesOf(ui)).length).toBe(before.length - 3)

    await ui.press({ key: 'fold-next' })

    expect(await linesOf(ui)).toEqual(before)
    await ui.unmount()
  })

  test(`${surface}: a fold is remembered in the store, so a new /orch finds it, and only while it differs from how it starts`, async ($, on) => {
    const store: Record<string, unknown> = { 'folds:/repo': {} }
    host(on, { stateMd: panelMd(), now: NOW, store })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await titlesOf(ui)).toContain('▸ UP NEXT (3)')
    await ui.press({ key: 'fold-next' })

    expect(store['folds:/repo']).toEqual({ next: false })
    await ui.unmount()

    await $.command.run(orch(''))

    const again = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await titlesOf(again)).toContain('▾ UP NEXT (3)')
    await again.press({ key: 'fold-next' })

    expect(store['folds:/repo'] ?? {}).toEqual({})
    await again.unmount()
  })

  test(`${surface}: a fold of another repo, or of the version before, does not count, so Up next starts folded`, async ($, on) => {
    host(on, { stateMd: panelMd(), now: NOW, root: '/other', store: { 'folds:/repo': { next: false }, 'folds:/other': {}, 'upNextFolded:/other': false } })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await titlesOf(ui)).toContain('▸ UP NEXT (3)')
    await ui.unmount()
  })

  test(`${surface}: a store that cannot be read counts as no folds and the panel still draws`, async ($, on) => {
    host(on, { stateMd: panelMd(), now: NOW, brokenStore: 'get' })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect((await titlesOf(ui)).map(title => title[0])).toEqual(['▾', '▾', '▾', '▸', '▸', '▸'])
    expect((await ui.findAll({ type: 'Text' })).filter(item => item.props.color === 'error')).toHaveLength(0)
    await ui.unmount()
  })

  test(`${surface}: a store that cannot be written still folds for this load and says so in a toast`, async ($, on) => {
    const toasts: string[] = []
    host(on, { stateMd: panelMd(), now: NOW, brokenStore: 'set', toasts })
    await $.command.run(orch(''))
    toasts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.press({ key: 'fold-next' })

    expect(await titlesOf(ui)).toContain('▸ UP NEXT (3)')
    expect(toasts).toEqual(['orch: could not keep the last change in the panel for the next session'])
    await ui.unmount()
  })

  test(`${surface}: a state.md with neither section leaves the panel as it was`, async ($, on) => {
    host(on, { now: NOW })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await titlesOf(ui)).toEqual(['▾ NEW nothing new', '▾ LIVE TESTING #12', '▾ FOR YOU (2)', '▾ WORK 1 agent, 2 PRs', '▾ SAVED FOR LATER (1)'])
    await ui.unmount()
  })

  test(`${surface}: a snapshot kept from before Up next and Only you existed draws neither, and no error`, async ($, on) => {
    host(on, { stateMd: panelMd(), now: NOW, isSnapshotOld: true })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    // The snapshot still carries the Overview of the version before; none of it is drawn.
    expect(await ui.find({ text: /Overview|UP NEXT|ONLY YOU|Linux packages merged|Old running job/ })).toBeUndefined()
    expect(await under(ui, 'FOR YOU')).toContain('▾ 2. Test #12 on the test checkout remark')
    expect((await ui.findAll({ type: 'Text' })).filter(item => item.props.color === 'error')).toHaveLength(0)
    await ui.unmount()
  })

  test(`${surface}: a change in Up next or Only you moves "changed ..." in the header, and one in In flight or Done, or the same content, does not`, async ($, on) => {
    const options = { stateMd: panelMd(), now: NOW }
    const clock = host(on, options)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const header = async () => (await ui.find({ type: 'Text', text: /^repo · / }))?.text

    await clock.advance(5 * 60_000)

    expect(await header()).toBe('repo · changed 5 min ago')

    // The same content, and a change in the headings the panel no longer reads.
    options.stateMd = panelMd([]).replace('- Website live', '- Website live\n- Updater shipped').replace('- main CI watch on d33f5e2', '- main CI watch on 1234567')
    await clock.advance(60_000)

    expect(await header()).toBe('repo · changed 6 min ago')

    options.stateMd = panelMd().replace('- Release the update', '- Release the update\n- Ship the Linux packages')
    await clock.advance(60_000)

    expect(await header()).toBe('repo · changed just now')
    expect(await titlesOf(ui)).toContain('▾ UP NEXT (4)')

    await clock.advance(60_000)
    options.stateMd = options.stateMd.replace('- Set the repo topics', '- Set the repo topics\n- Reboot the VM')
    await clock.advance(60_000)

    expect(await header()).toBe('repo · changed just now')
    expect(await titlesOf(ui)).toContain('▾ ONLY YOU (2)')
    await ui.unmount()
  })
}

// --- Accept, once sent, is hidden: the PR's row under Work says `accepted at <sha7>` until the head moves or the PR is under `## Accept again`. ---

const ACCEPTED_9 = `accepted at ${HEAD_9.slice(0, 7)}`
const ACCEPTED_12 = `accepted at ${HEAD_12.slice(0, 7)}`
const MOVED_9 = 'cccccccccccc3333333333333333333333333333'

/** The `accepted at ...` words the panel shows, in the order drawn. */
async function acceptedTexts(ui: Pick<Mounted, 'findAll'>): Promise<string[]> {
  return (await ui.findAll({ type: 'Text', text: /^accepted at / })).map(item => item.text.trim())
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: after an Accept on a Ready for code review row was sent, the PR's row under Work says accepted at <sha7>, and no Accept is drawn, however often`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, { ...BUTTONS_IN_PROGRESS, prompts })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    expect(await acceptedTexts(ui)).toEqual([])

    await ui.press({ key: 'accept-review-9' })
    await ui.press({ key: 'send' })
    await clock.advance(1)

    expect(prompts).toEqual([{ text: BRIEFED(REVIEW_9), asUser: true }])
    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_9])
    expect((await ui.find({ type: 'Text', text: /^accepted at / }))?.props.color).toBe('success')
    expect((await buttonsOf(ui)).filter(item => item.includes('accept-review-9'))).toEqual([])
    expect(await under(ui, 'WORK')).toContain('▾ #9 Fix the login accepted at bbbbbbb')

    await ui.redraw(FOCUSED_PANE.props as never)

    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_9])
    expect((await buttonsOf(ui)).filter(item => item.includes('accept-review-9'))).toEqual([])
    // The other buttons of the PRs stay.
    expect(await buttonsOf(ui)).toEqual(['open-12:Open', 'accept-now-12:Accept', 'problem-12:Problem found', 'status-12:Status', 'stop-12:Stop'])
    await ui.unmount()
  })

  test(`${surface}: Accept with mark hides Accept the same way`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, { ...BUTTONS_IN_PROGRESS, prompts })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-marked-9' })
    await ui.press({ key: 'send' })
    await clock.advance(1)

    expect(prompts).toEqual([{ text: BRIEFED(MARKED_9), asUser: true }])
    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_9])
    expect((await buttonsOf(ui)).filter(item => item.includes('accept-review-9'))).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: Accept on a To test row hides it and the testing line's Accept (and the other way round), and Test this and Problem found stay`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...BUTTONS_TO_TEST, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-test-12' })

    expect(prompts).toEqual([{ text: TESTED_12, asUser: true }])
    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_12, ACCEPTED_12])
    expect(await buttonsOf(ui)).toEqual(['open-12:Open', 'problem-12:Problem found', 'accept-review-9:Accept', 'accept-marked-9:Accept with mark', 'test-12:Test this'])
    await ui.unmount()
  })

  test(`${surface}: Accept on the testing line also hides the To test row's Accept`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    host(on, { ...BUTTONS_TO_TEST, prompts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-now-12' })

    expect(prompts).toEqual([{ text: TESTED_12, asUser: true }])
    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_12, ACCEPTED_12])
    expect((await buttonsOf(ui)).filter(item => item.startsWith('accept-test-12') || item.startsWith('accept-now-12'))).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: a PR marked ready after its test is in Ready for code review and has a fresh Accept there`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const options = { ...BUTTONS_TO_TEST, prompts, pullRequests: LONG_HEADS }
    const clock = host(on, options)
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-test-12' })

    // The orchestrator ran `gh pr ready 12`: the PR is no longer a draft.
    options.pullRequests = JSON.stringify((JSON.parse(LONG_HEADS) as { number: number }[]).map(pr => (pr.number === 12 ? { ...pr, isDraft: false } : pr)))
    await clock.advance(60_000)

    expect(await buttonsOf(ui)).toEqual(expect.arrayContaining(['accept-review-12:Accept', 'accept-review-9:Accept']))
    // The tested mark stays on the testing line, which is still where #12 is.
    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_12])

    await ui.press({ key: 'accept-review-12' })
    await ui.press({ key: 'send' })
    await clock.advance(1)

    expect(prompts.at(-1)?.text).toContain('PR #12: code review accepted at')
    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_12, ACCEPTED_12])
    await ui.unmount()
  })

  test(`${surface}: Accept anyway hides Accept on a held To test row, and on a held Ready row once it was sent`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, { ...BUTTONS_TO_TEST, stateMd: HOLD_STATE_MD, prompts })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-review-9' })

    expect(await acceptedTexts(ui)).toEqual([])
    expect(await buttonsOf(ui)).toContain('accept-review-9:Accept anyway')

    await ui.press({ key: 'send' })
    await clock.advance(1)

    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_9])

    await ui.press({ key: 'accept-test-12' })
    await ui.press({ key: 'hold-yes-12' })

    expect(prompts.map(prompt => prompt.text)).toEqual([BRIEFED(REVIEW_9), TESTED_12])
    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_12, ACCEPTED_9, ACCEPTED_12])
    // The reason stays under the rows.
    expect(await ui.find({ type: 'Text', text: /held: waiting on #12 to be tested/ })).toBeDefined()
    await ui.unmount()
  })

  test(`${surface}: when the head moves Accept is back by itself on the next refresh, and the mark is gone`, async ($, on) => {
    const options = { ...BUTTONS_TO_TEST }
    const clock = host(on, options)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-review-9' })
    await ui.press({ key: 'send' })
    await clock.advance(1)

    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_9])

    options.pullRequests = withHeads({ 12: HEAD_12, 9: MOVED_9 })
    await clock.advance(60_000)

    expect(await acceptedTexts(ui)).toEqual([])
    expect(await buttonsOf(ui)).toContain('accept-review-9:Accept')
    await ui.unmount()
  })

  test(`${surface}: when the head moves but the PR's patch is the same, the row says accepted at <old7> (code unchanged at <new7>), with no Accept`, async ($, on) => {
    const commands: string[] = []
    const same = 'a'.repeat(40)
    const options = { ...BUTTONS_TO_TEST, onRun: (command: string) => commands.push(command), patchIds: { [HEAD_9.slice(0, 12)]: same, [MOVED_9]: same } }
    const clock = host(on, options)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-review-9' })
    await ui.press({ key: 'send' })
    await clock.advance(1)

    options.pullRequests = withHeads({ 12: HEAD_12, 9: MOVED_9 })
    await clock.advance(60_000)

    expect(await acceptedTexts(ui)).toEqual([`${ACCEPTED_9} (code unchanged at ${MOVED_9.slice(0, 7)})`])
    expect((await buttonsOf(ui)).filter(item => item.includes('accept-review-9'))).toEqual([])
    // Compared against the PR's base, and once: later refreshes do not ask again.
    expect(commands.filter(command => command.includes('orch-patch-id') && command.includes(`origin/main ${MOVED_9}`))).toHaveLength(1)

    await clock.advance(60_000)

    expect(commands.filter(command => command.includes('orch-patch-id'))).toHaveLength(2)
    expect(await acceptedTexts(ui)).toEqual([`${ACCEPTED_9} (code unchanged at ${MOVED_9.slice(0, 7)})`])
    await ui.unmount()
  })

  test(`${surface}: when the head moves and the PR's patch is another, or cannot be worked out, Accept is back`, async ($, on) => {
    const commands: string[] = []
    const options = {
      ...BUTTONS_TO_TEST,
      onRun: (command: string) => commands.push(command),
      patchIds: { [HEAD_9.slice(0, 12)]: 'a'.repeat(40), [MOVED_9]: 'b'.repeat(40) } as Record<string, string>,
    }
    const clock = host(on, options)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-review-9' })
    await ui.press({ key: 'send' })
    await clock.advance(1)

    options.pullRequests = withHeads({ 12: HEAD_12, 9: MOVED_9 })
    await clock.advance(60_000)

    expect(await acceptedTexts(ui)).toEqual([])
    expect(await buttonsOf(ui)).toContain('accept-review-9:Accept')

    // The patch of the new head cannot be worked out (no objects): as before, the head moved and the button shows.
    options.pullRequests = withHeads({ 12: HEAD_12, 9: `dddd${MOVED_9.slice(4)}` })
    await clock.advance(60_000)

    expect(await acceptedTexts(ui)).toEqual([])
    expect(await buttonsOf(ui)).toContain('accept-review-9:Accept')
    await ui.unmount()
  })

  test(`${surface}: a head that did not move is not compared, and the status line leaves a PR whose patch is unchanged out of what waits for the user`, async ($, on) => {
    const commands: string[] = []
    const statuses: (string | undefined)[] = []
    const same = 'a'.repeat(40)
    const options = {
      ...BUTTONS_IN_PROGRESS,
      statuses,
      onRun: (command: string) => commands.push(command),
      patchIds: { [HEAD_9.slice(0, 12)]: same, [MOVED_9]: same },
    }
    const clock = host(on, options)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-review-9' })
    await ui.press({ key: 'send' })
    await clock.advance(1)
    await clock.advance(60_000)

    expect(commands.filter(command => command.includes('orch-patch-id'))).toEqual([])
    expect(statuses.at(-1)).toBe('orch · 1 running · 1 for you · 0 new')

    options.pullRequests = withHeads({ 12: HEAD_12, 9: MOVED_9 })
    await clock.advance(60_000)

    expect(statuses.at(-1)).toBe('orch · 1 running · 1 for you · 0 new')
    await ui.unmount()
  })

  test(`${surface}: a PR listed under Accept again shows Accept again with the reason, and pressing it hides it again while the line stays`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const options = { ...BUTTONS_TO_TEST, stateMd: '## Testing now\n- #12: a size toggle', prompts }
    const clock = host(on, options)
    await $.command.run(orch(''))
    // The prompt of the turn /orch starts is not the panel's.
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-review-9' })
    await ui.press({ key: 'send' })
    await clock.advance(1)

    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_9])

    // `orch-merge` was refused for a reason that is no finding; the orchestrator asks for the accept again at the same head.
    options.stateMd = `${options.stateMd}\n## Accept again\n- #9: merge refused, retry`
    await clock.advance(60_000)

    expect(await acceptedTexts(ui)).toEqual([])
    expect(await buttonsOf(ui)).toContain('accept-review-9:Accept')
    expect((await ui.find({ type: 'Text', text: /accept again:/ }))?.text.trim()).toBe('accept again: merge refused, retry')
    expect((await ui.find({ type: 'Text', text: /accept again:/ }))?.props.color).toBe('warning')

    await ui.press({ key: 'accept-review-9' })
    await ui.press({ key: 'send' })
    await clock.advance(1)

    expect(prompts.map(prompt => prompt.text)).toEqual([BRIEFED(REVIEW_9), BRIEFED(REVIEW_9)])
    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_9])
    expect(await ui.find({ type: 'Text', text: /accept again:/ })).toBeUndefined()
    expect((await buttonsOf(ui)).filter(item => item.includes('accept-review-9'))).toEqual([])

    // A later refresh with the line still there changes nothing.
    await clock.advance(60_000)

    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_9])

    // The orchestrator removes the line: still accepted. It writes it again later: Accept returns once more.
    options.stateMd = '## Testing now\n- #12: a size toggle'
    await clock.advance(60_000)

    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_9])

    options.stateMd = `${options.stateMd}\n## Accept again\n- #9: retry again`
    await clock.advance(60_000)

    expect(await acceptedTexts(ui)).toEqual([])
    expect((await ui.find({ type: 'Text', text: /accept again:/ }))?.text.trim()).toBe('accept again: retry again')
    await ui.unmount()
  })

  test(`${surface}: a PR under Accept again that was never accepted shows the reason under its row, and a To test row too`, async ($, on) => {
    host(on, { ...BUTTONS_TO_TEST, stateMd: '## Accept again\n- #9: the gate had a hit\n- #12: gh pr ready failed' })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })
    const reasons = (await ui.findAll({ type: 'Text', text: /accept again:/ })).map(item => item.text.trim())

    // #12 is under test as well as to test: its reason shows on the testing line and on its row.
    expect(reasons).toEqual(['accept again: gh pr ready failed', 'accept again: the gate had a hit', 'accept again: gh pr ready failed'])
    await ui.unmount()
  })

  test(`${surface}: a prompt that cannot be sent shows the toast, records nothing, and Accept stays`, async ($, on) => {
    const toasts: string[] = []
    const clock = host(on, { ...BUTTONS_TO_TEST, isSubmitFailing: true, toasts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-test-12' })
    await ui.press({ key: 'accept-review-9' })
    await ui.press({ key: 'send' })
    await clock.advance(1)

    expect(toasts.slice(0, 2)).toEqual(['orch: could not send the prompt for #12', 'orch: could not send it; everything is kept'])
    expect(await acceptedTexts(ui)).toEqual([])
    expect(await buttonsOf(ui)).toEqual(expect.arrayContaining(['accept-test-12:Accept', 'accept-now-12:Accept', 'accept-review-9:Accept']))
    await ui.unmount()
  })

  test(`${surface}: the mark is kept in the store, and a new /orch (a reload, a new session) reads it back`, async ($, on) => {
    const store: Record<string, unknown> = {}
    const clock = host(on, { ...BUTTONS_IN_PROGRESS, store, now: NOW })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-review-9' })
    await ui.press({ key: 'send' })
    await clock.advance(1)

    expect(store['accepts:/repo']).toEqual([{ pr: 9, kind: 'review', sha: HEAD_9.slice(0, 12), at: NOW }])
    await ui.unmount()

    await $.command.run(orch(''))

    const again = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    expect(await acceptedTexts(again)).toEqual([ACCEPTED_9])
    await again.unmount()
  })

  test(`${surface}: a reload (session.start) reads the marks from the store again`, async ($, on) => {
    const store: Record<string, unknown> = {}
    host(on, { ...BUTTONS_IN_PROGRESS, store })
    on('command.register', () => ({ value: { command: 'orch' } }))
    on('tool.register', () => ({ value: undefined }) as never)
    on('ui.panes', () => ({ value: [] }) as never)
    on('session.start', (_$, e) => ({ cwd: e.cwd }))
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    expect(await acceptedTexts(ui)).toEqual([])

    // Another session of the repo accepted #9 meanwhile.
    store['accepts:/repo'] = [{ pr: 9, kind: 'review', sha: HEAD_9.slice(0, 12), at: 5 }]
    await $.session.start({ cwd: '/repo', surface, isInteractive: true })

    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_9])
    await ui.unmount()
  })

  test(`${surface}: marks left in the store by an earlier session hide Accept when /orch turns the mode on, and another repo has none`, async ($, on) => {
    const marks = { 'accepts:/repo': [{ pr: 9, kind: 'review', sha: HEAD_9.slice(0, 12), at: 5 }] }
    host(on, { ...BUTTONS_IN_PROGRESS, store: { ...marks } })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_9])
    await ui.unmount()
  })

  test(`${surface}: another repo root has no marks of this one`, async ($, on) => {
    host(on, { ...BUTTONS_IN_PROGRESS, root: '/other', store: { 'accepts:/repo': [{ pr: 9, kind: 'review', sha: HEAD_9.slice(0, 12), at: 5 }] } })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    expect(await acceptedTexts(ui)).toEqual([])
    expect(await buttonsOf(ui)).toContain('accept-review-9:Accept')
    await ui.unmount()
  })

  test(`${surface}: marks in the store that are not marks are ignored, and the panel still draws`, async ($, on) => {
    host(on, { ...BUTTONS_IN_PROGRESS, store: { 'accepts:/repo': [null, 7, 'x', { pr: 9 }, { pr: 9, kind: 'review', sha: '', at: 1 }] } })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    expect(await acceptedTexts(ui)).toEqual([])
    expect(await buttonsOf(ui)).toContain('accept-review-9:Accept')
    await ui.unmount()
  })

  test(`${surface}: a store that cannot be written keeps the mark for this load and says so in a toast`, async ($, on) => {
    const toasts: string[] = []
    const clock = host(on, { ...BUTTONS_IN_PROGRESS, brokenStore: 'accepts', toasts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-review-9' })
    await ui.press({ key: 'send' })
    await clock.advance(1)

    expect(toasts).toEqual(['orch: could not remember the accept of #9'])
    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_9])
    await ui.unmount()
  })

  test(`${surface}: a PR that is no longer open has its mark dropped from the panel and the store, and a failed gh pr list drops nothing`, async ($, on) => {
    const store: Record<string, unknown> = {}
    const options = { ...BUTTONS_TO_TEST, isGhFailing: false, store }
    const clock = host(on, options)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-review-9' })
    await ui.press({ key: 'send' })
    await clock.advance(1)
    await ui.press({ key: 'accept-test-12' })

    expect((store['accepts:/repo'] as { pr: number }[]).map(record => record.pr).sort()).toEqual([12, 9])

    // gh fails: the list is empty, which does not mean every PR was merged.
    options.isGhFailing = true
    await clock.advance(60_000)

    expect((store['accepts:/repo'] as { pr: number }[]).map(record => record.pr).sort()).toEqual([12, 9])

    options.isGhFailing = false
    await clock.advance(60_000)

    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_12, ACCEPTED_9, ACCEPTED_12])

    // #9 is merged: it is not in the list any more.
    options.pullRequests = JSON.stringify((JSON.parse(LONG_HEADS) as { number: number }[]).filter(pr => pr.number !== 9))
    await clock.advance(60_000)

    expect((store['accepts:/repo'] as { pr: number }[]).map(record => record.pr)).toEqual([12])
    expect(await acceptedTexts(ui)).toEqual([ACCEPTED_12, ACCEPTED_12])
    await ui.unmount()
  })

  test(`${surface}: the status line leaves an accepted Ready for code review PR out of what waits for the user`, async ($, on) => {
    const statuses: (string | undefined)[] = []
    const clock = host(on, { ...BUTTONS_TO_TEST, statuses })
    await $.command.run(orch(''))

    // #9 is ready for code review and nobody works on it, and there is one question.
    expect(statuses.at(-1)).toBe('orch · 0 running · 2 for you · 0 new')

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-review-9' })
    await ui.press({ key: 'send' })
    await clock.advance(1)

    expect(statuses.at(-1)).toBe('orch · 0 running · 1 for you · 0 new')
    await ui.unmount()
  })
}

// --- Test groups: PRs the user tests together on one local combination, accepted with one press. ---

const HEAD_588 = '5885885885881111111111111111111111111111'
const HEAD_590 = '5905905905902222222222222222222222222222'
const HEAD_600 = '6006006006003333333333333333333333333333'

/** #588 and #590 form the group Deck loading; #600 waits alone; #9 is ready for code review. */
const GROUP_PRS = JSON.stringify([
  { number: 588, title: 'Replace the playing song', url: 'https://github.com/o/r/pull/588', isDraft: true, headRefName: 'feat/replace', baseRefName: 'main', headRefOid: HEAD_588, reviewDecision: '' },
  { number: 590, title: 'Shift-drop replaces', url: 'https://github.com/o/r/pull/590', isDraft: true, headRefName: 'feat/shift-drop', baseRefName: 'main', headRefOid: HEAD_590, reviewDecision: '' },
  { number: 600, title: 'Volume marks', url: 'https://github.com/o/r/pull/600', isDraft: true, headRefName: 'feat/volume', baseRefName: 'main', headRefOid: HEAD_600, reviewDecision: '' },
  { number: 9, title: 'Fix the login', url: 'https://github.com/o/r/pull/9', isDraft: false, headRefName: 'fix/x', baseRefName: 'main', headRefOid: 'bbbb', reviewDecision: '' },
])

const GROUP_STATE_MD = [
  '## Testing now',
  '### Group: Deck loading',
  `PRs: #588@${HEAD_588.slice(0, 12)}, #590@${HEAD_590.slice(0, 12)}`,
  '- #588: a load replaces the song of a playing deck',
  '  - Case 1, load onto a playing deck: Deck A playing',
  '- #590: Shift-drop replaces the song',
  '  - Case 2, Shift-drop onto a playing deck: Deck B playing (changed)',
  '## To do',
  '1. Test the group Deck loading',
].join('\n')

/** The test checkout holds the group's combination: main, #588 merged, then #590 merged on top (eeee, its parents ffff and #590's head). */
const GROUP_ON_CHECKOUT = {
  pullRequests: GROUP_PRS,
  head: 'eeee',
  mergeParents: ['ffff', HEAD_590],
  mergeCommits: ['eeee', HEAD_590, 'ffff', HEAD_588],
  agents: [],
  stateMd: GROUP_STATE_MD,
}

const ACCEPT_GROUP = `Group "Deck loading": PRs #588 at ${HEAD_588.slice(0, 12)}, #590 at ${HEAD_590.slice(0, 12)}: tested together and work as intended; mark them ready.`
const TEST_GROUP = 'Group "Deck loading": test the group: put its combination on the test checkout, build the app, prepare the test data for every case and go to the screen of each case.'

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a group on the test checkout shows its title and a list of its features with their cases, the changed ones marked`, async ($, on) => {
    host(on, GROUP_ON_CHECKOUT)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await titlesOf(ui)).toContain('▾ LIVE TESTING Deck loading')
    expect((await under(ui, 'LIVE TESTING')).slice(-4)).toEqual([
      '#588: a load replaces the song of a playing deck',
      '▾ Case 1, load onto a playing deck: Deck A playing',
      '#590: Shift-drop replaces the song',
      '▾ Case 2, Shift-drop onto a playing deck: Deck B playing changed',
    ])
    expect(await testingButtons(ui)).toEqual(['open-590:Open', 'accept-now-590:Accept group', 'problem-590:Problem found'])
    await ui.unmount()
  })

  test(`${surface}: To test lists the group with its PRs, Test group and Accept group, and a PR alone keeps Test this and Accept`, async ($, on) => {
    host(on, GROUP_ON_CHECKOUT)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect((await under(ui, 'WORK')).filter(line => line.includes('Group: '))).toEqual([expect.stringContaining('Group: Deck loading ◀ testing')])
    // The group is one thing to test, next to #600.
    expect(await under(ui, 'WORK')).toContain('To test (2)')
    expect(await buttonsOf(ui)).toEqual([
      'open-590:Open',
      'accept-now-590:Accept group',
      'problem-590:Problem found',
      'accept-review-9:Accept',
      'accept-marked-9:Accept with mark',
      'test-group-588:Test group',
      'accept-group-588:Accept group',
      'test-600:Test this',
      'accept-test-600:Accept',
    ])
    await ui.unmount()
  })

  test(`${surface}: Accept group accepts every PR of the group at the head its combination holds, with one prompt`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const store: Record<string, unknown> = {}
    const clock = host(on, { ...GROUP_ON_CHECKOUT, prompts, store })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-group-588' })

    expect(prompts).toEqual([{ text: ACCEPT_GROUP, asUser: true }])
    expect((store['accepts:/repo'] as { pr: number; kind: string; sha: string }[]).map(record => [record.pr, record.kind, record.sha])).toEqual([
      [588, 'tested', HEAD_588.slice(0, 12)],
      [590, 'tested', HEAD_590.slice(0, 12)],
    ])
    // Both Accept group buttons are gone: the testing line's and the group's in To test.
    expect((await buttonsOf(ui)).filter(button => button.includes('Accept group'))).toEqual([])
    expect((await ui.findAll({ type: 'Text', text: /^group accepted$/ })).length).toBe(2)
    await ui.unmount()
  })

  test(`${surface}: Open and Test group send the group's prompt, and Problem found sends what was seen for the group`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, { ...GROUP_ON_CHECKOUT, prompts })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'open-590' })
    await ui.press({ key: 'test-group-588' })
    await ui.press({ key: 'problem-590' })
    await ui.input({ key: 'problem-input-590', text: ' The drop does nothing. ' })

    expect(prompts).toEqual([
      { text: TEST_GROUP, asUser: true },
      { text: TEST_GROUP, asUser: true },
      { text: 'Group "Deck loading": the test found a problem: The drop does nothing.', asUser: true },
    ])
    await ui.unmount()
  })

  test(`${surface}: a group not on the test checkout is listed under To test with Test group, and the testing line is as before`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, { ...GROUP_ON_CHECKOUT, head: 'bbbb', prompts })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    expect(await ui.find({ type: 'Text', text: /Nothing to test now: the test checkout is on main/ })).toBeDefined()
    expect((await under(ui, 'WORK')).some(line => line.includes('Group: ') && !line.includes('testing'))).toBe(true)
    expect(await ui.find({ type: 'Text', text: /a load replaces/ })).toBeUndefined()

    await ui.press({ key: 'test-group-588' })

    expect(prompts).toEqual([{ text: TEST_GROUP, asUser: true }])
    await ui.unmount()
  })

  test(`${surface}: a group with a PR an agent works on waits: no Test group or Accept group until it is done`, async ($, on) => {
    host(on, {
      ...GROUP_ON_CHECKOUT,
      head: 'bbbb',
      worktreeBranch: 'feat/shift-drop',
      agents: [{ id: 'a1', type: 'orch:worker', description: 'fix the drop', status: 'running' }],
    })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /waiting: #590 in progress/ })).toBeDefined()
    expect((await buttonsOf(ui)).filter(button => button.includes('group'))).toEqual([])
    expect(await buttonsOf(ui)).toContain('stop-590:Stop')
    await ui.unmount()
  })
}

// --- A combination that ends in ordinary commits (join code the merger had to write) is still the local merge under them. ---

/** The group's combination with two ordinary commits of join code on top: jjj2 over jjj1 over the merge eeee (mmmm is main). */
const GROUP_WITH_JOIN_CODE = {
  ...GROUP_ON_CHECKOUT,
  head: 'jjj2',
  mergeParents: ['jjj1'],
  offBase: ['jjj2 jjj1', 'jjj1 eeee', `eeee ffff ${HEAD_590}`, `ffff mmmm ${HEAD_588}`, `${HEAD_590} mmmm`, `${HEAD_588} mmmm`],
}

// --- A PR of a group got a push: the combination on the test checkout holds its old head, and the group is still the one on it. ---

const MOVED_588 = '8888888888888888888888888888888888888888'
const MOVED_590 = '9999999999999999999999999999999999999999'

/** `GROUP_PRS` with the head of each PR in `moved` pushed to a new one. */
const groupPrsMoved = (moved: Record<number, string>) =>
  JSON.stringify((JSON.parse(GROUP_PRS) as { number: number; headRefOid: string }[]).map(pr => ({ ...pr, headRefOid: moved[pr.number] ?? pr.headRefOid })))

/** What git holds under the combination eeee, as full shas: its merges, both PR heads and main (mmmm). */
const COMBINATION_HISTORY = ['eeee', 'ffff', HEAD_588, HEAD_590, 'mmmm']

/** `GROUP_STATE_MD` with the group Volume above Deck loading: #600 is the only PR of Volume. */
const SECOND_GROUP_STATE_MD = [
  '## Testing now',
  '### Group: Volume',
  `PRs: #600@${HEAD_600.slice(0, 12)}`,
  '- #600: the volume marks are drawn',
  ...GROUP_STATE_MD.split('\n').slice(1, -2),
].join('\n')

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a group whose combination ends in ordinary commits is the group on the test checkout, with its buttons`, async ($, on) => {
    host(on, GROUP_WITH_JOIN_CODE)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await titlesOf(ui)).toContain('▾ LIVE TESTING Deck loading')
    expect((await ui.find({ type: 'Text', text: /a load replaces/ }))?.text).toContain('#588: a load replaces the song of a playing deck')
    expect(await testingButtons(ui)).toEqual(['open-590:Open', 'accept-now-590:Accept group', 'problem-590:Problem found'])
    expect((await under(ui, 'WORK')).filter(line => line.includes('Group: '))).toEqual([expect.stringContaining('Group: Deck loading ◀ testing')])
    expect(await ui.find({ type: 'Text', text: /Nothing to test now/ })).toBeUndefined()
    await ui.unmount()
  })

  test(`${surface}: Accept group on such a combination accepts every PR at the head it holds`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, { ...GROUP_WITH_JOIN_CODE, prompts })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-now-590' })

    expect(prompts).toEqual([{ text: ACCEPT_GROUP, asUser: true }])
    await ui.unmount()
  })

  test(`${surface}: one ordinary commit on the merge counts too, and its PRs are listed together when no group names them`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const clock = host(on, {
      ...GROUP_WITH_JOIN_CODE,
      head: 'jjj1',
      mergeParents: ['eeee'],
      offBase: GROUP_WITH_JOIN_CODE.offBase.slice(1),
      stateMd: '## Testing now\n- #590: Shift-drop replaces the song of a playing deck',
      prompts,
    })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    expect(await titlesOf(ui)).toContain('▾ LIVE TESTING #590')
    expect(await under(ui, 'LIVE TESTING')).toContain('Shift-drop replaces the song of a playing deck')

    await ui.press({ key: 'accept-now-590' })

    expect(prompts).toEqual([
      { text: `PRs #588 at ${HEAD_588.slice(0, 12)}, #590 at ${HEAD_590.slice(0, 12)}: tested together and work as intended; mark them ready.`, asUser: true },
    ])
    await ui.unmount()
  })

  test(`${surface}: a PR merged with main and join code on top is a single-PR test`, async ($, on) => {
    host(on, {
      pullRequests: GROUP_PRS,
      head: 'jjj1',
      mergeParents: ['eeee'],
      offBase: ['jjj1 eeee', `eeee ${HEAD_600} mmmm`, `${HEAD_600} mmmm`],
      agents: [],
      stateMd: '## Testing now\n- #600: the volume marks are drawn',
    })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await titlesOf(ui)).toContain('▾ LIVE TESTING #600')
    expect(await under(ui, 'LIVE TESTING')).toContain('the volume marks are drawn')
    expect(await testingButtons(ui)).toEqual(['open-600:Open', 'accept-now-600:Accept', 'problem-600:Problem found'])
    await ui.unmount()
  })

  test(`${surface}: ordinary commits that have no merge of PRs under them still say nothing is being tested`, async ($, on) => {
    host(on, { ...GROUP_WITH_JOIN_CODE, offBase: ['jjj2 jjj1', 'jjj1 mmmm'] })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /Nothing to test now: the test checkout is on no open PR \(jjj2\)/ })).toBeDefined()
    expect(await titlesOf(ui)).toContain('▾ LIVE TESTING')
    expect(await testingButtons(ui)).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: ordinary commits on a PR's own commits say nothing is being tested, though the PR holds a merge`, async ($, on) => {
    host(on, { ...GROUP_WITH_JOIN_CODE, offBase: ['jjj2 jjj1', `jjj1 ${HEAD_588}`, `${HEAD_588} side mmmm`, 'side mmmm other'] })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /Nothing to test now: the test checkout is on no open PR/ })).toBeDefined()
    await ui.unmount()
  })

  test(`${surface}: a merge only in the base, below ordinary commits, is never read: the commits are listed off the base`, async ($, on) => {
    const commands: string[] = []

    host(on, { ...GROUP_WITH_JOIN_CODE, offBase: ['jjj2 mmmm'], onRun: command => commands.push(command) })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /Nothing to test now: the test checkout is on no open PR \(jjj2\)/ })).toBeDefined()
    await ui.unmount()

    // The group's history check is the fallback's own call, not a read of the merge in the base.
    expect(commands.filter(command => command.includes('rev-list') && !command.includes('--max-count=1'))).toEqual([
      'git rev-list --parents -n1 jjj2',
      'git rev-list --parents jjj2 --not origin/main',
    ])
  })

  for (const [why, options] of [
    ['a plain merge', { ...GROUP_ON_CHECKOUT, history: COMBINATION_HISTORY }],
    ['ordinary commits on the merge', { ...GROUP_WITH_JOIN_CODE, history: ['jjj2', 'jjj1', ...COMBINATION_HISTORY] }],
  ] as const) {
    test(`${surface}: ${why} of a combination whose PR head moved since is still the group on the test checkout, with its buttons for the group's first open PR`, async ($, on) => {
      const prompts: { text: string; asUser: boolean }[] = []
      const clock = host(on, { ...options, history: [...options.history], pullRequests: groupPrsMoved({ 590: MOVED_590 }), prompts })
      await $.command.run(orch(''))
      await clock.advance(1)
      prompts.length = 0

      const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

      expect(await titlesOf(ui)).toContain('▾ LIVE TESTING Deck loading')
      expect((await ui.find({ type: 'Text', text: /a load replaces/ }))?.text).toContain('#588: a load replaces the song of a playing deck')
      expect(await ui.find({ type: 'Text', text: /Nothing to test now/ })).toBeUndefined()
      expect(await testingButtons(ui)).toEqual(['open-588:Open', 'accept-now-588:Accept group', 'problem-588:Problem found'])
      expect((await under(ui, 'WORK')).filter(line => line.includes('Group: '))).toEqual([expect.stringContaining('Group: Deck loading ◀ testing')])

      await ui.press({ key: 'open-588' })

      expect(prompts).toEqual([{ text: TEST_GROUP, asUser: true }])
      await ui.unmount()
    })
  }

  test(`${surface}: the group stays on the test checkout when the PR merged last gets a push while the user tests`, async ($, on) => {
    const options = { ...GROUP_ON_CHECKOUT, history: COMBINATION_HISTORY }
    const clock = host(on, options)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await testingButtons(ui)).toEqual(['open-590:Open', 'accept-now-590:Accept group', 'problem-590:Problem found'])

    options.pullRequests = groupPrsMoved({ 590: MOVED_590 })
    await clock.advance(60_000)

    expect(await titlesOf(ui)).toContain('▾ LIVE TESTING Deck loading')
    expect(await ui.find({ type: 'Text', text: /Nothing to test now/ })).toBeUndefined()
    expect(await testingButtons(ui)).toEqual(['open-588:Open', 'accept-now-588:Accept group', 'problem-588:Problem found'])
    await ui.unmount()
  })

  test(`${surface}: a group with every PR moved is still on the test checkout, and its first PR is the one the buttons use`, async ($, on) => {
    host(on, { ...GROUP_ON_CHECKOUT, history: COMBINATION_HISTORY, pullRequests: groupPrsMoved({ 588: MOVED_588, 590: MOVED_590 }) })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await titlesOf(ui)).toContain('▾ LIVE TESTING Deck loading')
    expect(await testingButtons(ui)).toEqual(['open-588:Open', 'accept-now-588:Accept group', 'problem-588:Problem found'])
    await ui.unmount()
  })

  test(`${surface}: a group whose first PR is closed uses its first PR that is still open`, async ($, on) => {
    const withoutFirst = (JSON.parse(groupPrsMoved({ 590: MOVED_590 })) as { number: number }[]).filter(pr => pr.number !== 588)

    host(on, { ...GROUP_ON_CHECKOUT, history: COMBINATION_HISTORY, pullRequests: JSON.stringify(withoutFirst) })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await titlesOf(ui)).toContain('▾ LIVE TESTING Deck loading')
    expect(await testingButtons(ui)).toEqual(['open-590:Open', 'accept-now-590:Accept group', 'problem-590:Problem found'])
    await ui.unmount()
  })

  test(`${surface}: Accept group on a group with a moved PR names the heads the combination holds, and its mark stays while the patch is the same`, async ($, on) => {
    const prompts: { text: string; asUser: boolean }[] = []
    const store: Record<string, unknown> = {}
    const same = 'a'.repeat(40)
    const clock = host(on, {
      ...GROUP_ON_CHECKOUT,
      history: COMBINATION_HISTORY,
      pullRequests: groupPrsMoved({ 590: MOVED_590 }),
      patchIds: { [HEAD_590.slice(0, 12)]: same, [MOVED_590]: same },
      prompts,
      store,
    })
    await $.command.run(orch(''))
    await clock.advance(1)
    prompts.length = 0

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    expect((await buttonsOf(ui)).filter(button => button.includes('Accept group'))).toEqual(['accept-now-588:Accept group', 'accept-group-588:Accept group'])

    await ui.press({ key: 'accept-now-588' })

    expect(prompts).toEqual([{ text: ACCEPT_GROUP, asUser: true }])
    expect((store['accepts:/repo'] as { pr: number; kind: string; sha: string }[]).map(record => [record.pr, record.kind, record.sha])).toEqual([
      [588, 'tested', HEAD_588.slice(0, 12)],
      [590, 'tested', HEAD_590.slice(0, 12)],
    ])

    await clock.advance(60_000)

    expect((await buttonsOf(ui)).filter(button => button.includes('Accept group'))).toEqual([])
    expect((await ui.findAll({ type: 'Text', text: /^group accepted$/ })).length).toBe(2)
    await ui.unmount()
  })

  test(`${surface}: Accept group is back when the moved PR has another patch than the one accepted`, async ($, on) => {
    const clock = host(on, {
      ...GROUP_ON_CHECKOUT,
      history: COMBINATION_HISTORY,
      pullRequests: groupPrsMoved({ 590: MOVED_590 }),
      patchIds: { [HEAD_590.slice(0, 12)]: 'a'.repeat(40), [MOVED_590]: 'b'.repeat(40) },
    })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...FOCUSED_PANE })

    await ui.press({ key: 'accept-now-588' })
    await clock.advance(60_000)

    expect((await buttonsOf(ui)).filter(button => button.includes('Accept group'))).toEqual(['accept-now-588:Accept group', 'accept-group-588:Accept group'])
    expect(await ui.find({ type: 'Text', text: /^group accepted$/ })).toBeUndefined()
    await ui.unmount()
  })

  test(`${surface}: a listed head that is not in the history of the test checkout is no match`, async ($, on) => {
    host(on, {
      ...GROUP_ON_CHECKOUT,
      history: COMBINATION_HISTORY.filter(sha => sha !== HEAD_590),
      elsewhere: [HEAD_590],
      pullRequests: groupPrsMoved({ 590: MOVED_590 }),
    })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /Nothing to test now: the test checkout is on no open PR \(eeee\)/ })).toBeDefined()
    expect(await titlesOf(ui)).toContain('▾ LIVE TESTING')
    expect((await under(ui, 'WORK')).some(line => line.includes('Group: ') && !line.includes('testing'))).toBe(true)
    await ui.unmount()
  })

  test(`${surface}: a listed head git does not know is no match, and no error`, async ($, on) => {
    const toasts: string[] = []

    host(on, { ...GROUP_ON_CHECKOUT, history: COMBINATION_HISTORY.filter(sha => sha !== HEAD_590), pullRequests: groupPrsMoved({ 590: MOVED_590 }), toasts })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /Nothing to test now: the test checkout is on no open PR \(eeee\)/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /fatal|failed/ })).toBeUndefined()
    expect(toasts).toEqual([])
    await ui.unmount()
  })

  test(`${surface}: a group whose PRs are all closed is no match, and git is not asked`, async ($, on) => {
    const commands: string[] = []
    const open = (JSON.parse(GROUP_PRS) as { number: number }[]).filter(pr => pr.number !== 588 && pr.number !== 590)

    host(on, { ...GROUP_ON_CHECKOUT, history: COMBINATION_HISTORY, pullRequests: JSON.stringify(open), onRun: command => commands.push(command) })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /Nothing to test now: the test checkout is on no open PR \(eeee\)/ })).toBeDefined()
    await ui.unmount()

    expect(commands.filter(command => command.includes('--max-count=1'))).toEqual([])
  })

  test(`${surface}: with two groups, the one whose heads are all in the history is on the test checkout`, async ($, on) => {
    const commands: string[] = []

    host(on, {
      ...GROUP_ON_CHECKOUT,
      stateMd: SECOND_GROUP_STATE_MD,
      history: COMBINATION_HISTORY,
      elsewhere: [HEAD_600],
      pullRequests: groupPrsMoved({ 590: MOVED_590 }),
      onRun: command => commands.push(command),
    })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await titlesOf(ui)).toContain('▾ LIVE TESTING Deck loading')
    expect(await testingButtons(ui)).toEqual(['open-588:Open', 'accept-now-588:Accept group', 'problem-588:Problem found'])
    await ui.unmount()

    // One local git call for each group looked at, the first of them in vain.
    expect(commands.filter(command => command.includes('--max-count=1')).slice(0, 2)).toEqual([
      `git rev-list --max-count=1 ${HEAD_600.slice(0, 12)} --not eeee --`,
      `git rev-list --max-count=1 ${HEAD_588.slice(0, 12)} ${HEAD_590.slice(0, 12)} --not eeee --`,
    ])
  })

  test(`${surface}: with two groups whose heads are all in the history, the first one is on the test checkout`, async ($, on) => {
    const stateMd = SECOND_GROUP_STATE_MD.replace(`PRs: #600@${HEAD_600.slice(0, 12)}`, `PRs: #588@${HEAD_588.slice(0, 12)}`)

    host(on, { ...GROUP_ON_CHECKOUT, stateMd, history: COMBINATION_HISTORY, pullRequests: groupPrsMoved({ 590: MOVED_590 }) })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await titlesOf(ui)).toContain('▾ LIVE TESTING Volume')
    await ui.unmount()
  })

  test(`${surface}: a local merge that is in no group is still on no open PR when a head moved`, async ($, on) => {
    const commands: string[] = []

    host(on, {
      ...GROUP_ON_CHECKOUT,
      stateMd: '## Testing now\n- #590: Shift-drop replaces the song of a playing deck',
      history: COMBINATION_HISTORY,
      pullRequests: groupPrsMoved({ 590: MOVED_590 }),
      onRun: command => commands.push(command),
    })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await ui.find({ type: 'Text', text: /Nothing to test now: the test checkout is on no open PR \(eeee\)/ })).toBeDefined()
    await ui.unmount()

    expect(commands.filter(command => command.includes('--max-count=1'))).toEqual([])
  })

  test(`${surface}: a group found through its PRs reads no history`, async ($, on) => {
    const commands: string[] = []

    host(on, { ...GROUP_ON_CHECKOUT, history: COMBINATION_HISTORY, onRun: command => commands.push(command) })
    await $.command.run(orch(''))

    expect(commands.filter(command => command.startsWith('gh pr list --author')).length).toBeGreaterThan(0)
    expect(commands.filter(command => command.includes('--max-count=1'))).toEqual([])
  })

  test(`${surface}: a group found through the history costs one local git call per refresh and no other gh call`, async ($, on) => {
    const commands: string[] = []

    host(on, { ...GROUP_ON_CHECKOUT, history: COMBINATION_HISTORY, pullRequests: groupPrsMoved({ 590: MOVED_590 }), onRun: command => commands.push(command) })
    await $.command.run(orch(''))

    const refreshes = commands.filter(command => command.startsWith('gh pr list --author')).length

    expect(refreshes).toBeGreaterThan(0)
    expect(commands.filter(command => command.includes('--max-count=1'))).toHaveLength(refreshes)
    // The own list and the all-authors list, once each per refresh, as without a group.
    expect(commands.filter(command => command.startsWith('gh '))).toHaveLength(2 * refreshes)
  })

  test(`${surface}: a combination of someone else's PRs under ordinary commits is found through the all-authors list, with one read of the commits`, async ($, on) => {
    const commands: string[] = []

    host(on, {
      head: 'jjj1',
      mergeParents: ['eeee'],
      offBase: ['jjj1 eeee', 'eeee cccc dddd', 'cccc mmmm', 'dddd mmmm'],
      onRun: command => commands.push(command),
    })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    expect(await under(ui, 'LIVE TESTING')).toContain('Their change')
    await ui.unmount()

    expect(commands.filter(command => command.includes('rev-list'))).toEqual(['git rev-list --parents -n1 jjj1', 'git rev-list --parents jjj1 --not origin/main'])
  })

  test(`${surface}: a checkout whose commit has no parent reads no commits off the base`, async ($, on) => {
    const commands: string[] = []

    host(on, { head: 'eeee', mergeParents: [], onRun: command => commands.push(command) })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANE })

    await ui.unmount()

    expect(commands.filter(command => command.includes('rev-list'))).toEqual(['git rev-list --parents -n1 eeee'])
  })
}
