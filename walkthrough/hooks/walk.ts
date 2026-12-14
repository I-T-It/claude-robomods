import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderSurface } from 'claude-code'

import type { Stop, TargetSpec, Tour, Walk } from '../types'
import { approvalsOf, deltaStartOf, isOrchOn } from './actions'
import { parseDiff, visibleHunkIds } from './diff'
import { fileAtHead, hashOf, isAncestor, placeOf, prNow, resolveTarget, run, testCheckoutPr, worktreeOf } from './git'
import type { DeltaOf, Resolution } from './git'
import { loadApprovedSha, loadComment, loadProgress, loadTour, PANE, saveProgress, saveTour } from './state'
import { blobUrl, defaultSpecOf, keyOf, labelOf, specLabelOf } from './target'
import { ASKER, askPrompt, AUDIENCE_FILE, GUIDE_TYPE, parseTour, plainStops, tourPrompt } from './tour'
import { connectedIde, openInIde, openWithLauncher, uniqueTextAt } from './ide'
import type { Opened } from './ide'
import { mapFolderOf } from './map'
import { readerPathOf, readerText, stopHeading } from './reader'
import { stepPaths, withSources } from './steps'

const walkAtom = atom({ plugin: 'walkthrough', key: 'walk' } as const, null)
const sessionAtom = atom({ plugin: 'walkthrough', key: 'session' } as const, { root: null, startHead: null, files: [] })

/** How long the guide may take before the walk offers Retry and Plain walk. */
export const WRITING_LIMIT_MS = 10 * 60 * 1000
const NOTE_FILES = ['CLAUDE.md', 'AGENTS.md']

function short(sha: string): string {
  return sha === 'worktree' ? 'the working tree' : sha.slice(0, 7)
}

async function setWalk($: EngineInterface, change: (walk: Walk) => Walk): Promise<void> {
  await update($, walkAtom, walk => (walk === null ? null : change(walk)))
}

/** Whether the ring last went to the Next at the bottom of the stop, so a move to another stop knows to bring it up. */
let isRingAtEnd = false

/**
 * Puts the focus ring on Next. A stop's screen holds the Ask field, which takes every printable key, so the ring
 * must never be left to land there when the button that held it goes (Start, Yes, Hide, a flag's field): the
 * hotkeys (n, p, a, f, o, m) work only while the ring is on something that is not a text field. Ask and Flag get the
 * ring only by their own key. A site that does not hold the keyboard just refuses.
 *
 * The engine scrolls to the element holding the ring, so where it rests is where the stop shows: a new stop puts
 * it on the Next at the top (`top`), and what is done at the bottom of a stop leaves it on the Next down there
 * (`end`) instead of scrolling back up.
 */
async function focusNext($: EngineInterface, at: 'top' | 'end' = 'end'): Promise<void> {
  const walk = await read($, walkAtom)

  if (walk?.status === 'walking' && walk.testsAsk === undefined) {
    isRingAtEnd = at === 'end'
    await $.ui.focus({ requestId: PANE, key: at === 'end' ? 'next-end' : 'next' }).catch(() => undefined)
  }
}

/** A press on a button at the bottom of the stop leaves the ring there, so the next stop brings it up. */
export function restAtEnd(): void {
  isRingAtEnd = true
}

/** A screen of the walk opens at its top, not where the one before it was scrolled to. */
async function scrollToTop($: EngineInterface): Promise<void> {
  await $.ui.scroll({ in: PANE, to: 'start' }).catch(() => undefined)
}

/** Opens the pane on the walk; where no surface can seat it now, a toast says how to get it. */
export async function openPane($: EngineInterface, label: string): Promise<void> {
  const opened = await $.ui.open({ id: PANE, title: `Walkthrough ${label}`, focus: true, rows: 40, columns: 120 })

  if (!opened.isPlaced) {
    $.ui.toast('Walkthrough ready; make the window wider or run /walkthrough to show it')
  }
}

/**
 * The store key of a resolved tour: one per target, start and head (a working tree's by a fingerprint of its diff),
 * and for a walk asked with notes one per notes too, so the same notes reopen their tour and other notes write a new one.
 */
function tourKeyOf(resolved: Resolution, notes: string): string {
  const head = resolved.head === 'worktree' ? `wt-${hashOf(resolved.diff)}` : resolved.head
  const own = notes === '' ? '' : `:notes-${hashOf(notes)}`

  return `tour:${resolved.repoRoot}:${keyOf(resolved.target)}:${resolved.deltaFrom ?? resolved.base}..${head}${own}`
}

