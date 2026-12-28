/** An open pull request as the panel shows it. */
export type PullRequest = {
  number: number
  title: string
  url: string
  isDraft: boolean
  headRefName: string
  baseRefName: string
  headRefOid: string
  reviewDecision: string
  /** How its checks stand; asked for only where the user reviews no code. */
  checks?: 'passed' | 'running' | 'failed'
}

/** A PR the orchestrator holds back, from `state.md`'s Hold heading: the merge waits for something, `reason` says what. */
export type Hold = { pr: number; reason: string }

/** The `/orch agents` setting: the most agents at once, or `edge` for a pace set by the usage windows. */
export type AgentLimit = number | 'edge'

/** A PR the user has to accept again at the same head, from `state.md`'s "Accept again" heading: `reason` says why. */
export type AcceptAgain = { pr: number; reason: string }

/**
 * A PR's Accept the user pressed, kept per repo so the button stays hidden (the panel shows `accepted at <sha7>`) until
 * a re-accept is needed. `kind` is which Accept: the code review's (`review`) or the manual test's (`tested`); `sha` is
 * the 12 characters of the head the prompt carried; `at` is when it was sent, in milliseconds.
 */
export type Accept = { pr: number; kind: 'review' | 'tested'; sha: string; at: number }

/** One option of a question file: a line `- a) text`, `isRecommended` when the text says `(recommended)` (more than one option may). */
export type QuestionOption = { letter: string; text: string; isRecommended: boolean }

/**
 * An open question, read from a file in `.ai/orchestrator/questions/`: `id` is the file name without `.md`, `label` the
 * question in one short line (for a part its heading, and `topic` is then the file's label), `hint` what the free-text field
 * says to type, `isBlocking` that it holds up an agent or a wave. `explanation` is the context, shown after the options: the
 * body before the first option, with its line breaks and indentation as written; so is an option's text.
 * `approval` makes it an approval: `action` is exactly what a yes lets the orchestrator do, `isTyped` that the user types that yes
 * in chat, so there is no button for it.
 */
export type Question = {
  id: string
  label: string
  topic?: string
  pr: number | null
  issue: number | null
  hint: string | null
  isBlocking: boolean
  explanation: string
  options: QuestionOption[]
  approval?: { action: string; isTyped: boolean }
}

/** What the user answered to a question in the Questions pane, as Send takes it: the letter of the option picked (null: none) and the free text. */
export type QuestionAnswer = { option: string | null; text: string }

/** A git worktree other than the root checkout. */
export type Worktree = { path: string; branch: string | null; head: string }

/** What the root checkout has checked out: a branch, or a detached head. */
export type RootCheckout = { branch: string | null; head: string }

/** What the user is testing in the root checkout: `main`, an open PR, or neither. */
export type TestCheckout = {
  branch: string | null
  head: string
  isOnMain: boolean
  pullRequest: PullRequest | null
  /**
   * When the checkout is a local merge that tests two or more open PRs: every one of them, in number order (the PRs of
   * the merge's parents, and any other whose head the merge holds off its base). Left out otherwise.
   */
  testedTogether?: PullRequest[]
}

/** One case of a test group's feature, as written (where it starts, the data it needs); `isChanged` when it ends in `(changed)`. */
export type TestCase = { text: string; isChanged: boolean }

/** A feature of a test group, as written (it may start `#<n>:`), with its cases; `isChanged` when its own line ends in `(changed)`. */
export type TestFeature = { text: string; isChanged: boolean; cases: TestCase[] }

/**
 * PRs the user tests together on one local combination, from a `Group: <title>` heading under `state.md`'s Testing now:
 * `pullRequests` holds each PR with the head the combination holds, in merge order.
 */
export type TestGroup = { title: string; pullRequests: { number: number; sha: string }[]; features: TestFeature[] }

/**
 * What the user's test of a case came to, from its `result` line: `todo` without one, `retest` when a fix touched it, `problem`
 * while what they saw is being fixed. `on` is the date as written, empty when there is none.
 */
