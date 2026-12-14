import type { Anchor, FileChange, Hunk, QA, Step, Stop, StopKind } from '../types'
import { hunkIndex, HUNK_LIMIT, visibleHunkIds } from './diff'

export const GUIDE_TYPE = 'walkthrough:guide'
/**
 * The standing audience of a repository: a markdown file inside its `.git`, so it is never committed, every worktree
 * shares it, and each person sets their own (`/walkthrough audience <text>`). Added to every tour's task.
 */
export const AUDIENCE_FILE = '.git/walkthrough-audience.md'
const NOTES_LIMIT = 5_000
const AUDIENCE_LIMIT = 3_000
const FILE_LIMIT = 12_000
const KINDS: readonly StopKind[] = ['entry', 'flow', 'detail', 'test', 'config', 'other']

/** The JSON object in a model reply, through prose or a code fence; null when there is none. */
export function jsonOf(text: string): Record<string, unknown> | null {
  const match = /\{[\s\S]*\}/.exec(text)

  if (match === null) {
    return null
  }

  try {
    const value: unknown = JSON.parse(match[0])

    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function clip(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit)}\n[… clipped]` : value
}

/** The line an anchor to a hunk points at: its first new line, or its old one for a deletion. */
function lineOf(hunk: Hunk): number {
  return hunk.newStart > 0 ? hunk.newStart : Math.max(1, hunk.oldStart)
}

function anchorOf(hunk: Hunk): Anchor {
  const line = lineOf(hunk)

  return { path: hunk.path, line, label: `${hunk.path}:${line}` }
}

function anchorsOf(value: unknown): Anchor[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.flatMap(raw => {
    const one = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
    const path = text(one.path)
    const line = Math.floor(Number(one.line))

    return path === '' || !Number.isFinite(line) || line < 1 ? [] : [{ path, line, label: text(one.label) || `${path}:${line}` }]
  })
}

/** A step longer than this is a whole file, not a group of lines that does one thing: it is cut to this. */
const STEP_MAX = 200

/** The steps of a stop as the guide wrote them: a path, a line range at the head and a sentence; malformed ones go. */
function stepsOf(value: unknown): Step[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.flatMap(raw => {
    const one = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
    const path = text(one.path)
    const from = Math.floor(Number(one.from))
    const to = Math.floor(Number(one.to ?? one.from))
    const said = text(one.text)

    if (path === '' || said === '' || !Number.isFinite(from) || !Number.isFinite(to) || from < 1 || to < from) {
      return []
    }

    return [{ path, from, to: Math.min(to, from + STEP_MAX - 1), text: said }]
  })
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.map(text).filter(item => item !== '') : []
}

/** What kind of stop a file is, for the plain tour: tests and config apart, the rest `other`. */
function kindOfPath(path: string): StopKind {
  if (/(^|\/)(tests?|spec|__tests__)\/|\.(test|spec)\.[A-Za-z]+$/.test(path)) {
    return 'test'
  }

  return /\.(json|ya?ml|toml|ini|neon|xml)$|(^|\/)config\/|(^|\/)\.env/.test(path) ? 'config' : 'other'
}

/** The stop that takes every visible hunk the tour left out, grouped per file as the diff orders them. */
function alsoChanged(ids: readonly string[], hunks: Readonly<Record<string, Hunk>>, number: number): Stop {
  const anchors: Anchor[] = []

  for (const id of ids) {
    const hunk = hunks[id]

    if (hunk !== undefined && !anchors.some(anchor => anchor.path === hunk.path)) {
      anchors.push(anchorOf(hunk))
    }
  }

  return {
    id: `S${number}`,
    title: 'Also changed',
    kind: 'other',
    why: 'Changes the tour did not cover.',
    explanation: '',
    anchors,
    hunkIds: [...ids],
    risks: [],
  }
}

export type TourBody = { title: string; summary: string; map: { path: string; role: string }[]; stops: Stop[] }

/**
 * Reads the guide's reply into stops that only point at real hunks: unknown ids are dropped, a hunk
 * claimed twice stays with the first stop, empty stops go, and every visible hunk left over lands in
 * a last "Also changed" stop. Null when the reply holds no tour.
 */
export function parseTour(reply: string, files: readonly FileChange[], hunks: Readonly<Record<string, Hunk>>): TourBody | null {
  const value = jsonOf(reply)

  if (value === null || !Array.isArray(value.stops)) {
    return null
  }

  const visible = visibleHunkIds(files)
  const isVisible = new Set(visible)
  const claimed = new Set<string>()
  const stops: Stop[] = []
  const expand = (id: string): string[] => {
    const file = /^F(\d+)$/.exec(id)

    if (file !== null) {
      const change = files[Number(file[1]) - 1]

      return change === undefined || change.isHidden ? [] : change.hunkIds
    }

    return isVisible.has(id) ? [id] : []
  }

  for (const raw of value.stops as unknown[]) {
    const one = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
    const ids = (Array.isArray(one.hunkIds) ? one.hunkIds : []).flatMap(id => expand(text(id)))
    const own = [...new Set(ids)].filter(id => !claimed.has(id))
    const steps = stepsOf(one.steps)

    // One stop per function: two functions in one hunk both keep their stop, the hunk shown with the first.
    if (own.length === 0 && steps.length === 0) {
      continue
    }

    own.forEach(id => claimed.add(id))
    const kind = text(one.kind) as StopKind

    stops.push({
      id: `S${stops.length + 1}`,
      title: text(one.title) || `Stop ${stops.length + 1}`,
      kind: KINDS.includes(kind) ? kind : 'other',
      why: text(one.why),
      explanation: text(one.explanation),
      anchors: anchorsOf(one.anchors),
      hunkIds: own,
      risks: stringsOf(one.risks),
      ...(steps.length === 0 ? {} : { steps }),
    })
  }

  const left = visible.filter(id => !claimed.has(id))

  if (left.length > 0) {
    stops.push(alsoChanged(left, hunks, stops.length + 1))
  }

  const map = (Array.isArray(value.map) ? value.map : []).flatMap(raw => {
    const one = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>

    return text(one.path) === '' ? [] : [{ path: text(one.path), role: text(one.role) }]
  })

  return { title: text(value.title), summary: text(value.summary), map, stops }
}

/** One stop per visible file and no explanations: a walk that still works when the guide did not. */
export function plainStops(files: readonly FileChange[], hunks: Readonly<Record<string, Hunk>>): Stop[] {
  return files
    .filter(file => !file.isHidden && file.hunkIds.length > 0)
    .map((file, index) => {
      const first = hunks[file.hunkIds[0] ?? '']

      return {
        id: `S${index + 1}`,
        title: file.path,
        kind: kindOfPath(file.path),
        why: '',
        explanation: '',
        anchors: first === undefined ? [] : [anchorOf(first)],
        hunkIds: [...file.hunkIds],
        risks: [],
      }
    })
}

export type TourAsk = {
  repoRoot: string
  checkoutRoot: string
  label: string
  title: string
  base: string
  head: string
  deltaFrom?: string
  /** The project's CLAUDE.md. */
  notes: string
  /** The standing audience (`audience.md`): who reads the tour and how to write for them. */
  audience?: string
  /** What the developer typed after the target of `/walkthrough`, for this walk only. */
  requestNotes?: string
  files: readonly FileChange[]
  hunks: Readonly<Record<string, Hunk>>
}

/**
 * The developer's own instructions for the tour, and for the answers to questions asked during it: who reads
 * it (always) and what they asked for this walk. Both steer the language, depth and focus of everything written,
 * never the JSON shape or the read-only rules.
 */
function instructionsOf(ask: { audience?: string; requestNotes?: string }): string[] {
  const audience = (ask.audience ?? '').trim()
  const request = (ask.requestNotes ?? '').trim()

  return [
    ...(audience === '' ? [] : ['## Audience (standing preference, applies to every tour)', clip(audience, AUDIENCE_LIMIT), '']),
    ...(request === '' ? [] : ['## Notes for this tour (typed with the command; they win over the audience where the two differ)', clip(request, AUDIENCE_LIMIT), '']),
  ]
}

/** The guide's task: where to look, the project notes and an index of the visible hunks (hidden files never named). */
export function tourPrompt(ask: TourAsk): string {
  const isWorktree = ask.head === 'worktree'
  const visible = ask.files.filter(file => !file.isHidden && file.hunkIds.length > 0)
  const isPerFile = visible.reduce((sum, file) => sum + file.hunkIds.length, 0) > HUNK_LIMIT
  const read = isWorktree
    ? `Read the changed files in ${ask.checkoutRoot} (the working tree), and unchanged code with Read, Grep and Glob there.`
    : `Read code at the head with \`git show ${ask.head}:<path>\` (line numbers for steps: \`git show ${ask.head}:<path> | cat -n\`) and \`git grep <pattern> ${ask.head}\`, history with \`git log\`, a file's change with \`git diff ${ask.base} ${ask.head} -- <path>\`.`

  return [
    `Write the tour for a walkthrough of ${ask.label}${ask.title === '' || ask.title === ask.label ? '' : `: ${ask.title}`}.`,
    '',
    `Repository: ${ask.repoRoot}`,
    ...(ask.checkoutRoot === ask.repoRoot ? [] : [`Checkout: ${ask.checkoutRoot}`]),
    `Base: ${ask.base}`,
    `Head: ${isWorktree ? `the working tree of ${ask.checkoutRoot}` : ask.head}`,
    ...(ask.deltaFrom === undefined ? [] : [`This is a delta walk: only what changed since the approved commit ${ask.deltaFrom}.`]),
    '',
    read,
    'Run git read-only. Never check out, switch, stash, reset or edit anything.',
    '',
    ...instructionsOf(ask),
    '## Project notes (CLAUDE.md)',
    clip(ask.notes.trim() === '' ? '(none)' : ask.notes.trim(), NOTES_LIMIT),
    '',
    isPerFile
      ? '## What changed, one line per file (too many hunks to list): put file ids such as F3 in `hunkIds`'
      : '## What changed, one line per hunk: id, path, new lines, counts, first changed line',
    hunkIndex(ask.files, ask.hunks),
    '',
    'Answer with the one JSON object your instructions describe and nothing else.',
  ].join('\n')
}