async function notesOf($: EngineInterface, root: string): Promise<string> {
  for (const name of NOTE_FILES) {
    try {
      const text = await $.fs.read(`${root}/${name}`)

      if (text.trim() !== '') {
        return text
      }
    } catch {
      // The next file, or no notes.
    }
  }

  return ''
}

/**
 * The standing audience of the repository (`AUDIENCE_FILE`), added to every tour the guide writes. Read at each
 * spawn, so a change counts from the next walk; no file, or an empty one, is no audience.
 */
export async function audienceOf($: EngineInterface, repoRoot: string): Promise<string> {
  try {
    return (await $.fs.read(`${repoRoot}/${AUDIENCE_FILE}`)).trim()
  } catch {
    return ''
  }
}

/**
 * `/walkthrough audience [text | off]`, for the repository of the open walk, else of this session's checkout: the text
 * sets who the tours here are written for, `off` clears it, nothing shows it.
 */
export async function audienceCommand($: EngineInterface, text: string): Promise<string> {
  const repoRoot = (await read($, walkAtom))?.tour?.repoRoot ?? (await placeOf($))?.repoRoot

  if (repoRoot === undefined) {
    return `Not a git repository: ${await $.session.cwd()}.`
  }

  const path = `${repoRoot}/${AUDIENCE_FILE}`

  if (text === '') {
    const audience = await audienceOf($, repoRoot)

    return audience === ''
      ? `No audience set for ${repoRoot}: tours are written for a developer who knows the language. Set one with /walkthrough audience <who reads the tours>.`
      : `Audience for ${repoRoot} (${path}):\n${audience}`
  }

  const isOff = text.toLowerCase() === 'off'
  await $.fs.write(path, isOff ? '' : `${text}\n`)

  return isOff ? `Audience cleared for ${repoRoot}.` : `Audience set for ${repoRoot}; it counts from the next tour.`
}

async function guideIds($: EngineInterface): Promise<string[]> {
  try {
    return (await $.agent.list()).filter(agent => agent.type === GUIDE_TYPE).map(agent => agent.id)
  } catch {
    return []
  }
}

/** Starts the guide on a tour that has its diff but no stops yet; the walk waits in `writing`. */
async function spawnGuide($: EngineInterface, tour: Tour, requestNotes: string): Promise<void> {
  const prompt = tourPrompt({
    repoRoot: tour.repoRoot,
    checkoutRoot: tour.checkoutRoot,
    label: tour.label,
    title: tour.title,
    base: tour.base,
    head: tour.head,
    ...(tour.deltaFrom === undefined ? {} : { deltaFrom: tour.deltaFrom }),
    notes: await notesOf($, tour.checkoutRoot),
    audience: await audienceOf($, tour.repoRoot),
    requestNotes,
    files: tour.files,
    hunks: tour.hunks,
  })
  const before = new Set(await guideIds($))
  let spawned: Awaited<ReturnType<EngineInterface['agent']['spawn']>>

  try {
    spawned = await $.agent.spawn({ prompt, description: `Walkthrough tour of ${tour.label}`, subagentType: GUIDE_TYPE, cwd: tour.checkoutRoot })
  } catch (error) {
    spawned = { deny: error instanceof Error ? error.message : String(error) }
  }

  // The spawn names the agent it started; where it does not, the guide new in the agent list is the one.
  const agentId = spawned.deny === undefined ? (spawned.agentId ?? (await guideIds($)).find(id => !before.has(id))) : undefined

  if (agentId === undefined) {
    await setWalk($, walk => ({ ...walk, status: 'failed', agentId: undefined, error: `The guide could not start: ${spawned.deny ?? 'no agent started'}` }))

    return
  }

  const now = await $.clock.now()

  await setWalk($, walk => ({ ...walk, status: 'writing', agentId, writingSince: now, error: undefined }))
  armTimeout($, agentId, WRITING_LIMIT_MS)
}

/** Ends a walk still waiting on `agentId` after `ms`. */
export function armTimeout($: EngineInterface, agentId: string, ms: number): void {
  $.clock.after(Math.max(1, ms), async () => {
    const walk = await read($, walkAtom)

    if (walk?.status === 'writing' && walk.agentId === agentId) {
      await setWalk($, one => ({ ...one, status: 'failed', agentId: undefined, error: 'The guide took more than 10 minutes.' }))
    }
  })
}

