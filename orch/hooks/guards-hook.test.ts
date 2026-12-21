import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const ROOT = '/repo'
const WORKTREE = '/repo/.claude/worktrees/agent-a1'
const SUBDIR = '/repo/app'

/** The git facts the hook asks for, by directory: `--git-dir` then `--git-common-dir`. */
const GIT_DIRS: Record<string, string> = {
  [ROOT]: '/repo/.git\n/repo/.git\n',
  [SUBDIR]: '/repo/.git\n/repo/.git\n',
  [WORKTREE]: '/repo/.git/worktrees/agent-a1\n/repo/.git\n',
  '/other': '/other/.git\n/other/.git\n',
}

type Host = {
  /** The commands and Agent calls that reached the engine beneath the plugin. */
  ran: string[]
  /** The filesystem type `stat` reports, by path prefix; anything else is ext4. */
  fsTypes: Record<string, string>
  /** The type of each agent `$.agent.list()` lists. */
  agentTypes: Record<string, string>
  isGitFailing: boolean
  started: number
}

/** The engine beneath the plugin: a repo at /repo, Bash that answers `ok`, agents that start with the next id. */
function host(on: On): Host {
  const state: Host = { ran: [], fsTypes: { '/tmp': 'tmpfs' }, agentTypes: {}, isGitFailing: false, started: 0 }

  mock.clock(on)
  mock.store(on)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.status', () => ({ value: undefined }))
  on('command.list', () => ({ value: [] }))
  on('fs.read', () => ({ value: '# rules' }))
  on('session.cwd', () => ({ value: ROOT }))
  on('env.get', () => ({ value: '/home/u' }) as never)
  on('process.run', (_$, e) => {
    const argv = e.argv as string[]
    const done = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })

    if (state.isGitFailing && argv[0] === 'git') {
      throw new Error('git is gone')
    }

    if (argv[0] === 'git' && argv[1] === 'rev-parse') {
      return done('/repo/.git\n')
    }

    if (argv[0] === 'git' && argv[1] === '-C') {
      const found = GIT_DIRS[argv[2] ?? '']

      return found === undefined ? done('', 128) : done(found)
    }

    if (argv[0] === 'sh') {
      const path = argv[argv.length - 1] ?? ''
      const prefix = Object.keys(state.fsTypes).find(key => path === key || path.startsWith(`${key}/`))

      return done(`${prefix === undefined ? 'ext2/ext3' : state.fsTypes[prefix]}\n`)
    }

    return done('')
  })
  on('agent.list', () => ({ value: Object.entries(state.agentTypes).map(([id, type]) => ({ id, type, description: '', status: 'running' })) }) as never)
  on('tool.call', (_$, e) => {
    state.ran.push(e.tool === 'Bash' ? String((e as { command?: string }).command) : e.tool)

    return { result: { stdout: 'ok', stderr: '', interrupted: false } as never, text: 'ok' } as never
  })
  on('agent.spawn', () => {
    state.started += 1

    return { model: 'claude-opus-5-5', agentId: `s${state.started}` } as never
  })

  return state
}

/** `/orch`, which turns the mode on. */
const modeOn = ($: any) => $.command.run({ command: 'orch', args: '' } as never)

const bash = ($: any, command: string, agentId?: string) => $.tool.call({ tool: 'Bash', command, tool_use_id: 'b1', ...(agentId === undefined ? {} : { agentId }) } as never)
const spawn = ($: any, overrides: Record<string, unknown> = {}) =>
  $.agent.spawn({ tool_use_id: 'toolu_1', prompt: 'review it', description: 'review', subagentType: 'fork', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'm', background: true, fork: true, ...overrides } as never)

const isBlocked = (answer: { deny?: string; text?: string; isError?: boolean }) => (answer.deny ?? answer.text ?? '').includes('orch: blocked')
const contextOf = (answer: { context?: readonly string[] }) => (answer.context ?? []).join('\n')

test('the main session may switch, commit and stash in the root checkout: it is the orchestrator setting up the test checkout', async ($, on) => {
  const state = host(on)
  await modeOn($)

  for (const command of ['git switch --detach origin/pr54', 'git commit -m x', 'git stash', 'git reset --hard origin/main', 'gh pr checkout 54']) {
    expect(isBlocked(await bash($, command)), command).toBe(false)
  }

  expect(state.ran).toHaveLength(5)
})

