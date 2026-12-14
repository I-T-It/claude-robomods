import type { PlanView } from '../types'

/**
 * The plan panel: the pure parts. A plan is a markdown file the orchestrator wrote under
 * `<repo>/.ai/orchestrator/plans/`; the panel shows it and follows the file as it changes.
 */

/** The tool the orchestrator calls to put a plan in the panel; the model sees it as `mcp__orch__open_plan`. */
export const PLAN_TOOL = {
  name: 'open_plan',
  description:
    'Orchestrator mode: opens a feature plan (a markdown file) in the Plan side panel inside Claude Code, where the user reads it and ' +
    'sees it update when the file changes. Call it after writing the plan to .ai/orchestrator/plans/<slug>.md. The result says whether ' +
    'the panel is on screen; when it is not, give the user the path and tell them to run /orch plan. The panel has Feedback and Accept; ' +
    'they arrive as user prompts starting "Plan <slug>:".',
  inputSchema: {
    type: 'object',
    properties: { path: { type: 'string', description: 'Absolute path of the plan, a .md file.' } },
    required: ['path'],
  },
} as const

/** How often an open plan is checked for a change on disk. */
export const PLAN_POLL_MS = 2_000

export function planDirOf(root: string): string {
  return `${root}/.ai/orchestrator/plans`
}

/** Whether `path` is something the panel can show: a markdown file, named by a non-empty path. */
export function isPlanPath(path: unknown): path is string {
  return typeof path === 'string' && path.trim() !== '' && /\.md$/i.test(path.trim()) && !path.includes('\0')
}

/**
 * The plan to open when none is named: the most recently changed `.md` in the plans folder. A plan's
 * data files (`<slug>-input.*`) are not plans.
 */
export function newestPlan(entries: readonly { name: string; kind: string; mtimeMs: number }[]): string | null {
  const plans = entries
    .filter(entry => entry.kind === 'file' && /\.md$/i.test(entry.name) && !/-input\./i.test(entry.name))
    .sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name))

  return plans[0]?.name ?? null
}

/**
 * The panel's view of a file that was read, or of one that could not be. `isAccepted` is what the plan's accepted marker
 * says (`acceptedPathOf`); a plan that could not be read is not accepted.
 */
export function planViewOf(
  path: string,
  read: { text: string; mtimeMs: number; size: number } | null,
  error?: string,
  isAccepted = false,
): PlanView {
  return read === null
    ? { path, text: '', mtimeMs: 0, size: 0, error: error ?? 'unreadable', isAccepted: false }
    : { path, text: read.text, mtimeMs: read.mtimeMs, size: read.size, error: null, isAccepted }
}

/**
 * Where a plan's accepted state lives: a file beside the plan with `.accepted` for `.md` (`dark-mode.accepted`), in the
 * plans folder, which is the user's and git-ignores itself. It outlives the panel, the session and a restart.
 */
export function acceptedPathOf(path: string): string {
  return `${path.trim().replace(/\.md$/i, '')}.accepted`
}

/** What the file holds once the plan is accepted, and after Feedback reopened it; `at` is the time, as an ISO string. */
export const acceptedMarker = (at: string): string => `accepted ${at}\n`
export const reopenedMarker = (at: string): string => `reopened ${at}\n`

/** Whether the contents of a plan's accepted file say the plan is accepted. */
export function isAcceptedText(text: string): boolean {
  return /^accepted\b/.test(text.trim())
}

/** Whether the file on disk differs from what the panel shows, going by its time and size alone. */
export function hasPlanChanged(view: PlanView | null, stat: { mtimeMs: number; size: number } | null): boolean {
  if (view === null) {
    return false
  }

  return stat === null ? view.error === null : view.error !== null || stat.mtimeMs !== view.mtimeMs || stat.size !== view.size
}

/** The plan's slug: its file name without `.md`, which is how the orchestrator names it. */
export function slugOf(path: string): string {
  return (path.trim().split(/[\\/]/).pop() ?? '').replace(/\.md$/i, '')
}

/**
 * The prompts the panel sends, as the orchestrator's rules read them: every one starts `Plan <slug>:`,
 * as the walkthrough mod's start `Walkthrough #<n>:`.
 */
export function feedbackPrompt(path: string, text: string): string {
  return `Plan ${slugOf(path)}: feedback: ${text.trim()}`
}

export function acceptPrompt(path: string): string {
  return `Plan ${slugOf(path)}: accepted. Start execution.`
}
