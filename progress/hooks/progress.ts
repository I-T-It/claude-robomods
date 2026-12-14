import type { AgentProgress, Task } from '../types'

export const MAIN = 'main'

type TodoItem = { content: string; status: Task['status']; activeForm?: string }
type TaskPatch = { subject?: string; activeForm?: string; status?: Task['status'] | 'deleted' }

/** The agent's row, added at the end when it has none yet. */
export function withAgent(agents: AgentProgress[], id: string, description = '', type = ''): AgentProgress[] {
  if (agents.some(agent => agent.id === id)) {
    return agents
  }

  const isMain = id === MAIN

  return [...agents, { id, description: isMain ? 'main' : description, type: isMain ? '' : type, isDone: false, tasks: [] }]
}

function patchAgent(agents: AgentProgress[], id: string, fn: (agent: AgentProgress) => AgentProgress): AgentProgress[] {
  return withAgent(agents, id).map(agent => (agent.id === id ? fn(agent) : agent))
}

/** TodoWrite sends the whole list each time: it replaces the agent's tasks. */
export function applyTodoWrite(agents: AgentProgress[], id: string, todos: TodoItem[]): AgentProgress[] {
  const tasks = todos.map(todo => ({ subject: todo.content, activeForm: todo.activeForm, status: todo.status }))

  return patchAgent(agents, id, agent => ({ ...agent, tasks }))
}

export function applyTaskCreate(
  agents: AgentProgress[],
  id: string,
  task: { id: string; subject: string; activeForm?: string },
): AgentProgress[] {
  return patchAgent(agents, id, agent => ({ ...agent, tasks: [...agent.tasks, { ...task, status: 'pending' }] }))
}

/** A patch to an id the agent has no task for changes nothing. */
export function applyTaskUpdate(agents: AgentProgress[], id: string, taskId: string, patch: TaskPatch): AgentProgress[] {
  const status = patch.status

  return patchAgent(agents, id, agent => {
    if (status === 'deleted') {
      return { ...agent, tasks: agent.tasks.filter(task => task.id !== taskId) }
    }

    const tasks = agent.tasks.map(task =>
      task.id !== taskId
        ? task
        : {
            ...task,
            subject: patch.subject ?? task.subject,
            activeForm: patch.activeForm ?? task.activeForm,
            status: status ?? task.status,
          },
    )

    return { ...agent, tasks }
  })
}

/** Marks every subagent the engine no longer lists as live as done. */
export function markDone(agents: AgentProgress[], liveIds: ReadonlySet<string>): AgentProgress[] {
  return agents.map(agent =>
    agent.id === MAIN || agent.isDone || liveIds.has(agent.id) ? agent : { ...agent, isDone: true },
  )
}

/** Main first, then running subagents, then finished ones. */
export function ordered(agents: AgentProgress[]): AgentProgress[] {
  const rank = (agent: AgentProgress) => (agent.id === MAIN ? 0 : agent.isDone ? 2 : 1)

  return [...agents].sort((a, b) => rank(a) - rank(b))
}

export type Trimmed = { hiddenDone: number; done: Task[]; doing: Task[]; next: Task[]; hiddenNext: number }

/** The last few done tasks, every running one and the first few to come. */
export function trim(tasks: Task[], keepDone = 2, keepNext = 3): Trimmed {
  const done = tasks.filter(task => task.status === 'completed')
  const doing = tasks.filter(task => task.status === 'in_progress')
  const next = tasks.filter(task => task.status === 'pending')

  return {
    hiddenDone: Math.max(0, done.length - keepDone),
    done: done.slice(-keepDone),
    doing,
    next: next.slice(0, keepNext),
    hiddenNext: Math.max(0, next.length - keepNext),
  }
}

export function counter(tasks: Task[]): string {
  return tasks.length === 0 ? '' : `${tasks.filter(task => task.status === 'completed').length}/${tasks.length}`
}

export const TASKS_TOOL_NAME = 'mcp__progress__tasks'

/** The mod's own task tool, shaped like TodoWrite: each call sends the whole list. */
export const TASKS_TOOL = {
  name: 'tasks',
  description:
    'Your task list, shown live to the user. Send the whole list on every call: at the start of work with 3 or more ' +
    'steps, and again each time a task starts or finishes. Keep exactly one task in_progress. ' +
    'When a hiccup or unplanned work turns up (a failing test, a broken install, a missing dependency, a detour), ' +
    'add it as its own task, mark it in_progress, and send the whole updated list. The list may grow or be reordered.',
  inputSchema: {
    type: 'object',
    properties: {
      todos: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            content: { type: 'string', description: 'The task, imperative ("Run tests")' },
            status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
            activeForm: { type: 'string', description: 'The task while it runs ("Running tests")' },
          },
          required: ['content', 'status'],
        },
      },
    },
    required: ['todos'],
  },
  isDeferred: false,
}

export function isTodoList(value: unknown): value is TodoItem[] {
  return (
    Array.isArray(value) &&
    value.every(
      item =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.content === 'string' &&
        ['pending', 'in_progress', 'completed'].includes(item.status) &&
        (item.activeForm === undefined || typeof item.activeForm === 'string'),
    )
  )
}

/** The line a spawn's prompt gets, so the agent keeps a list the pane can show. */
export const NUDGE =
  'For work with 3 or more steps, keep a task list from the start with the `mcp__progress__tasks` tool ' +
  '(or TaskCreate/TaskUpdate or TodoWrite when you have those): one task in progress at a time, each marked ' +
  'done as soon as it is.'

/** The main session's standing rule. Without it, a session only sees the tool's description and never calls it. */
export const SESSION_RULE =
  'Keep a task list for work with 3 or more steps, so the user can follow it in the progress pane. Use TaskCreate and ' +
  'TaskUpdate or TodoWrite when you have them; otherwise call the `mcp__progress__tasks` tool with the whole list. ' +
  'Send the whole list at the start, and again each time a task starts or finishes. Keep exactly one task in progress, ' +
  'mark each one done as soon as it is, and add unplanned work as its own task.'

/** Agent types that get no nudge: forks share the parent's instructions, orch's carry the rule themselves. */
export function needsNudge(subagentType: string): boolean {
  return subagentType !== 'fork' && !subagentType.startsWith('orch:')
}
