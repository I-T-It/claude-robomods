import { describe, expect, test } from 'claude-code/testing'

import { stopBlockersOf } from './stop'

const HANDOVER = '## In flight\n- orch-merge #9: waiting for CI\n  - task bmerge1\n'
const MERGE = { id: 'bmerge1', type: 'shell', description: 'Merge #9', command: '/mods/orch/bin/orch-merge 9 abc1234' }
const WATCH = { id: 'bwatch1', type: 'shell', description: 'Watch feat/x', command: '/mods/orch/bin/orch-watch feat/x' }
const AGENT = { id: 'a1', type: 'orch:worker', description: 'build the panel', status: 'running' }

const blockersOf = (isNow: boolean, found: Partial<Parameters<typeof stopBlockersOf>[1]> = {}) =>
  stopBlockersOf({ isNow, handover: HANDOVER }, { stateMd: HANDOVER, agents: [], tasks: [], ...found })

describe('what keeps a stop from being complete', () => {
  test('nothing, when nothing runs and state.md still is the handover', () => {
    expect(blockersOf(false)).toEqual([])
    expect(blockersOf(true)).toEqual([])
  })

  test('a running agent, but not one whose wait is over: that one has finished', () => {
    expect(blockersOf(false, { agents: [AGENT] })).toEqual(['agent "build the panel" (a1) still runs'])
    expect(blockersOf(false, { agents: [{ ...AGENT, status: 'waiting', isWaitOver: true }] })).toEqual([])
  })

  test('a state.md that changed since the handover', () => {
    expect(blockersOf(false, { stateMd: `${HANDOVER}- one more` })).toEqual(['state.md changed since the handover'])
  })

  test('/orch stop: a merge or watcher counts only while the handover does not name its task', () => {
    expect(blockersOf(false, { tasks: [MERGE] })).toEqual([])
    expect(blockersOf(false, { tasks: [MERGE, WATCH] })).toEqual(['task bwatch1 (/mods/orch/bin/orch-watch feat/x) runs and state.md does not name it'])
  })

  test('/orch stop now: a merge or watcher that runs always counts, any other background command only when it is not named', () => {
    const server = { id: 'bserver1', type: 'shell', description: 'Serve the docs', command: 'serve docs' }

    expect(blockersOf(true, { tasks: [MERGE] })).toEqual(['task bmerge1 (/mods/orch/bin/orch-merge 9 abc1234) still runs: TaskStop it'])
    expect(blockersOf(true, { tasks: [server] })).toEqual(['task bserver1 (serve docs) runs and state.md does not name it'])
    expect(stopBlockersOf({ isNow: true, handover: 'bserver1' }, { stateMd: 'bserver1', agents: [], tasks: [server] })).toEqual([])
  })

  test('a task with no command is named by its description, and a subagent is left to the agent list', () => {
    const monitor = { id: 'm1', type: 'monitor', description: 'Tail the log' }
    const subagent = { id: 'a1', type: 'subagent', description: 'build the panel' }

    expect(blockersOf(false, { tasks: [monitor, subagent] })).toEqual(['task m1 (Tail the log) runs and state.md does not name it'])
  })
})
