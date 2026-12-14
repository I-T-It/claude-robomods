import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Flag, PullRequestTarget, Tour, Walk, WalkedMark } from '../types'
import { firstLine, placeOf, prNow, run } from './git'
import { mapPathOf, whereOf, writeMap } from './map'
import { loadApprovedSha, loadComment, PANE, saveComment, saveWalked } from './state'

const walkAtom = atom({ plugin: 'walkthrough', key: 'walk' } as const, null)
const walkedAtom = atom({ plugin: 'walkthrough', key: 'walked' } as const, {})

const MARKER = /<!-- walkthrough-approved: ([0-9a-f]{40}) -->/g

/**
 * The "What should happen now?" field as typed so far, for [Send flags]. Kept out of `$.state` so
 * typing does not redraw the pane; a reload losing it costs only an unsent draft.
 */
let draft = ''

export function setDraft(text: string): void {
  draft = text
}

/** The approval text: one line people read, and a marker the next walkthrough finds its start in. */
export function approvalBody(sha: string): string {
  return `✅ Personal code check: approved (${sha.slice(0, 12)})\n\n<!-- walkthrough-approved: ${sha} -->`
}

/** The SHAs approved in a PR's comments (`gh pr view --json comments`), oldest first. */
export function approvalShasOf(comments: unknown): string[] {
  if (!Array.isArray(comments)) {
    return []
  }

  return comments.flatMap(comment => {
    const body = typeof comment === 'object' && comment !== null ? (comment as { body?: unknown }).body : undefined

    return typeof body === 'string' ? [...body.matchAll(MARKER)].map(match => match[1] ?? '') : []
  })
}

/**
 * The approved SHAs a delta walk may start from, in the order `deltaStartOf` ends up trying them
 * (last first): the markers on GitHub, then the approval recorded here, which is tried first. Comments
 * may be off, so the approval recorded here is what stands for a PR that has no marker.
 */
export function approvalsOf(comments: unknown, recordedSha: string | undefined): string[] {
  const markers = approvalShasOf(comments)

  return recordedSha === undefined ? markers : [...markers.filter(sha => sha !== recordedSha), recordedSha]
}

/**
 * Where the next walk of a PR starts: the newest approved SHA that is still an ancestor of the head
 * (a delta walk), else the whole PR, with a note when an approval exists but no longer applies.
 */
export async function deltaStartOf(
  approved: readonly string[],
  head: string,
  isAncestor: (sha: string) => Promise<boolean>,
): Promise<{ from?: string; note?: string }> {
  for (const sha of [...approved].reverse()) {
    if (sha === head) {
      return { note: `Already approved at ${sha.slice(0, 12)}; this is the full walk.` }
    }

    if (await isAncestor(sha)) {
      return { from: sha }
    }
  }

  return approved.length === 0 ? {} : { note: 'Approved commit no longer in the branch, full walk.' }
}

/** Whether orch mode is on. The orch mod is optional: absent, unreadable or of another shape, this is false. */
export async function isOrchOn($: EngineInterface): Promise<boolean> {
  try {
    const read: { value?: unknown } = await $.state.get({ plugin: 'orch', key: 'isOn' } as never)

    return read.value === true
  } catch {
    return false
  }
}

function prOf(tour: Tour): PullRequestTarget | null {
  return tour.target.kind === 'pr' ? tour.target : null
}

/** `path:line, stop title: flag` per flag, one line each. */
function flagLines(tour: Tour, flags: readonly Flag[]): string[] {
  return flags.map(flag => {
    const stop = tour.stops.find(one => one.id === flag.stopId)
    const where = stop === undefined ? undefined : whereOf(tour, stop)[0]

    return `- ${where === undefined ? '' : `${where}, `}${stop?.title ?? flag.stopId}: ${flag.text}`
  })
}

export function flagsPrompt(tour: Tour, flags: readonly Flag[], text: string, isOrch: boolean): string {
  const pr = prOf(tour)
  const lead = isOrch && pr !== null ? `Walkthrough #${pr.number}: flags for the PR's agent:` : `Fix these from my walkthrough of ${tour.label}:`

  return [lead, ...flagLines(tour, flags), ...(text.trim() === '' ? [] : ['', text.trim()])].join('\n')
}

export function textPrompt(tour: Tour, text: string, mapPath: string, isOrch: boolean): string {
  const pr = prOf(tour)

  if (isOrch && pr !== null) {
    return `Walkthrough #${pr.number}: ${text.trim()}`
  }

  const head = tour.head === 'worktree' ? 'the working tree' : tour.head.slice(0, 12)

  return `${text.trim()}\n\n(From my walkthrough of ${tour.label} at ${head}; map: ${mapPath})`
}

async function submit($: EngineInterface, text: string): Promise<void> {
  await $.prompt.submit({ text, asUser: true })
}

