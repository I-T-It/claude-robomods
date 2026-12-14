import type { Target, TargetSpec } from '../types'

const SHA = /^[0-9a-f]{7,40}$/
const PR_URL = /^https?:\/\/[^/\s]+\/[^/\s]+\/[^/\s]+\/pull\/(\d+)(?:[/?#].*)?$/
const HELP = 'Use a PR number (5, #5 or its URL), a branch, a..b, a...b, a commit sha, wip or session.'

/** A name git would take as a branch or ref: no spaces, no `..`, not ending in `/`, `.` or `.lock`. */
function isRefName(name: string): boolean {
  return (
    /^[A-Za-z0-9._/@+-]+$/.test(name) &&
    !/^[-/.]/.test(name) &&
    !/[/.]$/.test(name) &&
    !name.endsWith('.lock') &&
    !name.includes('..') &&
    !name.includes('//') &&
    !name.includes('@{')
  )
}

/**
 * Splits `/walkthrough <target> [separator] <notes>`: the target is the first word and nothing else; the
 * rest, minus one separator word (`-`, `--`, `–`, `—` or `:`), is free text for the tour writer. A colon glued
 * to the target (`8: keep it short`) is a separator too, since no ref name holds one.
 */
export function splitNotes(args: string): { target: string; notes: string } {
  const text = args.trim()
  const end = text.search(/\s/)
  const first = end === -1 ? text : text.slice(0, end)
  const rest = end === -1 ? '' : text.slice(end).trim().replace(/^(?:-{1,2}|[–—:])(?=\s|$)\s*/, '')
  const isGlued = end !== -1 && first.length > 1 && first.endsWith(':')

  return { target: isGlued ? first.slice(0, -1) : first, notes: rest.trim() }
}

/** Reads `/walkthrough <args>`: what to walk, or why the argument is not a target. */
export function parseSpec(args: string): TargetSpec | { error: string } {
  const arg = args.trim()
  const error = { error: `Not a walkthrough target: "${arg}". ${HELP}` }

  if (arg === '') {
    return { kind: 'default' }
  }

  if (/^#?\d+$/.test(arg)) {
    return { kind: 'pr', number: Number(arg.replace('#', '')) }
  }

  const url = PR_URL.exec(arg)

  if (url !== null) {
    return { kind: 'pr', number: Number(url[1]) }
  }

  const lower = arg.toLowerCase()

  if (lower === 'wip' || lower === 'session') {
    return { kind: lower }
  }

  for (const [separator, isThreeDot] of [['...', true], ['..', false]] as const) {
    if (arg.includes(separator)) {
      const [from = '', to = '', ...rest] = arg.split(separator)

      return rest.length === 0 && isRefName(from) && isRefName(to) ? { kind: 'range', from, to, isThreeDot } : error
    }
  }

  if (SHA.test(arg)) {
    return { kind: 'commit', sha: arg }
  }

  return isRefName(arg) ? { kind: 'branch', name: arg } : error
}

const COMMENT_HELP = 'Use /walkthrough comment on|off|status.'

/**
 * Reads `/walkthrough comment on|off|status`, the per-repository switch for the approval comment on GitHub.
 * `null` for anything else, a lone `comment` included: that stays a branch name.
 */
export function parseSetting(args: string): { comment: 'on' | 'off' | 'status' } | { error: string } | null {
  const [first = '', ...rest] = args.trim().toLowerCase().split(/\s+/)

  if (first !== 'comment' || rest.length === 0) {
    return null
  }

  const [value = '', ...extra] = rest

  return extra.length === 0 && (value === 'on' || value === 'off' || value === 'status')
    ? { comment: value }
    : { error: `Not a walkthrough setting: "${args.trim()}". ${COMMENT_HELP}` }
}

/** No argument: in orch mode the PR the test checkout is on, otherwise (or without one) the current branch. */
export function defaultSpecOf(isOrch: boolean, testCheckoutPr: number | null): TargetSpec {
  return isOrch && testCheckoutPr !== null ? { kind: 'pr', number: testCheckoutPr } : { kind: 'current' }
}

export function labelOf(target: Target): string {
  switch (target.kind) {
    case 'pr':
      return `#${target.number}`
    case 'branch':
      return target.isCurrent === true ? `${target.name} + uncommitted` : target.name
    case 'range':
      return `${target.from}${target.isThreeDot === true ? '...' : '..'}${target.to}`
    case 'commit':
      return target.sha.slice(0, 7)
    default:
      return target.kind
  }
}

/** What the pane calls a target while git and GitHub are still read. */
export function specLabelOf(spec: TargetSpec): string {
  switch (spec.kind) {
    case 'pr':
      return `#${spec.number}`
    case 'branch':
      return spec.name
    case 'range':
      return `${spec.from}${spec.isThreeDot ? '...' : '..'}${spec.to}`
    case 'commit':
      return spec.sha.slice(0, 7)
    case 'current':
    case 'default':
      return 'current branch'
    default:
      return spec.kind
  }
}

/** The target's part of the store keys of its tours and progress. */
export function keyOf(target: Target): string {
  switch (target.kind) {
    case 'pr':
      return `pr:${target.number}`
    case 'branch':
      return `${target.isCurrent === true ? 'current' : 'branch'}:${target.name}`
    case 'range':
      return `range:${labelOf(target)}`
    case 'commit':
      return `commit:${target.sha}`
    default:
      return target.kind
  }
}

/** `yyyy-mm-dd`, in UTC. */
export function dateOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** The map file's name, without `.md`: one per PR, branch, range or commit, one per day for wip and session. */
export function slugOf(target: Target, base: string, head: string, now: number): string {
  const safe = (text: string) => text.replace(/[^A-Za-z0-9._-]+/g, '-')

  switch (target.kind) {
    case 'pr':
      return `pr-${target.number}`
    case 'branch':
      return `branch-${safe(target.name)}`
    case 'range':
      return `range-${base.slice(0, 7)}-${head.slice(0, 7)}`
    case 'commit':
      return `commit-${target.sha.slice(0, 7)}`
    default:
      return `${target.kind}-${dateOf(now)}`
  }
}

/** The main repository of a checkout, from `git rev-parse --git-common-dir`: a worktree resolves to it too. */
export function repoRootOf(gitCommonDir: string): string {
  return gitCommonDir.trim().replace(/\/\.git\/?$/, '')
}

/** A file at the PR's head on GitHub, for a PR that has no worktree to open in the editor. */
export function blobUrl(prUrl: string, head: string, path: string, line: number): string {
  return `${prUrl.replace(/\/pull\/\d+.*$/, '')}/blob/${head}/${path}#L${line}`
}