export type CaseResult = { kind: 'todo' } | { kind: 'accepted'; on: string } | { kind: 'retest'; why: string } | { kind: 'problem'; on: string; text: string }

/**
 * A case of a test file, a `## c19 <title>` section. `start` is where it starts and `data` what it needs. `steps`, with what
 * to see under each, is for `stepBlocksOf`. `see` is what follows the `See:` line of an older file, else empty, for
 * `blocksOf`. Both keep their line breaks as written.
 */
export type LiveTestCase = {
  id: string
  title: string
  pr: number | null
  start: string | null
  data: string | null
  result: CaseResult
  steps: string
  see: string
}

/**
 * A test the user does by hand, from a file in `.ai/orchestrator/tests/`: `id` is the file name without `.md`, `pullRequests`
 * each PR with the head to test, `round` goes up when there is something to test again, and `waits` says why it cannot be tested yet.
 */
export type LiveTest = {
  id: string
  title: string
  pullRequests: { number: number; sha: string }[]
  round: number
  waits: string | null
  summary: string
  cases: LiveTestCase[]
}

/** A file in the tests folder that is no test, with what it lacks. */
export type BrokenTest = { id: string; missing: string[] }

/**
 * Something the orchestrator reported: `about` is what it is about (`#754`, `q204`, a test), `at` when it came in, and `urgent`
 * why the user has to know at once: damage or lost work, security, or all work stopped.
 */
export type NewsItem = { about: string; text: string; urgent: 'damage' | 'security' | 'stopped' | null; at: number }

/** The news of a repo, newest first as stored, with one item per `about`: `fresh` until the user presses Seen, then `earlier`. The panel and `/orch briefing` list `fresh` the other way round, the oldest first, the newest last (`oldestFirst`). */
export type News = { fresh: NewsItem[]; earlier: (NewsItem & { seenAt: number })[] }

/** Which sections and items of the panel are folded (true) or open, by `foldKey`: only those that differ from how they start. */
export type Folds = Record<string, boolean>

/**
 * What the user pressed or typed on one item of the panel: a case OK or with a `problem` in their words (null: OK), the accept of a
 * code review at the head they saw, a yes or no to the `action` they saw, or a remark on the `line` they saw. The free text is trimmed.
 */
export type Reaction =
  | { kind: 'case'; test: string; round: number; case: string; problem: string | null }
  | { kind: 'review'; pr: number; sha: string; isMarked: boolean }
  | { kind: 'approval'; question: string; action: string; isYes: boolean }
  | { kind: 'remark'; about: string; line: string; text: string }

/** A reaction the panel keeps: `sent` is null until the user presses Send, `sending` until the prompt went out, and then when that was (milliseconds). */
export type Collected = { reaction: Reaction; sent: number | 'sending' | null }

/** The reactions of a repo, one per item, in the order made. `changed` has the `reactionKey`s of those dropped as the item changed since. */
export type Draft = { collected: Collected[]; changed: string[] }

