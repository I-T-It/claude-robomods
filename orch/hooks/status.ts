import type {
  AcceptAgain,
  AgentLimit,
  Hold,
  PullRequest,
  RootCheckout,
  RunningAgent,
  Snapshot,
  TaskLine,
  TestCase,
  TestCheckout,
  TestFeature,
  TestGroup,
  Worktree,
} from '../types'

/** The fields `gh pr list --json` is asked for; `parsePullRequests` reads them. */
export const PR_FIELDS = 'number,title,url,isDraft,headRefName,baseRefName,headRefOid,reviewDecision'
/** Asked for on top of `PR_FIELDS` where the user reviews no code: there a ready PR waits for its checks. */
export const CHECKS_FIELD = 'statusCheckRollup'

/** Whether `.claude/orch-project.md` says that the user reviews no code, with the one line the rules name. */
export const isCodeReviewOff = (projectMd: string): boolean => projectMd.split('\n').some(line => line.trimEnd() === 'Code review by the user: no')

const FAILED = ['FAILURE', 'ERROR', 'TIMED_OUT', 'ACTION_REQUIRED', 'CANCELLED']
const PASSED = ['SUCCESS', 'NEUTRAL', 'SKIPPED']

/** How the checks of a PR stand, from `statusCheckRollup`. Of each check only its newest run counts, as in `gh pr checks`. */
export function checksOf(rollup: readonly unknown[]): NonNullable<PullRequest['checks']> {
  const newest = new Map<string, Record<string, unknown>>()

  for (const check of rollup.filter(isObject)) {
    const name = JSON.stringify([check.name ?? check.context, check.workflowName])

    if (String(check.startedAt ?? '') >= String(newest.get(name)?.startedAt ?? '')) {
      newest.set(name, check)
    }
  }

  // A check run has a conclusion once it is completed, a commit status only a state.
  const outcomes = [...newest.values()].map(check => String(check.conclusion || check.state || ''))

  return outcomes.some(outcome => FAILED.includes(outcome)) ? 'failed' : outcomes.every(outcome => PASSED.includes(outcome)) ? 'passed' : 'running'
}

/** What a ready PR waits for where the user reviews no code: its hold, the PR below it, its checks, or nothing but the merge. */
export function mergeWaitsFor(pr: PullRequest, pullRequests: readonly PullRequest[], isHeld: boolean): string {
  const below = pullRequests.find(other => other.headRefName === pr.baseRefName)

  if (isHeld) {
    return 'on hold'
  }

  if (below !== undefined) {
    return `waits for #${below.number}`
  }

  return pr.checks === 'failed' ? 'checks failed' : pr.checks === 'running' ? 'checks running' : 'merges by itself'
}

/** The refs that count as `main` for the test checkout; `MAIN_REFS_FORMAT` makes `git for-each-ref` print `<name> <sha>` per ref. */
export const MAIN_REFS = [
  'refs/heads/main',
  'refs/heads/master',
  'refs/remotes/origin/main',
  'refs/remotes/origin/master',
  'refs/remotes/origin/HEAD',
]
export const MAIN_REFS_FORMAT = '%(refname:short) %(objectname)'

