/**
 * What the panel says about the walkthrough mod's work on a PR. That mod is optional: nothing here imports
 * it or declares its state, so its `walked` state is read as untrusted data. When the mod is not installed,
 * has written nothing or wrote something of another shape, every answer is "nothing to say" and the panel
 * draws as it did before.
 */

import { isCarried } from './accepted'
import type { Carried } from './accepted'

export type WalkedLabel = 'walked' | 'walked (stale)'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** The heads the walkthrough mod walked or approved for a PR, from its `walked` state; none for no mark or data of another shape. */
export function walkedHeadsOf(marks: unknown, repoRoot: string, pr: number): string[] {
  const key = `${repoRoot}#${pr}`
  const mark = isObject(marks) && Object.hasOwn(marks, key) ? marks[key] : undefined

  return isObject(mark) ? [mark.sha, mark.approvedSha].filter((head): head is string => typeof head === 'string' && head !== '') : []
}

/**
 * The mark for a PR, from the walkthrough mod's `walked` state (`{ [`${repoRoot}#${pr}`]: { sha, approvedSha?, … } }`):
 * `walked` when the head it walked or the head it approved is the PR's head now, or its patch is (`carried`: the PR's head
 * moved by a merge of the base that left the PR's own diff as it was), `walked (stale)` when it walked an older head with
 * another patch (the PR has been pushed to since), `null` for no mark, an unknown head or data of another shape.
 */
export function walkedLabelOf(marks: unknown, repoRoot: string, pr: number, headRefOid: string, carried: Carried = {}): WalkedLabel | null {
  const heads = walkedHeadsOf(marks, repoRoot, pr)

  if (heads.length === 0 || headRefOid === '') {
    return null
  }

  return heads.some(head => head === headRefOid || isCarried(carried, { number: pr, headRefOid }, head)) ? 'walked' : 'walked (stale)'
}

/** Whether a `$.command.list()` answer holds a command by that name; anything but a list of commands holds none. */
export function hasCommand(commands: unknown, name: string): boolean {
  return Array.isArray(commands) && commands.some(command => isObject(command) && command.name === name)
}
