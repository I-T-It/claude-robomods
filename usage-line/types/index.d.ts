export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

export type Snapshot = {
  contextPercent?: number
  contextTokens?: number
  contextWindow?: number
  limits: Limit[]
  costUsd?: number
}

/** One limit window as the model and the state file see it: the rounded percentage and when it resets. */
export type Window = { percent: number; resetsAt?: string }

/** The two windows the model is told about; a window the engine has no reading for is left out. */
export type Windows = { sevenDay?: Window; fiveHour?: Window }

/** The 5-point step (percent divided by 5, rounded down) each window stood at when the model was last told. */
export type Steps = { sevenDay?: number; fiveHour?: number }

declare module 'claude-code' {
  interface PluginState {
    'usage-line': {
      snapshot: Snapshot | null
      tokens: number
      eurRate: number | null
      now: number
      /** Per conversation (`main`, or `agent:<id>` for a subagent): the steps its last Usage line carried. */
      told: Record<string, Steps>
    }
  }
}