export const ASKER = `You answer a developer's question during a guided walkthrough of a code change, at one stop of the tour.
You get the stop (what it shows and why), its diff hunks, the changed file at the head, and the earlier questions at this stop.
Answer in at most 150 words of markdown, in short plain sentences: the developer reads many of these and tires of dense text. Be concrete and point at code as path:line (for example app/Http/Foo.php:42).
If the material does not show the answer, say what to look at instead; do not guess.
The question may come with an Audience (who reads the answer, always) and Notes for this tour (what the developer asked for this walk; they win where the two differ). Follow both for language, depth and what to explain: the words you choose and which terms you explain, never the 150-word limit.`

/** The question for sonnet: the stop, its hunks, the file at head (clipped) and earlier Q&A. */
export function askPrompt(ask: {
  label: string
  stop: Stop
  hunks: readonly Hunk[]
  file: { path: string; text: string } | null
  qa: readonly QA[]
  question: string
  audience?: string
  requestNotes?: string
}): string {
  return [
    `Walkthrough of ${ask.label}, stop "${ask.stop.title}" (${ask.stop.kind}).`,
    `Why it exists: ${ask.stop.why || '(not given)'}`,
    ask.stop.explanation === '' ? '' : `Explanation: ${ask.stop.explanation}`,
    ...(ask.stop.steps === undefined || ask.stop.steps.length === 0
      ? []
      : ['Steps shown to the developer:', ...ask.stop.steps.map((step, index) => `${index + 1}. ${step.path}:${step.from}-${step.to}: ${step.text}`)]),
    '',
    ...instructionsOf(ask),
    '## Diff at this stop',
    ...ask.hunks.map(hunk => `--- ${hunk.path}\n${hunk.text}`),
    '',
    ...(ask.file === null ? [] : [`## ${ask.file.path} at the head`, clip(ask.file.text, FILE_LIMIT), '']),
    ...(ask.qa.length === 0 ? [] : ['## Earlier questions here', ...ask.qa.map(one => `Q: ${one.q}\nA: ${one.a}`), '']),
    `## Question\n${ask.question}`,
  ]
    .filter((line, index, lines) => !(line === '' && lines[index - 1] === ''))
    .join('\n')
}
