import type { EngineInterface } from 'claude-code'

import type { PullRequestTarget, SessionEdits, Target, TargetSpec, Tour } from '../types'
import { repoRootOf } from './target'

/** git's empty tree: the parent of a root commit. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const UNTRACKED_LIMIT = 100
const PR_FIELDS = 'number,title,url,author,isDraft,state,baseRefName,headRefName,headRefOid,comments'

export type Ran = { ok: boolean; stdout: string; stderr: string }

/** Runs a command; a missing binary or a timeout is a failed run, never a rejection. */
export async function run($: EngineInterface, argv: readonly string[], cwd: string, timeoutMs = 30_000): Promise<Ran> {
  try {
    const ran = await $.process.run(argv, { cwd, timeoutMs })

    return { ok: ran.exitCode === 0, stdout: ran.stdout, stderr: ran.stderr }
  } catch (error) {
    return { ok: false, stdout: '', stderr: error instanceof Error ? error.message : String(error) }
  }
}

export function firstLine(text: string): string {
  return text.split('\n').map(line => line.trim()).find(line => line !== '') ?? ''
}

/** The session's checkout, and the main repository it belongs to (a worktree resolves to it). */
export type Place = { checkoutRoot: string; repoRoot: string }

export async function placeOf($: EngineInterface): Promise<Place | null> {
  const cwd = await $.session.cwd()
  const top = await run($, ['git', 'rev-parse', '--show-toplevel'], cwd)

  if (!top.ok) {
    return null
  }

  const checkoutRoot = top.stdout.trim()
  const common = await run($, ['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], checkoutRoot)

  return { checkoutRoot, repoRoot: common.ok ? repoRootOf(common.stdout) : checkoutRoot }
}

/** A commit's full SHA, or null when the name resolves to none. */
export async function shaOf($: EngineInterface, cwd: string, name: string): Promise<string | null> {
  const ran = await run($, ['git', 'rev-parse', '--verify', '--quiet', `${name}^{commit}`], cwd)

  return ran.ok && ran.stdout.trim() !== '' ? ran.stdout.trim() : null
}

/** The ref the default branch is compared against: `origin/<default>` from origin/HEAD, falling back to main. */
async function defaultRefOf($: EngineInterface, cwd: string): Promise<string> {
  const head = await run($, ['git', 'symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], cwd)
  const name = head.ok && head.stdout.trim() !== '' ? head.stdout.trim().replace(/^origin\//, '') : 'main'

  return (await shaOf($, cwd, `origin/${name}`)) === null ? name : `origin/${name}`
}

async function mergeBaseOf($: EngineInterface, cwd: string, a: string, b: string): Promise<string | null> {
  const ran = await run($, ['git', 'merge-base', a, b], cwd)

  return ran.ok && ran.stdout.trim() !== '' ? ran.stdout.trim() : null
}

export async function isAncestor($: EngineInterface, cwd: string, sha: string, head: string): Promise<boolean> {
  return (await run($, ['git', 'merge-base', '--is-ancestor', sha, head], cwd)).ok
}

/** New files git does not track yet, as diffs against nothing (`git diff --no-index` exits 1 on a difference). */
async function untrackedDiff($: EngineInterface, root: string, paths: readonly string[] = []): Promise<string> {
  const listed = await run($, ['git', 'ls-files', '--others', '--exclude-standard', ...(paths.length === 0 ? [] : ['--', ...paths])], root)
  const files = listed.ok ? listed.stdout.split('\n').filter(line => line.trim() !== '').slice(0, UNTRACKED_LIMIT) : []
  const parts: string[] = []

  for (const file of files) {
    const ran = await run($, ['git', 'diff', '--no-index', '--no-color', '/dev/null', file], root)

    if (ran.stdout.trim() !== '') {
      parts.push(ran.stdout.trimEnd())
    }
  }

  return parts.join('\n')
}

function joinDiffs(...parts: string[]): string {
  return parts.map(part => part.trimEnd()).filter(part => part !== '').join('\n')
}

/** A short, stable fingerprint of a diff, so a working-tree tour is reused only for the same changes. */
export function hashOf(text: string): string {
  let hash = 0x811c9dc5

  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }

  return hash.toString(16).padStart(8, '0')
}

export type Resolution = {
  target: Target
  repoRoot: string
  checkoutRoot: string
  base: string
  /** A commit, or `worktree` when uncommitted changes are part of the diff. */
  head: string
  diff: string
  deltaFrom?: string
  note?: string
}

export type ResolveFailure = { error: string; isRetryable: boolean }

/** Where a PR walk starts when the PR was approved before: decided from its comments, the approval recorded here and the head. */
export type DeltaOf = (comments: unknown, head: string, repoRoot: string, pr: number) => Promise<{ from?: string; note?: string }>

type PrView = {
  number: number
  title: string
  url: string
  author?: { login?: string }
  isDraft: boolean
  state: string
  baseRefName: string
  headRefName: string
  headRefOid: string
  comments?: unknown
}

let login: string | null = null

async function loginOf($: EngineInterface, cwd: string): Promise<string | null> {
  if (login === null) {
    const ran = await run($, ['gh', 'api', 'user', '-q', '.login'], cwd)
    login = ran.ok ? ran.stdout.trim() : null
  }

  return login
}

async function resolvePr($: EngineInterface, number: number, place: Place, deltaOf: DeltaOf | null): Promise<Resolution | ResolveFailure> {
  const root = place.repoRoot
  const view = await run($, ['gh', 'pr', 'view', String(number), '--json', PR_FIELDS], root)

  if (!view.ok) {
    const line = firstLine(view.stderr) || 'gh gave no reason'

    return /could not resolve|not found|no pull requests/i.test(view.stderr)
      ? { error: `No PR #${number} in ${root}: ${line}`, isRetryable: false }
      : { error: `gh pr view ${number} failed: ${line}`, isRetryable: true }
  }

  let pr: PrView

  try {
    pr = JSON.parse(view.stdout) as PrView
  } catch {
    return { error: `gh pr view ${number} gave no JSON.`, isRetryable: true }
  }

  const fetched = await run($, ['git', 'fetch', 'origin', pr.baseRefName, `pull/${number}/head`], root, 120_000)

  if (!fetched.ok) {
    return { error: `git fetch of #${number} failed: ${firstLine(fetched.stderr)}`, isRetryable: true }
  }

  const head = pr.headRefOid
  const base = (await mergeBaseOf($, root, `origin/${pr.baseRefName}`, head)) ?? (await mergeBaseOf($, root, pr.baseRefName, head))

  if (base === null) {
    return { error: `No merge-base of origin/${pr.baseRefName} and #${number}'s head ${head.slice(0, 7)}.`, isRetryable: false }
  }

  const me = await loginOf($, root)
  const target: PullRequestTarget = {
    kind: 'pr',
    number: pr.number,
    url: pr.url,
    title: pr.title,
    isOwn: me !== null && me === pr.author?.login,
    isDraft: pr.isDraft,
    state: pr.state === 'MERGED' || pr.state === 'CLOSED' ? pr.state : 'OPEN',
    baseRef: pr.baseRefName,
    headRef: pr.headRefName,
  }
  const delta = deltaOf === null ? {} : await deltaOf(pr.comments, head, root, number)
  const diff = await run($, ['git', 'diff', '-M', '--no-color', delta.from ?? base, head], root)

  if (!diff.ok) {
    return { error: `git diff failed: ${firstLine(diff.stderr)}`, isRetryable: true }
  }

  return {
    target,
    repoRoot: root,
    checkoutRoot: root,
    base,
    head,
    diff: diff.stdout,
    ...(delta.from === undefined ? {} : { deltaFrom: delta.from }),
    ...(delta.note === undefined ? {} : { note: delta.note }),
  }
}

/** A diff of the working tree (staged, unstaged and untracked) against `base`, in the session's checkout. */
async function worktreeResolution(
  $: EngineInterface,
  target: Target,
  place: Place,
  root: string,
  base: string,
  paths: readonly string[] = [],
): Promise<Resolution | ResolveFailure> {
  const tracked = await run($, ['git', 'diff', '-M', '--no-color', base, ...(paths.length === 0 ? [] : ['--', ...paths])], root)

  if (!tracked.ok) {
    return { error: `git diff failed: ${firstLine(tracked.stderr)}`, isRetryable: true }
  }

  return { target, repoRoot: place.repoRoot, checkoutRoot: root, base, head: 'worktree', diff: joinDiffs(tracked.stdout, await untrackedDiff($, root, paths)) }
}

/** Reads what a spec names from git (and GitHub for a PR), up to the diff text. */
export async function resolveTarget(
  $: EngineInterface,
  spec: Exclude<TargetSpec, { kind: 'default' }>,
  place: Place,
  session: SessionEdits,
  deltaOf: DeltaOf | null,
): Promise<Resolution | ResolveFailure> {
  const root = place.repoRoot
  const checkout = place.checkoutRoot

  switch (spec.kind) {
    case 'pr':
      return resolvePr($, spec.number, place, deltaOf)

    case 'current': {
      const branch = await run($, ['git', 'rev-parse', '--abbrev-ref', 'HEAD'], checkout)
      const base = await mergeBaseOf($, checkout, await defaultRefOf($, checkout), 'HEAD')

      if (base === null) {
        return { error: `No merge-base of HEAD and the default branch in ${checkout}.`, isRetryable: false }
      }

      return worktreeResolution($, { kind: 'branch', name: branch.stdout.trim() || 'HEAD', isCurrent: true }, place, checkout, base)
    }

    case 'branch': {
      const head = (await shaOf($, root, spec.name)) ?? (await shaOf($, root, `origin/${spec.name}`))

      if (head === null) {
        return { error: `Unknown branch or ref: ${spec.name} (tried ${spec.name} and origin/${spec.name}).`, isRetryable: false }
      }

      const base = await mergeBaseOf($, root, await defaultRefOf($, root), head)

      return committed($, { kind: 'branch', name: spec.name }, place, base ?? head, head)
    }

    case 'range': {
      const from = await shaOf($, root, spec.from)
      const to = await shaOf($, root, spec.to)

      if (from === null || to === null) {
        return { error: `Unknown ref: ${from === null ? spec.from : spec.to}.`, isRetryable: false }
      }

      const base = spec.isThreeDot ? await mergeBaseOf($, root, from, to) : from

      return committed($, { kind: 'range', from: spec.from, to: spec.to, ...(spec.isThreeDot ? { isThreeDot: true } : {}) }, place, base ?? from, to)
    }

    case 'commit': {
      const sha = await shaOf($, root, spec.sha)

      if (sha === null) {
        return { error: `Unknown commit: ${spec.sha}.`, isRetryable: false }
      }

      return committed($, { kind: 'commit', sha }, place, (await shaOf($, root, `${sha}^`)) ?? EMPTY_TREE, sha)
    }

    case 'wip': {
      const head = await shaOf($, checkout, 'HEAD')

      return worktreeResolution($, { kind: 'wip' }, place, checkout, head ?? EMPTY_TREE)
    }

    case 'session': {
      const sessionRoot = session.root ?? checkout

      if (session.files.length === 0 || session.startHead === null) {
        return { error: `This session edited no files in ${sessionRoot}.`, isRetryable: false }
      }

      const paths = session.files.map(file => file.slice(sessionRoot.length + 1))

      return worktreeResolution($, { kind: 'session' }, place, sessionRoot, session.startHead, paths)
    }
  }
}

async function committed($: EngineInterface, target: Target, place: Place, base: string, head: string): Promise<Resolution | ResolveFailure> {
  const diff = await run($, ['git', 'diff', '-M', '--no-color', base, head], place.repoRoot)

  return diff.ok
    ? { target, repoRoot: place.repoRoot, checkoutRoot: place.repoRoot, base, head, diff: diff.stdout }
    : { error: `git diff failed: ${firstLine(diff.stderr)}`, isRetryable: true }
}

/** The open PR whose head the repository's own checkout (the test checkout) has checked out, if any. */
export async function testCheckoutPr($: EngineInterface, repoRoot: string): Promise<number | null> {
  const head = await shaOf($, repoRoot, 'HEAD')
  const listed = await run($, ['gh', 'pr', 'list', '--state', 'open', '--limit', '100', '--json', 'number,headRefOid'], repoRoot)

  if (head === null || !listed.ok) {
    return null
  }

  try {
    const prs = JSON.parse(listed.stdout) as { number: number; headRefOid: string }[]

    return prs.find(pr => pr.headRefOid === head)?.number ?? null
  } catch {
    return null
  }
}

/** The PR's comments and head now, for an approval. */
export async function prNow($: EngineInterface, tour: Tour, number: number): Promise<{ comments: unknown; head: string } | { error: string }> {
  const view = await run($, ['gh', 'pr', 'view', String(number), '--json', 'comments,headRefOid'], tour.repoRoot)

  if (!view.ok) {
    return { error: `gh pr view ${number} failed: ${firstLine(view.stderr) || 'is gh installed and logged in?'}` }
  }

  try {
    const value = JSON.parse(view.stdout) as { comments?: unknown; headRefOid?: string }

    return { comments: value.comments ?? [], head: value.headRefOid ?? '' }
  } catch {
    return { error: `gh pr view ${number} gave no JSON.` }
  }
}

/** The worktree that has `branch` checked out, if one has. */
export async function worktreeOf($: EngineInterface, repoRoot: string, branch: string): Promise<string | null> {
  const listed = await run($, ['git', 'worktree', 'list', '--porcelain'], repoRoot)
  let path: string | null = null

  for (const line of listed.stdout.split('\n')) {
    if (line.startsWith('worktree ')) {
      path = line.slice('worktree '.length).trim()
    } else if (line.trim() === `branch refs/heads/${branch}` && path !== null) {
      return path
    }
  }

  return null
}

/** A changed file as the tour's head has it: from git for a commit, from the checkout for the working tree. */
export async function fileAtHead($: EngineInterface, tour: Tour, path: string): Promise<string | null> {
  if (tour.head === 'worktree') {
    try {
      return await $.fs.read(`${tour.checkoutRoot}/${path}`)
    } catch {
      return null
    }
  }

  const shown = await run($, ['git', 'show', `${tour.head}:${path}`], tour.repoRoot)

  return shown.ok ? shown.stdout : null
}