/** Every worktree in `git worktree list --porcelain`, the root checkout first. */
export function parseWorktrees(porcelain: string): Worktree[] {
  return porcelain
    .split(/\n\s*\n/)
    .map(block => block.trim())
    .filter(block => block.startsWith('worktree '))
    .map(block => {
      const lines = block.split('\n')
      const field = (name: string): string | undefined =>
        lines.find(line => line.startsWith(`${name} `))?.slice(name.length + 1)
      const branch = field('branch')

      return {
        path: field('worktree') ?? '',
        branch: branch === undefined ? null : branch.replace(/^refs\/heads\//, ''),
        head: field('HEAD') ?? '',
      }
    })
}

/** The root checkout as the first worktree entry says it: a branch, or detached at a head. */
export function rootCheckoutOf(worktrees: Worktree[]): RootCheckout | null {
  const root = worktrees[0]

  return root === undefined ? null : { branch: root.branch, head: root.head }
}

/** Whether the root checkout is on `main`: its branch is `main`/`master`, or its head is where one of those refs points. */
export function isOnMain(checkout: RootCheckout, mainRefs: string): boolean {
  if (checkout.branch === 'main' || checkout.branch === 'master') {
    return true
  }

  return mainRefs
    .split('\n')
    .map(line => line.trim().split(' ')[1])
    .some(sha => sha !== undefined && sha !== '' && sha === checkout.head)
}

/** `gh pr list --json PR_FIELDS` output; anything unreadable is no PRs. */
export function parsePullRequests(json: string): PullRequest[] {
  try {
    const list = JSON.parse(json) as unknown

    if (!Array.isArray(list)) {
      return []
    }

    return list
      .filter((pr): pr is Record<string, unknown> => typeof pr === 'object' && pr !== null && typeof pr.number === 'number')
      .map(pr => ({
        number: pr.number as number,
        title: String(pr.title ?? ''),
        url: String(pr.url ?? ''),
        isDraft: pr.isDraft === true,
        headRefName: String(pr.headRefName ?? ''),
        baseRefName: String(pr.baseRefName ?? ''),
        headRefOid: String(pr.headRefOid ?? ''),
        reviewDecision: String(pr.reviewDecision ?? ''),
        ...(Array.isArray(pr.statusCheckRollup) ? { checks: checksOf(pr.statusCheckRollup) } : {}),
      }))
      .sort((a, b) => a.number - b.number)
  } catch {
    return []
  }
}

/** A `Group: <title>` heading: a test group under Testing now, never a section of its own. */
const GROUP_HEADING = /^#{1,6}\s+group\s*:\s*(.*\S)/i

/** The index of the first heading in `lines` that matches `heading`, test group headings left out; -1 when there is none. */
function sectionStart(lines: string[], heading: RegExp): number {
  return lines.findIndex(line => /^#{1,6}\s/.test(line) && !GROUP_HEADING.test(line) && heading.test(line))
}

/**
 * The list items under the first heading of `state.md` that matches `heading`, up to the next
 * heading. Only the item's own line counts: continuation lines and nested bullets are left out.
 */
function listUnder(stateMd: string, heading: RegExp): string[] {
  const lines = stateMd.split('\n')
  const start = sectionStart(lines, heading)

  if (start === -1) {
    return []
  }

  const items: string[] = []
  // The indent of the first item: a bullet indented further than that is nested under an item, so it is detail.
  let indent: number | null = null

  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line)) {
      break
    }

    const item = line.match(/^(\s{0,3})(?:[-*+]|\d+[.)])\s+(.*\S)/)

    if (item?.[2] !== undefined && (indent === null || (item[1] ?? '').length <= indent)) {
      indent ??= (item[1] ?? '').length
      items.push(item[2].replace(/\*\*/g, ''))
    }
  }

  return items
}

const TESTING_NOW = /testing\s+now/i

/** The first line (a bullet or plain) under the first heading of `state.md` that says "testing now", up to the next heading. */
function testingLine(stateMd: string): string | null {
  const lines = stateMd.split('\n')
  const start = sectionStart(lines, TESTING_NOW)

  if (start === -1) {
    return null
  }

  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line)) {
      break
    }

    const text = line
      .trim()
      .replace(/^(?:[-*+]|\d+[.)])\s+/, '')
      .replace(/\*\*/g, '')

    if (text !== '') {
      return text
    }
  }

  return null
}

/**
 * What the PR on the test checkout changes, from `.ai/orchestrator/state.md`: the first line (a bullet
 * or plain) under the first heading that says "testing now", up to the next heading.
 *
 * The line may start with `#300:` (or `PR #300:`) to say which PR it describes. When it names another
 * PR than `pullRequestNumber`, it is left over from an earlier checkout and nothing is returned.
 * The line completes "You are testing PR #300 now, where ...".
 */