/** Everything the panel shows that comes from git, gh and state.md, read in one refresh. */
export type Snapshot = {
  repoRoot: string
  repoName: string
  testCheckout: TestCheckout | null
  /** The line under `state.md`'s "Testing now" heading: what the PR on the test checkout changes. */
  testingSummary: string | null
  /** The cases nested under that line, for a project that has them there; none when the line is about another PR. A snapshot taken before a reload may lack them until the next refresh. */
  testingCases?: TestCase[]
  /** The test groups under `state.md`'s "Testing now" heading, in the order written; a snapshot taken before a reload may lack it until the next refresh. */
  testGroups?: TestGroup[]
  pullRequests: PullRequest[]
  worktrees: Worktree[]
  /** The repo's `orch-project.md` says that the user reviews no code, so no PR waits for them to. */
  isCodeReviewOff?: boolean
  /** The PRs held back, from `state.md`'s "Hold" heading, in the order written; empty when it has none. */
  holds: Hold[]
  /** The user's own actions in the order to do them, from `state.md`'s "To do" heading; empty when it has none. */
  todo: string[]
  /** The old `## Questions` bullets of `state.md`: shown as plain numbered lines after the question files. */
  questions: string[]
  /** The open questions from the files in `.ai/orchestrator/questions/`, blocking first; a snapshot taken before a reload may lack it until the next refresh. */
  questionFiles?: Question[]
  /** The user's tests from the files in `.ai/orchestrator/tests/`, by file name; a snapshot taken before a reload may lack them until the next refresh. */
  tests?: LiveTest[]
  /** The files there that are no test. */
  brokenTests?: BrokenTest[]
  /** The PRs a test file names, open or finished (`tests/done/`); null in a project without one. Absent in a snapshot from before a reload. */
  namedInTests?: number[] | null
  /** The `id` of the test whose PRs are on the test checkout (`liveTestOf`); null when there is none. */
  liveTest?: string | null
  savedForLater: string[]
  /** What still has to be done for the whole project but cannot start yet, from the "Up next" heading of `next.md` (or of a `state.md` that still has it, or the older "Next"), in the order written; a snapshot taken before a reload may lack it until the next refresh. */
  upNext?: string[]
  /** The steps only the user can take, with no deadline, from `state.md`'s "Only you" heading; a snapshot taken before a reload may lack it until the next refresh. */
  onlyYou?: string[]
  /** The PRs to accept again, from `state.md`'s "Accept again" heading; a snapshot taken before a reload may lack it until the next refresh. */
  acceptAgain?: AcceptAgain[]
  /** The `/orch agents` setting, from the `Agents:` line above the first heading of `state.md`; null without one. A snapshot taken before a reload may lack it until the next refresh. */
  agentLimit?: AgentLimit | null
  /** Whether the session has the walkthrough mod's command: the PR rows then get a walk button and walked marks. */
  hasWalkthrough?: boolean
  fetchedAt: number
  /** When the content above last differed from the refresh before; `fetchedAt` is always just now, this is not. */
  changedAt: number
  errors: string[]
}

/** A subagent still at work, from `$.agent.list()`. */
export type RunningAgent = {
  id: string
  type: string
  description: string
  status: string
  /**
   * Set on a `waiting` agent whose wait is over: every command it sent to the background ended a while ago and it did
   * not wake for them, so it has finished though the host still lists it. It holds no PR in progress.
   */
  isWaitOver?: boolean
  /** Set on a `waiting` agent that handed back its report: it works no more, so the test buttons it made show. */
  hasHandedBack?: boolean
}

/** What the Running section adds under an agent from its task list: the current task and where it stands in the list. */
export type TaskLine = { current: string; counter: string }

/** A block of instructions that went into several briefs: a candidate for an agent of its own. */
export type Candidate = { hash: string; excerpt: string; count: number; agentTypes: string[] }

/** One remembered brief block, per repo, kept across sessions in `$.store`. */
export type SeenBlock = {
  excerpt: string
  count: number
  agentTypes: string[]
  lastAt: number
  isNudged: boolean
}

/**
 * The plan the Plan panel shows. `versions` are the numbers of the versions kept of it, going up. The panel shows version `to`,
 * which is `text`, with what differs from version `from`, the one before it, which is `before`; the two are the same for the
 * newest one, the plan alone. `opened` is the newest version that was on screen: a newer one is new to the user. `error` is set
 * when the file cannot be read. `isAccepted` is read from the accepted file beside the plan.
 */
export type PlanView = {
  path: string
  error: string | null
  isAccepted: boolean
  versions: number[]
  from: number
  to: number
  opened: number
  before: string
  text: string
}

/**
 * A comment on a part of a plan, not sent yet: `quote` is the text it is on, and `version`, `section` (the heading above it,
 * empty before the first one) and `line` where that was when it was made. `text` is what the user wrote.
 */
export type PlanComment = { id: number; quote: string; version: number; section: string; line: number; text: string }

/**
 * The text selected in the Plan panel, offered to comment on; `count` is how often it is in what the panel shows, `isOld` that
 * only the older of the two versions shown has it.
 */
export type PlanOffer = { quote: string; section: string; line: number; count: number; isOld: boolean }

