/** An open, merged or closed pull request, as `gh pr view` reads it. */
export type PullRequestTarget = {
  kind: 'pr'
  number: number
  url: string
  title: string
  /** Opened by the person running the walkthrough: approval is then a comment, since GitHub refuses self-approval. */
  isOwn: boolean
  isDraft: boolean
  state: 'OPEN' | 'MERGED' | 'CLOSED'
  baseRef: string
  headRef: string
}

/** What a walkthrough walks, resolved against git and GitHub. */
export type Target =
  | PullRequestTarget
  /** A branch against its merge-base with the default branch; `isCurrent` adds the checkout's uncommitted changes. */
  | { kind: 'branch'; name: string; isCurrent?: boolean }
  /** `from..to`; `isThreeDot` (`from...to`) starts at the merge-base of the two. */
  | { kind: 'range'; from: string; to: string; isThreeDot?: boolean }
  | { kind: 'commit'; sha: string }
  /** Staged, unstaged and untracked changes of the session's checkout. */
  | { kind: 'wip' }
  /** The files this session's main loop edited, against HEAD at session start. */
  | { kind: 'session' }

/** What `/walkthrough <args>` asks for, before git and GitHub are read. */
export type TargetSpec =
  /** No argument: the PR on the test checkout in orch mode, else the current branch. */
  | { kind: 'default' }
  | { kind: 'current' }
  | { kind: 'pr'; number: number }
  | { kind: 'branch'; name: string }
  | { kind: 'range'; from: string; to: string; isThreeDot: boolean }
  | { kind: 'commit'; sha: string }
  | { kind: 'wip' }
  | { kind: 'session' }

/** One `@@` hunk of the diff; `text` is the hunk exactly as git printed it, header line first. */
export type Hunk = {
  id: string
  path: string
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  text: string
}

export type FileStatus = 'added' | 'modified' | 'deleted' | 'renamed' | 'binary'

export type FileChange = {
  path: string
  oldPath?: string
  status: FileStatus
  /** Lockfiles, generated, vendored, minified, snapshot and binary files: listed, never shown as a diff or sent to the guide. */
  isHidden: boolean
  hunkIds: string[]
  additions: number
  deletions: number
}

export type StopKind = 'entry' | 'flow' | 'detail' | 'test' | 'config' | 'other'

/** A path:line the explanation points at; it may be unchanged code (a caller, the model a query hits). */
export type Anchor = { path: string; line: number; label: string }

/**
 * One group of lines in a stop's function that does one thing, with a plain sentence about it
 * ("First it reads the events of the timeline."). Lines are those of the file at the head.
 */
export type Step = {
  path: string
  from: number
  to: number
  text: string
  /**
   * The lines as one unified-diff hunk (added and removed lines marked), or as plain source when nothing in
   * them changed; built from the file at the head when the tour arrives. Absent when that file could not be read.
   */
  source?: string
  /** Whether `source` is a diff hunk (something in these lines changed) rather than plain source. */
  isChanged?: boolean
}

export type Stop = {
  id: string
  title: string
  kind: StopKind
  why: string
  explanation: string
  anchors: Anchor[]
  /** The hunks shown at this stop, by id: the code always comes from the diff, never from the model. */
  hunkIds: string[]
  /** Concrete bug or edge-case suspicions, shown as "Look closer". */
  risks: string[]
  /**
   * The function (or block) walked group by group, each with its sentence. Absent on a stop without steps
   * (an older tour, a plain walk, a deletion): that stop shows its explanation and hunks instead.
   */
  steps?: Step[]
  /** Hunks of this stop with changed lines no step covers: shown whole under the steps, so no change is hidden. */
  rest?: string[]
}

export type Tour = {
  key: string
  repoRoot: string
  /** Where the diff was read and files open from: the repo root, or the session's checkout for wip, session and the current branch. */
  checkoutRoot: string
  target: Target
  label: string
  base: string
  /** A commit, or `worktree` for a diff that includes uncommitted changes. */
  head: string
  /** A delta walk starts at the SHA of the PR's latest approval instead of the merge-base. */
  deltaFrom?: string
  /** Said on the overview: why a PR with an approval got a full walk. */
  note?: string
  title: string
  summary: string
  map: { path: string; role: string }[]
  stops: Stop[]
  files: FileChange[]
  hunks: Record<string, Hunk>
  createdAt: number
  /** One stop per file and no explanations: what is left when the guide failed. */
  isPlain: boolean
}

export type QA = { q: string; a: string }

export type Flag = { stopId: string; text: string }

export type WalkStatus = 'resolving' | 'writing' | 'overview' | 'walking' | 'end' | 'failed' | 'sending'

/** The walk open in this session: one at a time. */
export type Walk = {
  status: WalkStatus
  /** What the header calls the target before the tour exists (`#123`, `wip`). */
  label: string
  /** What was asked, for Retry and Full walk. */
  spec: TargetSpec
  /** A PR walked whole even though an approval would allow a delta. */
  isFull?: boolean
  /** What was typed after the target (`/walkthrough 8 - plain language`): for the guide, and kept for Retry and Full walk. */
  notes?: string
  tour?: Tour
  index: number
  qa: Record<string, QA[]>
  flags: Flag[]
  isAsking: boolean
  isFlagging?: boolean
  error?: string
  /** The PR's head when the end screen opened; differs from the tour's head after a push mid-walk. */
  headNow?: string
  /** What the last action did, shown on the end screen. */
  outcome?: string
  /** The guide agent writing the tour, while `writing`. */
  agentId?: string
  writingSince?: number
  /** Stop indexes seen, for the recap. */
  visited: number[]
  /** Hunks shown past the first 80 lines. */
  expanded: string[]
  /** The answer to "Walk through the test stops?", asked once when the walk first reaches a `test` stop; absent until then. */
  tests?: 'walk' | 'skip'
  /** The index of the first test stop while the question waits for an answer; the walk stays where it was until then. */
  testsAsk?: number
  /** A GitHub link to open, for a PR with no worktree to open in the editor. */
  link?: { href: string; label: string }
  /** The lines around a place Open showed in the pane, where no editor on this computer could open it. */
  peek?: { path: string; line: number; startLine: number; source: string }
  /** The flags went out: the end screen no longer offers to send them. */
  isFlagsSent?: boolean
  /** Set once the ending wrote the map file and the walked mark. */
  isRecorded?: boolean
  /** The repository's `postApprovalComment` setting as the end screen last read or changed it. */
  isCommenting?: boolean
  /** The tour as a markdown document opened in a connected IDE: where it was written, and which IDE showed it. */
  reader?: { path: string; ide: string }
}

/** A PR walked in this repository: the head walked, and the newest head approved here, kept across later walks. Orch reads these. */
export type WalkedMark = { repoRoot: string; pr: number; sha: string; approvedSha?: string; at: number }

/** What is kept per repository, in the store under `settings:${repoRoot}`. */
export type RepoSettings = {
  /** Approve and Merge post the "Personal code check" comment (a review on someone else's PR) on GitHub. Off when absent. */
  postApprovalComment?: boolean
}

/** The files this session's main loop edited, and HEAD of its checkout when the session started. */
export type SessionEdits = { root: string | null; startHead: string | null; files: string[] }

declare module 'claude-code' {
  interface PluginState {
    walkthrough: {
      walk: Walk | null
      /** Keyed `${repoRoot}#${pr}`. */
      walked: Record<string, WalkedMark>
      session: SessionEdits
    }
  }
}