/** The guide's answer, from its `turn.complete`: the tour, or the failed state with Retry and Plain walk. */
export async function onGuideAnswer($: EngineInterface, agentId: string, answer: string, isAnswered: boolean): Promise<void> {
  const walk = await read($, walkAtom)
  const tour = walk?.tour

  if (walk === null || tour === undefined || walk.status !== 'writing' || walk.agentId !== agentId) {
    return
  }

  const body = isAnswered ? parseTour(answer, tour.files, tour.hunks) : null

  if (body === null) {
    await setWalk($, one => ({ ...one, status: 'failed', agentId: undefined, error: isAnswered ? 'The guide gave no tour I could read.' : 'The guide stopped before it finished.' }))

    return
  }

  // Each step's lines come from the file at the head, read once here, so the pane and the IDE draw real code.
  const texts: Record<string, string | null> = {}

  for (const path of stepPaths(body.stops)) {
    texts[path] = await fileAtHead($, tour, path)
  }

  const written: Tour = { ...tour, title: body.title || tour.title, summary: body.summary, map: body.map, stops: withSources(body.stops, texts, tour.hunks) }

  await saveTour($, written)
  await setWalk($, one => ({ ...one, status: 'overview', tour: written, agentId: undefined, error: undefined }))
  $.ui.toast(`Walkthrough of ${tour.label} is ready`)
  await showInIde($, true)
}

/**
 * Writes the tour as a markdown document and shows it in the IDE: the connected one (Claude Code's `/ide`
 * connection or an IDE's own MCP server), or on [IDE] with none connected, the first editor command found.
 * `isAuto` (a tour just ready or reopened) does it only with an IDE connected, and says nothing when it fails.
 */
export async function showInIde($: EngineInterface, isAuto = false): Promise<void> {
  const walk = await read($, walkAtom)
  const tour = walk?.tour

  if (walk === null || tour === undefined || tour.stops.length === 0) {
    return
  }

  const ide = await connectedIde($)

  if (ide === null && isAuto) {
    return
  }

  const path = readerPathOf(tour)

  try {
    const folder = mapFolderOf(tour.repoRoot)

    if (!(await $.fs.exists(`${folder}/.gitignore`))) {
      await $.fs.write(`${folder}/.gitignore`, '*\n')
    }

    await $.fs.write(path, readerText(tour, path))
  } catch (error) {
    if (!isAuto) {
      await setWalk($, one => ({ ...one, error: `Could not write ${path}: ${error instanceof Error ? error.message : String(error)}` }))
    }

    return
  }

  const stop = walk.status === 'walking' ? tour.stops[walk.index] : undefined
  const heading = stop === undefined ? undefined : stopHeading(stop, walk.index)
  const opened: Opened = ide === null ? await openWithLauncher($, tour.repoRoot, path, 1) : await openInIde($, ide, tour.repoRoot, path, heading, !isAuto)

  if (opened.ok) {
    await setWalk($, one => ({ ...one, reader: { path, ide: opened.via }, ...(isAuto ? {} : { error: undefined }) }))
  } else if (!isAuto) {
    await setWalk($, one => ({ ...one, error: opened.error }))
  }
}

/** With the tour open in an IDE that can select text, its document follows the walk to the stop shown, focus left in place. */
async function followInIde($: EngineInterface): Promise<void> {
  const walk = await read($, walkAtom)
  const stop = walk === null ? undefined : currentStop(walk)

  if (walk?.reader === undefined || walk.tour === undefined || stop === undefined) {
    return
  }

  const ide = await connectedIde($)

  if (ide?.kind === 'ide') {
    await openInIde($, ide, walk.tour.repoRoot, walk.reader.path, stopHeading(stop, walk.index), false)
  }
}

/**
 * `/walkthrough <spec> [notes]`: resolves the target, then reopens its stored tour where the walk was left or
 * starts the guide on it, with the notes in its task. Answers the command's text; errors and an empty diff open no pane.
 */
