import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const OK = { exitCode: 0, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } as const
const START = { cwd: '/repo', surface: 'terminal', isInteractive: true } as const
const ONE = '1'.repeat(40)
const TWO = '2'.repeat(40)

/**
 * A checkout at /repo with nothing changed, whose HEAD answers each `git rev-parse HEAD` in turn.
 * `ran` keeps every command, `opened` every pane opened.
 */
function host(on: On, heads: string[]): { ran: string[]; opened: string[] } {
  const ran: string[] = []
  const opened: string[] = []
  let asked = 0

  mock.store(on)
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('process.run', ($, e) => {
    const command = e.argv.join(' ')
    ran.push(command)
    const stdout = command.includes('--show-toplevel')
      ? '/repo\n'
      : command.includes('--git-common-dir')
        ? '/repo/.git\n'
        : command === 'git rev-parse HEAD'
          ? `${heads[Math.min(asked++, heads.length - 1)]}\n`
          : ''

    return { value: { ...OK, stdout } }
  })
  on('tool.call', () => ({ result: { type: 'update' }, text: 'ok' }) as never)
  on('ui.open', ($, e) => {
    opened.push(e.id)

    return { value: { isPlaced: true } } as never
  })
  on('ui.close', () => ({ value: undefined }))

  return { ran, opened }
}

const edit = (path: string, agentId?: string) =>
  ({ tool: 'Edit', file_path: path, old_string: 'a', new_string: 'b', ...(agentId === undefined ? {} : { agentId }) }) as never
const walk = (args: string) => ({ command: 'walkthrough', args }) as never
const diffs = (ran: string[]) => ran.filter(command => command.startsWith('git diff'))

test('edits by the main loop inside the repo are walked; a subagent\'s and outside paths are not', async ($, on) => {
  const { ran } = host(on, [ONE])
  await $.session.start(START)

  await $.tool.call(edit('/repo/app/A.php'))
  await $.tool.call({ tool: 'Write', file_path: '/repo/app/B.php', content: 'x' } as never)
  await $.tool.call(edit('/repo/app/A.php'))
  await $.tool.call(edit('/repo/app/C.php', 'agent-1'))
  await $.tool.call(edit('/elsewhere/D.php'))
  await $.tool.call(edit('/repository/E.php'))

  const result = await $.command.run(walk('session'))

  expect(diffs(ran)[0]).toBe(`git diff -M --no-color ${ONE} -- app/A.php app/B.php`)
  expect(result.text).toBe(`Nothing changed between ${ONE.slice(0, 7)} and the working tree.`)
})

test('HEAD at session start is recorded once and kept over a later session.start', async ($, on) => {
  const { ran } = host(on, [ONE, TWO])

  await $.session.start(START)
  await $.session.start(START)
  await $.tool.call(edit('/repo/app/A.php'))
  await $.command.run(walk('session'))

  expect(diffs(ran)[0]).toBe(`git diff -M --no-color ${ONE} -- app/A.php`)
})

test('a session target with no edits says so and opens nothing', async ($, on) => {
  const { opened } = host(on, [ONE])

  await $.session.start(START)
  const result = await $.command.run(walk('session'))

  expect(result.text).toBe('This session edited no files in /repo.')
  expect(opened).toEqual([])
})
