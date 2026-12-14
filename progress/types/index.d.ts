/** One task on an agent's list, from TodoWrite or TaskCreate. */
export type Task = {
  /** TaskCreate's id; absent for a TodoWrite item. */
  id?: string
  subject: string
  /** What the task reads as while it runs ("Running tests"). */
  activeForm?: string
  status: 'pending' | 'in_progress' | 'completed'
}

/** One agent's row: the main loop (`id` `main`) or a subagent. */
export type AgentProgress = {
  id: string
  description: string
  type: string
  isDone: boolean
  tasks: Task[]
}

declare module 'claude-code' {
  interface PluginState {
    progress: { agents: AgentProgress[] }
  }
}
