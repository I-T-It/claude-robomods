import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { AgentProgress, Task } from '../types'
import {
  MAIN,
  NUDGE,
  SESSION_RULE,
  TASKS_TOOL,
  TASKS_TOOL_NAME,
  applyTaskCreate,
  applyTaskUpdate,
  applyTodoWrite,
  counter,
  isTodoList,
  markDone,
  needsNudge,
  ordered,
  trim,
  withAgent,
} from './progress'

const PANE = 'progress'
const TITLE = 'Progress'
const AGENTS_EVERY_MS = 3000
const LIVE = new Set(['pending', 'running', 'waiting'])

const agents = atom({ plugin: 'progress', key: 'agents' } as const, [] as AgentProgress[])

async function refreshDone($: EngineInterface): Promise<void> {
  const ours = await read($, agents)

  if (!ours.some(agent => agent.id !== MAIN && !agent.isDone)) {
    return
  }

  const live = new Set((await $.agent.list()).filter(agent => LIVE.has(agent.status)).map(agent => agent.id))
  await update($, agents, list => markDone(list, live))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'progress', description: 'Open or close the progress pane' })
    // Sessions without TodoWrite or the Task tools get this one, so every agent can keep a list.
    await $.tool.register(TASKS_TOOL)
    $.clock.every(AGENTS_EVERY_MS, () => void refreshDone($))
    void $.ui.open({ id: PANE, title: TITLE })

    return next(e)
  })

  // Every session, not only orch: the rule sits in the system prompt, where TodoWrite's guidance sits.
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)

    return { sections: [...composed.sections, { id: 'progress:tasks', text: SESSION_RULE, scope: 'session' }] }
  })

  on('tool.call', { tool: TASKS_TOOL_NAME }, async ($, e) => {
    const todos = (e as unknown as { todos?: unknown }).todos

    if (!isTodoList(todos)) {
      return { deny: 'todos must be an array of { content, status, activeForm? }.' }
    }

    await update($, agents, list => applyTodoWrite(list, e.agentId ?? MAIN, todos))

    return { result: 'Task list updated.' }
  })

  on('command.run', { command: 'progress' }, async $ => {
    // An open pane can be waiting undrawn (opened unasked on a narrow surface): that one gets placed, not closed.
    if ((await $.ui.panes()).some(pane => pane.id === PANE && pane.isPlaced)) {
      await $.ui.close({ id: PANE })

      return { text: 'Progress pane closed.' }
    }

    await $.ui.open({ id: PANE, title: TITLE })

    return { text: 'Progress pane opened.' }
  })

  on('agent.spawn', async ($, e, next) => {
    const isRewritable = e.workflow === undefined && needsNudge(e.subagentType)
    const started = await next(isRewritable ? { ...e, prompt: `${e.prompt}\n\n${NUDGE}` } : e)

    if ('agentId' in started && started.agentId !== undefined) {
      const id = started.agentId
      await update($, agents, list => withAgent(list, id, e.description, e.subagentType)).catch(() => {})
    }

    return started
  })

  on('tool.call', async ($, e, next) => {
    if (e.tool !== 'TodoWrite' && e.tool !== 'TaskCreate' && e.tool !== 'TaskUpdate') {
      return next(e)
    }

    const ran = await next(e)

    if (ran.deny !== undefined || ran.isError) {
      return ran
    }

    const id = e.agentId ?? MAIN

    // A failure here only costs the pane a line; the tool's answer goes back untouched.
    try {
      if (e.tool === 'TodoWrite') {
        await update($, agents, list => applyTodoWrite(list, id, e.todos))
      } else if (e.tool === 'TaskCreate') {
        const created = (ran.result as { task?: { id: string } } | undefined)?.task

        if (created !== undefined) {
          await update($, agents, list =>
            applyTaskCreate(list, id, { id: created.id, subject: e.subject, activeForm: e.activeForm }),
          )
        }
      } else {
        await update($, agents, list =>
          applyTaskUpdate(list, id, e.taskId, { subject: e.subject, activeForm: e.activeForm, status: e.status }),
        )
      }
    } catch {}

    return ran
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const list = ordered(await read($, agents)).filter(agent => agent.id === MAIN || agent.tasks.length > 0 || !agent.isDone)

    if (list.length === 0) {
      return <Text dimColor>No tasks yet. They show up here once an agent writes a task list.</Text>
    }

    const line = (task: Task) => {
      if (task.status === 'completed') {
        return (
          <Text dimColor wrap="truncate-end">
            {'  ✓ '}
            {task.subject}
          </Text>
        )
      }

      if (task.status === 'in_progress') {
        return (
          <Text color="claude" wrap="truncate-end">
            {'  ▸ '}
            {task.activeForm ?? task.subject}
          </Text>
        )
      }

      return (
        <Text wrap="truncate-end">
          {'  ○ '}
          {task.subject}
        </Text>
      )
    }

    const more = (count: number, label: string) =>
      count === 0 ? null : (
        <Text dimColor>
          {'    +'}
          {count} {label}
        </Text>
      )

    const heading = (agent: AgentProgress) =>
      agent.id === MAIN ? 'main' : `${agent.type}: ${agent.description}`

    return (
      <Box flexDirection="column">
        {list.map(agent => {
          if (agent.isDone) {
            return (
              <Text dimColor wrap="truncate-end">
                ✓ {heading(agent)} {counter(agent.tasks)}
              </Text>
            )
          }

          const shown = trim(agent.tasks)

          return (
            <Box flexDirection="column" marginBottom={1}>
              <Text bold wrap="truncate-end">
                ● {heading(agent)} <Text dimColor>{counter(agent.tasks)}</Text>
              </Text>
              {agent.tasks.length === 0 && <Text dimColor>{'  no task list'}</Text>}
              {more(shown.hiddenDone, 'done')}
              {shown.done.map(line)}
              {shown.doing.map(line)}
              {shown.next.map(line)}
              {more(shown.hiddenNext, 'more')}
            </Box>
          )
        })}
      </Box>
    )
  })
}