/**
 * What the user wrote on a plan and did not send: the comments, and the one being written in the field, on selected text (`id`
 * null) or an earlier one being changed. The text in the fields is kept apart (see register.tsx).
 */
export type PlanNotes = { comments: PlanComment[]; writing: (Omit<PlanComment, 'id' | 'text'> & { id: number | null }) | null }

/**
 * The one PR button the panel waits on a second answer from: Stop asks to be pressed again (`stop`), and the Accept of a
 * manual test on a held PR shows the hold and asks "Accept anyway?" first (`hold`). Those lapse on their own, so they are never
 * left armed. Problem found, for a test whose cases are in `state.md`, opens a text field for what the user saw (`problem`): it
 * waits for the text, and closes on Cancel, Esc or the focus leaving it.
 */
export type PendingButton = { kind: 'stop' | 'hold' | 'problem'; pr: number }

/**
 * Where a subagent runs, as the root-checkout guard learned when it started: `cwd` is the directory it was given
 * (null: unknown), `isWorktree` that it runs in a worktree of its own (`isolation: "worktree"`, or `EnterWorktree`)
 * whose path the hook cannot see. Kept by agent id, so a plugin reload does not forget it.
 */
export type AgentHome = { cwd: string | null; isWorktree: boolean }

/**
 * Where the effect of a switch lives: `app` in the app's memory (a restart ends it), `data` in the test data (putting the
 * clean set back ends it), `outside` in something else, such as a test service (only its own "off" script ends it).
 */
export type ButtonEffect = 'app' | 'data' | 'outside'

/**
 * A button the opener made for the manual test, as it saved it. `about` is one sentence on what it does, and `case` the
 * start of the text of the case it is for (empty: none). `on` is the script a press runs; a switch also has `off`, and
 * `effect` says where what it does lives. `does` marks a button that restarts the app (`restart`), or that replaces the
 * test data by the clean set or by nothing (`refill`), as the panel then has switches to change.
 */
export type TestButton = {
  id: string
  label: string
  about: string
  case: string
  on: string
  off: string | null
  effect: ButtonEffect | null
  does: 'restart' | 'refill' | null
}

/**
 * A button as the opener handed it over: `folder` is the test folder, `commit` the HEAD of the test checkout it was made
 * for. The panel shows it only once `triedAt` is set, when the opener ran its script and that succeeded: for a switch the
 * "on" (`isOnTried`) and then the "off".
 */
export type SavedButton = TestButton & { folder: string; commit: string; isOnTried: boolean; triedAt: number | null }

/** What is kept of a button Claude Code refused, to tell a new version of it by. */
export type ClosedButton = Pick<TestButton, 'id' | 'label' | 'case' | 'does'>

/** One finished run of a button's script: when it ended, whether it succeeded, and what it printed. */
export type ButtonRun = { at: number; isOk: boolean; output: string }

/**
 * What the panel shows of a button: `onSince` is when a switch went on (null: off, or no switch), `okCount` the presses that
 * succeeded. `during` is the part of `NotedRun` its effect lives in, as it was when the switch went on: once that is another
 * one, the switch is off. It is not there for an effect outside both, or when nothing could be read.
 */
export type ButtonState = { isRunning: boolean; onSince: number | null; lastRun: ButtonRun | null; okCount: number; during?: string }

/**
 * What `orch-test-run` noted in a test folder: `app` is another text in every run of the app, `data` each time the test data
 * was replaced. `isHidden`: the opener keeps the app out of the user's sight, to prepare the test.
 */
export type NotedRun = { app: string; data: string; isHidden?: true }

/**
 * The buttons of one test, in the order saved: `opener` is the id of the agent that makes them, `closed` those refused in
 * its run, and `states` how the presses left each, by button id (a button that is not in it was never pressed).
 */
export type ButtonSet = { opener: string; buttons: SavedButton[]; closed: ClosedButton[]; states: Record<string, ButtonState> }

/** The button the "see" pane shows, and what `orch-test-run show` answered for its test folder: null while that runs. */
export type SeenButton = { root: string; id: string; howTo: string | null }

