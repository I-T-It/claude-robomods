import type { Accept } from '../types'

/** The kinds of Accept a PR can have: the code review's, and the manual test's. */
export type AcceptKind = Accept['kind']

/**
 * Heads found to carry an accepted head's patch, as the `refresh` found them: `carriedKey(pr, accepted sha)` to the PR's head
 * (the full oid) whose own diff against its base is the one at the accepted sha.
 */
export type Carried = Readonly<Record<string, string>>

/** The key of a `Carried` entry: the PR and the head that was accepted (or walked). */
export const carriedKey = (pr: number, sha: string): string => `${pr}:${sha}`

/** Whether the PR's head now is one found to carry the patch at `sha`. */
export function isCarried(carried: Carried, pr: { number: number; headRefOid: string }, sha: string): boolean {
  return pr.headRefOid !== '' && carried[carriedKey(pr.number, sha)] === pr.headRefOid
}

/**
 * The record that hides a PR's Accept of this kind, or undefined when the button shows. A record hides it while all of these hold:
 * it is for this PR and kind; the PR's head still starts with the `sha` it carried, or a head that moved has the same patch
 * (`carried`: a merge of the base into the PR leaves the PR's own diff as it was, so the accept still covers it); and the
 * PR is not under "Accept again", or its line there was first seen (`againSeenAt`, by PR) before the record was made.
 */
export function acceptedRecord(
  records: readonly Accept[],
  pr: { number: number; headRefOid: string },
  kind: AcceptKind,
  againSeenAt: Readonly<Record<number, number>> = {},
  carried: Carried = {},
): Accept | undefined {
  const record = records.find(item => item.pr === pr.number && item.kind === kind)

  if (record === undefined || record.sha === '' || !(pr.headRefOid.startsWith(record.sha) || isCarried(carried, pr, record.sha))) {
    return undefined
  }

  const seen = againSeenAt[pr.number]

  return seen !== undefined && seen > record.at ? undefined : record
}

/** Whether a PR's Accept of this kind is hidden: see `acceptedRecord`. */
export function isAccepted(
  records: readonly Accept[],
  pr: { number: number; headRefOid: string },
  kind: AcceptKind,
  againSeenAt: Readonly<Record<number, number>> = {},
  carried: Carried = {},
): boolean {
  return acceptedRecord(records, pr, kind, againSeenAt, carried) !== undefined
}

/** What the row says for an accept: `accepted at <sha7>`, with where the code is unchanged when the head moved since. */
export function acceptedText(record: Accept, pr: { headRefOid: string }): string {
  const accepted = `accepted at ${record.sha.slice(0, 7)}`

  return pr.headRefOid.startsWith(record.sha) ? accepted : `${accepted} (code unchanged at ${pr.headRefOid.slice(0, 7)})`
}

/**
 * The heads among `shas` (accepted or walked heads of the PR) whose patch is still to be compared with the PR's head now:
 * the ones the head does not start with, not found carried to this head, and not compared at this head before (`checked`,
 * as `<pr>:<sha>:<head>`). Each once; a PR with no known head has none.
 */
export function shasToCompare(
  pr: { number: number; headRefOid: string },
  shas: readonly string[],
  carried: Carried,
  checked: ReadonlySet<string>,
): string[] {
  if (pr.headRefOid === '') {
    return []
  }

  return [...new Set(shas)].filter(
    sha => sha !== '' && !pr.headRefOid.startsWith(sha) && !isCarried(carried, pr, sha) && !checked.has(`${carriedKey(pr.number, sha)}:${pr.headRefOid}`),
  )
}

/** `carried` with the PR's head found to carry the patch at `sha`, replacing what was found for that `sha` before. */
export function withCarried(carried: Carried, pr: number, sha: string, head: string): Carried {
  return { ...carried, [carriedKey(pr, sha)]: head }
}

/** `carried` without the entries of PRs that are not in `openPrs`. */
export function pruneCarried(carried: Carried, openPrs: readonly number[]): Carried {
  return Object.fromEntries(Object.entries(carried).filter(([key]) => openPrs.includes(Number(key.split(':')[0]))))
}

/** The patch-id `orch-patch-id` printed, or null when it exited non-zero or printed anything but a hex id. */
export function patchIdOf(run: { exitCode: number; stdout: string } | null): string | null {
  const id = run === null || run.exitCode !== 0 ? '' : run.stdout.trim()

  return /^[0-9a-f]{40,64}$/.test(id) ? id : null
}

/** The records with `record` in, replacing the one for the same PR and kind; the new one goes last. */
export function withAccept(records: readonly Accept[], record: Accept): Accept[] {
  return [...records.filter(item => item.pr !== record.pr || item.kind !== record.kind), record]
}

/**
 * The records of PRs that are still open. When `isListKnown` is false (the `gh pr list` failed) nothing is dropped: an
 * empty list then does not mean every PR was merged.
 */
export function pruneAccepts(records: readonly Accept[], openPrs: readonly number[], isListKnown: boolean): Accept[] {
  return isListKnown ? records.filter(record => openPrs.includes(record.pr)) : [...records]
}

/**
 * When each PR's line under "Accept again" was first seen: a PR already there keeps its time, a PR whose line is new
 * gets `now`, and a PR whose line is gone loses its entry.
 */
export function againSeenAtOf(before: Readonly<Record<number, number>>, again: readonly { pr: number }[], now: number): Record<number, number> {
  return Object.fromEntries(again.map(({ pr }) => [pr, before[pr] ?? now]))
}

/** The records in what the store held; anything that is not a record (the store is untrusted data) is left out. */
export function acceptsOf(value: unknown): Accept[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.filter(
    (item): item is Accept =>
      typeof item === 'object' &&
      item !== null &&
      typeof item.pr === 'number' &&
      (item.kind === 'review' || item.kind === 'tested') &&
      typeof item.sha === 'string' &&
      item.sha !== '' &&
      typeof item.at === 'number',
  )
}