export async function startWalk($: EngineInterface, asked: TargetSpec, options: { isFull?: boolean; notes?: string } = {}): Promise<string> {
  const place = await placeOf($)

  if (place === null) {
    return `Not a git repository: ${await $.session.cwd()}.`
  }

  const isOrch = await isOrchOn($)
  const spec = asked.kind === 'default' ? defaultSpecOf(isOrch, isOrch ? await testCheckoutPr($, place.repoRoot) : null) : asked
  const label = specLabelOf(spec)
  const session = await read($, sessionAtom)
  const deltaOf: DeltaOf | null =
    options.isFull === true
      ? null
      : async (comments, head, root, pr) =>
          deltaStartOf(approvalsOf(comments, await loadApprovedSha($, root, pr)), head, sha => isAncestor($, root, sha, head))
  const resolved = await resolveTarget($, spec as Exclude<TargetSpec, { kind: 'default' }>, place, session, deltaOf)
  const notes = (options.notes ?? '').trim()
  const fresh = {
    label,
    spec,
    index: 0,
    qa: {},
    flags: [],
    isAsking: false,
    visited: [],
    expanded: [],
    ...(options.isFull === true ? { isFull: true } : {}),
    ...(notes === '' ? {} : { notes }),
  }

  if ('error' in resolved) {
    if (!resolved.isRetryable) {
      return resolved.error
    }

    await update($, walkAtom, () => ({ ...fresh, status: 'failed' as const, error: resolved.error }))
    await openPane($, label)

    return resolved.error
  }

  const { files, hunks } = parseDiff(resolved.diff)
  const tourLabel = labelOf(resolved.target)

  if (files.length === 0) {
    return resolved.deltaFrom === undefined
      ? `Nothing changed between ${short(resolved.base)} and ${short(resolved.head)}.`
      : `Nothing changed since the approval at ${resolved.deltaFrom.slice(0, 12)}.`
  }

  const key = tourKeyOf(resolved, notes)
  const stored = await loadTour($, key)

  if (stored !== null) {
    const progress = await loadProgress($, key)
    const index = Math.min(progress?.index ?? 0, Math.max(0, stored.stops.length - 1))
    const isWalking = progress !== null && progress.visited.length > 0

    await update($, walkAtom, () => ({
      ...fresh,
      label: tourLabel,
      tour: stored,
      status: isWalking ? ('walking' as const) : ('overview' as const),
      index,
      qa: progress?.qa ?? {},
      flags: progress?.flags ?? [],
      visited: progress?.visited ?? [],
    }))
    await openPane($, tourLabel)
    await showInIde($, true)

    return isWalking ? `Walkthrough of ${tourLabel}: back at stop ${index + 1}.` : `Walkthrough of ${tourLabel}.`
  }

  const tour: Tour = {
    key,
    repoRoot: resolved.repoRoot,
    checkoutRoot: resolved.checkoutRoot,
    target: resolved.target,
    label: tourLabel,
    base: resolved.base,
    head: resolved.head,
    ...(resolved.deltaFrom === undefined ? {} : { deltaFrom: resolved.deltaFrom }),
    ...(resolved.note === undefined ? {} : { note: resolved.note }),
    title: resolved.target.kind === 'pr' ? resolved.target.title : tourLabel,
    summary: '',
    map: [],
    stops: [],
    files,
    hunks,
    createdAt: await $.clock.now(),
    isPlain: false,
  }

  if (visibleHunkIds(files).length === 0) {
    // Only generated, lock or binary files changed: nothing for the guide to explain.
    await update($, walkAtom, () => ({ ...fresh, label: tourLabel, status: 'overview' as const, tour: { ...tour, isPlain: true } }))
    await openPane($, tourLabel)

    return `Walkthrough of ${tourLabel}: only files not shown as diffs changed.`
  }

  await update($, walkAtom, () => ({ ...fresh, label: tourLabel, status: 'writing' as const, tour }))
  await openPane($, tourLabel)
  await spawnGuide($, tour, notes)

  return `Walkthrough of ${tourLabel}: writing the tour${notes === '' ? '' : ', following your notes'}.`
}

/** [Retry]: the same target again, from the top. */
export async function retry($: EngineInterface): Promise<void> {
  const walk = await read($, walkAtom)

  if (walk !== null) {
    const text = await startWalk($, walk.spec, { ...(walk.isFull === true ? { isFull: true } : {}), ...(walk.notes === undefined ? {} : { notes: walk.notes }) })

    if ((await read($, walkAtom))?.status === 'failed') {
      await setWalk($, one => ({ ...one, error: text }))
    }
  }
}

