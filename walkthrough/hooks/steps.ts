import type { Hunk, Step, Stop } from '../types'

/** A step longer than this is cut to it in the pane; [more] shows the rest. */
export const STEP_LINES = 60

/** What a file's hunks say about the file at the head: which new lines were added, and what was removed before a new line. */
export type Marks = { added: Set<number>; removedBefore: Map<number, string[]> }

function bodyOf(hunk: Hunk): string[] {
  return hunk.text.split('\n').slice(1)
}

/** The first new line a hunk is about: a hunk that adds nothing removes lines before the line after `newStart`. */
function newStartOf(hunk: Hunk): number {
  return hunk.newLines === 0 ? hunk.newStart + 1 : hunk.newStart
}

function oldStartOf(hunk: Hunk): number {
  return hunk.oldLines === 0 ? hunk.oldStart + 1 : hunk.oldStart
}

function byNewStart(hunks: readonly Hunk[]): Hunk[] {
  return [...hunks].sort((a, b) => newStartOf(a) - newStartOf(b))
}

export function marksOf(hunks: readonly Hunk[]): Marks {
  const added = new Set<number>()
  const removedBefore = new Map<number, string[]>()

  for (const hunk of hunks) {
    let line = newStartOf(hunk)

    for (const raw of bodyOf(hunk)) {
      if (raw.startsWith('+')) {
        added.add(line)
        line += 1
      } else if (raw.startsWith('-')) {
        removedBefore.set(line, [...(removedBefore.get(line) ?? []), raw.slice(1)])
      } else if (raw.startsWith(' ')) {
        line += 1
      }
    }
  }

  return { added, removedBefore }
}

/** The old line a new line stands at: the same line when unchanged, the old line it was put before when added. */
export function oldLineOf(hunks: readonly Hunk[], line: number): number {
  let delta = 0

  for (const hunk of byNewStart(hunks)) {
    let now = newStartOf(hunk)
    let old = oldStartOf(hunk)

    if (line < now) {
      break
    }

    for (const raw of bodyOf(hunk)) {
      if (raw.startsWith('-')) {
        old += 1
      } else if (raw.startsWith('+') || raw.startsWith(' ')) {
        if (now === line) {
          return old
        }

        now += 1
        old += raw.startsWith(' ') ? 1 : 0
      }
    }

    delta = old - now
  }

  return line + delta
}

type Owner = (line: number) => boolean

/**
 * One step's lines as a unified-diff hunk with a correct header (or as plain source when nothing in them changed).
 * `owns` says whether the lines removed before a new line belong to this step.
 */
export function stepSource(text: string, hunks: readonly Hunk[], from: number, to: number, owns: Owner): { source: string; isChanged: boolean; to: number } | null {
  const lines = text.split('\n')
  const count = text.endsWith('\n') ? lines.length - 1 : lines.length
  const last = Math.min(to, count)

  if (from < 1 || from > last) {
    return null
  }

  const { added, removedBefore } = marksOf(hunks)
  const body: string[] = []
  const removedAt = (line: number) => (owns(line) ? (removedBefore.get(line) ?? []) : [])

  for (let line = from; line <= last; line += 1) {
    body.push(...removedAt(line).map(one => `-${one}`))
    body.push(`${added.has(line) ? '+' : ' '}${lines[line - 1] ?? ''}`)
  }

  body.push(...removedAt(last + 1).map(one => `-${one}`))

  const isChanged = body.some(line => !line.startsWith(' '))

  if (!isChanged) {
    return { source: lines.slice(from - 1, last).join('\n'), isChanged: false, to: last }
  }

  const oldCount = body.filter(line => !line.startsWith('+')).length
  const removedFirst = removedAt(from).length
  const oldStart = oldLineOf(hunks, from) - removedFirst

  return { source: [`@@ -${oldCount === 0 ? Math.max(0, oldStart - 1) : oldStart},${oldCount} +${from},${last - from + 1} @@`, ...body].join('\n'), isChanged: true, to: last }
}

/**
 * The steps of a stop with their code. Lines removed before a new line belong to the step that holds that line,
 * else to the step that ends just above it. A step whose file is not at the head (deleted, unreadable) keeps no
 * code; a stop left with no step with code shows its explanation and hunks as before.
 */
function built(stop: Stop, texts: Readonly<Record<string, string | null>>, hunks: Readonly<Record<string, Hunk>>): Stop {
  const steps = stop.steps ?? []

  if (steps.length === 0) {
    return stop
  }

  const ofPath = (path: string) => Object.values(hunks).filter(hunk => hunk.path === path)
  const holds = (path: string, line: number) => steps.some(step => step.path === path && step.from <= line && line <= step.to)
  const own: Step[] = steps.flatMap(step => {
    const text = texts[step.path]

    if (text === null || text === undefined) {
      return []
    }

    const owns: Owner = line => (step.from <= line && line <= step.to) || (line === step.to + 1 && !holds(step.path, line))
    const code = stepSource(text, ofPath(step.path), step.from, step.to, owns)

    return code === null ? [] : [{ ...step, to: code.to, source: code.source, isChanged: code.isChanged }]
  })

  if (own.length === 0) {
    const { steps: _steps, rest: _rest, ...plain } = stop

    return plain
  }

  return { ...stop, steps: own }
}

/**
 * The tour's stops with the code of their steps, and per stop the hunks with changed lines that no step of any stop
 * covers (`rest`), so no change goes unseen. A stop without steps shows its hunks whole and gets no `rest`.
 */
export function withSources(stops: readonly Stop[], texts: Readonly<Record<string, string | null>>, hunks: Readonly<Record<string, Hunk>>): Stop[] {
  const all = stops.map(stop => built(stop, texts, hunks))
  const covered = all.flatMap(stop => stop.steps ?? [])
  const covers = (path: string, line: number) => covered.some(step => step.path === path && step.from <= line && line <= step.to)

  return all.map(stop => {
    if (stop.steps === undefined) {
      return stop
    }

    const rest = stop.hunkIds.filter(id => {
      const hunk = hunks[id]

      if (hunk === undefined) {
        return false
      }

      const { added, removedBefore } = marksOf([hunk])

      return [...added].some(line => !covers(hunk.path, line)) || [...removedBefore.keys()].some(line => !covers(hunk.path, line) && !covers(hunk.path, line - 1))
    })

    return { ...stop, rest }
  })
}

/** The paths a tour's steps read at the head. */
export function stepPaths(stops: readonly Stop[]): string[] {
  return [...new Set(stops.flatMap(stop => (stop.steps ?? []).map(step => step.path)))]
}

/** The first `limit` lines of a step's code, a diff's header recounted so the cut still parses. */
export function cutStep(step: Step, limit: number): { source: string; isCut: boolean; left: number } {
  const source = step.source ?? ''

  if (step.isChanged !== true) {
    const lines = source.split('\n')

    return lines.length <= limit ? { source, isCut: false, left: 0 } : { source: lines.slice(0, limit).join('\n'), isCut: true, left: lines.length - limit }
  }

  const [header = '', ...body] = source.split('\n')

  if (body.length <= limit) {
    return { source, isCut: false, left: 0 }
  }

  const kept = body.slice(0, limit)
  const match = /^@@ -(\d+),\d+ \+(\d+),\d+ @@/.exec(header)
  const old = kept.filter(line => !line.startsWith('+')).length
  const now = kept.filter(line => !line.startsWith('-')).length

  return { source: [`@@ -${match?.[1] ?? 1},${old} +${match?.[2] ?? 1},${now} @@`, ...kept].join('\n'), isCut: true, left: body.length - limit }
}
