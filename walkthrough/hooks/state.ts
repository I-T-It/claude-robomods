import type { EngineInterface } from 'claude-code'

import type { Flag, QA, RepoSettings, Tour, WalkedMark } from '../types'

/**
 * The mod's `$.state` values, as each file that reads or writes them declares its own atom of
 * (the engine lists a module's state from atoms written in that file):
 * - `walk`: the walk open in this session, one at a time;
 * - `walked`: PRs walked, keyed `${repoRoot}#${pr}`, which orch reads for its walked marks;
 * - `session`: what this session's main loop edited, for `/walkthrough session`.
 */
export const PANE = 'walkthrough'

/** Tours kept in the store, newest last; older ones are dropped, so reopening one never runs the guide again. */
const KEPT_TOURS = 20

export type Progress = { index: number; qa: Record<string, QA[]>; flags: Flag[]; visited: number[] }

export async function loadTour($: EngineInterface, key: string): Promise<Tour | null> {
  const value = (await $.store.get(key)) as Tour | undefined

  return value !== undefined && value !== null && Array.isArray(value.stops) ? value : null
}

export async function saveTour($: EngineInterface, tour: Tour): Promise<void> {
  const kept = (((await $.store.get('tours')) ?? []) as string[]).filter(key => key !== tour.key)
  const all = [...kept, tour.key]
  const dropped = all.slice(0, Math.max(0, all.length - KEPT_TOURS))

  await $.store.set(tour.key, tour)
  await $.store.set('tours', all.slice(-KEPT_TOURS))

  for (const key of dropped) {
    await $.store.delete(key)
    await $.store.delete(`progress:${key}`)
  }
}

export async function loadProgress($: EngineInterface, tourKey: string): Promise<Progress | null> {
  const value = (await $.store.get(`progress:${tourKey}`)) as Progress | undefined

  return value !== undefined && value !== null && typeof value.index === 'number' ? value : null
}

export async function saveProgress($: EngineInterface, tourKey: string, progress: Progress): Promise<void> {
  await $.store.set(`progress:${tourKey}`, progress)
}

/** The walked marks of every repository, as the store keeps them per repository. */
export async function loadWalked($: EngineInterface): Promise<Record<string, WalkedMark>> {
  const marks: Record<string, WalkedMark> = {}

  for (const key of await $.store.keys()) {
    if (key.startsWith('walked:')) {
      Object.assign(marks, ((await $.store.get(key)) ?? {}) as Record<string, WalkedMark>)
    }
  }

  return marks
}

export async function saveWalked($: EngineInterface, repoRoot: string, marks: Record<string, WalkedMark>): Promise<void> {
  const own = Object.fromEntries(Object.entries(marks).filter(([, mark]) => mark.repoRoot === repoRoot))

  await $.store.set(`walked:${repoRoot}`, own)
}

/** The newest head of a PR approved here (the walked mark's `approvedSha`), whether or not the approval was commented on GitHub. */
export async function loadApprovedSha($: EngineInterface, repoRoot: string, pr: number): Promise<string | undefined> {
  const marks = ((await $.store.get(`walked:${repoRoot}`)) ?? {}) as Record<string, WalkedMark | undefined>
  const sha = marks[`${repoRoot}#${pr}`]?.approvedSha

  return typeof sha === 'string' && sha !== '' ? sha : undefined
}

/** Whether Approve and Merge post the approval comment in this repository: off until it is turned on. */
export async function loadComment($: EngineInterface, repoRoot: string): Promise<boolean> {
  const settings = (await $.store.get(`settings:${repoRoot}`)) as RepoSettings | undefined | null

  return settings?.postApprovalComment === true
}

export async function saveComment($: EngineInterface, repoRoot: string, isOn: boolean): Promise<void> {
  const kept = ((await $.store.get(`settings:${repoRoot}`)) ?? {}) as RepoSettings

  await $.store.set(`settings:${repoRoot}`, { ...kept, postApprovalComment: isOn })
}