/**
 * The last `/orch stop` or `/orch stop now` (`isNow`) of this session, run `at` (milliseconds), until work is picked up again.
 * `lastChange` is when an agent or background task last started or ended since, and which: a handover written before that is
 * outdated. `isSafe` is that the status line says it is safe to quit, except while the script of a test button runs.
 */
export type Stop = { isNow: boolean; at: number; handover: Handover | null; lastChange: { at: number; what: string } | null; isSafe: boolean }

/** `state.md` as the model handed it over with `safe_to_quit`, and when it was written (milliseconds). */
export type Handover = { text: string; writtenAt: number }

declare module 'claude-code' {
  interface PluginState {
    orch: {
      isOn: boolean
      snapshot: Snapshot | null
      agents: RunningAgent[]
      candidates: Candidate[]
      plan: PlanView | null
      /** What the user wrote on each plan and did not send, by the plan's path. */
      planNotes: Record<string, PlanNotes>
      planOffer: PlanOffer | null
      /** Whether the Plan panel asks if the plan is to be accepted with comments or feedback not sent. */
      planAsksAccept: boolean
      pending: PendingButton | null
      /** Null when no stop ran, and once work was picked up again. */
      stop: Stop | null
      /** The ids of the background tasks that ran when the main session's last turn ended, or that it started since; not the agents' own. */
      backgroundTasks: string[]
      agentHomes: Record<string, AgentHome>
      /** The output files of the commands whose missed end the mod already told an agent and the orchestrator about. */
      wokenFor: string[]
      /** The Accepts the user pressed, by repo root; the store key `accepts:<root>` keeps them across sessions. */
      accepts: Record<string, Accept[]>
      /** When the panel first saw each PR's line under "Accept again", by repo root and PR number; a PR leaves it with its line. */
      againSeenAt: Record<string, Record<number, number>>
      /** The heads found to carry an accepted head's patch, by repo root: `<pr>:<accepted sha>` to the PR's head whose own diff against its base is the accepted one. */
      carried: Record<string, Record<string, string>>
      /** The options picked in the Questions pane and not sent yet, by repo root, then question id to option letter; the free text is kept apart (see register.tsx). */
      questionPicks: Record<string, Record<string, string>>
      /**
       * The questions whose answer went out, by repo root, with when that was, or `sending` until its prompt went in: the panel shows
       * them so until the orchestrator moves their files to `answered/`. A session from before the times were kept has a list of ids.
       */
      questionsSent: Record<string, Record<string, number | 'sending'> | string[]>
      /** The id of the question the Questions pane shows; null before one was opened. */
      questionAt: string | null
      /** The buttons of the test the last opener prepared, by repo root; the store key `buttons:<root>` keeps them across sessions. */
      buttons: Record<string, ButtonSet>
      /** What a press that ran nothing says, in the place of that button's status; null when there is nothing to say. */
      buttonNote: { id: string; text: string } | null
      buttonSeen: SeenButton | null
      /** What the orchestrator reported with the news tool, by repo root; the store key `news:<root>` keeps it across sessions. A repo is not in it until it was read, and so it is with the next three. */
      news: Record<string, News>
      /** The folds of the panel, by repo root; the store key `folds:<root>` keeps them. */
      folds: Record<string, Folds>
      /** What the user collected for Send, by repo root; the store key `draft:<root>` keeps it. */
      draft: Record<string, Draft>
      /** What the text field of the panel is about, by repo root: a case with a problem or a line to remark on, its words still empty. The words typed so far are kept apart (see register.tsx). */
      writing: Record<string, Reaction | null>
      /** The PRs whose test a Send that is still on its way accepts, by repo root, each as `<number>@<head>`. */
      acceptsSending: Record<string, string[]>
      /** The names of what the user was notified of (`markNotified`), by repo root, from when the mode was turned on; the store key `notified:<root>` keeps them. */
      notified: Record<string, string[]>
      /** Whether the last notification had no way out: this terminal has no channel for one, and `notify-send` is not there or failed. */
      cannotNotify: boolean
      /** The load of the module that claimed the session last (its `session.start`); an older load that sees another id stops its timers. */
      loadId: string
    }
  }
}