/** [Plain walk]: one stop per file, no explanations; never stored, so the guide gets another go next time. */
export async function plainWalk($: EngineInterface): Promise<void> {
  await setWalk($, walk =>
    walk.tour === undefined
      ? walk
      : { ...walk, status: 'overview', agentId: undefined, error: undefined, tour: { ...walk.tour, stops: plainStops(walk.tour.files, walk.tour.hunks), isPlain: true } },
  )
}

/** [Full walk]: the whole PR, ignoring the approval a delta walk starts from. */
export async function fullWalk($: EngineInterface): Promise<void> {
  const walk = await read($, walkAtom)

  if (walk !== null) {
    await startWalk($, walk.spec, { isFull: true, ...(walk.notes === undefined ? {} : { notes: walk.notes }) })
  }
}

/** [Cancel] while the target is read or the tour written: the walk goes; a guide still running is ignored. */
export async function cancel($: EngineInterface): Promise<void> {
  await update($, walkAtom, () => null)
  await $.ui.close({ id: PANE })
}

/** [Close] before the end: the pane goes, the walk stays open for `/walkthrough`, and stored progress for the target. */
export async function hide($: EngineInterface): Promise<void> {
  await $.ui.close({ id: PANE })
}

async function save($: EngineInterface): Promise<void> {
  const walk = await read($, walkAtom)

  if (walk?.tour !== undefined && !walk.tour.isPlain) {
    await saveProgress($, walk.tour.key, { index: walk.index, qa: walk.qa, flags: walk.flags, visited: walk.visited })
  }
}

/** The first index from `from`, stepping by `step`, that holds no test stop; past either end of `stops` when only tests are left that way. */
export function pastTests(stops: Stop[], from: number, step: 1 | -1): number {
  let at = from

  while (stops[at]?.kind === 'test') {
    at += step
  }

  return at
}

/**
 * Shows stop `index`, or the end screen past the last one. Going on (`step` 1) into a test stop asks once
 * whether to walk the tests; after "Skip tests", test stops are stepped over in either direction.
 */
export async function goTo($: EngineInterface, index: number, step: 1 | -1 = 1): Promise<void> {
  const walk = await read($, walkAtom)
  const tour = walk?.tour

  if (walk === null || tour === undefined) {
    return
  }

  // Moving from stop to stop leaves the ring where the person put it, unless it rests at the bottom of the stop
  // being left; arriving from another screen it is lost.
  const isFromStop = walk.status === 'walking' && walk.testsAsk === undefined
  let target = index

  if (tour.stops[target]?.kind === 'test') {
    if (walk.tests === 'skip') {
      target = pastTests(tour.stops, target, step)
    } else if (walk.tests === undefined && step === 1) {
      await setWalk($, one => ({ ...one, testsAsk: target, isFlagging: false, link: undefined }))

      return
    }
  }

  if (target < 0) {
    await showMap($)

    return
  }

  if (target >= tour.stops.length) {
    const isCommenting = await loadComment($, tour.repoRoot)

    await setWalk($, one => ({ ...one, status: 'end', isFlagging: false, link: undefined, peek: undefined, testsAsk: undefined, isCommenting }))
    await save($)
    await scrollToTop($)
    await checkHead($)

    return
  }

  const at = target

  await setWalk($, one => ({
    ...one,
    status: 'walking',
    index: at,
    isFlagging: false,
    link: undefined,
    peek: undefined,
    testsAsk: undefined,
    error: undefined,
    visited: one.visited.includes(at) ? one.visited : [...one.visited, at],
  }))
  await save($)

  if (!isFromStop || isRingAtEnd) {
    await focusNext($, 'top')
  }

  await scrollToTop($)
  await followInIde($)
}

export async function next($: EngineInterface): Promise<void> {
  const walk = await read($, walkAtom)

  if (walk !== null) {
    await goTo($, walk.status === 'overview' ? 0 : walk.index + 1)
  }
}

export async function previous($: EngineInterface): Promise<void> {
  const walk = await read($, walkAtom)

  if (walk === null) {
    return
  }

  if (walk.testsAsk !== undefined) {
    // Back from the question: stay where the walk was.
    await setWalk($, one => ({ ...one, testsAsk: undefined }))
    await focusNext($, 'top')
    await scrollToTop($)
  } else if (walk.status === 'end') {
    await goTo($, Math.max(0, (walk.tour?.stops.length ?? 1) - 1), -1)
  } else if (walk.index === 0) {
    await showMap($)
  } else {
    await goTo($, walk.index - 1, -1)
  }
}