async function setWalk($: EngineInterface, change: (walk: Walk) => Walk): Promise<void> {
  await update($, walkAtom, walk => (walk === null ? null : change(walk)))
}

/**
 * What every ending does once: the map file, and for a PR the walked mark at the walked head
 * (with the approved SHA when there is one), kept in the store.
 */
export async function recordEnding($: EngineInterface, approvedSha?: string): Promise<string> {
  const walk = await read($, walkAtom)
  const tour = walk?.tour

  if (walk === null || tour === undefined) {
    return ''
  }

  const now = await $.clock.now()
  let mapPath = mapPathOf(tour, now)

  if (walk.isRecorded !== true) {
    try {
      mapPath = await writeMap($, tour, walk, now)
    } catch (error) {
      $.ui.toast(`walkthrough: could not write ${mapPath}: ${error instanceof Error ? error.message : String(error)}`)
    }

    await setWalk($, one => ({ ...one, isRecorded: true }))
  }

  const pr = prOf(tour)

  if (pr !== null) {
    const key = `${tour.repoRoot}#${pr.number}`
    const stored = await loadApprovedSha($, tour.repoRoot, pr.number)
    const marks = await update($, walkedAtom, all => {
      const before: WalkedMark | undefined = all[key]
      // The newest approval stays through walks that approve nothing: the next walk starts from it.
      const kept = approvedSha ?? before?.approvedSha ?? stored

      return { ...all, [key]: { repoRoot: tour.repoRoot, pr: pr.number, sha: tour.head, ...(kept === undefined ? {} : { approvedSha: kept }), at: now } }
    })

    await saveWalked($, tour.repoRoot, marks)
  }

  return mapPath
}

/** Posts the approval of the walked head, unless a comment already carries its marker. */
async function approveOnGitHub($: EngineInterface, tour: Tour, pr: PullRequestTarget): Promise<{ error: string } | { isPosted: boolean }> {
  const now = await prNow($, tour, pr.number)

  if ('error' in now) {
    return now
  }

  if (approvalShasOf(now.comments).includes(tour.head)) {
    return { isPosted: false }
  }

  const body = approvalBody(tour.head)
  const argv = pr.isOwn ? ['gh', 'pr', 'comment', String(pr.number), '--body', body] : ['gh', 'pr', 'review', String(pr.number), '--approve', '--body', body]
  const posted = await run($, argv, tour.repoRoot)

  return posted.ok ? { isPosted: true } : { error: `${argv.slice(0, 3).join(' ')} failed: ${firstLine(posted.stderr) || 'is gh logged in?'}` }
}

async function sending($: EngineInterface): Promise<Walk | null> {
  const walk = await read($, walkAtom)

  if (walk === null || walk.tour === undefined || walk.status === 'sending') {
    return null
  }

  await setWalk($, one => ({ ...one, status: 'sending', error: undefined, outcome: undefined }))

  return walk
}

async function done($: EngineInterface, outcome: { error: string } | { outcome: string }): Promise<void> {
  await setWalk($, one => ({ ...one, status: 'end', ...('error' in outcome ? { error: outcome.error, outcome: undefined } : { error: undefined, outcome: outcome.outcome }) }))
}

/**
 * An accepted ending (Approve, Merge): the walk is settled, so the walk is dropped and the pane closes, as orch's
 * Plan pane does on Accept. The prompt is sent without waiting for the turn it starts, and the pane closes at once.
 * With no prompt (orch off) the outcome stays as a toast, since the end screen that showed it is gone.
 * A refusal or an error never comes here: it keeps the end screen, with its reason.
 */
async function accepted($: EngineInterface, outcome: string, prompt?: string): Promise<void> {
  const sent = prompt === undefined ? undefined : submit($, prompt).catch(() => $.ui.toast('walkthrough: could not send the prompt to this session'))

  if (prompt === undefined) {
    $.ui.toast(outcome)
  }

  await finish($)
  await sent
}

/** Turns the approval comment on GitHub on or off for a repository; an open walk of it shows the change at once. */
export async function setComment($: EngineInterface, repoRoot: string, isOn: boolean): Promise<void> {
  await saveComment($, repoRoot, isOn)
  await update($, walkAtom, walk => (walk === null || walk.tour?.repoRoot !== repoRoot ? walk : { ...walk, isCommenting: isOn }))
}

/**
 * `/walkthrough comment on|off|status`: for the repository of the open walk, else of this session's
 * checkout. Answers the command's text.
 */
export async function commentCommand($: EngineInterface, change: 'on' | 'off' | 'status'): Promise<string> {
  const repoRoot = (await read($, walkAtom))?.tour?.repoRoot ?? (await placeOf($))?.repoRoot

  if (repoRoot === undefined) {
    return `Not a git repository: ${await $.session.cwd()}.`
  }

  if (change !== 'status') {
    await setComment($, repoRoot, change === 'on')
  }

  return `Approval comment on GitHub: ${(await loadComment($, repoRoot)) ? 'on' : 'off'} for ${repoRoot}.`
}

