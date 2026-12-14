import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { isTypedToOrchAgent, SEND_AGAIN_MS, sendOrHold, TYPED_TO_AGENT_WARNING } from './typed'

const ENGINE = { plugin: 'engine' }

/** An `agent.spawn` as the engine raised it in a session when the user typed into a finished agent's transcript view. */
const typed = (agentId: string | null, prompt: string, overrides: Record<string, unknown> = {}) =>
  ({
    tool_use_id: '',
    prompt,
    description: 'build the panel',
    subagentType: 'orch:worker',
    provider: { plugin: 'orch', tier: 'user' },
    parentModel: 'claude-opus-5-5',
    permissionMode: 'bypassPermissions',
    background: true,
    fork: false,
    ...(agentId !== null && { resume: { agentId } }),
    ...overrides,
  }) as never

/** The engine beneath the plugin: each spawn that gets through starts the agent, and is collected. */
function host(on: On): { clock: ReturnType<typeof mock.clock>; started: string[] } {
  const clock = mock.clock(on, { now: 1_000_000 })
  const started: string[] = []

  on('agent.spawn', ($, e) => {
    started.push(e.prompt)

    return { model: 'claude-opus-5-5', agentId: e.resume?.agentId ?? 'new' } as never
  })

  return { clock, started }
}

describe('typed to an orch agent', () => {
  test("the user's message to a finished orch agent counts", () => {
    expect(isTypedToOrchAgent({ tool_use_id: '', subagentType: 'orch:worker', resume: { agentId: 'a1' } }, ENGINE)).toBe(true)
    expect(isTypedToOrchAgent({ tool_use_id: '', subagentType: 'orch:merger', resume: { agentId: 'a1' } }, ENGINE)).toBe(true)
  })

  test("the orchestrator's SendMessage, a new agent, another agent type, a plugin's spawn, a teammate or a workflow agent does not", () => {
    const resume = { agentId: 'a1' }

    expect(isTypedToOrchAgent({ tool_use_id: 'toolu_1', subagentType: 'orch:worker', resume }, ENGINE)).toBe(false)
    expect(isTypedToOrchAgent({ tool_use_id: '', subagentType: 'orch:worker' }, ENGINE)).toBe(false)
    expect(isTypedToOrchAgent({ tool_use_id: '', subagentType: 'general-purpose', resume }, ENGINE)).toBe(false)
    expect(isTypedToOrchAgent({ tool_use_id: '', subagentType: 'orch:worker', resume }, { plugin: 'walkthrough' })).toBe(false)
    expect(isTypedToOrchAgent({ tool_use_id: '', subagentType: 'orch:worker', resume, isTeammate: true }, ENGINE)).toBe(false)
    expect(isTypedToOrchAgent({ tool_use_id: '', subagentType: 'orch:worker', resume, workflow: { runId: 'wf_1', agentIndex: 1 } }, ENGINE)).toBe(false)
  })
})

describe('send or hold', () => {
  test('the first send is held, the same one again goes through, and a third send is held again', () => {
    const first = sendOrHold(new Map(), 'a1', 'merge it', 0)

    expect(first.isSent).toBe(false)

    const second = sendOrHold(first.held, 'a1', ' merge it\n', 1_000)

    expect(second.isSent).toBe(true)
    expect(sendOrHold(second.held, 'a1', 'merge it', 2_000).isSent).toBe(false)
  })

  test('a different message, or the same one after a long pause, is held again', () => {
    const first = sendOrHold(new Map(), 'a1', 'merge it', 0)
    const other = sendOrHold(first.held, 'a1', 'wait, do not merge', 1_000)

    expect(other.isSent).toBe(false)
    expect(sendOrHold(other.held, 'a1', 'merge it', 2_000).isSent).toBe(false)
    expect(sendOrHold(other.held, 'a1', 'wait, do not merge', 2_000 + SEND_AGAIN_MS).isSent).toBe(false)
  })

  test('each agent holds its own message', () => {
    const toFirst = sendOrHold(new Map(), 'a1', 'merge it', 0)
    const toSecond = sendOrHold(toFirst.held, 'a2', 'merge it', 1_000)

    expect(toSecond.isSent).toBe(false)
    expect(sendOrHold(toSecond.held, 'a1', 'merge it', 2_000).isSent).toBe(true)
    expect(sendOrHold(toSecond.held, 'a2', 'merge it', 2_000).isSent).toBe(true)
  })
})

test('a message typed to a finished orch agent is refused with the warning once, and goes through when sent again', async ($, on) => {
  const { started } = host(on)

  expect(await $.agent.spawn(typed('w1', 'merge it'))).toEqual({ deny: TYPED_TO_AGENT_WARNING })
  expect(started).toEqual([])
  expect(await $.agent.spawn(typed('w1', 'merge it'))).toEqual({ model: 'claude-opus-5-5', agentId: 'w1' })
  expect(started).toEqual(['merge it'])
})

test('a message sent again after a long pause is warned about again', async ($, on) => {
  const { clock, started } = host(on)

  expect((await $.agent.spawn(typed('w2', 'merge it'))).deny).toBe(TYPED_TO_AGENT_WARNING)
  await clock.advance(SEND_AGAIN_MS + 1)
  expect((await $.agent.spawn(typed('w2', 'merge it'))).deny).toBe(TYPED_TO_AGENT_WARNING)
  expect(started).toEqual([])
})

test("the orchestrator's SendMessage to a finished agent, a new dispatch and the main session's prompts are never held", async ($, on) => {
  const { started } = host(on)
  on('prompt.submit', (_$, e) => ({ text: e.text }))

  expect((await $.agent.spawn(typed('w3', 'carry on', { tool_use_id: 'toolu_1' }))).deny).toBeUndefined()
  expect((await $.agent.spawn(typed(null, 'build it', { tool_use_id: 'toolu_2' }))).deny).toBeUndefined()
  expect(started).toEqual(['carry on', 'build it'])
  expect(await $.prompt.submit({ text: 'merge it', wait: false, origin: { kind: 'composer' } } as never)).toEqual({ text: 'merge it' })
})