export async function showMap($: EngineInterface): Promise<void> {
  await setWalk($, walk => ({ ...walk, status: 'overview', isFlagging: false, link: undefined, peek: undefined, testsAsk: undefined }))
  await scrollToTop($)
}

/** [Yes] / [Skip tests] on the test-stops question: remembered for the walk, then on to the first test stop (or past the tests). */
export async function answerTests($: EngineInterface, answer: 'walk' | 'skip'): Promise<void> {
  const at = (await read($, walkAtom))?.testsAsk

  if (at !== undefined) {
    // goTo clears the question itself, and then knows the ring was on the question's button.
    await setWalk($, walk => ({ ...walk, tests: answer }))
    await goTo($, at)
  }
}

/** On the end screen of a PR: the head now, so a push made while walking is said. */
async function checkHead($: EngineInterface): Promise<void> {
  const tour = (await read($, walkAtom))?.tour

  if (tour?.target.kind !== 'pr' || tour.target.state !== 'OPEN') {
    return
  }

  const now = await prNow($, tour, tour.target.number)

  if (!('error' in now) && now.head !== '') {
    await setWalk($, walk => ({ ...walk, headNow: now.head }))
  }
}

export function currentStop(walk: Walk): Stop | undefined {
  return walk.tour?.stops[walk.index]
}

/** A question about the current stop: sonnet answers it after a tick, so the pane shows "Thinking…" first. */
export async function ask($: EngineInterface, question: string): Promise<void> {
  const walk = await read($, walkAtom)
  const stop = walk === null ? undefined : currentStop(walk)

  if (walk === null || stop === undefined || question.trim() === '' || walk.isAsking) {
    return
  }

  await setWalk($, one => ({ ...one, isAsking: true, error: undefined }))
  $.clock.after(1, () => answer($, stop.id, question.trim()))
  // Asked: the keys go back to the walk; `a` focuses the field again for the next question.
  await focusNext($)
}

async function answer($: EngineInterface, stopId: string, question: string): Promise<void> {
  const walk = await read($, walkAtom)
  const tour = walk?.tour
  const stop = tour?.stops.find(one => one.id === stopId)

  if (walk === null || tour === undefined || stop === undefined) {
    return
  }

  const hunks = stop.hunkIds.flatMap(id => (tour.hunks[id] === undefined ? [] : [tour.hunks[id]]))
  const path = hunks[0]?.path ?? stop.anchors[0]?.path
  const text = path === undefined ? null : await fileAtHead($, tour, path)
  const reply = await $.model.complete({
    model: 'sonnet',
    system: ASKER,
    prompt: askPrompt({
      label: tour.label,
      stop,
      hunks,
      file: path === undefined || text === null ? null : { path, text },
      qa: walk.qa[stopId] ?? [],
      question,
      audience: await audienceOf($, tour.repoRoot),
      requestNotes: walk.notes ?? '',
    }),
    maxTokens: 700,
    effort: 'low',
    timeoutMs: 90_000,
  })

  await setWalk($, one =>
    reply.isAnswered && reply.text.trim() !== ''
      ? { ...one, isAsking: false, qa: { ...one.qa, [stopId]: [...(one.qa[stopId] ?? []), { q: question, a: reply.text.trim() }] } }
      : { ...one, isAsking: false, error: 'No answer this time; ask again.' },
  )
  await save($)
}

export async function startFlag($: EngineInterface): Promise<void> {
  await setWalk($, walk => ({ ...walk, isFlagging: true }))
  await $.ui.focus({ requestId: PANE, key: 'flag' }).catch(() => undefined)
}

export async function addFlag($: EngineInterface, text: string): Promise<void> {
  const walk = await read($, walkAtom)
  const stop = walk === null ? undefined : currentStop(walk)

  if (stop === undefined || text.trim() === '') {
    await setWalk($, one => ({ ...one, isFlagging: false }))
    await focusNext($)

    return
  }

  await setWalk($, one => ({ ...one, isFlagging: false, isFlagsSent: false, flags: [...one.flags, { stopId: stop.id, text: text.trim() }] }))
  await save($)
  await focusNext($)
}