export function testingSummary(stateMd: string, pullRequestNumber: number): string | null {
  const text = testingLine(stateMd)

  if (text === null) {
    return null
  }

  const named = text.match(/^(?:PR\s*)?#(\d+)\s*:\s*(.*\S)/i)

  if (named === null) {
    return text
  }

  return Number(named[1]) === pullRequestNumber ? (named[2] ?? null) : null
}

/** The number of the PR the "testing now" line names (`#300:` or `PR #300:`), or null when it names none. */
export function testingPullRequest(stateMd: string): number | null {
  const named = testingLine(stateMd)?.match(/^(?:PR\s*)?#(\d+)\s*:/i)

  return named?.[1] === undefined ? null : Number(named[1])
}

/** The whole "testing now" section of `state.md` as written, for a project whose cases are not in test files yet; empty without one. */
export function testingNowText(stateMd: string): string {
  const lines = stateMd.split('\n')
  const start = sectionStart(lines, TESTING_NOW)
  const section = start === -1 ? [] : lines.slice(start + 1)
  const end = section.findIndex(line => /^#{1,6}\s/.test(line) && !GROUP_HEADING.test(line))

  return (end === -1 ? section : section.slice(0, end)).join('\n').trim()
}

/** A line's text without a `(changed)` mark at its end, and whether it had one. */
function changedOf(text: string): { text: string; isChanged: boolean } {
  const unmarked = text.replace(/\s*\(changed\)\s*$/i, '')

  return { text: unmarked, isChanged: unmarked !== text }
}

/**
 * The cases of the test the "testing now" line is about, for a project that has them in `state.md`: the bullets nested under that
 * line, one each, up to the next heading, so not those of a group.
 */
export function parseTestingCases(stateMd: string): TestCase[] {
  const lines = stateMd.split('\n')
  const start = sectionStart(lines, TESTING_NOW)
  const section = start === -1 ? [] : lines.slice(start + 1)
  const end = section.findIndex(line => /^#{1,6}\s/.test(line))
  const items = (end === -1 ? section : section.slice(0, end)).flatMap(line => {
    const item = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*\S)/.exec(line.replace(/\*\*/g, ''))

    return item?.[2] === undefined ? [] : [{ depth: (item[1] ?? '').length, text: item[2] }]
  })

  return items.filter(item => item.depth > (items[0]?.depth ?? 0)).map(item => changedOf(item.text))
}

/**
 * The test groups under the first heading of `state.md` that says "testing now": each `Group: <title>` heading (any level)
 * up to the next heading. In a group, the `PRs: #<n>@<sha>, ...` line (plain or a bullet) names its PRs in merge order; every
 * other top-level item is a feature, and an item indented under it is one of its cases. A line ending in `(changed)` is
 * marked changed. A group with no PRs is left out.
 */
export function parseTestGroups(stateMd: string): TestGroup[] {
  const lines = stateMd.split('\n')
  const start = sectionStart(lines, TESTING_NOW)
  const groups: TestGroup[] = []
  let features: TestFeature[] = []
  // The indent of the group's first feature: an item indented further is one of a feature's cases.
  let indent: number | null = null

  for (const line of start === -1 ? [] : lines.slice(start + 1)) {
    const title = GROUP_HEADING.exec(line)?.[1]

    if (title !== undefined) {
      features = []
      indent = null
      groups.push({ title: title.replace(/\*\*/g, ''), pullRequests: [], features })
      continue
    }

    if (/^#{1,6}\s/.test(line)) {
      break
    }

    const group = groups.at(-1)
    const text = line.replace(/\*\*/g, '')
    const named = /^\s*(?:[-*+]\s+)?PRs\s*:(.*)$/i.exec(text)?.[1]
    const item = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*\S)/.exec(text)

    if (group !== undefined && named !== undefined) {
      group.pullRequests = [...named.matchAll(/#(\d+)\s*@\s*([0-9a-f]{4,40})\b/gi)].map(match => ({ number: Number(match[1]), sha: match[2] ?? '' }))
    } else if (group !== undefined && item?.[2] !== undefined) {
      const depth = (item[1] ?? '').length

      if (indent === null || depth <= indent) {
        indent ??= depth
        features.push({ ...changedOf(item[2]), cases: [] })
      } else {
        features.at(-1)?.cases.push(changedOf(item[2]))
      }
    }
  }

  return groups.filter(group => group.pullRequests.length > 0)
}

/**
 * The test group the test checkout holds: the first group with a PR the checkout tests (its PR, or the PRs a local merge
 * tests together). A PR is in one group at most, so any one of its PRs names the group.
 */
export function groupOnCheckout(groups: readonly TestGroup[], checkout: TestCheckout | null): TestGroup | undefined {
  const tested = new Set([...(checkout?.testedTogether ?? []), ...(checkout?.pullRequest == null ? [] : [checkout.pullRequest])].map(pr => pr.number))

  return groups.find(group => group.pullRequests.some(pr => tested.has(pr.number)))
}

/**
 * The PRs of a test group that are still open, in the group's order, whatever head they have now: a PR pushed to since the
 * combination was built is still the group's.
 */
export function openPullRequestsOfGroup(group: TestGroup, pullRequests: readonly PullRequest[]): PullRequest[] {
  return group.pullRequests.flatMap(item => pullRequests.find(pr => pr.number === item.number) ?? [])
}

/** The open questions in `.ai/orchestrator/state.md`: the items under the first heading that mentions questions. */
export function parseQuestions(stateMd: string): string[] {
  return listUnder(stateMd, /question/i)
}

/** The parked items in a file: the items under the first heading that says "saved for later". */
export function parseSavedForLater(stateMd: string): string[] {
  return listUnder(stateMd, /saved\s+for\s+later/i)
}

/**
 * The user's to-do list in `.ai/orchestrator/state.md`: the items under the first heading that says
 * "to do" (also "todo" and "to-do"), in the order written. The panel numbers them itself, so a bullet
 * or a number in the file makes no difference.
 */
export function parseToDo(stateMd: string): string[] {
  return listUnder(stateMd, /\bto[\s-]?do\b/i)
}

/** The first heading line of `state.md` that matches `heading`, or undefined. */
function headingLine(stateMd: string, heading: RegExp): string | undefined {
  const lines = stateMd.split('\n')

  return lines[sectionStart(lines, heading)]
}

const UP_NEXT_HEADING = /^#{1,6}\s+up[\s-]+next\b/i
const NEXT_HEADING = /^#{1,6}\s+next\b/i

/**
 * What still has to be done for the whole project but cannot start yet, in the order written: the items under the
 * first heading that starts with "Up next". Without such a heading, the items under the first heading that starts
 * with "Next" (`## Next (after the reset)`, the older name) stand in for it; what that heading says it waits for is
 * not shown. An Up next heading with no items is an empty list, not a reason to fall back.
 */
export function parseUpNext(stateMd: string): string[] {
  return listUnder(stateMd, headingLine(stateMd, UP_NEXT_HEADING) === undefined ? NEXT_HEADING : UP_NEXT_HEADING)
}

/**
 * What comes next and what is parked: the "Up next" and "Saved for later" items of `.ai/orchestrator/next.md`, then those of a
 * `state.md` that (still) has them there. An item in both is listed once.
 */
export function parseQueue({ nextMd, stateMd }: { nextMd: string; stateMd: string }): Pick<Snapshot, 'savedForLater'> & { upNext: string[] } {
  const listed = (parse: (text: string) => string[]): string[] => [...new Set([...parse(nextMd), ...parse(stateMd)])]

  return { upNext: listed(parseUpNext), savedForLater: listed(parseSavedForLater) }
}

/** The steps only the user can take, with no deadline: the items under the first heading that says "only you". */
export function parseOnlyYou(stateMd: string): string[] {
  return listUnder(stateMd, /\bonly\s+you\b/i)
}

/**
 * The `/orch agents` setting, from the `Agents: <n>` or `Agents: edge` line above the first heading of `state.md`: the
 * most agents at once, `edge` for a pace set by the usage windows, or null when there is no such line.
 */
export function parseAgentLimit(stateMd: string): AgentLimit | null {
  for (const line of stateMd.split('\n')) {
    if (/^#{1,6}\s/.test(line)) {
      return null
    }

    const value = /^agents:\s*(edge|[1-9]\d*)\b/i.exec(line.trim())?.[1]

    if (value !== undefined) {
      return value.toLowerCase() === 'edge' ? 'edge' : Number(value)
    }
  }

  return null
}

/** The Running heading's count: the agents at work, out of the `/orch agents` count (`3/5`), or marked `3, edge`. */
export function agentCountOf(running: number, limit: AgentLimit | null): string {
  return limit === null ? String(running) : limit === 'edge' ? `${running}, edge` : `${running}/${limit}`
}

/**
 * The `#<n>: <text>` lines under the first heading of `state.md` that matches `heading`: bulleted, numbered or plain, in
 * the order written. A PR named twice keeps its first line; a line that names no PR is left out.
 */
function prLinesUnder(stateMd: string, heading: RegExp): { pr: number; reason: string }[] {
  const lines = stateMd.split('\n')
  const start = sectionStart(lines, heading)
  const found: { pr: number; reason: string }[] = []

  if (start === -1) {
    return found
  }

  for (const line of lines.slice(start + 1)) {
    if (/^#{1,6}\s/.test(line)) {
      break
    }

    const text = line
      .trim()
      .replace(/^(?:[-*+]|\d+[.)])\s+/, '')
      .replace(/\*\*/g, '')
    const named = text.match(/^(?:PR\s*)?#(\d+)\s*(?:[:\-\u2013\u2014]\s*(.*\S))?\s*$/i)

    if (named?.[1] !== undefined && !found.some(item => item.pr === Number(named[1]))) {
      found.push({ pr: Number(named[1]), reason: named[2] ?? '' })
    }
  }

  return found
}

/**
 * The PRs the orchestrator holds back, from the first heading in `.ai/orchestrator/state.md` that says "hold" (`## Hold`,
 * `## On hold`): one line per PR, `#<n>: <reason>`, bulleted, numbered or plain, in the order written. A PR named twice
 * keeps its first line; a line that names no PR is left out.
 */
export function parseHolds(stateMd: string): Hold[] {
  return prLinesUnder(stateMd, /\bholds?\b/i)
}

/**
 * The PRs the user has to accept again at the same head, from the first heading that says "accept again": one line per
 * PR, `#<n>: <why>`, read like the Hold lines.
 */
export function parseAcceptAgain(stateMd: string): AcceptAgain[] {
  return prLinesUnder(stateMd, /\baccept\s+again\b/i)
}

/**
 * The open PR the root checkout holds: the one whose head is the checkout's head commit (the newest
 * when a stack shares it), else, on a branch, the one from that branch.
 */
export function pullRequestOfCheckout(checkout: RootCheckout, pullRequests: PullRequest[]): PullRequest | undefined {
  const byHead = pullRequests.filter(pr => pr.headRefOid !== '' && pr.headRefOid === checkout.head)

  return byHead.at(-1) ?? (checkout.branch === null ? undefined : pullRequests.find(pr => pr.headRefName === checkout.branch))
}

/** The parents of a commit, from `git rev-list --parents -n1 <commit>`: every sha after the commit's own on the line. */
export function parseParents(revList: string): string[] {
  return revList.trim().split(/\s+/).slice(1)
}

/**
 * The open PR a root checkout holds when it is detached at a local merge of PR heads: each parent of the merge
 * commit that is an open PR's head is a PR under test. The one the "testing now" line names (`testingNumber`) wins
 * when it is among them, else the first parent's.
 */
export function pullRequestOfMergeCheckout(parents: string[], pullRequests: PullRequest[], testingNumber: number | null): PullRequest | undefined {
  const tested = parents.flatMap(head => pullRequestOfCheckout({ branch: null, head }, pullRequests) ?? [])

  return tested.find(pr => pr.number === testingNumber) ?? tested[0]
}

/**
 * The branches the PRs of a local merge sit on, to read its own commits against: each PR's base, followed down a stack
 * (a base that is another open PR's head branch) to a branch that is no open PR's. Each once, in the order found.
 */
export function stackBasesOf(tested: PullRequest[], pullRequests: PullRequest[]): string[] {
  const bases = new Set<string>()

  for (const pr of tested) {
    const seen = new Set<string>()
    let base = pr.baseRefName

    while (!seen.has(base)) {
      seen.add(base)

      const below = pullRequests.find(other => other.headRefName === base)

      if (below === undefined) {
        bases.add(base)
        break
      }

      base = below.baseRefName
    }
  }

  return [...bases].filter(base => base !== '')
}

/**
 * Every open PR a local merge tests, in number order: the PRs of its parents, and every other whose head is among
 * `commits`, the merge's commits that are not on its base (`git rev-list <head> --not origin/<base>`, see `stackBasesOf`).
 * Empty when that is fewer than two PRs: a merge that tests one PR (merged with its base, say) tests it alone.
 */
export function pullRequestsTestedTogether(parents: string[], commits: string[], pullRequests: PullRequest[]): PullRequest[] {
  const heads = new Set([...parents, ...commits])
  const tested = pullRequests.filter(pr => pr.headRefOid !== '' && heads.has(pr.headRefOid))

  return tested.length < 2 ? [] : tested.sort((a, b) => a.number - b.number)
}

/**
 * The local merge under the ordinary commits at the tip of a detached checkout (join code a merger wrote on top of a
 * combination): its parents, for `pullRequestOfMergeCheckout`, and every commit off the base, for
 * `pullRequestsTestedTogether`. `revList` is `git rev-list --parents <head> --not origin/<base>...`, one `<sha> <parents>`
 * line per commit off the base of the open PRs (`stackBasesOf`), so a merge in the base itself is never reached. The walk
 * follows first parents through commits with one parent; it stops at an open PR's head (ordinary commits on a PR belong
 * to no merge of PRs, whatever that PR holds below its head) and at a commit that is not listed (the base).
 */
export function mergeUnderTip(revList: string, head: string, pullRequests: PullRequest[]): { parents: string[]; commits: string[] } | undefined {
  const parentsOf = new Map(
    revList
      .split('\n')
      .map(line => line.trim().split(/\s+/))
      .flatMap(([sha, ...parents]) => (sha === undefined || sha === '' ? [] : [[sha, parents] as const])),
  )
  const prHeads = new Set(pullRequests.map(pr => pr.headRefOid))
  let sha = head

  for (let step = 0; step < parentsOf.size; step++) {
    const parents = parentsOf.get(sha)
    const [first] = parents ?? []

    if (parents === undefined || first === undefined || prHeads.has(sha)) {
      return undefined
    }

    if (parents.length > 1) {
      return { parents, commits: [...parentsOf.keys()] }
    }

    sha = first
  }

  return undefined
}

/** The open PR a worktree belongs to: by its branch, or by its head commit when detached. */
export function pullRequestFor(worktree: { branch: string | null; head: string }, pullRequests: PullRequest[]): PullRequest | undefined {
  return worktree.branch === null
    ? pullRequests.find(pr => pr.headRefOid !== '' && pr.headRefOid === worktree.head)
    : pullRequests.find(pr => pr.headRefName === worktree.branch)
}

/**
 * How long an agent the host calls `waiting` has, after the last background command it waits on ended, to wake for
 * that end. The engine wakes it within seconds; one that slept through this never wakes.
 */
export const WAKE_GRACE_MS = 2 * 60_000

/** What the mod reads of an agent's conversation (a SessionMessage): its tool calls and the answers to them. */
export type ConversationRow = {
  role?: string
  text?: string
  toolUses: readonly { tool: string; tool_use_id?: string; input?: Record<string, unknown>; text?: string; result?: unknown; isError?: true }[]
  toolResults?: readonly { tool_use_id?: string; text: string }[]
}

/**
 * The engine's answer to a command that went to the background, at its start: "Command … ID: <id> … Output is being
 * written to: <path>.", whether the agent asked for the background or the call was moved there. Anchored, as a command
 * that prints this very line (one that reads this mod, or a transcript) launched nothing.
 */
const LAUNCH = /^Command [^\n]*?\bID: [^\n]*?Output is being written to: (\S+?\.output)\b/

/**
 * The output files of the commands an agent sent to the background, from its own conversation: the engine's answer
 * to such a Bash call names the file (`LAUNCH`). Each file once, in the order first named. `null` when the agent started
 * background work the panel cannot follow to its end: a Monitor (one the engine refused started nothing).
 */
export function backgroundOutputsOf(rows: readonly ConversationRow[]): string[] | null {
  const paths = new Set<string>()

  for (const row of rows) {
    if (row.toolUses.some(use => use.tool === 'Monitor' && use.isError !== true)) {
      return null
    }

    for (const text of [...row.toolUses.map(use => use.text ?? ''), ...(row.toolResults ?? []).map(result => result.text)]) {
      paths.add(LAUNCH.exec(text)?.[1] ?? '')
    }
  }

  return [...paths].filter(path => path !== '')
}

/**
 * Whether an agent has handed back its report and got no message and called no tool since, from its own conversation:
 * its run is over, whatever it still has in the background.
 */
export function hasHandedBack(rows: readonly ConversationRow[]): boolean {
  const at = rows.findLastIndex(row => row.toolUses.some(use => use.tool === 'SubagentHandback' && use.isError !== true))

  return at !== -1 && rows.slice(at + 1).every(row => row.toolUses.length === 0 && !(row.role === 'user' && row.text))
}

/** The line the engine adds at the end of a background command's output, without its brackets: its exit code, killed or stopped. */
export function commandEndingOf(output: string): string | undefined {
  return /\[(exited with code [^\]\n]*|killed|stopped[^\]\n]*)\]\s*$/.exec(output)?.[1]
}

/** Whether a background command's output closes with that line. */
export function hasCommandEnded(output: string): boolean {
  return commandEndingOf(output) !== undefined
}

/**
 * Whether the wait of an agent the host calls `waiting` is over: `ends` holds, for each background command it sent off,
 * when that command ended (`null` while it runs, or when its output cannot be read). The wait is over once every one
 * ended and the last ended `WAKE_GRACE_MS` ago, so a wake that is due still comes first. An agent that sent nothing to
 * the background waits on something else, and one the panel cannot follow (`null`) is never called over.
 */
export function isWaitOver(ends: readonly (number | null)[] | null, now: number): boolean {
  return ends !== null && ends.length > 0 && ends.every(at => at !== null && now - at >= WAKE_GRACE_MS)
}

/**
 * The open PRs in four groups. A PR is in progress when its head branch is checked out in the worktree of an
 * agent that is running: Claude Code names an agent's worktree directory `agent-<id>`, so a running agent's
 * worktree is the one whose path ends in that name. An agent the host still lists as waiting whose wait is over
 * (`isWaitOver`) has finished and holds no PR. The rest are ready for review (not a draft), to test (a draft) or
 * waiting (a draft the orchestrator holds back, so it cannot be tested yet), as before. A ready PR under Hold stays
 * ready. Each group keeps the order of `pullRequests`.
 */
export function splitPullRequests(
  pullRequests: PullRequest[],
  worktrees: Worktree[],
  runningAgents: Pick<RunningAgent, 'id' | 'isWaitOver'>[],
  holds: Hold[] = [],
): { inProgress: PullRequest[]; ready: PullRequest[]; toTest: PullRequest[]; waiting: PullRequest[] } {
  const names = new Set(runningAgents.filter(agent => agent.isWaitOver !== true).map(agent => `agent-${agent.id}`))
  const branches = new Set(
    worktrees.flatMap(tree => (tree.branch !== null && names.has(tree.path.split('/').filter(Boolean).at(-1) ?? '') ? [tree.branch] : [])),
  )
  const held = new Set(holds.map(hold => hold.pr))
  const inProgress = pullRequests.filter(pr => branches.has(pr.headRefName))
  const others = pullRequests.filter(pr => !branches.has(pr.headRefName))
  const drafts = others.filter(pr => pr.isDraft)

  return {
    inProgress,
    ready: others.filter(pr => !pr.isDraft),
    toTest: drafts.filter(pr => !held.has(pr.number)),
    waiting: drafts.filter(pr => held.has(pr.number)),
  }
}

/** The repository's root checkout, from `git rev-parse --path-format=absolute --git-common-dir`. */
export function repoRootOf(gitCommonDir: string): string {
  return gitCommonDir.trim().replace(/\/\.git\/?$/, '')
}

/** Whether two snapshots show the same panel: everything but the times they were taken and last changed. */
function isSameContent(a: Snapshot, b: Omit<Snapshot, 'changedAt'>): boolean {
  const content = (key: string, value: unknown): unknown => (key === 'fetchedAt' || key === 'changedAt' ? undefined : value)

  return JSON.stringify(a, content) === JSON.stringify(b, content)
}

/**
 * A fresh snapshot stamped with when the panel last changed: now if its content differs from the
 * current one (or there is none), else the time the current one already carried.
 */
export function withChangedAt(current: Snapshot | null, fresh: Omit<Snapshot, 'changedAt'>): Snapshot {
  // A snapshot taken before a reload may lack `changedAt`; its fetch time stands in.
  const keptAt = current === null || !isSameContent(current, fresh) ? undefined : (current.changedAt ?? current.fetchedAt)

  return { ...fresh, changedAt: keptAt ?? fresh.fetchedAt }
}

/** How long ago the panel last changed, by the minute: the panel redraws at least that often. */
export function changedLabel(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)

  if (minutes < 1) {
    return 'changed just now'
  }

  return `changed ${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`} ago`
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** A string worth showing: present and not blank. */
const nonBlank = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

/**
 * The current task and counter of one agent, from the progress mod's `agents` state
 * (`[{ id, tasks: [{ subject, activeForm?, status }] }]`), which this reads as untrusted data so the
 * panel needs neither the mod nor its types. The current task is the `in_progress` one's
 * `activeForm` (else its subject), the counter its place in the list (`4/12`); with none running the
 * counter is the done count, and a finished list reads `done 12/12`. Null when the mod is absent,
 * has no row for the agent, or the agent has no list yet: the agent's line stays as it was.
 */
export function taskLineOf(lists: unknown, agentId: string): TaskLine | null {
  const row = Array.isArray(lists) ? lists.find(list => isObject(list) && list.id === agentId) : undefined
  const tasks = isObject(row) && Array.isArray(row.tasks) ? row.tasks.filter(isObject) : []

  if (tasks.length === 0) {
    return null
  }

  const doing = tasks.findIndex(task => task.status === 'in_progress')

  if (doing >= 0) {
    const task = tasks[doing]

    return { current: nonBlank(task?.activeForm) ?? nonBlank(task?.subject) ?? '', counter: `${doing + 1}/${tasks.length}` }
  }

  const completed = tasks.filter(task => task.status === 'completed').length

  return { current: completed === tasks.length ? 'done' : '', counter: `${completed}/${tasks.length}` }
}
