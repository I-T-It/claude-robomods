import type { PlanComment } from '../types'
import { rowsOf } from './plan-changes'
import { spotOf } from './plan-comments'

/**
 * The plan panel: the pure parts. A plan is a markdown file the orchestrator wrote under
 * `<repo>/.ai/orchestrator/plans/`; the panel shows it, keeps each version of it and shows what differs between two.
 */

/** The tool the orchestrator calls to put a plan in the panel; the model sees it as `mcp__orch__open_plan`. */
export const PLAN_TOOL = {
  name: 'open_plan',
  description:
    'Orchestrator mode: opens a feature plan (a markdown file) in the Plan side panel inside Claude Code, where the user reads it and ' +
    'compares its versions: what a turn changed in the file is the next version. Call it after writing the plan to .ai/orchestrator/plans/<slug>.md. The result says whether ' +
    'the panel is on screen; when it is not, give the user the path and tell them to run /orch plan. The user comments on parts of the ' +
    'plan, gives general feedback and accepts there; that arrives as user prompts starting "Plan <slug>:".',
  inputSchema: {
    type: 'object',
    properties: { path: { type: 'string', description: 'Absolute path of the plan, a .md file.' } },
    required: ['path'],
  },
} as const

/** How often the text selected in an open plan is looked at: the engine tells of no new selection. */
export const PLAN_SELECTION_MS = 500

export function planDirOf(root: string): string {
  return `${root}/.ai/orchestrator/plans`
}

/** Whether `path` is something the panel can show: a markdown file, named by a non-empty path. */
export function isPlanPath(path: unknown): path is string {
  return typeof path === 'string' && path.trim() !== '' && /\.md$/i.test(path.trim()) && !path.includes('\0')
}

/** The names of the markdown files in the plans folder, the last changed one first: where the plan to open is looked for when none is named. */
export function markdownByAge(entries: readonly { name: string; kind: string; mtimeMs: number }[]): string[] {
  return entries
    .filter(entry => entry.kind === 'file' && /\.md$/i.test(entry.name))
    .sort((a, b) => b.mtimeMs - a.mtimeMs || a.name.localeCompare(b.name))
    .map(entry => entry.name)
}

/** Whether the text of a file in the plans folder is a plan: those start with their slug, as the rules say; notes and reviews do not. */
export function isPlanText(text: string): boolean {
  return /^\s*Slug:/i.test(text)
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

/**
 * Where a version of a plan is kept: in the folder `versions` in the plans folder (`versions/dark-mode.v2.md`), so it outlives a
 * restart and is not taken for a plan. Null for a file in another folder, where stray files could end up in a repository.
 */
export function versionPathOf(path: string, version: number): string | null {
  const [, dir, slug] = /^(.*\/\.ai\/orchestrator\/plans)\/([^/]+)\.md$/i.exec(path.trim()) ?? []

  return dir === undefined ? null : `${dir}/versions/${slug}.v${version}.md`
}

/** The numbers of the versions kept of a plan, going up, from what the folder holds. */
export function versionsOf(entries: readonly { name: string }[], path: string): number[] {
  return entries
    .map(({ name }) => /^(.+)\.v(\d+)\.md$/.exec(name))
    .filter(match => match?.[1] === slugOf(path))
    .map(match => Number(match?.[2]))
    .sort((a, b) => a - b)
}

/** Whether the contents of a plan's accepted file say the plan is accepted. */
export function isAcceptedText(text: string): boolean {
  return /^accepted\b/.test(text.trim())
}

/** The plan's slug: its file name without `.md`, which is how the orchestrator names it. */
export function slugOf(path: string): string {
  return (path.trim().split(/[\\/]/).pop() ?? '').replace(/\.md$/i, '')
}

/** The most of a quoted text that goes in the prompt: the line number says where the rest is. */
const MAX_QUOTE = 500

/**
 * The prompts the panel sends, as the orchestrator's rules read them: every one starts `Plan <slug>:`,
 * as the walkthrough mod's start `Walkthrough #<n>:`. Feedback is the general feedback, then each comment with the text it is on
 * as a quote and where that is: in the newest version, or in the one it was made on when the newest has the text no more.
 */
export function feedbackPrompt(path: string, text: string, comments: readonly PlanComment[] = [], newest = { version: 1, text: '' }): string {
  const general = text.trim() !== '' ? text.trim() : `${comments.length} comment${comments.length === 1 ? '' : 's'} on the plan.`
  const rows = rowsOf(newest.text, newest.text)
  const parts = comments.map((comment, at) => {
    const spot = spotOf(rows, comment)
    const { section, line } = spot ?? comment
    const version = spot === null ? `v${comment.version} (v${newest.version} no longer has this text)` : `v${newest.version}`
    const place = [`Comment ${at + 1} of ${comments.length}`, `on ${version}`, section === '' ? null : `in section "${section}"`, `line ${line}`].filter(Boolean)
    const quote = comment.quote.length > MAX_QUOTE ? `${comment.quote.slice(0, MAX_QUOTE)}…` : comment.quote

    return `${place.join(', ')}:\n${quote.replace(/^/gm, '> ')}\n\n${comment.text.trim()}`
  })

  return [`Plan ${slugOf(path)}: feedback: ${general}`, ...parts].join('\n\n')
}

export function acceptPrompt(path: string): string {
  return `Plan ${slugOf(path)}: accepted. Start execution.`
}