export async function clearFlags($: EngineInterface): Promise<void> {
  await setWalk($, walk => ({ ...walk, flags: [], isFlagsSent: false }))
  await save($)
}

export async function expand($: EngineInterface, hunkId: string): Promise<void> {
  await setWalk($, walk => (walk.expanded.includes(hunkId) ? walk : { ...walk, expanded: [...walk.expanded, hunkId] }))
  await focusNext($)
}

/** Lines shown above and below the place in a peek. */
const PEEK_BEFORE = 10
const PEEK_AFTER = 30

/**
 * Opens path:line where the person reads code, IDE-agnostic: in the connected IDE when there is one (Claude Code's
 * `/ide` connection, which puts the line in view, or an IDE's own MCP server, which opens the file), else, drawn in a
 * terminal, with the first editor command found (`code -g`, `phpstorm --line`, …). The file comes from the
 * checkout for a working tree, branch or commit; for a PR from its worktree when one has its branch, else the pane
 * gives the link to the file on GitHub at the PR's head. Drawn elsewhere, or with nothing to open it in, the pane
 * shows the lines around the place as the tour's head has them, with the GitHub link for a PR.
 */
export async function openAt($: EngineInterface, path: string, line: number, surface: RenderSurface = 'terminal'): Promise<void> {
  const tour = (await read($, walkAtom))?.tour

  if (tour === undefined) {
    return
  }

  const link = tour.target.kind === 'pr' ? { href: blobUrl(tour.target.url, tour.head, path, line), label: `${path}:${line} at the PR's head on GitHub` } : undefined
  const root = tour.target.kind === 'pr' ? await worktreeOf($, tour.repoRoot, tour.target.headRef) : tour.checkoutRoot

  if (root !== null) {
    const full = `${root}/${path}`
    const ide = await connectedIde($)
    let opened: Opened | null = null

    if (ide !== null) {
      let select: string | undefined

      try {
        select = uniqueTextAt(await $.fs.read(full), line)
      } catch {
        select = undefined
      }

      opened = await openInIde($, ide, root, full, select)
    }

    if ((opened === null || !opened.ok) && surface === 'terminal') {
      opened = await openWithLauncher($, root, full, line)
    }

    if (opened?.ok === true) {
      await setWalk($, walk => ({ ...walk, link: undefined, peek: undefined, error: undefined }))

      if (ide?.kind === 'mcp' && opened.via === ide.name) {
        $.ui.toast(`${path} is open in ${ide.name}: go to line ${line}`)
      }

      return
    }
  } else if (surface === 'terminal') {
    await setWalk($, walk => ({ ...walk, link, peek: undefined }))

    return
  }

  const peek = await peekAt($, tour, path, line)

  await setWalk($, walk => ({ ...walk, link, peek: peek ?? undefined, error: peek === null ? `Could not read ${path} at ${short(tour.head)}.` : undefined }))
}

async function peekAt($: EngineInterface, tour: Tour, path: string, line: number): Promise<Walk['peek'] | null> {
  const text = await fileAtHead($, tour, path)

  if (text === null) {
    return null
  }

  const lines = text.split('\n')
  const startLine = Math.max(1, line - PEEK_BEFORE)

  return { path, line, startLine, source: lines.slice(startLine - 1, line + PEEK_AFTER).join('\n') }
}

/** Hides the lines Open showed. */
export async function closePeek($: EngineInterface): Promise<void> {
  await setWalk($, walk => ({ ...walk, peek: undefined }))
  await focusNext($)
}

/** [o]: where the current stop's first step starts, else its first anchor, else where its first hunk starts. */
export async function openStop($: EngineInterface, surface: RenderSurface = 'terminal'): Promise<void> {
  const walk = await read($, walkAtom)
  const stop = walk === null ? undefined : currentStop(walk)
  const step = stop?.steps?.[0]
  const anchor = stop?.anchors[0]
  const hunk = stop === undefined ? undefined : walk?.tour?.hunks[stop.hunkIds[0] ?? '']

  if (step !== undefined) {
    await openAt($, step.path, step.from, surface)
  } else if (anchor !== undefined) {
    await openAt($, anchor.path, anchor.line, surface)
  } else if (hunk !== undefined) {
    await openAt($, hunk.path, hunk.newStart > 0 ? hunk.newStart : Math.max(1, hunk.oldStart), surface)
  }
}