test('a fork or any subagent that switches, resets, stashes, commits or pulls in the root is blocked, with the worktree to use instead', async ($, on) => {
  const state = host(on)
  await modeOn($)
  const { agentId } = await spawn($)

  for (const command of ['git checkout pr54', 'git switch -c x', 'gh pr checkout 54', 'git reset --hard HEAD~1', 'git stash', 'git commit -m x', 'git pull --ff-only', 'git add -A && git commit -m x', `git -C ${ROOT} commit -m x`, `cd ${SUBDIR} && git switch x`]) {
    const answer = await bash($, command, agentId)

    expect(isBlocked(answer), command).toBe(true)
    expect(answer.deny ?? answer.text, command).toContain('/repo/.claude/worktrees/')
  }

  expect(state.ran).toEqual([])
})

test('reads and everything in a worktree are allowed for a subagent', async ($, on) => {
  host(on)
  await modeOn($)
  const { agentId } = await spawn($)

  for (const command of ['git status', 'git log --oneline', 'git fetch origin', 'git stash list', 'git reset --soft HEAD~1', `git worktree add --detach ${ROOT}/.claude/worktrees/x origin/pr54`, `git -C ${WORKTREE} checkout pr54`, `git -C ${WORKTREE} commit -m x`, `cd ${WORKTREE} && git commit -m x`, 'git -C /other commit -m x', 'git -C "$WT" commit -m x', 'ls']) {
    expect(isBlocked(await bash($, command, agentId)), command).toBe(false)
  }
})

test('an agent started in a worktree of its own (isolation: "worktree") runs git there without -C, but not in the root by path', async ($, on) => {
  host(on)
  await modeOn($)
  await $.tool.call({ tool: 'Agent', description: 'build', prompt: 'build it', isolation: 'worktree', tool_use_id: 'toolu_9' } as never)
  const { agentId } = await spawn($, { tool_use_id: 'toolu_9', subagentType: 'orch:worker', fork: false })

  expect(isBlocked(await bash($, 'git commit -m x', agentId))).toBe(false)
  expect(isBlocked(await bash($, 'git checkout -b feat/x', agentId))).toBe(false)
  expect(isBlocked(await bash($, `git -C ${ROOT} checkout main`, agentId))).toBe(true)
})

test('an agent given a directory runs there: a worktree is free, the root is not', async ($, on) => {
  host(on)
  await modeOn($)
  const inWorktree = await spawn($, { cwd: WORKTREE })
  const inRoot = await spawn($, { tool_use_id: 'toolu_2', cwd: ROOT })

  expect(isBlocked(await bash($, 'git commit -m x', inWorktree.agentId))).toBe(false)
  expect(isBlocked(await bash($, 'git commit -m x', inRoot.agentId))).toBe(true)
})

test('an agent spawned by an isolated agent inherits the worktree', async ($, on) => {
  host(on)
  await modeOn($)
  await $.tool.call({ tool: 'Agent', description: 'build', prompt: 'build it', isolation: 'worktree', tool_use_id: 'toolu_9' } as never)
  const parent = await spawn($, { tool_use_id: 'toolu_9', subagentType: 'orch:worker', fork: false })
  const child = await spawn($, { tool_use_id: 'toolu_10', parentAgentId: parent.agentId, subagentType: 'Explore', fork: false })

  expect(isBlocked(await bash($, 'git commit -m x', child.agentId))).toBe(false)
})

test('an agent that enters a worktree runs git there afterwards; leaving it puts it back in the root', async ($, on) => {
  host(on)
  await modeOn($)
  const { agentId } = await spawn($, { subagentType: 'orch:worker', fork: false })

  expect(isBlocked(await bash($, 'git commit -m x', agentId))).toBe(true)
  await $.tool.call({ tool: 'EnterWorktree', path: WORKTREE, agentId } as never)
  expect(isBlocked(await bash($, 'git commit -m x', agentId))).toBe(false)
  await $.tool.call({ tool: 'ExitWorktree', action: 'keep', agentId } as never)
  expect(isBlocked(await bash($, 'git commit -m x', agentId))).toBe(true)
})

test('an agent not seen starting (before a reload) is taken for an orch agent in a worktree of its own, else for one in the root', async ($, on) => {
  const state = host(on)
  await modeOn($)
  state.agentTypes = { old1: 'orch:worker', old2: 'general-purpose' }

  expect(isBlocked(await bash($, 'git commit -m x', 'old1'))).toBe(false)
  expect(isBlocked(await bash($, 'git commit -m x', 'old2'))).toBe(true)
  expect(isBlocked(await bash($, `git -C ${ROOT} commit -m x`, 'old1'))).toBe(true)
})

