import type { EngineInterface } from 'claude-code'

import type { Stop, Tour, Walk } from '../types'
import { dateOf, slugOf } from './target'

/** Where a repository keeps its walkthrough maps; git-ignored by its own `.gitignore`. */
export function mapFolderOf(repoRoot: string): string {
  return `${repoRoot}/.ai/walkthroughs`
}

export function mapPathOf(tour: Tour, now: number): string {
  return `${mapFolderOf(tour.repoRoot)}/${slugOf(tour.target, tour.base, tour.head, now)}.md`
}

function short(sha: string): string {
  return sha === 'worktree' ? sha : sha.slice(0, 7)
}

/** The path:line places of a stop: its anchors, or where its hunks start when it has none. */
export function whereOf(tour: Tour, stop: Stop): string[] {
  if (stop.anchors.length > 0) {
    return stop.anchors.map(anchor => `${anchor.path}:${anchor.line}`)
  }

  return stop.hunkIds.flatMap(id => {
    const hunk = tour.hunks[id]

    return hunk === undefined ? [] : [`${hunk.path}:${hunk.newStart > 0 ? hunk.newStart : Math.max(1, hunk.oldStart)}`]
  })
}

function stopsText(tour: Tour): string[] {
  return tour.stops.flatMap((stop, index) => [
    `### ${index + 1}. ${stop.title}`,
    `Where: ${whereOf(tour, stop).join(', ')}`,
    `Why: ${stop.why}`,
    ...(stop.explanation === '' ? [] : [stop.explanation]),
    ...(stop.steps ?? []).map((step, at) => `${at + 1}. ${step.text} (${step.path}:${step.from}-${step.to})`),
  ])
}

function flagsText(tour: Tour, walk: Walk): string[] {
  return walk.flags.map(flag => {
    const stop = tour.stops.find(one => one.id === flag.stopId)
    const where = stop === undefined ? undefined : whereOf(tour, stop)[0]

    return `- ${stop?.title ?? flag.stopId}${where === undefined ? '' : ` (${where})`}: ${flag.text}`
  })
}

function questionsText(tour: Tour, walk: Walk): string[] {
  return tour.stops.flatMap((stop, index) =>
    (walk.qa[stop.id] ?? []).flatMap(one => [
      `- Q: ${one.q} (stop ${index + 1}, ${stop.title})`,
      ...one.a.split('\n').map((line, at) => `  ${at === 0 ? 'A: ' : ''}${line}`),
    ]),
  )
}

/** The whole map file of a walk. The format is read by pop-quiz: keep it stable. */
export function mapText(tour: Tour, walk: Walk, now: number): string {
  return [
    `# Walkthrough: ${tour.title || tour.label}`,
    `Target: ${tour.label} · base ${short(tour.base)} · head ${short(tour.head)} · ${dateOf(now)}`,
    '## Summary',
    tour.summary,
    '## Map',
    ...tour.map.map(entry => `- \`${entry.path}\`: ${entry.role}`),
    '## Stops',
    ...stopsText(tour),
    '## Flags',
    ...flagsText(tour, walk),
    '## Questions',
    ...questionsText(tour, walk),
    '',
  ].join('\n')
}

/** What a delta walk adds under the earlier walks of the same target. */
export function deltaSection(tour: Tour, walk: Walk, now: number): string {
  const range = `${short(tour.deltaFrom ?? tour.base)}..${short(tour.head)}`
  const flags = flagsText(tour, walk)
  const questions = questionsText(tour, walk)

  return [
    `## Walk ${dateOf(now)} (delta ${range})`,
    ...(tour.summary === '' ? [] : [tour.summary]),
    ...stopsText(tour),
    ...(flags.length === 0 ? [] : [`## Flags (delta ${range})`, ...flags]),
    ...(questions.length === 0 ? [] : [`## Questions (delta ${range})`, ...questions]),
    '',
  ].join('\n')
}

async function readText($: EngineInterface, path: string): Promise<string | null> {
  try {
    return await $.fs.read(path)
  } catch {
    return null
  }
}

/** Writes the walk's map file (a delta walk appends to the target's), and the folder's `.gitignore` when it has none. */
export async function writeMap($: EngineInterface, tour: Tour, walk: Walk, now: number): Promise<string> {
  const folder = mapFolderOf(tour.repoRoot)
  const path = mapPathOf(tour, now)

  if (!(await $.fs.exists(`${folder}/.gitignore`))) {
    await $.fs.write(`${folder}/.gitignore`, '*\n')
  }

  const existing = tour.deltaFrom === undefined ? null : await readText($, path)

  await $.fs.write(path, existing === null ? mapText(tour, walk, now) : `${existing.trimEnd()}\n${deltaSection(tour, walk, now)}`)

  return path
}