/** The end screen's switch for the open walk's repository. */
export async function toggleComment($: EngineInterface): Promise<void> {
  const tour = (await read($, walkAtom))?.tour

  if (tour !== undefined) {
    await setComment($, tour.repoRoot, !(await loadComment($, tour.repoRoot)))
  }
}

/**
 * [Approve], and the first half of [Merge]: the walked mark with the approved head, the approval on GitHub
 * where the repository has that option on (nothing on GitHub where it is off), and in orch mode a word to orch.
 */
export async function approve($: EngineInterface, isMerging = false): Promise<boolean> {
  const walk = await sending($)
  const tour = walk?.tour
  const pr = tour === undefined ? null : prOf(tour)

  if (tour === undefined || pr === null) {
    return false
  }

  const isCommenting = await loadComment($, tour.repoRoot)
  const approved = isCommenting ? await approveOnGitHub($, tour, pr) : { isPosted: false }

  if ('error' in approved) {
    await done($, approved)

    return false
  }

  const sha12 = tour.head.slice(0, 12)

  await recordEnding($, tour.head)

  if (!isMerging) {
    const outcome = !isCommenting
      ? `Approved at ${sha12}. No GitHub comment: it is off for this repository.`
      : approved.isPosted
        ? `Approved at ${sha12}; the comment is on #${pr.number}.`
        : `Already approved at ${sha12}; no second comment.`

    await accepted($, outcome, (await isOrchOn($)) ? `Walkthrough #${pr.number}: approved at ${sha12}; do not merge yet. Update ## To do.` : undefined)
  }

  return true
}

/** [Merge]: approve, then merge (standalone) or hand the merge to orch, which merges in merge order. */
export async function merge($: EngineInterface): Promise<void> {
  if (!(await approve($, true))) {
    return
  }

  const tour = (await read($, walkAtom))?.tour
  const pr = tour === undefined ? null : prOf(tour)

  if (tour === undefined || pr === null) {
    return
  }

  const sha12 = tour.head.slice(0, 12)

  if (await isOrchOn($)) {
    await accepted(
      $,
      `Approved at ${sha12}; orch merges #${pr.number} in merge order.`,
      `Walkthrough #${pr.number}: approved at ${sha12}, merge it in merge order (only if its head is still ${sha12}; otherwise ask me for a delta walkthrough).`,
    )

    return
  }

  const merged = await run($, ['gh', 'pr', 'merge', String(pr.number), '--squash', '--match-head-commit', tour.head], tour.repoRoot, 120_000)

  if (merged.ok) {
    await accepted($, `Merged #${pr.number} (squash) at ${sha12}.`)

    return
  }

  const kept = (await loadComment($, tour.repoRoot)) ? `The approval comment stays: it holds for ${sha12}.` : `The approval is recorded here for ${sha12}.`

  await done($, { error: `Merge refused: ${firstLine(merged.stderr) || 'gh gave no reason'}. ${kept}` })
}

/** [Send flags]: one prompt listing every flag, plus the text field. */
export async function sendFlags($: EngineInterface): Promise<void> {
  const walk = await sending($)
  const tour = walk?.tour

  if (walk === null || tour === undefined) {
    return
  }

  await recordEnding($)
  await submit($, flagsPrompt(tour, walk.flags, draft, await isOrchOn($)))
  draft = ''
  await setWalk($, one => ({ ...one, isFlagsSent: true }))
  await done($, { outcome: `Sent ${walk.flags.length} flag${walk.flags.length === 1 ? '' : 's'}.` })
}

/** The "What should happen now?" field: with flags open it rides along with them; else to orch for its PR, or a prompt here. */
export async function sendText($: EngineInterface, text: string): Promise<void> {
  if (text.trim() === '') {
    return
  }

  const walk = await read($, walkAtom)

  if (walk !== null && walk.flags.length > 0 && walk.isFlagsSent !== true) {
    draft = text
    await sendFlags($)

    return
  }

  const started = await sending($)
  const tour = started?.tour

  if (tour === undefined) {
    return
  }

  const mapPath = await recordEnding($)

  await submit($, textPrompt(tour, text, mapPath, await isOrchOn($)))
  draft = ''
  await done($, { outcome: 'Sent.' })
}

/** [Done] and [Close] on the end screen: the ending is recorded, and the pane closes. */
export async function finish($: EngineInterface): Promise<void> {
  const walk = await read($, walkAtom)

  if (walk?.status === 'end' || walk?.status === 'sending') {
    await recordEnding($)
  }

  await update($, walkAtom, () => null)
  await $.ui.close({ id: PANE })
}
