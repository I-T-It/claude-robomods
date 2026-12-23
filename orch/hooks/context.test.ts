import { describe, expect, test } from 'claude-code/testing'

import { agentsContextOf, compactionReminderOf, continueContextOf, rulesContextOf, stopContextOf } from './context'

const ROOT = '/home/me/.claude/mods/orch'

describe('rules context', () => {
  test('is the intro and the rules alone while the walkthrough mod is absent', () => {
    expect(rulesContextOf(ROOT, '# orch rules', null)).toBe(
      [
        `The orch mod turned orchestrator mode on. <mod> is ${ROOT}.`,
        'Follow these rules until the user runs /orch off:',
        '',
        '# orch rules',
      ].join('\n'),
    )
  })

  test('adds the walkthrough rules after the orch rules when the mod is installed', () => {
    const text = rulesContextOf(ROOT, '# orch rules', '# walkthrough rules')

    expect(text.startsWith(rulesContextOf(ROOT, '# orch rules', null))).toBe(true)
    expect(text.endsWith('\n\n# walkthrough rules')).toBe(true)
  })

  test('an empty walkthrough rules file adds nothing', () => {
    expect(rulesContextOf(ROOT, '# orch rules', '')).toBe(rulesContextOf(ROOT, '# orch rules', null))
  })
})

describe('compaction reminder', () => {
  test('names the orch rules alone while the walkthrough mod is absent', () => {
    const text = compactionReminderOf(ROOT, false)

    expect(text).toBe(
      `orch mod: orchestrator mode is still on. Read the rules again from ${ROOT}/rules/orch.md (<mod> is ${ROOT}), then .ai/orchestrator/index.md and state.md, before the next action.`,
    )
    expect(text).not.toContain('walkthrough')
  })

  test('also names the walkthrough rules when the mod is installed', () => {
    const text = compactionReminderOf(ROOT, true)

    expect(text).toContain(`${ROOT}/rules/orch.md and ${ROOT}/rules/walkthrough.md`)
    expect(text).toContain('(<mod> is ' + ROOT + ')')
    expect(text).toContain('state.md, before the next action.')
  })
})

describe('stop and continue notes', () => {
  for (const [isNow, command] of [
    [false, '/orch stop'],
    [true, '/orch stop now'],
  ] as const) {
    test(`the ${command} note names its command, the rules file and the mod folder, and what both stops do`, () => {
      const text = stopContextOf(ROOT, isNow)

      expect(text).toContain(`The user ran ${command}.`)
      expect(text).toContain(`<mod> is ${ROOT}`)
      expect(text).toContain(`"/orch stop", in ${ROOT}/rules/orch.md`)
      expect(text).toContain('delete the edge check-in and resume crons that state.md lists')
      expect(text).toContain('full handover')
      expect(text).toContain('keep every worktree with unpushed work and name it to the user')
      expect(text).toContain('call the tool safe_to_quit')
      expect(text).toContain('Dispatch nothing new')
    })
  }

  test('the stop note lets the running agents finish their jobs and stops none', () => {
    const text = stopContextOf(ROOT, false)

    expect(text).toContain('let every running agent finish the job it started and wait for its report, however long it takes')
    expect(text).not.toContain('TaskStop')
    expect(text).not.toContain('orch-app')
  })

  test('the stop now note stops the agents, merges and watchers without waiting, ends what those agents started, and records what is pushed from git and gh', () => {
    const text = stopContextOf(ROOT, true)

    expect(text).toContain('TaskStop every running agent and every background watch this session started (orch-merge, orch-watch, gh pr checks --watch and the like), without waiting')
    expect(text).toContain(`end the apps and test servers those agents started with ${ROOT}/bin/orch-app stop and nothing else, name what it leaves running in state.md`)
    expect(text).toContain('record from git and gh what is pushed and what is unpushed in which worktree')
    expect(text).not.toContain('finish the job')
  })

  test('the continue note names the rules file and the steps in order', () => {
    const text = continueContextOf(ROOT)

    expect(text).toContain(`<mod> is ${ROOT}`)
    expect(text).toContain(`${ROOT}/rules/orch.md`)

    const steps = ['read the memory', 'run the sweep', 'check every item under ## In flight', 'resume the agents that are alive', 'take over the work of the dead ones', 'create the edge wake-ups that apply', 'report as news what finished and what was taken over', 'say in one line what is next']
    const at = steps.map(step => text.indexOf(step))

    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })
})

describe('agents note', () => {
  test('a count names the rules section, the state.md line, and raising and lowering it', () => {
    const text = agentsContextOf(ROOT, 5)

    expect(text).toContain('/orch agents 5.')
    expect(text).toContain(`<mod> is ${ROOT}`)
    expect(text).toContain(`"Agent count" in ${ROOT}/rules/orch.md`)
    expect(text).toContain('`Agents: 5` at the top of state.md and a decisions.md line')
    expect(text).toContain('with fewer than 5 agents running, dispatch more of the queued work now')
    expect(text).toContain('with 5 or more, let every running agent finish and start nothing new until fewer than 5 run')
    expect(text).toContain('Stop none.')
    expect(text).toContain("waits for /orch continue or the user's go")
  })

  test('edge names the state.md line, the 98% and 85% targets, the dispatch line, a gradual ramp-up, small jobs, catching up, a pause, the check-in and resume crons, unattended work and the usage cap that still wins', () => {
    const text = agentsContextOf(ROOT, 'edge')

    expect(text).toContain('/orch agents edge.')
    expect(text).toContain('`Agents: edge` at the top of state.md')
    expect(text).toContain('run unattended on orch-pace')
    expect(text).toContain('budget line that rises to about 98% when it resets')
    expect(text).toContain("stays under 85% while the user's other sessions are active")
    expect(text).toContain('"dispatch: up to K agents" pull the next ready work')
    expect(text).toContain('ramping up a few agents per turn')
    expect(text).toContain('small single-PR jobs')
    expect(text).toContain('"dispatch: 1 agent (catching up)" keep one agent working and start no second')
    expect(text).toContain('"dispatch: pause" start nothing new (the 7-day usage is over its line, or one agent would hit the 5-hour cap well before its reset) and let the running agents finish')
    expect(text).toContain('keep one recurring CronCreate check-in every 15 minutes, off the :00 and :30 marks')
    expect(text).toContain('delete it and create one one-shot CronCreate (recurring false) at orch-pace\'s "resume at"')
    expect(text).toContain('keep the cron ids in state.md, /orch stop deletes them and /orch continue creates what applies')
    expect(text).not.toContain('keep exactly one agent working')
    expect(text).not.toContain('hold new dispatches')
    expect(text).toContain('park every question as a file instead of waiting')
    expect(text).toContain('UI PRs go to the click-through and then wait for the user')
    expect(text).toContain('report it as news when all work stopped')
    expect(text).toContain('when the user returns say in one line what needs them first, as /orch briefing prints the rest')
    expect(text).not.toContain('digest')
    expect(text).toContain('with more agents running than the line allows stop no agent: each finishes its job and nothing new starts until the line allows another')
    expect(text).not.toContain('the pause message')
    expect(text).not.toContain('TaskStop')
    expect(text).toContain('a usage cap still does')
    expect(text).toContain("waits for /orch continue or the user's go")
    expect(text).not.toContain('Stop none')
  })
})
