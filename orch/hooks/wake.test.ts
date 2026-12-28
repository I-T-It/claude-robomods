import { describe, expect, test } from 'claude-code/testing'

import { hasSleptThrough, isInCall, lastEndedOf, stoodStillNote, wakeText } from './wake'

const MINUTE = 60_000
const PATH = '/tmp/s/tasks/b1.output'
const launched = (id: string, path: string) => `Command running in background with ID: ${id}. Output is being written to: ${path}. You will be notified when it completes.`
const bash = (id: string, command: string, text?: string) => ({ tool_use_id: id, tool: 'Bash', input: { command }, ...(text === undefined ? {} : { text }) })
const row = (...toolUses: ReturnType<typeof bash>[]) => ({ role: 'assistant', text: '', toolUses })

describe('a subagent that slept through the end of its command', () => {
  test('it is in a call while any tool call has no answer yet', async () => {
    expect(isInCall([row(bash('t1', 'ls', 'a.txt'))])).toBe(false)
    expect(isInCall([row(bash('t1', 'ls', 'a.txt')), row(bash('t2', 'sudo make'))])).toBe(true)
    expect(isInCall([])).toBe(false)
  })

  test('the command named is the one that ended last, found by the answer that names its output file', async () => {
    const other = '/tmp/s/tasks/b2.output'
    const rows = [
      row(bash('t1', 'cargo test', launched('b1', PATH))),
      row(bash('t2', 'pnpm test\n  --run', launched('b2', other))),
      // Reading the output later names the file again, and is no launch.
      row(bash('t3', `tail ${PATH}`, `Output is being written to: ${PATH}`)),
    ]

    expect(lastEndedOf(rows, [PATH, other], [5_000, 9_000])).toEqual({ path: other, command: 'pnpm test --run', endedAt: 9_000 })
    expect(lastEndedOf(rows, [PATH, other], [9_000, 5_000])).toEqual({ path: PATH, command: 'cargo test', endedAt: 9_000 })
    // The answer held by a tool result alone is matched to its call by id.
    const resulted = [row(bash('t1', 'make')), { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 't1', text: launched('b1', PATH) }] }]

    expect(lastEndedOf(resulted, [PATH], [5_000])?.command).toBe('make')
  })

  test('a long command is cut to one short line', async () => {
    const found = lastEndedOf([row(bash('t1', `echo ${'x'.repeat(400)}`, launched('b1', PATH)))], [PATH], [1])

    expect(found?.command.length).toBe(160)
    expect(found?.command.endsWith('…')).toBe(true)
  })

  test('it slept when it started no run since the end, and nothing happened for two minutes', async () => {
    const end = 100 * MINUTE

    expect(hasSleptThrough(end, undefined, end + 2 * MINUTE)).toBe(true)
    expect(hasSleptThrough(end, undefined, end + 2 * MINUTE - 1)).toBe(false)
    expect(hasSleptThrough(end, { startedAt: end - MINUTE, endedAt: end - 1 }, end + 2 * MINUTE)).toBe(true)
    // It started a run after the end: something woke it, and what it waits on now is something else.
    expect(hasSleptThrough(end, { startedAt: end + 1_000, endedAt: end + MINUTE }, end + 60 * MINUTE)).toBe(false)
    // A run that was on when the command ended gets its two minutes from where it ended.
    expect(hasSleptThrough(end, { startedAt: end - MINUTE, endedAt: end + 9 * MINUTE }, end + 10 * MINUTE)).toBe(false)
    expect(hasSleptThrough(end, { startedAt: end - MINUTE, endedAt: end + 9 * MINUTE }, end + 11 * MINUTE)).toBe(true)
  })

  test('the agent is told which command ended, and the orchestrator whether there is anything to send', async () => {
    const slept = { path: PATH, command: 'cargo test', endedAt: 1 }

    expect(wakeText(slept, 'exited with code 0')).toBe(
      `orch mod (automatic, not your orchestrator): your background command ended (exited with code 0) and nothing woke you: \`cargo test\`. Its output is in ${PATH}. Read it and go on with your task.`,
    )

    const agent = { id: 'a1', description: 'build the panel' }
    const sent = stoodStillNote(agent, slept, 'exited with code 1', { isDelivered: true })
    const unsent = stoodStillNote(agent, slept, 'killed', { isDelivered: false, reason: 'no agent a1' })

    expect(sent).toBe(
      'orch mod: Agent stood still. Agent a1 ("build the panel") did not wake when its background command ended (exited with code 1): `cargo test`. The mod has sent it that the command ended, so send it nothing.',
    )
    expect(unsent).toBe(
      'orch mod: Agent stood still. Agent a1 ("build the panel") did not wake when its background command ended (killed): `cargo test`. The mod could not reach it (no agent a1): `SendMessage` it that the command ended.',
    )
  })
})