test('only the main session approves a `Test run` list: it is the user who says yes, and no agent can ask him', async ($, on) => {
  const state = host(on)
  await modeOn($)
  const { agentId } = await spawn($, { subagentType: 'orch:opener', fork: false })

  for (const command of ['/mods/orch/bin/orch-test-run approve /repo/q.md --repo /repo', 'cd /repo && "/mods/orch/bin/orch-test-run" approve q.md --repo /repo', 'python3 -I ./orch-test-run approve q.md --repo /repo']) {
    const answer = await bash($, command, agentId)

    expect(isBlocked(answer), command).toBe(true)
    expect(answer.deny ?? answer.text, command).toContain('the user')
  }

  expect(state.ran).toEqual([])
  expect(isBlocked(await bash($, '/mods/orch/bin/orch-test-run new approve --repo /repo', agentId))).toBe(false)
  expect(isBlocked(await bash($, 'grep -n "orch-test-run approve" rules/test-checkout.md', agentId))).toBe(false)
  expect(isBlocked(await bash($, '/mods/orch/bin/orch-test-run approve /repo/q.md --repo /repo'))).toBe(false)
})

test('the guard does nothing while the mode is off, and a guard that fails lets the command through', async ($, on) => {
  const state = host(on)
  const { agentId } = await spawn($)

  expect(isBlocked(await bash($, 'git commit -m x', agentId))).toBe(false)
  await modeOn($)
  state.isGitFailing = true
  expect(isBlocked(await bash($, 'git commit -m x', agentId))).toBe(false)
})

test('a worktree, target dir or TMPDIR on tmpfs warns the caller after the command ran; it is never blocked', async ($, on) => {
  const state = host(on)
  await modeOn($)

  const worktree = await bash($, 'git worktree add /tmp/wt origin/x')
  const target = await bash($, 'CARGO_TARGET_DIR=/tmp/t cargo build')
  const tmpdir = await bash($, 'TMPDIR=/tmp/x cargo test')
  const subagent = await bash($, 'git worktree add /tmp/wt2 origin/x', (await spawn($)).agentId)

  expect(state.ran).toHaveLength(4)
  expect(contextOf(worktree)).toContain('worktree /tmp/wt is on tmpfs')
  expect(contextOf(target)).toContain('target dir /tmp/t is on tmpfs')
  expect(contextOf(tmpdir)).toContain('TMPDIR /tmp/x is on tmpfs')
  expect(contextOf(subagent)).toContain('/tmp/wt2')
  expect(contextOf(worktree)).toContain('.claude/worktrees')
})

test('nothing on tmpfs, or a command with no placement, adds no warning and asks nothing of the machine', async ($, on) => {
  host(on)
  await modeOn($)

  expect(contextOf(await bash($, `git worktree add ${ROOT}/.claude/worktrees/x origin/x`))).toBe('')
  expect(contextOf(await bash($, 'TMPDIR=/home/u/.cache/t cargo fmt'))).toBe('')
  expect(contextOf(await bash($, 'ls /tmp'))).toBe('')
})

test('a long TMPDIR is reported even on disk', async ($, on) => {
  host(on)
  await modeOn($)

  const long = `/home/u/${'a-long-directory/'.repeat(5)}t`

  expect(contextOf(await bash($, `TMPDIR=${long} cargo test`))).toContain(`${long.length} characters`)
})

test('the warning is not given while the mode is off', async ($, on) => {
  host(on)

  expect(contextOf(await bash($, 'git worktree add /tmp/wt origin/x'))).toBe('')
})

test('an Agent call with isolation: "worktree" warns when the repo is on tmpfs, and says nothing when it is not', async ($, on) => {
  const state = host(on)
  await modeOn($)

  const call = (id: string) => $.tool.call({ tool: 'Agent', description: 'build', prompt: 'build it', isolation: 'worktree', tool_use_id: id } as never)

  expect(contextOf(await call('t1'))).toBe('')
  state.fsTypes = { '/repo': 'tmpfs' }
  expect(contextOf(await call('t2'))).toContain('/repo/.claude/worktrees is on tmpfs')
})
