import { atom, read, update } from 'claude-code'
import type { AgentInfo, EngineInterface, ProcessRunResult, Register, Timer } from 'claude-code'

import type { Accept, AgentHome, ButtonRun, ButtonSet, Candidate, ClosedButton, Draft, LiveTest, NotedRun, PendingButton, PlanComment, PlanNotes, PlanView, PullRequest, Question, RunningAgent, SavedButton, SeenBlock, Snapshot, Stop, TestButton, TestCheckout, TestGroup } from '../types'
import {
  acceptedRecord,
  acceptedText,
  acceptsOf,
  againSeenAtOf,
  carriedKey,
  patchIdOf,
  pruneAccepts,
  pruneCarried,
  shasToCompare,
  withAccept,
  withCarried,
} from './accepted'
import type { AcceptKind } from './accepted'
import {
  changeDraft,
  changeNews,
  draftIn,
  liveTestIn,
  loadKept,
  markPresent,
  newsIn,
  notifyUser,
  openPullRequestsOf,
  readBriefingFiles,
  settleKept,
  sourcesOf,
} from './briefing-actions'
import { briefingText, forYou, questionsText, testCasesText } from './briefing-text'
import { buttonLabel, isCaseNamed, lastLineOf, NEW_BUTTON_STATE, placeButtons, scriptRefusalsOf, statesAfterRun, statesStillOn, statusText, switchesToTurnOff, timeOf } from './buttons'
import { buttonsToShow, CHECKOUT_MOVED, keptOutputOf, labelWidthOf, paddedLabel, pressCommandOf, RUN_LIMIT_MS, TOO_LONG, withInterrupted } from './buttons-panel'
import {
  afterTry,
  BUTTON_TOOL,
  buttonsDirOf,
  buttonSetOf,
  countsWith,
  handedOver,
  isClosedBy,
  isFolderOf,
  listOf,
  MAX_PER_CASE,
  notedRunOf,
  recordPathOf,
  scriptFileOf,
  scriptPathOf,
  scriptPathsOf,
  testVariablesOf,
  tryCommandOf,
  usesOf,
} from './buttons-tool'
import { candidatesOf, isOwnDispatch, nudgeText, recordBrief, withoutInstructionBlocks } from './candidates'
import {
  AGENTS_PROMPT,
  agentsContextOf,
  compactionReminderOf,
  CONTINUE_PROMPT,
  continueContextOf,
  ON_PROMPT,
  rulesContextOf,
  STOP_NOW_PROMPT,
  STOP_PROMPT,
  stopContextOf,
} from './context'
import { acceptOf, briefingPrompt, consentOf, endSending, reactionKey, settled, startSending, unsentOf } from './draft'
import type { TestAccept } from './draft'
import { APPROVE_BLOCK, approvesTestRun, checkoutActionsOf, placementsOf, ramWarningOf, rootBlockOf } from './guards'
import { importsOf, instructionPathsOf, MAX_IMPORT_DEPTH, MAX_INSTRUCTION_FILES, normalizeText } from './instructions'
import { addNews, NEWS_TOOL, newsNotedText, recentNews, reportedNews } from './news'
import {
  acceptedMarker,
  acceptedPathOf,
  acceptPrompt,
  feedbackPrompt,
  isAcceptedText,
  isPlanPath,
  isPlanText,
  markdownByAge,
  PLAN_SELECTION_MS,
  PLAN_TOOL,
  planDirOf,
  reopenedMarker,
  versionPathOf,
  versionsOf,
} from './plan'
import { changeCountOf, rowsOf } from './plan-changes'
import type { DiffRow } from './plan-changes'
import { offerOf, piecesOf, shortOf, spotOf } from './plan-comments'
import {
  answeredQuestions,
  answersPrompt,
  blocksOf,
  nextQuestionId,
  optionParts,
  previousQuestionId,
  sentStill,
  shownQuestion,
  unsentQuestions,
  withoutIds,
  withPick,
  type TextBlock,
} from './questions'
import {
  acceptGroupPrompt,
  groupProblemPrompt,
  openPrompt,
  problemFoundPrompt,
  reviewAcceptedMarkedPrompt,
  reviewAcceptedPrompt,
  shaOf,
  statusPrompt,
  stopPrompt,
  testedPrompt,
  testedTogetherPrompt,
  testGroupPrompt,
  testThisPrompt,
} from './prompts'
import {
  agentCountOf,
  backgroundOutputsOf,
  changedLabel,
  groupOnCheckout,
  hasCommandEnded,
  isOnMain,
  isWaitOver,
  MAIN_REFS,
  MAIN_REFS_FORMAT,
  mergeUnderTip,
  openPullRequestsOfGroup,
  parseAcceptAgain,
  parseAgentLimit,
  parseHolds,
  parseOnlyYou,
  parseParents,
  parsePullRequests,
  parseQuestions,
  parseSavedForLater,
  parseTestGroups,
  parseToDo,
  parseUpNext,
  parseWorktrees,
  PR_FIELDS,
  pullRequestFor,
  pullRequestOfCheckout,
  pullRequestOfMergeCheckout,
  pullRequestsTestedTogether,
  repoRootOf,
  rootCheckoutOf,
  splitPullRequests,
  stackBasesOf,
  taskLineOf,
  testingNowText,
  testingPullRequest,
  testingSummary,
  withChangedAt,
} from './status'
import { isOutdated, notifiedTaskOf, notSafeText, pressRunsText, SAFE_TO_QUIT, SAFE_TO_QUIT_NOTED, SAFE_TO_QUIT_TOOL, stopBlockersOf } from './stop'
import type { RunningTask } from './stop'
import { isTypedToOrchAgent, sendOrHold, TYPED_TO_AGENT_WARNING } from './typed'
import type { HeldMessages } from './typed'
import { hasCommand, walkedHeadsOf, walkedLabelOf } from './walked'

const isOn = atom({ plugin: 'orch', key: 'isOn' } as const, false)
const snapshot = atom({ plugin: 'orch', key: 'snapshot' } as const, null)
const agents = atom({ plugin: 'orch', key: 'agents' } as const, [])
const candidates = atom({ plugin: 'orch', key: 'candidates' } as const, [])
const plan = atom({ plugin: 'orch', key: 'plan' } as const, null)
const planNotes = atom({ plugin: 'orch', key: 'planNotes' } as const, {})
const planOffer = atom({ plugin: 'orch', key: 'planOffer' } as const, null)
const planAsksAccept = atom({ plugin: 'orch', key: 'planAsksAccept' } as const, false)
const pending = atom({ plugin: 'orch', key: 'pending' } as const, null)
const stop = atom({ plugin: 'orch', key: 'stop' } as const, null)
const backgroundTasks = atom({ plugin: 'orch', key: 'backgroundTasks' } as const, [])
const agentHomes = atom({ plugin: 'orch', key: 'agentHomes' } as const, {})
const upNextFolded = atom({ plugin: 'orch', key: 'upNextFolded' } as const, {})
const accepts = atom({ plugin: 'orch', key: 'accepts' } as const, {})
const againSeenAt = atom({ plugin: 'orch', key: 'againSeenAt' } as const, {})
const carried = atom({ plugin: 'orch', key: 'carried' } as const, {})
const questionPicks = atom({ plugin: 'orch', key: 'questionPicks' } as const, {})
const questionsSent = atom({ plugin: 'orch', key: 'questionsSent' } as const, {})
const acceptsSending = atom({ plugin: 'orch', key: 'acceptsSending' } as const, {})
const questionAt = atom({ plugin: 'orch', key: 'questionAt' } as const, null)
const buttons = atom({ plugin: 'orch', key: 'buttons' } as const, {})
const buttonNote = atom({ plugin: 'orch', key: 'buttonNote' } as const, null)
const buttonSeen = atom({ plugin: 'orch', key: 'buttonSeen' } as const, null)
const loadId = atom({ plugin: 'orch', key: 'loadId' } as const, '')

/**
 * This load of the module. Each load's `session.start` claims the session with it (`loadId`). After /reload-plugins the
 * engine keeps the old load running, timers and all, until its hooks still in flight return (an agent's long Bash call
 * goes through one); a load that finds another load's id stops its timers and writes nothing, so it cannot draw an
 * older snapshot into the panel between the new load's refreshes.
 */
const LOAD_ID = crypto.randomUUID()

const PANE = 'orch'
const PANE_TITLE = 'Orchestrator'
const PLAN_PANE = 'orch-plan'
const PLAN_TITLE = 'Plan'
const QUESTIONS_PANE = 'orch-questions'
const QUESTIONS_TITLE = 'Questions'
const SEE_PANE = 'orch-button'
const SEE_TITLE = 'Test button'
const REFRESH_EVERY_MS = 60_000
const AGENTS_EVERY_MS = 5_000
/** The least time between two refreshes that a finished turn asks for. */
const TURN_REFRESH_GAP_MS = 10_000
const GH_TIMEOUT_MS = 20_000
const PATCH_TIMEOUT_MS = 20_000
const SHOW_TIMEOUT_MS = 10_000
/** How often a press looks whether its script is over time. */
const RUN_CHECK_EVERY_MS = 1_000
const LIVE = new Set(['pending', 'running', 'waiting'])
/** How long Stop reads "Confirm stop", and how long the "Add mark?" question stays, before the plain button is back. */
const STOP_CONFIRM_MS = 3_000
const MARK_ASK_MS = 10_000
/** How long the "Accept anyway?" question on a held PR stays. */
const HOLD_ASK_MS = 10_000
/** How often the panel looks again at the wait of an agent the host lists as `waiting`. */
const WAIT_CHECK_EVERY_MS = 30_000
/** The largest background output `$.fs.read` takes; a longer one is taken to be still running. */
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024
/** How much of a running script's output is held; of that the last lines are kept (`keptOutputOf`). */
const MAX_OUTPUT_CHARACTERS = 64 * 1024

/** Timers of this load; a reload drops them and `session.start` starts them again. */
let timers: Timer[] = []
let planSelectionTimer: Timer | null = null
/** The selected text the Plan pane last looked at: it is offered to comment on once, until the user selects another. */
let planSelection = ''
/** The text typed in the Plan pane's two fields and not sent or saved yet, by the plan's path; kept here as `questionTexts` is. */
let planTexts: Record<string, { feedback?: string; comment?: string }> = {}
/** The row of the plan `showPlanFrom` last scrolled the Plan pane to; a reload forgets it and the pane stays where it is. */
let planPlace = 0
/** The row at the top of the Plan pane as last drawn, and the rows the user left each version (`from-to`) at. */
let planRow = 0
let planRows: Record<string, number> = {}
/** The rows of the two versions shown last: the pane draws again on every scroll, and comparing a long plan takes a moment. */
let planDiff: { before: string; text: string; rows: DiffRow[] } = { before: '', text: '', rows: [] }
/** The change Next and Previous went to last. */
let planChange: number | null = null
/** Whether a turn of the main session runs, and the version of a plan made in it: what it changes later goes in the same one. */
let isInTurn = false
let turnVersion: { path: string; version: number } | null = null
/** The label of the test button whose press is under way in this load: one at a time. */
let pressUnderWay: string | null = null
/** Whether the model called `safe_to_quit` in the turn that runs: only then does what still runs send it back. */
let isSafeAsked = false
/** The agents that were started, also those the host no longer lists. */
const startedAgents = new Set<string>()
/** The background tasks the agents started: they end with their agent, without a word of their own. */
const agentTasks = new Set<string>()
/** Runs out the button the panel waits on a second answer from (`pending`). */
let pendingTimer: Timer | null = null
/** Whether the panel was seen holding the keyboard since `pending` was set: then it losing it (Esc, a click elsewhere) closes the question. */
let pendingSawFocus = false
let isRefreshing = false
/** Whether a press of Send in the panel is being put together, and how many of its prompts are on their way in this load. */
let isSendStarting = false
let sendsUnderWay = 0
let isRefreshingAgents = false
let lastRefreshAt = 0
/**
 * The free text typed in the Questions pane and not sent yet, by repo root and question id; a reload forgets it. It is kept
 * here, not in `$.state`: a write there redraws the pane, and a redraw that hands a field a stale `value` can overwrite
 * what is being typed. The field is drawn with this text, which always is what it holds.
 */
let questionTexts: Record<string, Record<string, string>> = {}
/** Messages typed into an orch agent's transcript view and held once, by agent; a reload forgets them. */
let heldMessages: HeldMessages = new Map()
/** What the last look at each waiting agent's wait came to, by agent id; a reload looks afresh. */
const waitChecks = new Map<string, { at: number; isOver: boolean }>()
/** The accepted heads found to have another patch than the PR's head, as `<pr>:<sha>:<head>`: not compared again. A reload compares afresh. */
const patchChecked = new Set<string>()
/** Each background output file as last read: its size and modification time, and when its command ended (`null` while it runs). */
const commandEnds = new Map<string, { size: number; mtimeMs: number; endedAt: number | null }>()

async function isModeOn($: EngineInterface): Promise<boolean> {
  return await read($, isOn)
}

/**
 * Whether a newer load claimed the session; it then stops this load's timers. Nothing claimed yet (a fresh session
 * before `session.start` ran) is not newer. A read that fails leaves the load running, as it was.
 */
async function isReplaced($: EngineInterface): Promise<boolean> {
  const claimed = await read($, loadId).catch(() => '')

  if (claimed === '' || claimed === LOAD_ID) {
    return false
  }

  stopTimers()
  stopPlanTimer()

  return true
}

async function repoRoot($: EngineInterface): Promise<string | null> {
  const cwd = await $.session.cwd()
  const result = await $.process.run(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd })

  return result.exitCode === 0 ? repoRootOf(result.stdout) : null
}

const stateMdOf = (root: string | null): string => `${root ?? ''}/.ai/orchestrator/state.md`

async function readText($: EngineInterface, path: string): Promise<string> {
  try {
    return await $.fs.read(path)
  } catch {
    return ''
  }
}

/**
 * The task lists the progress mod keeps per agent id, for the Running section. That mod is optional:
 * nothing here imports it or declares its state, so when it is not installed, has written nothing or
 * the read fails, this is `undefined` and the section draws as it did before. Read while the panel
 * draws, it also redraws the panel whenever the mod updates a list.
 */
async function progressLists($: EngineInterface): Promise<unknown> {
  try {
    return (await $.state.get({ plugin: 'progress', key: 'agents' } as never)).value
  } catch {
    return undefined
  }
}

/**
 * The walkthrough mod's `walked` marks, for the PR rows. That mod is optional too: nothing here imports
 * it or declares its state, so when it is not installed, has written nothing or the read fails, this is
 * `undefined` and no row gets a mark. Read while the panel draws, it also redraws the panel whenever the
 * mod records a walk.
 */
async function walkedMarks($: EngineInterface): Promise<unknown> {
  try {
    return (await $.state.get({ plugin: 'walkthrough', key: 'walked' } as never)).value
  } catch {
    return undefined
  }
}

/** Whether the session has the walkthrough mod's command. A listing that fails means it has not. */
async function walkthroughInstalled($: EngineInterface): Promise<boolean> {
  try {
    return hasCommand(await $.command.list(), 'walkthrough')
  } catch {
    return false
  }
}

/** Starts the walkthrough of a PR, as if `/walkthrough <n>` was typed. */
async function startWalk($: EngineInterface, number: number): Promise<void> {
  try {
    await $.command.run({ command: 'walkthrough', args: String(number) })
  } catch {
    $.ui.toast(`orch: could not start the walkthrough of #${number}`)
  }
}

/**
 * What the root checkout is testing: `main`, or the open PR whose head commit is the checkout's head.
 * A detached head that is no PR's head may be a local merge of several: the PRs of its parents are tested, and the
 * one `testingNumber` (the PR the Testing now line names) names wins. A merge that tests two or more PRs also lists
 * every one (`testedTogether`), read from its own commits off the base. A head that is an ordinary commit counts as
 * the first local merge under it, when that is among the commits off the base (`mergeUnderTip`): a combination ends
 * in ordinary commits when its merger wrote join code. The user's own PRs are matched first; one gh call over every
 * open PR covers a PR of someone else.
 *
 * When that finds no open PR for a detached head, a test group of `state.md` may still be on it: a PR pushed to since the
 * combination was built is no parent of it any more. The first group whose listed heads are all in the history of the head
 * and that has an open PR is the one, and its first open PR stands for it (`testedTogether` lists its open PRs).
 */
async function testCheckoutOf(
  $: EngineInterface,
  root: string,
  worktrees: ReturnType<typeof parseWorktrees>,
  ownPullRequests: ReturnType<typeof parsePullRequests>,
  testingNumber: number | null,
  groups: TestGroup[],
): Promise<TestCheckout | null> {
  const checkout = rootCheckoutOf(worktrees)

  if (checkout === null) {
    return null
  }

  const refs = await $.process
    .run(['git', 'for-each-ref', `--format=${MAIN_REFS_FORMAT}`, ...MAIN_REFS], { cwd: root })
    .catch(() => null)

  if (isOnMain(checkout, refs !== null && refs.exitCode === 0 ? refs.stdout : '')) {
    return { ...checkout, isOnMain: true, pullRequest: null }
  }

  let parents: string[] | null = null
  let testedTogether: PullRequest[] = []
  // The commits off the base, read once for the bases they were read against: the second search finds the same ones.
  let offBase: { key: string; revList: string } | null = null
  const find = async (pullRequests: ReturnType<typeof parsePullRequests>) => {
    const own = pullRequestOfCheckout(checkout, pullRequests)

    if (own !== undefined || checkout.branch !== null) {
      return own
    }

    // One local git call, only for a detached head that is no PR's head.
    parents ??= await $.process
      .run(['git', 'rev-list', '--parents', '-n1', checkout.head], { cwd: root })
      .then(run => (run.exitCode === 0 ? parseParents(run.stdout) : []))
      .catch(() => [])

    const merged = pullRequestOfMergeCheckout(parents, pullRequests, testingNumber)

    if (merged !== undefined && parents.length > 1) {
      testedTogether = await testedTogetherOf($, root, checkout.head, parents, pullRequests)
    }

    if (merged !== undefined || parents.length !== 1) {
      return merged
    }

    // An ordinary commit: the merge under it, among the commits off the base of every open PR, in one more local git call.
    const bases = stackBasesOf(pullRequests, pullRequests)

    if (bases.length === 0) {
      return undefined
    }

    if (offBase?.key !== bases.join('\n')) {
      offBase = { key: bases.join('\n'), revList: await revListOffBase($, root, checkout.head, bases) }
    }

    const under = mergeUnderTip(offBase.revList, checkout.head, pullRequests)
    const tipMerged = under === undefined ? undefined : pullRequestOfMergeCheckout(under.parents, pullRequests, testingNumber)

    if (under !== undefined && tipMerged !== undefined) {
      testedTogether = pullRequestsTestedTogether(under.parents, under.commits, pullRequests)
    }

    return tipMerged
  }
  let pullRequest = await find(ownPullRequests)
  let openPullRequests = ownPullRequests

  if (pullRequest === undefined) {
    const all = await $.process
      .run(['gh', 'pr', 'list', '--state', 'open', '--limit', '100', '--json', PR_FIELDS], { cwd: root, timeoutMs: GH_TIMEOUT_MS })
      .catch(() => null)

    if (all !== null && all.exitCode === 0) {
      const everyone = parsePullRequests(all.stdout)

      openPullRequests = [...ownPullRequests, ...everyone]
      pullRequest = await find(everyone)
    }
  }

  if (pullRequest === undefined && checkout.branch === null) {
    for (const group of groups) {
      const open = openPullRequestsOfGroup(group, openPullRequests)

      if (open.length > 0 && (await isGroupInHistory($, root, checkout.head, group))) {
        pullRequest = open[0]
        testedTogether = open.length < 2 ? [] : [...open].sort((a, b) => a.number - b.number)
        break
      }
    }
  }

  return { ...checkout, isOnMain: false, pullRequest: pullRequest ?? null, ...(testedTogether.length === 0 ? {} : { testedTogether }) }
}

/**
 * Whether every head the group lists is in the history of `head`, in one local git call: `git rev-list` prints a commit
 * only when a listed head is not behind `head`. A head git does not know, or cannot tell from another, fails the call: no match.
 */
async function isGroupInHistory($: EngineInterface, root: string, head: string, group: TestGroup): Promise<boolean> {
  const run = await $.process
    .run(['git', 'rev-list', '--max-count=1', ...group.pullRequests.map(item => item.sha), '--not', head, '--'], { cwd: root })
    .catch(() => null)

  return run !== null && run.exitCode === 0 && run.stdout.trim() === ''
}

/** The commits at `head` that are not on the `bases`, each with its parents (`mergeUnderTip` reads them); empty when git fails. */
async function revListOffBase($: EngineInterface, root: string, head: string, bases: string[]): Promise<string> {
  return $.process
    .run(['git', 'rev-list', '--parents', head, '--not', ...bases.map(base => `origin/${base}`)], { cwd: root })
    .then(run => (run.exitCode === 0 ? run.stdout : ''))
    .catch(() => '')
}

/**
 * The open PRs a local merge at `head` tests together (`pullRequestsTestedTogether`): its parents' PRs, and every PR whose
 * head is among the merge's own commits off the base of their stack, read with one local git call. When that call fails
 * the parents' PRs stand alone.
 */
async function testedTogetherOf(
  $: EngineInterface,
  root: string,
  head: string,
  parents: string[],
  pullRequests: PullRequest[],
): Promise<PullRequest[]> {
  const bases = stackBasesOf(
    parents.flatMap(parent => pullRequestOfCheckout({ branch: null, head: parent }, pullRequests) ?? []),
    pullRequests,
  )
  const run =
    bases.length === 0
      ? null
      : await $.process.run(['git', 'rev-list', head, '--not', ...bases.map(base => `origin/${base}`)], { cwd: root }).catch(() => null)
  const commits = run !== null && run.exitCode === 0 ? run.stdout.trim().split(/\s+/) : []

  return pullRequestsTestedTogether(parents, commits, pullRequests)
}

/** Reads git, gh and state.md into one snapshot the panel draws from. */
async function refresh($: EngineInterface): Promise<void> {
  if (isRefreshing || (await isReplaced($))) {
    return
  }

  isRefreshing = true

  try {
    const root = await repoRoot($)
    const fetchedAt = await $.clock.now()
    const isWalkthrough = await walkthroughInstalled($)

    if (root === null) {
      await update($, snapshot, current =>
        withChangedAt(current, {
          repoRoot: '',
          repoName: '',
          testCheckout: null,
          testingSummary: null,
          testGroups: [],
          pullRequests: [],
          worktrees: [],
          holds: [],
          todo: [],
          questions: [],
          questionFiles: [],
          tests: [],
          brokenTests: [],
          liveTest: null,
          savedForLater: [],
          upNext: [],
          onlyYou: [],
          acceptAgain: [],
          agentLimit: null,
          hasWalkthrough: isWalkthrough,
          fetchedAt,
          errors: ['Not in a git repository.'],
        }),
      )

      return
    }

    const errors: string[] = []
    const [worktreeRun, prRun, stateMd, files] = await Promise.all([
      $.process.run(['git', 'worktree', 'list', '--porcelain'], { cwd: root }),
      $.process
        .run(['gh', 'pr', 'list', '--author', '@me', '--state', 'open', '--limit', '50', '--json', PR_FIELDS], {
          cwd: root,
          timeoutMs: GH_TIMEOUT_MS,
        })
        .catch(() => null),
      readText($, stateMdOf(root)),
      readBriefingFiles($, root),
    ])

    if (prRun === null || prRun.exitCode !== 0) {
      errors.push(`gh pr list failed${prRun === null ? '' : `: ${prRun.stderr.trim().split('\n')[0]}`}`)
    }

    const worktrees = parseWorktrees(worktreeRun.stdout)
    const pullRequests = prRun !== null && prRun.exitCode === 0 ? parsePullRequests(prRun.stdout) : []
    const testGroups = parseTestGroups(stateMd)
    const testCheckout = await testCheckoutOf($, root, worktrees, pullRequests, testingPullRequest(stateMd), testGroups)
    const acceptAgain = parseAcceptAgain(stateMd)
    const liveTest = await liveTestIn($, root, testCheckout, files.tests)

    // A newer load may have claimed the session while git and gh ran: what this one read is not drawn then.
    if (await isReplaced($)) {
      return
    }

    // A question the orchestrator moved to `answered/` is no longer sent: its file is gone.
    await update($, questionsSent, current => {
      const kept = sentStill(current[root] ?? [], files.questions)

      return kept.length === (current[root] ?? []).length ? current : { ...current, [root]: kept }
    })

    // A PR gets a first-seen time the first refresh its line under "Accept again" is there, and loses it with the line.
    await update($, againSeenAt, current => ({ ...current, [root]: againSeenAtOf(current[root] ?? {}, acceptAgain, fetchedAt) }))

    // The marks of PRs that are no longer open go, but only when the list is known: a failed gh call lists nothing.
    if (prRun !== null && prRun.exitCode === 0) {
      const checkoutNumber = testCheckout?.pullRequest?.number
      await pruneAcceptRecords($, root, [...pullRequests.map(pr => pr.number), ...(checkoutNumber === undefined ? [] : [checkoutNumber])])
    }

    // A head that moved since an accept may still have the PR's own diff the accept saw; found here, so the draw reads it.
    await refreshCarried(
      $,
      root,
      testCheckout?.pullRequest == null ? pullRequests : [...pullRequests, testCheckout.pullRequest],
      prRun !== null && prRun.exitCode === 0,
      isWalkthrough ? await walkedMarks($) : undefined,
    )

    const before = await read($, snapshot)
    const data = await update($, snapshot, current =>
      withChangedAt(current, {
        repoRoot: root,
        repoName: root.split('/').pop() ?? root,
        testCheckout,
        testingSummary: testCheckout?.pullRequest == null ? null : testingSummary(stateMd, testCheckout.pullRequest.number),
        testGroups,
        pullRequests,
        worktrees: worktrees.slice(1),
        holds: parseHolds(stateMd),
        todo: parseToDo(stateMd),
        questions: parseQuestions(stateMd),
        questionFiles: files.questions,
        tests: files.tests,
        brokenTests: files.broken,
        liveTest: liveTest?.id ?? null,
        savedForLater: parseSavedForLater(stateMd),
        upNext: parseUpNext(stateMd),
        onlyYou: parseOnlyYou(stateMd),
        acceptAgain,
        agentLimit: parseAgentLimit(stateMd),
        hasWalkthrough: isWalkthrough,
        fetchedAt,
        errors,
      }),
    )

    if (data !== null) {
      await settleKept($, data, before, files, await read($, agents))
    }

    lastRefreshAt = fetchedAt
    await showStatus($)
  } finally {
    isRefreshing = false
  }
}

async function refreshAgents($: EngineInterface): Promise<void> {
  if (await isReplaced($)) {
    return
  }

  if (isRefreshingAgents) {
    return
  }

  isRefreshingAgents = true

  try {
    const now = await $.clock.now()
    const list = await liveAgents($, now)
    const before = await read($, agents)

    if (JSON.stringify(before) !== JSON.stringify(list)) {
      await update($, agents, () => list)
      await update($, snapshot, current => (current === null ? current : { ...current, changedAt: now }))
      await showStatus($)
    }

    if ((await read($, stop))?.isSafe === true && (await stopBlockers($, list, [])).length > 0) {
      await endHandover($)
    }
  } finally {
    isRefreshingAgents = false
  }
}

/** The agents at work as the host lists them now, each with whether its wait is over. */
async function liveAgents($: EngineInterface, now: number): Promise<RunningAgent[]> {
  const listed = await $.agent.list()
  const live = listed.filter(agent => LIVE.has(agent.status))
  const waiting = new Set(live.filter(agent => agent.status === 'waiting').map(agent => agent.id))

  for (const id of waitChecks.keys()) {
    if (!waiting.has(id)) {
      waitChecks.delete(id)
    }
  }

  return await Promise.all(
    live.map(async agent => ({
      id: agent.id,
      type: agent.type,
      description: agent.description,
      status: agent.status,
      ...(waiting.has(agent.id) && (await waitOverOf($, agent.id, listed, now)) ? { isWaitOver: true } : {}),
    })),
  )
}

/**
 * Whether the wait of an agent the host lists as `waiting` is over (`isWaitOver`), looked at again every
 * `WAIT_CHECK_EVERY_MS`. The host keeps an agent waiting until it wakes for the end of the background work it owns, and
 * one whose wake never came stays waiting after it finished, its worktree's PR shown in progress for good. One with
 * a live agent of its own still waits; one whose conversation cannot be read is taken to wait, as before.
 */
async function waitOverOf($: EngineInterface, id: string, listed: readonly AgentInfo[], now: number): Promise<boolean> {
  const checked = waitChecks.get(id)

  if (checked !== undefined && now - checked.at < WAIT_CHECK_EVERY_MS) {
    return checked.isOver
  }

  let isOver = false

  if (!listed.some(other => other.parentId === id && LIVE.has(other.status))) {
    const rows = await $.session.messages({ agentId: id }).catch(() => null)
    const paths = Array.isArray(rows) ? backgroundOutputsOf(rows) : null

    isOver = paths !== null && isWaitOver(await Promise.all(paths.map(path => commandEndOf($, path))), now)
  }

  waitChecks.set(id, { at: now, isOver })

  return isOver
}

/**
 * When a background command ended, from its output file: the file's last write once the engine's closing line is in
 * it; `null` while it runs, and for a file that cannot be read or is too long to read. A file is read again only
 * once it changed.
 */
async function commandEndOf($: EngineInterface, path: string): Promise<number | null> {
  const stat = await $.fs.stat(path).catch(() => null)

  if (stat === null || stat.kind !== 'file' || stat.size > MAX_OUTPUT_BYTES) {
    return null
  }

  const known = commandEnds.get(path)

  if (known !== undefined && known.size === stat.size && known.mtimeMs === stat.mtimeMs) {
    return known.endedAt
  }

  const text = await $.fs.read(path).catch(() => null)

  if (typeof text !== 'string') {
    return null
  }

  const endedAt = hasCommandEnded(text) ? stat.mtimeMs : null

  commandEnds.set(path, { size: stat.size, mtimeMs: stat.mtimeMs, endedAt })

  return endedAt
}

/** One line under the prompt, so the mode shows even where the panel has no room. */
async function showStatus($: EngineInterface): Promise<void> {
  if (!(await isModeOn($))) {
    $.ui.status(undefined)

    return
  }

  // Quitting would cut the script of a test button off.
  if ((await read($, stop))?.isSafe === true && pressUnderWay === null) {
    $.ui.status(SAFE_TO_QUIT)

    return
  }

  const running = await read($, agents)
  const data = await read($, snapshot)
  const ready = data === null ? 0 : (await reviewsOf($, data)).length

  $.ui.status(`orch · ${running.length} running · ${ready} to check`)
}

/** The PRs that wait for the user's code review: a ready PR an agent still works on is not there to check yet, and one whose Accept was pressed is checked. */
async function reviewsOf($: EngineInterface, { repoRoot: root, pullRequests, worktrees }: Snapshot): Promise<PullRequest[]> {
  const records = (await read($, accepts))[root] ?? []
  const seenAgain = (await read($, againSeenAt))[root] ?? {}
  const found = (await read($, carried))[root] ?? {}

  return splitPullRequests(pullRequests, worktrees, await read($, agents)).ready.filter(pr => acceptedRecord(records, pr, 'review', seenAgain, found) === undefined)
}

const headKey = ({ number, headRefOid }: Pick<PullRequest, 'number' | 'headRefOid'>): string => `${number}@${headRefOid}`

/** The tests the user is done with, which Send accepts: the panel names them on its button and hands them to `sendBriefing`. One whose accept is on its way is not among them. */
export async function testAcceptsOf($: EngineInterface, root: string, draft: Draft, tests: readonly LiveTest[], pullRequests: readonly PullRequest[]): Promise<TestAccept[]> {
  const records = (await read($, accepts))[root] ?? []
  const seenAgain = (await read($, againSeenAt))[root] ?? {}
  const found = (await read($, carried))[root] ?? {}
  const sending = (await read($, acceptsSending))[root] ?? []
  const accepted = pullRequests.filter(pr => sending.includes(headKey(pr)) || acceptedRecord(records, pr, 'tested', seenAgain, found) !== undefined).map(pr => pr.number)

  return tests.flatMap(test => acceptOf(draft, test, pullRequests, accepted) ?? [])
}

async function setStop($: EngineInterface, next: Stop | null): Promise<void> {
  await update($, stop, () => next)
  await showStatus($)
}

/** Changes the stop as it is now, if there is one: other hooks change it while this one waits. */
async function changeStop($: EngineInterface, change: (current: Stop) => Stop): Promise<void> {
  await update($, stop, current => (current === null ? null : change(current)))
  await showStatus($)
}

/** An agent or background task started or ended: a handover written before that is outdated, and the status line stops saying it is safe to quit. */
async function noteChange($: EngineInterface, what: string): Promise<void> {
  const lastChange = { at: await $.clock.now(), what }

  await changeStop($, current => ({ ...current, lastChange, isSafe: false }))
}

/** Whether a loop is that of an agent. The engine runs loops of its own under such an id too, as for compaction and memory. */
async function isAgent($: EngineInterface, agentId: string): Promise<boolean> {
  return startedAgents.has(agentId) || (await $.agent.list()).some(agent => agent.id === agentId)
}

/** A background task the main session started. An agent's own go with the agent, whose end counts. */
async function noteTaskStart($: EngineInterface, taskId: string | undefined, agentId: string | undefined): Promise<void> {
  if (taskId === undefined) {
    return
  }

  if (agentId !== undefined) {
    agentTasks.add(taskId)

    return
  }

  await update($, backgroundTasks, ids => [...ids, taskId])
  await noteChange($, `task ${taskId} started`)
}

async function noteTaskEnd($: EngineInterface, taskId: string, how: string): Promise<void> {
  await update($, backgroundTasks, ids => ids.filter(id => id !== taskId))
  await noteChange($, `task ${taskId} ${how}`)
}

/** What keeps the stop that has a handover from being complete now (`stopBlockersOf`); empty when there is none. */
async function stopBlockers($: EngineInterface, running: RunningAgent[], tasks: readonly RunningTask[]): Promise<string[]> {
  const stateMd = await readText($, stateMdOf(await repoRoot($)))
  const { isNow = false, handover = null, lastChange = null } = (await read($, stop)) ?? {}

  return handover === null ? [] : stopBlockersOf({ isNow, handover }, { stateMd, lastChange, agents: running, tasks })
}

/** The handover no longer holds: the status line stops saying it is safe to quit, until the model calls `safe_to_quit` again. */
async function endHandover($: EngineInterface): Promise<void> {
  await changeStop($, current => ({ ...current, handover: null, isSafe: false }))
}

/**
 * The tool `safe_to_quit`: takes `state.md` as the stop's handover, once it was written after the stop. The end of the turn
 * settles whether it is safe (`settleStop`), as only then the engine lists what still runs in the background.
 */
async function takeHandover($: EngineInterface): Promise<{ deny: string } | { result: string }> {
  const current = await read($, stop)

  if (current === null) {
    return { deny: 'No /orch stop ran since work was last picked up, so there is no stop to complete.' }
  }

  if (pressUnderWay !== null) {
    return { deny: pressRunsText(pressUnderWay) }
  }

  const path = stateMdOf(await repoRoot($))
  const written = await $.fs.stat(path).catch(() => null)

  if (written === null || written.mtimeMs < current.at) {
    return { deny: `${path} was not written since the stop: write it as a full handover first, then call this again.` }
  }

  const handover = { text: await readText($, path), writtenAt: Math.floor(written.mtimeMs) }

  if (isOutdated(handover, current.lastChange)) {
    return { deny: `${path} was written before this: ${current.lastChange?.what}. Bring it up to date first, then call this again.` }
  }

  await changeStop($, now => ({ ...now, handover, isSafe: false }))
  isSafeAsked = true

  return { result: SAFE_TO_QUIT_NOTED }
}

/**
 * The end of a turn of the main session: a stop whose handover holds, with nothing running that it does not name, is
 * complete. The answer says what is left, for the model that called `safe_to_quit` in this turn too early; null otherwise.
 */
async function settleStop($: EngineInterface, tasks: readonly RunningTask[]): Promise<string | null> {
  const wasAsked = isSafeAsked

  isSafeAsked = false

  const ids = tasks.filter(task => task.type !== 'subagent' && !agentTasks.has(task.id)).map(task => task.id)
  const gone = (await read($, backgroundTasks)).filter(id => !ids.includes(id))

  await update($, backgroundTasks, () => ids)

  if (gone.length > 0) {
    await noteChange($, `task ${gone.join(' and ')} ended`)
  }

  if (((await read($, stop))?.handover ?? null) === null) {
    return null
  }

  const blockers = await stopBlockers($, await liveAgents($, await $.clock.now()), tasks)

  if (blockers.length > 0) {
    await endHandover($)

    return wasAsked ? notSafeText(blockers) : null
  }

  // What started or ended while this looked is a change the handover does not know.
  await changeStop($, now => ({ ...now, isSafe: now.handover !== null && !isOutdated(now.handover, now.lastChange) }))

  return null
}

/** Starts work nobody awaits. Work that fails, as when the session ends or the load is unloaded under it, is dropped: the next run reads afresh. */
function background(work: Promise<void>): void {
  work.catch(() => undefined)
}

function startTimers($: EngineInterface): void {
  stopTimers()
  timers = [
    $.clock.every(REFRESH_EVERY_MS, () => background(refresh($))),
    $.clock.every(AGENTS_EVERY_MS, () => background(refreshAgents($))),
    $.clock.every(AGENTS_EVERY_MS, () => background(endSwitches($))),
  ]
}

function stopTimers(): void {
  timers.forEach(timer => timer.cancel())
  timers = []
  pendingTimer?.cancel()
  pendingTimer = null
}

async function readSeen($: EngineInterface, root: string): Promise<Record<string, SeenBlock>> {
  return ((await $.store.get(`seen:${root}`)) ?? {}) as Record<string, SeenBlock>
}

async function readDismissed($: EngineInterface, root: string): Promise<string[]> {
  return ((await $.store.get(`dismissed:${root}`)) ?? []) as string[]
}

/**
 * Reads whether Up next is folded in this repo from the store into the atom. A store that cannot be read, or holds
 * something else, counts as unfolded.
 */
async function loadUpNextFolded($: EngineInterface): Promise<void> {
  const root = await repoRoot($)

  if (root !== null) {
    let isFolded = false

    try {
      isFolded = (await $.store.get(`upNextFolded:${root}`)) === true
    } catch {
      // Unfolded is what the panel shows without a memory.
    }

    await update($, upNextFolded, current => ({ ...current, [root]: isFolded }))
  }
}

/**
 * Reads the Accepts pressed in this repo from the store into the atom. A store that cannot be read leaves the atom as it
 * is; what it holds that is not a record is left out.
 */
async function loadAccepts($: EngineInterface): Promise<void> {
  const root = await repoRoot($)

  if (root !== null) {
    try {
      const records = acceptsOf(await $.store.get(`accepts:${root}`))

      await update($, accepts, current => ({ ...current, [root]: records }))
    } catch {
      // Without a memory every Accept shows, as it did before the panel kept them.
    }
  }
}

/** Keeps the repo's records in the store; no records leave no key. A store that cannot be written is the caller's to tell the user. */
async function storeAccepts($: EngineInterface, root: string, records: Accept[]): Promise<void> {
  await (records.length === 0 ? $.store.delete(`accepts:${root}`) : $.store.set(`accepts:${root}`, records))
}

/**
 * Notes that the user pressed an Accept, after its prompt was sent: the button stays hidden (`accepted at <sha7>`) until
 * the head moves (with another patch than the accepted one) or the PR is listed under "Accept again". The store keeps it for the next session; when that cannot be
 * written the mark holds for this load, and a toast says so.
 */
async function recordAccept($: EngineInterface, root: string, pr: { number: number; headRefOid: string }, kind: AcceptKind): Promise<void> {
  const record: Accept = { pr: pr.number, kind, sha: shaOf(pr.headRefOid), at: await $.clock.now() }
  let records: Accept[] = []

  await update($, accepts, current => {
    records = withAccept(current[root] ?? [], record)

    return { ...current, [root]: records }
  })

  try {
    await storeAccepts($, root, records)
  } catch {
    $.ui.toast(`orch: could not remember the accept of #${pr.number}`)
  }

  await showStatus($)
}

/** The patch-id of the PR's own diff at `rev` against `origin/<base>`, or null when `orch-patch-id` could not work it out. */
async function patchIdAt($: EngineInterface, root: string, base: string, rev: string): Promise<string | null> {
  const run = await $.process
    .run([`${$.plugin.root}/bin/orch-patch-id`, `origin/${base}`, rev], { cwd: root, timeoutMs: PATCH_TIMEOUT_MS })
    .catch(() => null)

  return patchIdOf(run)
}

/**
 * For each PR whose head moved since an accept of it (or since the walkthrough mod walked it, `walked`), compares the PR's own
 * diff against its base at the old head and at the head now (`orch-patch-id`). The same patch (a clean merge of the base into
 * the PR) keeps the accept: `carried` holds it, and the panel draws `accepted at <old7> (code unchanged at <new7>)`, or `walked`
 * instead of `walked (stale)`. When a patch-id cannot be worked out (objects missing)
 * nothing is kept, and the next refresh tries again. With `isListKnown` false (a failed `gh pr list`) nothing is dropped.
 */
async function refreshCarried($: EngineInterface, root: string, prs: PullRequest[], isListKnown: boolean, walked: unknown): Promise<void> {
  const records = (await read($, accepts))[root] ?? []
  const before = (await read($, carried))[root] ?? {}
  let found = before

  for (const pr of prs) {
    const shas = shasToCompare(
      pr,
      [...records.filter(record => record.pr === pr.number).map(record => record.sha), ...walkedHeadsOf(walked, root, pr.number)],
      found,
      patchChecked,
    )
    const now = shas.length === 0 ? null : await patchIdAt($, root, pr.baseRefName, pr.headRefOid)

    for (const sha of now === null ? [] : shas) {
      const then = await patchIdAt($, root, pr.baseRefName, sha)

      if (then === null) {
        continue
      }

      if (then === now) {
        found = withCarried(found, pr.number, sha, pr.headRefOid)
      } else {
        patchChecked.add(`${carriedKey(pr.number, sha)}:${pr.headRefOid}`)
      }
    }
  }

  found = isListKnown ? pruneCarried(found, prs.map(pr => pr.number)) : found

  if (JSON.stringify(found) !== JSON.stringify(before)) {
    await update($, carried, current => ({ ...current, [root]: found }))
  }
}

/** Drops the records of PRs that are not in `openPrs`, from the atom and the store. */
async function pruneAcceptRecords($: EngineInterface, root: string, openPrs: number[]): Promise<void> {
  let records: Accept[] = []
  let isChanged = false

  await update($, accepts, current => {
    const before = current[root] ?? []

    records = pruneAccepts(before, openPrs, true)
    isChanged = records.length !== before.length

    return isChanged ? { ...current, [root]: records } : current
  })

  if (isChanged) {
    await storeAccepts($, root, records).catch(() => undefined)
  }
}

/** The title of Up next folds it or unfolds it, and the store keeps the choice for the next session; the fold holds for this load even when the store cannot be written. */
async function toggleUpNext($: EngineInterface, root: string): Promise<void> {
  const isFolded = (await read($, upNextFolded))[root] !== true

  await update($, upNextFolded, current => ({ ...current, [root]: isFolded }))

  try {
    await (isFolded ? $.store.set(`upNextFolded:${root}`, true) : $.store.delete(`upNextFolded:${root}`))
  } catch {
    $.ui.toast('orch: could not remember the Up next fold')
  }
}

/**
 * The text of every instruction file that applies to the session's directory, normalized: the user's CLAUDE.md,
 * and in the working directory, the repo root and each parent, CLAUDE.md, CLAUDE.local.md, .claude/CLAUDE.md and
 * AGENTS.md, with the files they `@`-import. Read when asked, so an edit counts at once; a file that is not
 * there, or cannot be read, is left out.
 */
async function instructionTexts($: EngineInterface, root: string | null): Promise<string[]> {
  try {
    return await readInstructionTexts($, root)
  } catch {
    // Without them every block counts, as it did before they were excluded; the dispatch goes on.
    return []
  }
}

async function readInstructionTexts($: EngineInterface, root: string | null): Promise<string[]> {
  const home = (await $.env.get('HOME').catch(() => undefined)) ?? (await $.env.get('USERPROFILE').catch(() => undefined))
  const configDir = await $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined)
  const queue = instructionPathsOf(await $.session.cwd(), root, home, configDir).map(path => ({ path, depth: 0 }))
  const visited = new Set<string>()
  const texts: string[] = []

  for (let index = 0; index < queue.length && visited.size < MAX_INSTRUCTION_FILES; index++) {
    const { path, depth } = queue[index] ?? { path: '', depth: 0 }

    if (visited.has(path)) {
      continue
    }

    visited.add(path)

    const text = await readText($, path)

    if (text.trim() === '') {
      continue
    }

    texts.push(normalizeText(text))

    if (depth < MAX_IMPORT_DEPTH) {
      queue.push(...importsOf(text, path, home).map(imported => ({ path: imported, depth: depth + 1 })))
    }
  }

  return texts
}

async function loadCandidates($: EngineInterface): Promise<void> {
  const root = await repoRoot($)

  if (root !== null) {
    const stored = await readSeen($, root)
    // Blocks counted before the detector skipped instruction files leave the list, and the store.
    const seen = withoutInstructionBlocks(stored, await instructionTexts($, root))

    if (Object.keys(seen).length !== Object.keys(stored).length) {
      await $.store.set(`seen:${root}`, seen)
    }

    const list = candidatesOf(seen, await readDismissed($, root))
    await update($, candidates, () => list)
  }
}

async function dismissCandidate($: EngineInterface, hash: string): Promise<void> {
  const root = await repoRoot($)

  if (root !== null) {
    await $.store.set(`dismissed:${root}`, [...(await readDismissed($, root)), hash])
    await update($, candidates, list => list.filter(candidate => candidate.hash !== hash))
  }
}

/** Counts the blocks of a brief and tells the orchestrator about any that just became a candidate. */
async function recordDispatch($: EngineInterface, prompt: string, agentType: string): Promise<void> {
  const root = await repoRoot($)

  if (root === null) {
    return
  }

  const instructions = await instructionTexts($, root)
  const { seen, repeated } = recordBrief(
    withoutInstructionBlocks(await readSeen($, root), instructions),
    prompt,
    agentType,
    await $.clock.now(),
    instructions,
  )
  await $.store.set(`seen:${root}`, seen)
  const dismissed = await readDismissed($, root)
  await update($, candidates, () => candidatesOf(seen, dismissed))
  const fresh = repeated.filter(candidate => !dismissed.includes(candidate.hash))

  if (fresh.length > 0) {
    await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: nudgeText(fresh) }] } })
    $.ui.toast(`orch: agent candidate, ${fresh.length} brief block(s) repeated`)
  }
}

async function rulesContext($: EngineInterface): Promise<string> {
  const rules = await readText($, `${$.plugin.root}/rules/orch.md`)
  // The walkthrough rules ride along only while that mod is installed, so without it nothing changes.
  const walkthroughRules = (await walkthroughInstalled($)) ? await readText($, `${$.plugin.root}/rules/walkthrough.md`) : null

  return rulesContextOf($.plugin.root, rules, walkthroughRules)
}

const readVersion = async ($: EngineInterface, path: string, version: number): Promise<string> => readText($, versionPathOf(path, version) ?? '')

/**
 * Keeps the plan file as its newest version when it differs from the last one kept, and gives the numbers of the versions there
 * are. A version is what one turn made of the plan, so a change later in that turn goes in the version it already made.
 * A file outside the plans folder has no versions: it is always its first.
 */
async function keepVersion($: EngineInterface, path: string, text: string): Promise<number[]> {
  const folder = versionPathOf(path, 1)?.replace(/\/[^/]+$/, '')

  if (folder === undefined) {
    return [1]
  }

  const versions = versionsOf(await $.fs.list(folder).catch(() => []), path)
  const newest = versions.at(-1) ?? 0

  if (newest > 0 && (await readVersion($, path, newest)) === text) {
    return versions
  }

  const isOfThisTurn = turnVersion?.path === path && turnVersion.version === newest
  const version = isOfThisTurn ? newest : newest + 1

  try {
    await $.fs.write(versionPathOf(path, version) ?? '', text)
  } catch {
    $.ui.toast(`orch: could not keep v${version} of the plan`)
  }

  turnVersion = isInTurn ? { path, version } : null

  return isOfThisTurn ? versions : [...versions, version]
}

/**
 * Reads the plan file into a view, after keeping it as a version: of the newest version, or of the ones `shown` is on. A file
 * that cannot be read becomes a view that says why.
 */
async function readPlan($: EngineInterface, path: string, shown: PlanView | null): Promise<PlanView> {
  try {
    const text = await $.fs.read(path)
    const versions = await keepVersion($, path, text)
    const newest = versions.at(-1) ?? 1
    const { from, to, opened } = shown ?? { from: newest, to: newest, opened: newest }
    const textOf = async (version: number) => (version === newest ? text : readVersion($, path, version))

    return { path, error: null, isAccepted: isAcceptedText(await readText($, acceptedPathOf(path))), versions, from, to, opened, before: await textOf(from), text: await textOf(to) }
  } catch (error) {
    const reason = `Cannot read the plan: ${error instanceof Error ? error.message : String(error)}`

    return { path, error: reason, isAccepted: false, versions: [], from: 0, to: 0, opened: 0, before: '', text: '' }
  }
}

/** The plan in the pane. One kept from before plans had versions counts as none; one from before `opened` was kept showed its newest version. */
async function planInPane($: EngineInterface): Promise<PlanView | null> {
  const view = await read($, plan)

  return Array.isArray(view?.versions) ? { ...view, opened: view.opened ?? view.to } : null
}

const newestOf = (view: PlanView): number => view.versions.at(-1) ?? view.to

/** The plan as the pane shows it: every block, with what differs between its two versions. */
function planRowsOf(view: PlanView): DiffRow[] {
  if (planDiff.rows.length === 0 || planDiff.before !== view.before || planDiff.text !== view.text) {
    planDiff = { before: view.before, text: view.text, rows: rowsOf(view.before, view.text) }
  }

  return planDiff.rows
}

/**
 * The end of a turn: what it changed in the plan is the next version, which the pane offers; it stays on the versions it shows,
 * since the user may be reading. It goes on while the pane is closed, so no version is missed.
 */
async function followPlan($: EngineInterface): Promise<void> {
  const view = await planInPane($)

  if (view === null || (await isReplaced($))) {
    return
  }

  const fresh = await readPlan($, view.path, view)

  if (fresh.error === null) {
    await update($, plan, current => (current?.path === view.path ? fresh : current))
  }
}

/** Puts the pane on a version: on the newest one alone, or on an older one with what the next one changed. Each keeps its place. */
async function showVersion($: EngineInterface, from: number): Promise<void> {
  const view = await planInPane($)

  if (view === null || view.versions.length < 2) {
    return
  }

  const to = view.versions.find(version => version > from) ?? from
  const [before, text] = [await readVersion($, view.path, from), await readVersion($, view.path, to)]

  planRows = { ...planRows, [`${view.from}-${view.to}`]: planRow }
  planChange = null
  await update($, plan, current => (current === null ? null : { ...current, from, to, opened: Math.max(view.opened, to), before, text }))
  await update($, planOffer, () => null)
  await showPlanFrom($, planRows[`${from}-${to}`] ?? 0)
}

/** Scrolls the pane to the next change (`step` 1) or the previous one (-1), counted from the one it went to last. */
async function goToChange($: EngineInterface, step: 1 | -1): Promise<void> {
  const view = await planInPane($)
  const last = (view === null ? 0 : changeCountOf(planRowsOf(view))) - 1

  planChange = Math.min(last, Math.max(0, planChange === null ? 0 : planChange + step))
  $.ui.invalidate('ui.render')
  await $.ui.scroll({ in: PLAN_PANE, to: { key: `change-${planChange}` }, block: 'start' }).catch(() => undefined)
}

function stopPlanTimer(): void {
  planSelectionTimer?.cancel()
  planSelectionTimer = null
}

/**
 * While the Plan pane is open, text the user selects in it is offered to comment on. The engine knows of a selection in the
 * fullscreen terminal, and where an app answers for its own page; elsewhere there is never one.
 */
async function checkPlanSelection($: EngineInterface): Promise<void> {
  if (await isReplaced($)) {
    return
  }

  if (!(await $.ui.panes().catch(() => [])).some(pane => pane.id === PLAN_PANE)) {
    stopPlanTimer()

    return
  }

  const selected = await $.ui.selection().catch(() => undefined)
  // One with a row id is from the conversation.
  const text = selected === undefined || selected.requestId !== undefined ? '' : selected.text

  if (text === planSelection) {
    return
  }

  planSelection = text

  const view = await planInPane($)
  const offer = view === null ? null : offerOf(planRowsOf(view), text)

  await update($, planOffer, () => offer)
}

function startPlanTimer($: EngineInterface): void {
  stopPlanTimer()
  planSelectionTimer = $.clock.every(PLAN_SELECTION_MS, () => background(checkPlanSelection($)))
}

/**
 * Scrolls the Plan pane so that `row` is at its top. The engine scrolls to an element, not to a row, so the pane draws an
 * empty one there to scroll to. Its key has the row in it: the engine waits for an element not drawn yet, and would go to
 * the old row of one that is. A pane that is not on screen gets there once it is.
 */
async function showPlanFrom($: EngineInterface, row: number): Promise<void> {
  planPlace = row
  $.ui.invalidate('ui.render')
  await $.ui.scroll({ in: PLAN_PANE, to: { key: `place-${row}` }, block: 'start' }).catch(() => undefined)
}

/**
 * Puts the plan in the Plan pane. The pane takes the keyboard when the surface lets it (an empty prompt), so its
 * hotkeys work at once; `isShown` says whether it is on screen, `isPlaced` whether the surface seated it at all. A plan
 * that is in the pane stays as the user has it. Another plan starts at the top of its newest version, and so does one that
 * got a newer version while the pane was closed.
 */
async function openPlan(
  $: EngineInterface,
  path: string,
): Promise<{ view: PlanView; isPlaced: boolean; isShown: boolean }> {
  const before = await planInPane($)
  const isOpen = (await $.ui.panes().catch(() => [])).some(pane => pane.id === PLAN_PANE)
  const shown = before?.path === path && before.error === null ? before : null
  let view = await readPlan($, path, shown)

  if (view.error !== null) {
    return { view, isPlaced: false, isShown: false }
  }

  const isMoved = shown === null || (!isOpen && newestOf(view) > view.opened)

  if (isMoved && shown !== null) {
    view = await readPlan($, path, null)
  }

  await update($, plan, () => view)
  startPlanTimer($)
  await rememberPlan($, path)

  const opened = await $.ui.open({ id: PLAN_PANE, title: PLAN_TITLE, focus: true, rows: 30 })

  if (isMoved && before !== null) {
    planRows = {}
    planChange = null
    await update($, planOffer, () => null)
    await update($, planAsksAccept, () => false)
    await showPlanFrom($, 0)
  }

  const isShown = opened.isPlaced && (await $.ui.panes()).some(pane => pane.id === PLAN_PANE && pane.isShown)

  return { view, isPlaced: opened.isPlaced, isShown }
}

/** Keeps which plan was opened last in this repo, also for a next session: `/orch plan` opens that one. */
async function rememberPlan($: EngineInterface, path: string): Promise<void> {
  const root = await repoRoot($)

  if (root !== null) {
    await $.store.set(`plan:${root}`, path)
  }
}

/** The plan to open when none is named: the one opened last in this repo, else the newest file in its plans folder that is a plan. */
async function planToOpen($: EngineInterface, root: string): Promise<string | null> {
  const last = await $.store.get(`plan:${root}`)

  if (typeof last === 'string' && (await $.fs.exists(last).catch(() => false))) {
    return last
  }

  const dir = planDirOf(root)

  for (const name of markdownByAge(await $.fs.list(dir).catch(() => []))) {
    if (isPlanText(await readText($, `${dir}/${name}`))) {
      return `${dir}/${name}`
    }
  }

  return null
}

/** What the model reads after `open_plan`. */
function planOpenedText(path: string, opened: { isPlaced: boolean; isShown: boolean }, isAccepted: boolean): string {
  if (!opened.isPlaced) {
    return `The Plan panel could not be shown now (the terminal is too narrow for a panel nobody asked for). The plan is at ${path}. Give the user the path and tell them to run /orch plan, which opens it at any width.`
  }

  const accepted = isAccepted
    ? ' This plan was already accepted: the panel shows Accepted and has no Accept button; only Feedback sends it back for revision.'
    : ''

  return opened.isShown
    ? `The plan is open in the Plan panel: ${path}. The user reads it there and answers with Feedback or Accept in the panel, or go in chat.${accepted}`
    : `The plan is open as the Plan tab, behind another panel: ${path}. Tell the user to switch with ctrl+x tab. They answer with Feedback or Accept in the panel, or go in chat.${accepted}`
}

/**
 * Sends a prompt the Plan pane wrote, as the user's own words, like the walkthrough mod's buttons do. Whether it was sent: the
 * engine can refuse one without an error, as it does when the user stopped the session and typed nothing since.
 */
async function sendPlanPrompt($: EngineInterface, text: string): Promise<boolean> {
  const { drop } = await $.prompt.submit({ text, asUser: true }).catch(() => ({ drop: '' }))

  if (drop !== undefined) {
    $.ui.toast(`orch: could not send the plan prompt${drop === '' ? '' : `: ${drop}`}`)
  }

  return drop === undefined
}

/**
 * Records that the plan in the pane is accepted (or, after Feedback or a go that was not sent, that it is not) in the file
 * beside it, so it holds when the plan is opened again, and in the pane's own view. A file that cannot be written
 * leaves the view right for this session.
 */
async function setPlanAccepted($: EngineInterface, path: string, isAccepted: boolean): Promise<void> {
  const at = new Date(await $.clock.now()).toISOString()

  await $.fs.write(acceptedPathOf(path), isAccepted ? acceptedMarker(at) : reopenedMarker(at)).catch(() => undefined)
  await update($, plan, current => (current !== null && current.path === path ? { ...current, isAccepted } : current))
}

/**
 * Sends the prompt of a PR button as the user's own words, like the Plan panel's buttons and the walkthrough mod's do.
 * Whether it was sent: an Accept is noted only then.
 */
async function sendPanelPrompt($: EngineInterface, number: number, text: string): Promise<boolean> {
  try {
    await $.prompt.submit({ text, asUser: true })

    return true
  } catch {
    $.ui.toast(`orch: could not send the prompt for #${number}`)

    return false
  }
}

/**
 * Starts the turn a typed `/orch` command needs: a command's answer records its context and starts no turn. The
 * prompt goes in as the user's own words, like the panel's buttons, once the hook has returned: one submitted from
 * the `command.run` hook would wait on the turn that hook holds, and the engine refuses it. So call it last, with
 * nothing awaited after it. A prompt that cannot be sent leaves the context for the user's next message.
 */
function startCommandTurn($: EngineInterface, typed: string, text: string): void {
  $.clock.after(0, () => {
    void $.prompt.submit({ text, asUser: true }).catch(() => $.ui.toast(`orch: could not start a turn for ${typed}; send any message to go on`))
  })
}

/**
 * Arms (or, with null, disarms) the one button that waits on a second answer. It lapses by itself, so a
 * button is never left asking: Stop after `STOP_CONFIRM_MS`, the Accept questions after `MARK_ASK_MS` and `HOLD_ASK_MS`.
 */
async function setPending($: EngineInterface, next: PendingButton | null): Promise<void> {
  pendingTimer?.cancel()
  pendingTimer = null
  pendingSawFocus = false
  await update($, pending, () => next)

  // The problem field waits for the user to type: it has no lapse.
  if (next !== null && next.kind !== 'problem') {
    const lapse = next.kind === 'stop' ? STOP_CONFIRM_MS : next.kind === 'hold' ? HOLD_ASK_MS : MARK_ASK_MS

    pendingTimer = $.clock.after(lapse, () => void setPending($, null))
  }
}

/** The `key`s of the buttons that answer a pending button: moving the focus onto one of them leaves it asking. */
const pendingKeys = (waiting: PendingButton): string[] =>
  waiting.kind === 'stop'
    ? [`stop-${waiting.pr}`]
    : waiting.kind === 'hold'
      ? [`hold-yes-${waiting.pr}`, `hold-no-${waiting.pr}`, `hold-yes-now-${waiting.pr}`, `hold-no-now-${waiting.pr}`]
      : waiting.kind === 'problem'
        ? [`problem-input-${waiting.pr}`, `problem-cancel-${waiting.pr}`]
        : [`mark-yes-${waiting.pr}`, `mark-no-${waiting.pr}`]

/** Stop: the first press asks, a second one while it asks stops the PR's agent. */
async function pressStop($: EngineInterface, number: number): Promise<void> {
  const waiting = await read($, pending)

  if (waiting?.kind === 'stop' && waiting.pr === number) {
    await setPending($, null)
    await sendPanelPrompt($, number, stopPrompt(number))

    return
  }

  await setPending($, { kind: 'stop', pr: number })
}

/**
 * What the user saw while testing, from the field Problem found opens, as `prompt` puts it (the PR's, or the group's on the
 * testing line). Empty text sends nothing; the field closes once the prompt is sent.
 */
async function sendProblem($: EngineInterface, number: number, text: string, prompt: string): Promise<void> {
  if (text.trim() !== '' && (await sendPanelPrompt($, number, prompt))) {
    await setPending($, null)
  }
}

/** Yes or No to "Add mark?": either way the code review is accepted, Yes asks for the comment too. The accept is noted once its prompt is sent. */
async function answerMark($: EngineInterface, root: string, pr: PullRequest, isMarked: boolean): Promise<void> {
  await setPending($, null)

  const text = isMarked ? reviewAcceptedMarkedPrompt(pr) : reviewAcceptedPrompt(pr)

  if (text !== null && (await sendPanelPrompt($, pr.number, text))) {
    await recordAccept($, root, pr, 'review')
  }
}

/**
 * Moves the focus to an element of the Plan pane. A click on a button leaves the keyboard where it was, so the pane asks for
 * it first; a surface that does not give it refuses.
 */
async function focusInPlan($: EngineInterface, key: string): Promise<void> {
  await $.ui.open({ id: PLAN_PANE, title: PLAN_TITLE, focus: true, rows: 30 }).catch(() => undefined)
  await $.ui.focus({ requestId: PLAN_PANE, key }).catch(() => undefined)
}

const NO_NOTES: PlanNotes = { comments: [], writing: null }

async function updateNotes($: EngineInterface, path: string, change: (notes: PlanNotes) => PlanNotes): Promise<void> {
  await update($, planNotes, all => ({ ...all, [path]: change(all[path] ?? NO_NOTES) }))
}

/** What is typed in a field of the Plan pane, kept while the pane draws again. */
function setPlanText(path: string, field: 'feedback' | 'comment', text: string | undefined): void {
  planTexts = { ...planTexts, [path]: { ...planTexts[path], [field]: text } }
}

/** Opens the comment field: on the text of the offer, or to change an earlier comment. */
async function writeComment($: EngineInterface, path: string, writing: NonNullable<PlanNotes['writing']>, text?: string): Promise<void> {
  setPlanText(path, 'comment', text)
  await updateNotes($, path, notes => ({ ...notes, writing }))
  await update($, planOffer, () => null)
  await focusInPlan($, 'comment-text')
}

/** Enter in the comment field keeps the comment, to be sent with the rest. Empty text adds none and leaves an earlier one as it was. */
async function saveComment($: EngineInterface, path: string, text: string): Promise<void> {
  setPlanText(path, 'comment', undefined)
  await updateNotes($, path, ({ comments, writing }) => {
    if (writing === null || text.trim() === '') {
      return { comments, writing: null }
    }

    const { id, quote, version, section, line } = writing
    const added: PlanComment = { id: Math.max(0, ...comments.map(comment => comment.id)) + 1, quote, version, section, line, text: text.trim() }

    return { comments: id === null ? [...comments, added] : comments.map(comment => (comment.id === id ? { ...comment, text: text.trim() } : comment)), writing: null }
  })
  await focusInPlan($, 'go-feedback')
}

/**
 * The one Send: the general feedback and every comment on the plan, in one prompt. They leave the pane at once, since the
 * prompt is only in when the session is idle, and come back when it could not be sent. The focus goes back to the Feedback
 * button: the field takes every printable key, so it must not be left there.
 */
async function sendFeedback($: EngineInterface): Promise<void> {
  const view = await planInPane($)

  if (view === null) {
    return
  }

  const { comments } = (await read($, planNotes))[view.path] ?? NO_NOTES
  const text = planTexts[view.path]?.feedback ?? ''

  if (text.trim() === '' && comments.length === 0) {
    $.ui.toast('orch: nothing to send yet: type feedback, or select text in the plan and comment on it')
    await focusInPlan($, 'go-feedback')

    return
  }

  setPlanText(view.path, 'feedback', undefined)
  await updateNotes($, view.path, notes => ({ ...notes, comments: [] }))
  await focusInPlan($, 'go-feedback')

  const version = newestOf(view)
  const newest = { version, text: version === view.to ? view.text : await readVersion($, view.path, version) }

  if (await sendPlanPrompt($, feedbackPrompt(view.path, text, comments, newest))) {
    // Feedback sends the plan back for revision: it is no longer accepted.
    if (view.isAccepted) {
      await setPlanAccepted($, view.path, false)
    }

    return
  }

  const lastId = Math.max(0, ...comments.map(comment => comment.id))

  setPlanText(view.path, 'feedback', [text, planTexts[view.path]?.feedback].filter(Boolean).join(' '))
  await updateNotes($, view.path, notes => ({ ...notes, comments: [...comments, ...notes.comments.map(added => ({ ...added, id: added.id + lastId }))] }))
}

/**
 * Accept sends the go and closes the pane: the plan is settled. With comments or feedback not sent, or a newer version the user
 * did not open, it asks first, unless `isSure`; what was not sent stays with the plan. The pane closes without waiting for the turn the prompt starts. The plan
 * is marked accepted first, so a second press, or the plan opened again, finds it accepted and sends nothing; a go that could
 * not be sent takes the mark back.
 */
async function acceptPlan($: EngineInterface, isSure = false): Promise<void> {
  const view = await planInPane($)

  if (view === null || view.error !== null || view.isAccepted) {
    return
  }

  const isToAsk = !isSure && acceptDoubt(view, (await read($, planNotes))[view.path]?.comments.length ?? 0) !== null

  await update($, planAsksAccept, () => isToAsk)

  if (isToAsk) {
    return
  }

  await setPlanAccepted($, view.path, true)

  const sending = sendPlanPrompt($, acceptPrompt(view.path))

  stopPlanTimer()
  await $.ui.close({ id: PLAN_PANE })

  if (!(await sending)) {
    await setPlanAccepted($, view.path, false)
  }
}

/** Why Accept asks first, as its question starts: a newer version not opened, or comments and feedback not sent. Null without either. */
function acceptDoubt(view: PlanView, count: number): string | null {
  const unsent = [count === 0 ? null : `${count} comment${count === 1 ? '' : 's'}`, (planTexts[view.path]?.feedback ?? '').trim() === '' ? null : 'feedback'].filter(Boolean)
  const doubts = [newestOf(view) > view.opened ? `v${newestOf(view)} not opened yet.` : null, unsent.length === 0 ? null : `${unsent.join(' and ')} not sent.`].filter(Boolean)

  return doubts.length === 0 ? null : doubts.join(' ')
}

/** The repo the panel shows and the questions the user can still answer in it: the question files that were not sent yet. */
async function unsentQuestionsOf($: EngineInterface): Promise<{ root: string; open: Question[] }> {
  const data = await read($, snapshot)
  const root = data?.repoRoot ?? ''

  return { root, open: unsentQuestions(data?.questionFiles ?? [], (await read($, questionsSent))[root] ?? []) }
}

/** A click on a question of the panel opens the Questions pane at it. The press has to wait for this, as in `seeButton`. */
async function openQuestions($: EngineInterface, id: string): Promise<void> {
  await update($, questionAt, () => id)

  try {
    const opened = await $.ui.open({ id: QUESTIONS_PANE, title: QUESTIONS_TITLE, focus: true, rows: 24 })

    if (!opened.isPlaced) {
      $.ui.toast('orch: the Questions pane could not be shown now')
    }
  } catch {
    $.ui.toast('orch: could not open the Questions pane')
  }
}

/**
 * Clicking an option picks it and goes on to the next question, not round from the last; clicking the picked one again
 * takes the pick back and stays.
 */
export async function pickOption($: EngineInterface, id: string, letter: string): Promise<void> {
  const { root, open } = await unsentQuestionsOf($)

  await update($, questionPicks, current => ({ ...current, [root]: withPick(current[root] ?? {}, id, letter) }))

  const following = open[open.findIndex(question => question.id === id) + 1]

  if (following !== undefined && (await read($, questionPicks))[root]?.[id] === letter) {
    await update($, questionAt, () => following.id)
  }
}

/**
 * Next question: the pane goes on to the question after the one it shows, the first after the last. Previous question
 * (`previousQuestionId`) goes back to the one before it, the last before the first.
 */
async function stepQuestion($: EngineInterface, stepId = nextQuestionId): Promise<void> {
  const { open } = await unsentQuestionsOf($)
  const stepped = stepId(open, shownQuestion(open, await read($, questionAt))?.id ?? null)

  if (stepped !== null) {
    await update($, questionAt, () => stepped)
  }
}

/**
 * Send: one prompt with the questions that have an answer (an option picked, text typed), as the user's own words. The ones
 * sent are marked so the panel stops asking them while their files wait for the orchestrator, and their answers leave. A
 * prompt that cannot be sent keeps everything. The pane closes when nothing is left to answer, else it shows what is.
 */
async function sendAnswers($: EngineInterface): Promise<void> {
  const { root, open } = await unsentQuestionsOf($)
  const answered = answeredQuestions(open, (await read($, questionPicks))[root] ?? {}, questionTexts[root] ?? {})
  const text = answersPrompt(answered)

  if (text === null) {
    $.ui.toast('orch: answer a question first, by picking an option or typing text')

    return
  }

  try {
    await $.prompt.submit({ text, asUser: true })
  } catch {
    $.ui.toast('orch: could not send the answers')

    return
  }

  const ids = answered.map(({ question }) => question.id)
  const left = open.filter(question => !ids.includes(question.id))

  questionTexts = { ...questionTexts, [root]: withoutIds(questionTexts[root] ?? {}, ids) }
  await update($, questionsSent, current => ({ ...current, [root]: [...(current[root] ?? []), ...ids] }))
  await update($, questionPicks, current => ({ ...current, [root]: withoutIds(current[root] ?? {}, ids) }))

  if (left[0] === undefined) {
    await $.ui.close({ id: QUESTIONS_PANE })
  } else {
    await update($, questionAt, () => left[0]?.id ?? null)
  }
}

/**
 * Send in the panel: everything the user collected, the answers of the Questions pane and the tests they are done with, in one
 * prompt that counts as their own act (`consent`). A button returns this promise from its `onPress`: only a prompt sent before
 * the press is over counts so. It does not wait for the prompt to go in, which is when the turn that runs now ends: until then
 * the items are on "sending", and a second press sends nothing again.
 *
 * What changed since the user reacted to it is left out, and of `accepts`, the tests the button named, those that no longer
 * hold. One it did not name is never sent.
 */
export async function sendBriefing($: EngineInterface, accepts: readonly TestAccept[]): Promise<void> {
  const data = await read($, snapshot)

  if (data === null || isSendStarting) {
    return
  }

  isSendStarting = true

  try {
    const root = data.repoRoot
    const files = await readBriefingFiles($, root)
    const before = await draftIn($, root)
    let draft = before

    // Marked in the same step as it is settled, so that nothing collected meanwhile is marked without being sent.
    await changeDraft($, root, current => {
      // Whether a remark that went out was handled shows in the panel, at a refresh: here every line counts as there.
      const lines = current.collected.flatMap(({ reaction }) => (reaction.kind === 'remark' ? [reaction.line] : []))

      draft = settled(current, sourcesOf(data, files, lines))

      return startSending(draft)
    })

    const tests = files.isRead.tests ? files.tests : (data.tests ?? [])
    const pullRequests = openPullRequestsOf(data)
    const holding = (await testAcceptsOf($, root, draft, tests, pullRequests)).map(accept => JSON.stringify(accept))
    const sending = (await read($, acceptsSending))[root] ?? []
    const named = accepts.filter(accept => !accept.pullRequests.every(pr => sending.includes(headKey(pr))))
    const sentAccepts = named.filter(accept => holding.includes(JSON.stringify(accept)))
    const leftOut = unsentOf(before).length - unsentOf(draft).length + named.length - sentAccepts.length
    const { open } = await unsentQuestionsOf($)
    const answers = answeredQuestions(open, (await read($, questionPicks))[root] ?? {}, questionTexts[root] ?? {})
    const outgoing = { draft, tests, questions: files.isRead.questions ? files.questions : (data.questionFiles ?? []), answers, accepts: sentAccepts }
    const [text, consent] = [briefingPrompt(outgoing), consentOf(outgoing)]

    if (leftOut > 0) {
      $.ui.toast(`orch: ${leftOut} ${leftOut === 1 ? 'item changed since your answer and was' : 'items changed since your answer and were'} left out`)
    }

    if (text === null || consent === null) {
      return
    }

    const ids = answers.map(({ question }) => question.id)

    await update($, questionsSent, current => ({ ...current, [root]: [...(current[root] ?? []), ...ids] }))
    await update($, acceptsSending, current => ({ ...current, [root]: [...(current[root] ?? []), ...sentAccepts.flatMap(accept => accept.pullRequests.map(headKey))] }))
    sendsUnderWay += 1
    background(endSend($, root, $.prompt.submit({ text, asUser: true, consent }), { draft, accepts: sentAccepts, ids }))
  } finally {
    isSendStarting = false
  }
}

/** The end of a Send: its items are on sent, with the accepts noted and the answers gone, or everything is collected again. */
async function endSend($: EngineInterface, root: string, sending: Promise<{ drop?: string }>, { draft, accepts: tests, ids }: { draft: Draft; accepts: readonly TestAccept[]; ids: string[] }): Promise<void> {
  const reactions = unsentOf(draft).map(item => item.reaction)

  try {
    const { drop } = await sending.catch(() => ({ drop: '' }))
    const at = drop === undefined ? await $.clock.now() : null

    await changeDraft($, root, current => endSending(current, at, reactions.map(reactionKey)))

    if (drop !== undefined) {
      await update($, questionsSent, current => ({ ...current, [root]: (current[root] ?? []).filter(id => !ids.includes(id)) }))
      $.ui.toast(`orch: could not send it${drop === '' ? '' : ` (${drop})`}; everything is kept`)

      return
    }

    questionTexts = { ...questionTexts, [root]: withoutIds(questionTexts[root] ?? {}, ids) }
    await update($, questionPicks, current => ({ ...current, [root]: withoutIds(current[root] ?? {}, ids) }))

    for (const pr of tests.flatMap(test => test.pullRequests)) {
      await recordAccept($, root, pr, 'tested')
    }

    for (const reaction of reactions) {
      if (reaction.kind === 'review') {
        await recordAccept($, root, { number: reaction.pr, headRefOid: reaction.sha }, 'review')
      }
    }
  } finally {
    const done = tests.flatMap(test => test.pullRequests.map(headKey))

    sendsUnderWay -= 1
    await update($, acceptsSending, current => ({ ...current, [root]: (current[root] ?? []).filter(key => !done.includes(key)) }))
  }
}

/** What the briefing keeps of this repo, from the store into the state. A Send this load did not start ended with the load or the session that did. */
export async function loadBriefing($: EngineInterface): Promise<void> {
  const root = await repoRoot($)

  if (root !== null) {
    await loadKept($, root)

    if (sendsUnderWay === 0) {
      await changeDraft($, root, draft => endSending(draft, null))
      await update($, acceptsSending, current => ({ ...current, [root]: [] }))
    }
  }
}

/**
 * The news tool. The model can call it with no rule that says so, and the panel is not where the user reads then: it is refused
 * unless the mode is on, and its own text says to go by the rules.
 */
async function takeNews($: EngineInterface, agentId: string | undefined, input: Readonly<Record<string, unknown>>): Promise<{ deny: string } | { result: string }> {
  if (agentId !== undefined) {
    return { deny: 'Only the orchestrator reports news to the user: put it in your report.' }
  }

  if (!(await isModeOn($))) {
    return { deny: 'Orchestrator mode is off, so there is no panel for news: tell the user in chat.' }
  }

  const root = await repoRoot($)

  if (root === null) {
    return { deny: 'Not in a git repository, so there is no panel for news: tell the user in chat.' }
  }

  const { items, problems } = reportedNews(input)

  if (problems.length > 0) {
    return { deny: `Nothing was noted. ${problems.join('; ')}.` }
  }

  const now = await $.clock.now()

  await changeNews($, root, news => addNews(news, items, now))

  return { result: newsNotedText(items.length, (await $.ui.panes().catch(() => [])).some(pane => pane.id === PANE && pane.isShown)) }
}

/**
 * What `/orch briefing`, `/orch questions` and `/orch testcases` print. The files are read now, the PRs are those of the last
 * refresh. With the mode off nothing refreshes, so then that is done first.
 */
async function printed($: EngineInterface, what: 'briefing' | 'questions' | 'testcases'): Promise<string> {
  const root = await repoRoot($)

  if (root === null) {
    return 'Not in a git repository, so there is nothing to print.'
  }

  if (!(await isModeOn($)) || (await read($, snapshot))?.repoRoot !== root) {
    await loadAccepts($)
    await refreshAgents($)
    await refresh($)
  }

  const data = await read($, snapshot)
  const files = await readBriefingFiles($, root)
  const pullRequests = data === null ? [] : openPullRequestsOf(data)
  // What went out with Send waits for the orchestrator, not for the user.
  const reacted = (await draftIn($, root)).collected.flatMap(({ reaction, sent }) => (reaction.kind === 'approval' && sent !== null ? [reaction.question] : []))
  const questions = unsentQuestions(files.questions, [...((await read($, questionsSent))[root] ?? []), ...reacted])

  // Each text starts with a title of its own: the engine writes the name of the plugin in front of the first line.
  if (what === 'questions') {
    return `**Questions**\n\n${questionsText({ questions, pullRequests })}`
  }

  const stateMd = await readText($, stateMdOf(root))
  const checkout = data?.testCheckout ?? null
  const { tests, broken } = files
  const testing = { tests, broken, live: await liveTestIn($, root, checkout, tests), checkout, pullRequests, oldCases: tests.length + broken.length === 0 ? testingNowText(stateMd) : '' }

  if (what === 'testcases') {
    return `**Test cases**\n\n${testCasesText(testing)}`
  }

  const now = await $.clock.now()

  return briefingText({
    ...testing,
    repoName: root.split('/').pop() ?? root,
    now,
    errors: data?.errors ?? [],
    news: recentNews(await newsIn($, root), now),
    forYou: forYou({ questions, reviews: data === null ? [] : await reviewsOf($, data), pullRequests, todo: parseToDo(stateMd) }),
    holds: parseHolds(stateMd),
    counts: {
      agents: (await read($, agents)).length,
      upNext: parseUpNext(stateMd).length,
      onlyYou: parseOnlyYou(stateMd).length,
      savedForLater: parseSavedForLater(stateMd).length,
    },
  })
}

/** The end of a turn of the orchestrator: a notification of what came up in it. */
async function notifyOfTurn($: EngineInterface): Promise<void> {
  const root = await repoRoot($)

  if (root !== null) {
    await notifyUser($, root, `${PANE_TITLE}: ${root.split('/').pop() ?? root}`)
  }
}

async function turnOn($: EngineInterface): Promise<void> {
  const wasOn = await isModeOn($)
  const root = await repoRoot($)

  await update($, isOn, () => true)
  await setStop($, null)
  startTimers($)
  await $.ui.open({ id: PANE, title: PANE_TITLE })
  await loadBriefing($)
  await Promise.all([refresh($), refreshAgents($), loadCandidates($), loadUpNextFolded($), loadAccepts($), loadButtons($)])

  if (!wasOn && root !== null) {
    await markPresent($, root)
  }
}

async function turnOff($: EngineInterface): Promise<void> {
  await update($, isOn, () => false)
  await setStop($, null)
  stopTimers()
  await setPending($, null)
  await $.ui.close({ id: PANE })
  await $.ui.close({ id: PLAN_PANE })
  await $.ui.close({ id: QUESTIONS_PANE })
  await $.ui.close({ id: SEE_PANE })
  stopPlanTimer()
}

/** `/orch plan [path]`: opens the named plan, or the one opened last in this repo (else its newest plan), in the Plan pane. */
async function openPlanCommand($: EngineInterface, named: string): Promise<string> {
  let path = named

  if (path === '') {
    const root = await repoRoot($)

    if (root === null) {
      return 'Not in a git repository, so there is no plans folder. Use /orch plan <path to a .md file>.'
    }

    const found = await planToOpen($, root)

    if (found === null) {
      return `No plan found in ${planDirOf(root)}: a plan starts with a line "Slug: <name>". /orch plan <path> opens any .md file.`
    }

    path = found
  }

  if (!isPlanPath(path)) {
    return 'A plan is a .md file: /orch plan [path].'
  }

  const opened = await openPlan($, path.trim())

  if (opened.view.error !== null) {
    return opened.view.error
  }

  return opened.isPlaced ? `Plan opened: ${path.trim()}` : `The Plan panel could not be seated now: ${path.trim()}`
}

/** Agent calls that asked for `isolation: "worktree"`, by tool call id, until their `agent.spawn` is seen. */
const worktreeCalls = new Set<string>()
/** How many agents the guard remembers; the oldest go first. */
const MAX_AGENT_HOMES = 200

/** The filesystem type that holds `path` (or its nearest existing parent), as `stat -f` names it; null where that cannot be read. */
async function fsTypeOf($: EngineInterface, path: string): Promise<string | null> {
  const run = await $.process
    .run(['sh', '-c', 'p="$1"; while [ ! -e "$p" ] && [ "$p" != / ]; do p="$(dirname "$p")"; done; stat -f -c %T "$p"', 'sh', path], { timeoutMs: 5_000 })
    .catch(() => null)
  const type = run !== null && run.exitCode === 0 ? run.stdout.trim() : ''

  return type === '' ? null : type
}

/** The warning for a command or an isolated agent that would put a worktree, target dir or TMPDIR on RAM; null when it would not. */
async function ramWarningFor($: EngineInterface, placements: ReturnType<typeof placementsOf>): Promise<string | null> {
  if (placements.length === 0) {
    return null
  }

  const types = new Map<string, string | null>()

  for (const { path } of placements) {
    types.set(path, await fsTypeOf($, path))
  }

  return ramWarningOf(placements, path => types.get(path) ?? null)
}

/** A tool result with one more reminder after it for the model; a refusal stays as it is. */
function withContext<T extends { deny?: unknown; context?: readonly string[] }>(result: T, text: string | null): T {
  return text === null || result.deny !== undefined ? result : { ...result, context: [...(result.context ?? []), text] }
}

/**
 * The directory a loop's Bash commands start in, as far as the hook can tell: the session's for the main loop. A subagent
 * has no cwd the hook can read, so it is what was learned when the agent started (`agentHomes`): null for one in a
 * worktree of its own. An agent not seen starting (before a reload) is an orch agent, which runs in a worktree of its own
 * (null), or something else, which is taken to run where the session does.
 */
async function bashStartDir($: EngineInterface, agentId: string | undefined): Promise<string | null> {
  const cwd = await $.session.cwd()

  if (agentId === undefined) {
    return cwd
  }

  const home = (await read($, agentHomes))[agentId]

  if (home !== undefined) {
    return home.isWorktree ? home.cwd : (home.cwd ?? cwd)
  }

  const known = (await $.agent.list().catch(() => [])).find(agent => agent.id === agentId)

  return known?.type.startsWith('orch:') ? null : cwd
}

/** Whether `dir` is in the main checkout of the session's repository (`root`), not in one of its linked worktrees. */
async function isMainCheckout($: EngineInterface, dir: string, root: string): Promise<boolean> {
  const run = await $.process
    .run(['git', '-C', dir, 'rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'], { timeoutMs: 5_000 })
    .catch(() => null)

  if (run === null || run.exitCode !== 0) {
    return false
  }

  const [gitDir, commonDir] = run.stdout.trim().split('\n')

  return gitDir !== undefined && gitDir === commonDir && repoRootOf(commonDir) === root
}

/**
 * The root-checkout guard: why a subagent's Bash command must not run, or null. The main loop is the orchestrator and
 * may set up the test checkout; a subagent that would switch, reset, stash, commit or pull in the main checkout may not.
 * What the hook sees is the loop (`agentId`, absent on the main one), the command and the session's directory, and the
 * directory the agent started in when it was seen starting; a directory it cannot resolve is never blocked.
 */
async function rootBlockFor($: EngineInterface, command: string, agentId: string | undefined): Promise<string | null> {
  if (agentId === undefined) {
    return null
  }

  const home = await $.env.get('HOME').catch(() => undefined)
  const actions = checkoutActionsOf(command, await bashStartDir($, agentId), home)

  if (actions.length === 0) {
    return null
  }

  const root = await repoRoot($)

  if (root === null) {
    return null
  }

  for (const { dir } of actions) {
    if (dir !== null && (await isMainCheckout($, dir, root))) {
      return rootBlockOf(command, root)
    }
  }

  return null
}

/** Remembers where a loop's agent runs; the oldest entries go past `MAX_AGENT_HOMES`. */
async function rememberAgentHome($: EngineInterface, agentId: string, home: AgentHome): Promise<void> {
  await update($, agentHomes, homes => {
    const kept = Object.entries(homes).filter(([id]) => id !== agentId)

    return Object.fromEntries([...kept.slice(-(MAX_AGENT_HOMES - 1)), [agentId, home]])
  })
}

/**
 * The opener's calls under way that save or try a button, by tool call id. A refusal by a permission rule and one by auto
 * mode both answer the call with an error, as a command that fails does; but only a call Claude Code lets through raises
 * `tool.run`, which sets `hasRun`. `isSavedText`: at that moment the file still held the script as it was saved.
 */
const openerCalls = new Map<string, OpenerCall>()
type OpenerCall = { hasRun: boolean; isSavedText: boolean; file?: Try['file'] }

/** One script of a button that the opener's Bash command tries. */
type Try = { root: string; set: ButtonSet; button: SavedButton; which: 'on' | 'off'; file: { path: string; text: string } }

/** A new opener starts a new test: the buttons of the one before go. Their files stay, as its cleanup files are still to be run. */
async function startButtons($: EngineInterface, opener: string): Promise<void> {
  const root = await repoRoot($)

  if (root !== null) {
    await update($, buttons, current => ({ ...current, [root]: { opener, buttons: [], closed: [], states: {} } }))
    await update($, buttonNote, () => null)
    await update($, buttonSeen, () => null)
    await storeButtons($, root)
  }
}

/**
 * Reads the buttons of this repo's test from the store, for a new session; what the session already has stays. A run that
 * this load did not start ended with the load or the session that did.
 */
async function loadButtons($: EngineInterface): Promise<void> {
  const root = await repoRoot($)

  if (root !== null) {
    const kept = buttonSetOf(await $.store.get(`buttons:${root}`).catch(() => null))
    const now = await $.clock.now()

    await update($, buttons, current => {
      const set = current[root] ?? kept

      return set === null ? current : { ...current, [root]: pressUnderWay === null ? withInterrupted(set, now) : set }
    })
    await endSwitches($)
  }
}

/** What orch-test-run noted last in a test folder. Its record is read, as a command of it would lock the folder. */
const notedIn = async ($: EngineInterface, folder: string): Promise<NotedRun | null> => notedRunOf(await readText($, recordPathOf(folder)))

/** The states of a set after what was noted in one test folder. */
const stillOnIn = ({ buttons: all, states }: ButtonSet, folder: string, noted: NotedRun | null): ButtonSet['states'] =>
  statesStillOn(
    all.filter(button => button.folder === folder),
    states,
    noted,
  )

/**
 * Shows a switch off once its app was started again or its test data replaced, whoever did that: the user, the orchestrator
 * or an agent. A press puts the switches right at its own end, so none is touched while it runs.
 */
async function endSwitches($: EngineInterface): Promise<void> {
  if (pressUnderWay !== null || (await isReplaced($))) {
    return
  }

  for (const [root, set] of Object.entries(await read($, buttons))) {
    const folders = new Set(set.buttons.filter(({ id }) => set.states[id]?.during !== undefined).map(({ folder }) => folder))

    for (const folder of folders) {
      const noted = await notedIn($, folder)

      if (stillOnIn(set, folder, noted) !== set.states) {
        await changeButtons($, root, set.opener, current => ({ ...current, states: stillOnIn(current, folder, noted) }))
      }
    }
  }
}

async function storeButtons($: EngineInterface, root: string): Promise<void> {
  try {
    await $.store.set(`buttons:${root}`, (await read($, buttons))[root])
  } catch {
    $.ui.toast('orch: could not remember the test buttons for the next session')
  }
}

/** The buttons an agent makes and the repo they are for: null for every agent but the last opener, and for the main session. */
async function buttonsOfOpener($: EngineInterface, agentId: string | undefined): Promise<{ root: string; set: ButtonSet } | null> {
  const [root, set] = Object.entries(await read($, buttons)).find(([, { opener }]) => opener === agentId) ?? []

  return root === undefined || set === undefined ? null : { root, set }
}

/** Changes the buttons of an opener, unless a newer one started meanwhile. */
async function changeButtons($: EngineInterface, root: string, opener: string, change: (set: ButtonSet) => ButtonSet): Promise<void> {
  await update($, buttons, current => {
    const set = current[root]

    return set?.opener === opener ? { ...current, [root]: change(set) } : current
  })
  await storeButtons($, root)
}

/** The states without that of a button whose scripts were saved or tried anew: what it did before says nothing about it now. */
const withoutState = (states: ButtonSet['states'], id: string): ButtonSet['states'] => Object.fromEntries(Object.entries(states).filter(([other]) => other !== id))

async function removeScripts($: EngineInterface, root: string, buttonId: string): Promise<void> {
  for (const path of scriptPathsOf(root, buttonId)) {
    await $.fs.remove(path).catch(() => undefined)
  }
}

/** Writes the scripts of a button in the place of any it had. Throws when that fails, or when a link would lead the write elsewhere. */
async function writeScripts($: EngineInterface, root: string, testFolder: string, button: TestButton): Promise<void> {
  const folder = buttonsDirOf(root)

  if ((await $.fs.stat(folder).catch(() => null))?.isLink === true) {
    throw new Error(`${folder} is a link`)
  }

  await removeScripts($, root, button.id)

  for (const which of ['on', 'off'] as const) {
    const text = button[which]
    const path = scriptPathOf(root, button, which)

    // Only a file that is not there: a write like that follows no link at the path.
    if (text !== null && !(await $.fs.write(path, scriptFileOf(text, testFolder), { ifVersion: 0 })).isSet) {
      throw new Error(`${path} is still there`)
    }
  }
}

const testRunOf = ($: EngineInterface): string => `${$.plugin.root}/bin/orch-test-run`

/**
 * What `orch-test-run show` answers for a test folder; null when it does not. It also checks the folder and the how-to's list:
 * it stops when the user did not approve that list, or when it changed since the folder was made.
 */
async function showTestFolder($: EngineInterface, root: string, folder: string): Promise<ProcessRunResult | null> {
  return $.process.run([testRunOf($), 'show', folder], { cwd: root, timeoutMs: SHOW_TIMEOUT_MS }).catch(() => null)
}

/** Serves `test_button`: checks the button the opener hands over, saves its scripts and says how to try them. */
async function saveButton($: EngineInterface, agentId: string | undefined, input: Readonly<Record<string, unknown>>): Promise<{ result: string } | { deny: string }> {
  const own = await buttonsOfOpener($, agentId)

  if (own === null) {
    return { deny: 'Only the orch:opener that prepares the test under way may save a button.' }
  }

  const { root, set } = own
  const { folder, button, problems } = handedOver(input)

  if (set.closed.some(refused => isClosedBy(refused, button))) {
    return { deny: `Not saved: this button or its case was refused by Claude Code before, so it stays closed for this test. ${reportOf(button)}` }
  }

  if (problems.length > 0) {
    return { deny: `Not saved:\n${problems.join('\n')}` }
  }

  if (set.buttons.filter(other => other.id !== button.id && countsWith(other, button)).length >= MAX_PER_CASE) {
    return { deny: `Not saved: a case has at most ${MAX_PER_CASE} buttons, and those without a case count as one case. Only a restart or refill without a case does not count.` }
  }

  const shown = await showTestFolder($, root, folder)

  if (shown === null || shown.exitCode !== 0) {
    return { deny: `Not saved: ${shown?.stderr.trim().split('\n').at(-1) || `no answer from orch-test-run show ${folder}`}` }
  }

  if (!isFolderOf(shown.stdout, folder, root)) {
    return { deny: `Not saved: ${folder} is not a test folder of ${root}.` }
  }

  const limits = { folder, testRun: testRunOf($), uses: usesOf(shown.stdout) }
  const refusals = (['on', 'off'] as const).flatMap(which => (button[which] === null ? [] : scriptRefusalsOf(button[which], limits).map(why => `${which}: ${why}`)))

  if (refusals.length > 0) {
    return { deny: `Not saved:\n${refusals.join('\n')}` }
  }

  // The try runs a file, so a permission rule on a command in that file would not see it there: the rules get the text here.
  for (const which of ['on', 'off'] as const) {
    const verdict = button[which] === null ? null : await $.tool.check({ tool: 'Bash', input: { command: button[which] } })

    if (verdict?.decision === 'deny') {
      return { deny: `Not saved: ${which}: ${verdict.reason ?? 'denied by a permission rule'}\n${await closeButton($, own, button)}` }
    }
  }

  const head = await $.process.run(['git', 'rev-parse', 'HEAD'], { cwd: root }).catch(() => null)

  if (head === null || head.exitCode !== 0) {
    return { deny: 'Not saved: cannot read the commit of the test checkout.' }
  }

  try {
    await writeScripts($, root, folder, button)
  } catch (error) {
    return { deny: `Not saved: ${error instanceof Error ? error.message : String(error)}` }
  }

  const saved: SavedButton = { ...button, folder, commit: head.stdout.trim(), isOnTried: false, triedAt: null }

  await changeButtons($, root, set.opener, current => ({
    ...current,
    buttons: current.buttons.some(({ id }) => id === saved.id) ? current.buttons.map(other => (other.id === saved.id ? saved : other)) : [...current.buttons, saved],
    states: withoutState(current.states, saved.id),
  }))

  const commands = (['on', 'off'] as const).filter(which => button[which] !== null).map(which => tryCommandOf(testRunOf($), scriptPathOf(root, button, which)))

  return { result: `Saved, but not a button yet. Run exactly this with Bash, once and in the foreground:\n${commands.join('\nand when that succeeded:\n')}` }
}

/** What the opener puts in its report for a button Claude Code refused. */
const reportOf = (button: ClosedButton): string => `Do not try it another way. Report "no button: ${button.case || button.label}: refused"; the step stays a text step for the user.`

/** Closes a button Claude Code refused, with its case: every button of that case goes, and `saveButton` takes no new one. */
async function closeButton($: EngineInterface, { root, set }: { root: string; set: ButtonSet }, { id, label, case: caseName, does }: ClosedButton): Promise<string> {
  const refused = { id, label, case: caseName, does }

  await changeButtons($, root, set.opener, current => ({
    ...current,
    buttons: current.buttons.filter(button => !isClosedBy(refused, button)),
    closed: [...current.closed, refused],
  }))

  // Only a saved button has files, and only its id is known to be a file name. A cleanup file left there would be run later.
  if (set.buttons.some(button => button.id === id)) {
    await removeScripts($, root, id)
  }

  return `orch: Claude Code refused this, so the button "${label}" and its case are closed for this test. ${reportOf(refused)}`
}

/** The script a Bash command tries: the exact command `saveButton` gave the opener for it, and no other. */
async function tryOf($: EngineInterface, agentId: string | undefined, command: string): Promise<Try | null> {
  const own = await buttonsOfOpener($, agentId)

  if (own === null) {
    return null
  }

  const tries = own.set.buttons.flatMap(button =>
    (['on', 'off'] as const).map(which => ({ ...own, button, which, file: { path: scriptPathOf(own.root, button, which), text: scriptFileOf(button[which] ?? '', button.folder) } })),
  )

  return tries.find(({ button, which, file }) => button[which] !== null && command.trim() === tryCommandOf(testRunOf($), file.path)) ?? null
}

/** Notes a try that ran, and says what it came to. A failed one may be repeated, or the button saved anew. */
async function recordTry($: EngineInterface, { root, set, button, which }: Try, failure: string | null): Promise<string> {
  const at = failure === null ? await $.clock.now() : null
  const tried = afterTry(button, which, at)

  // The button may have been saved anew while this one ran.
  await changeButtons($, root, set.opener, current => ({
    ...current,
    buttons: current.buttons.map(other => (other.id === button.id && other.on === button.on && other.off === button.off ? tried : other)),
    states: withoutState(current.states, button.id),
  }))

  if (failure !== null) {
    return `orch: this does not count as a try of "${button.label}": ${failure}.`
  }

  if (tried.triedAt !== null) {
    return `orch: "${button.label}" is a button now.`
  }

  return which === 'on'
    ? `orch: the "on" of "${button.label}" counts. Now its "off": ${tryCommandOf(testRunOf($), scriptPathOf(root, button, 'off'))}`
    : `orch: this does not count as a try of "${button.label}": try its "on" first, then its "off".`
}

/**
 * Runs one script of a button, as the user and unchecked: the text that was tried, from the repo root. Its child is a stream,
 * as leaving that ends the script with all it started, while an app it put in a session of its own lives on. A script that is
 * over time is left, and so is one whose load was replaced: the newer load shows it as interrupted.
 */
async function runScript($: EngineInterface, root: string, button: SavedButton, which: 'on' | 'off'): Promise<ButtonRun> {
  const until = (await $.clock.now()) + RUN_LIMIT_MS
  const watch: { timer?: Timer; isOver: boolean } = { isOver: false }
  const stopped = new Promise<string>(resolve => {
    // `after` and not `every`: that one stops at a reload, while the old load and its script can live on for a while.
    const checkLater = (): void => {
      watch.timer = $.clock.after(RUN_CHECK_EVERY_MS, () => background(check()))
    }
    const check = async (): Promise<void> => {
      const reason = (await isReplaced($)) ? 'interrupted' : (await $.clock.now()) >= until ? TOO_LONG : null

      if (reason !== null) {
        resolve(reason)
      } else if (!watch.isOver) {
        checkLater()
      }
    }

    checkLater()
  })
  let output = ''
  let isOk = false

  try {
    const script = $.process.spawn({ argv: pressCommandOf(button[which] ?? ''), cwd: root, env: testVariablesOf(button.folder) })

    for (;;) {
      const step = await Promise.race([script.next(), stopped])

      if (typeof step === 'string') {
        output += `\n${step}`
        background(script.return(undefined as never).then(() => undefined))
        break
      }

      if (step.done === true) {
        isOk = step.value.code === 0
        break
      }

      output = (output + step.value.text).slice(-MAX_OUTPUT_CHARACTERS)
    }
  } catch (error) {
    output += `\n${error instanceof Error ? error.message : String(error)}`
  } finally {
    watch.isOver = true
    watch.timer?.cancel()
  }

  return { at: await $.clock.now(), isOk, output: keptOutputOf(output) }
}

/** Runs what a press of a button asks for: a switch its "off" when it is on. A refill first turns off what lives outside the app and its data, and stops when that fails. */
async function runPress($: EngineInterface, root: string, { opener, buttons: all, states }: ButtonSet, button: SavedButton): Promise<void> {
  const changeStates = (change: (set: ButtonSet) => ButtonSet['states']): Promise<void> => changeButtons($, root, opener, set => ({ ...set, states: change(set) }))
  const start = (id: string): Promise<void> => changeStates(set => ({ ...set.states, [id]: { ...(set.states[id] ?? NEW_BUTTON_STATE), isRunning: true } }))
  const end = async (pressed: SavedButton, run: ButtonRun): Promise<void> => {
    // The newer load noted the run as interrupted, and may have started another one since.
    if (!(await isReplaced($))) {
      const noted = await notedIn($, pressed.folder)

      await changeStates(set => stillOnIn({ ...set, states: statesAfterRun(pressed, set.buttons, set.states, run, noted) }, pressed.folder, noted))
    }
  }

  await start(button.id)

  for (const other of switchesToTurnOff(button, all, states)) {
    await start(other.id)

    const run = await runScript($, root, other, 'off')

    await end(other, run)

    if (!run.isOk) {
      return end(button, { ...run, output: `${other.label} did not turn off: ${lastLineOf(run.output)}` })
    }
  }

  await end(button, await runScript($, root, button, button.off !== null && states[button.id]?.onSince != null ? 'off' : 'on'))
}

/** A press of a test button. Nothing runs while another press does, or when the test checkout is not at the commit the button was made for. */
async function pressButton($: EngineInterface, root: string, id: string): Promise<void> {
  const set = (await read($, buttons))[root]
  const button = set?.buttons.find(item => item.id === id)

  if (set === undefined || button === undefined) {
    return
  }

  if (pressUnderWay !== null) {
    const text = `still running: ${pressUnderWay}`

    await update($, buttonNote, () => ({ id, text }))

    return
  }

  pressUnderWay = button.label

  try {
    await showStatus($)

    const head = await $.process.run(['git', 'rev-parse', 'HEAD'], { cwd: root }).catch(() => null)
    const refusal = head === null || head.exitCode !== 0 ? 'cannot read the commit of the test checkout' : head.stdout.trim() !== button.commit ? CHECKOUT_MOVED : null

    await update($, buttonNote, () => (refusal === null ? null : { id, text: refusal }))

    if (refusal === null) {
      await runPress($, root, set, button)
      await update($, buttonNote, () => null)
    }
  } finally {
    pressUnderWay = null

    // A newer load has presses of its own.
    if (!(await isReplaced($))) {
      await showStatus($)
    }
  }
}

/**
 * Opens the "see" pane on a button. The press has to wait for this: a pane opened once the press is over counts as one the user
 * did not ask for, and a terminal under 144 columns does not show those. The how-to's list is read behind it.
 */
async function seeButton($: EngineInterface, root: string, button: SavedButton): Promise<void> {
  await update($, buttonSeen, () => ({ root, id: button.id, howTo: null }))
  background(readHowTo($, root, button))

  try {
    if (!(await $.ui.open({ id: SEE_PANE, title: SEE_TITLE })).isPlaced) {
      $.ui.toast('orch: the Test button pane could not be shown now')
    }
  } catch {
    $.ui.toast('orch: could not open the Test button pane')
  }
}

/** Reads the list of the how-to that the scripts of a button run on, for the "see" pane. */
async function readHowTo($: EngineInterface, root: string, button: SavedButton): Promise<void> {
  const shown = await showTestFolder($, root, button.folder)
  const howTo = shown === null ? 'no answer from orch-test-run' : shown.exitCode === 0 ? listOf(shown.stdout) : lastLineOf(shown.stderr)

  await update($, buttonSeen, current => (current?.id === button.id && current.root === root ? { ...current, howTo } : current))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    // A claim that cannot be written leaves an older load running, as before.
    await update($, loadId, () => LOAD_ID).catch(() => undefined)
    await $.command.register({
      name: 'orch',
      description:
        'Orchestrator mode: /orch turns it on, /orch off, /orch stop [now], /orch continue, /orch agents <N|edge>, /orch panel, /orch plan [path], /orch refresh; /orch briefing, /orch questions and /orch testcases print how things stand',
      argumentHint: '[off|stop [now]|continue|agents <N|edge>|panel|plan [path]|refresh|briefing|questions|testcases]',
    })
    await $.tool.register(PLAN_TOOL)
    await $.tool.register(BUTTON_TOOL)
    await $.tool.register(SAFE_TO_QUIT_TOOL)
    await $.tool.register(NEWS_TOOL)

    // A reload drops the timer of a plan pane that stayed open, and a view it kept can be from before plans had versions.
    if ((await $.ui.panes().catch(() => [])).some(pane => pane.id === PLAN_PANE)) {
      const { path = null } = (await read($, plan)) ?? {}

      if (path !== null && (await planInPane($)) === null) {
        const view = await readPlan($, path, null)

        await update($, plan, () => view)
      }

      startPlanTimer($)
    }

    if (await isModeOn($)) {
      startTimers($)
      background(refresh($))
      background(refreshAgents($))
      void loadUpNextFolded($)
      void loadAccepts($)
      void loadButtons($)
      background(loadBriefing($))
    }

    return next(e)
  })

  on('command.run', { command: 'orch' }, async ($, e) => {
    // `/orch plan [path]` keeps the case of the path, so it is read before the argument is lowercased.
    const planArg = /^plan(?:\s+(.*))?$/i.exec(e.args.trim())

    if (planArg !== null) {
      return { text: await openPlanCommand($, planArg[1]?.trim().replace(/^(["'])(.*)\1$/, '$2') ?? '') }
    }

    const arg = e.args.trim().toLowerCase()

    if (arg === 'off') {
      if (!(await isModeOn($))) {
        return { text: 'Orchestrator mode is already off.' }
      }

      await turnOff($)

      return {
        text: 'Orchestrator mode off.',
        context: ['The orch mod turned orchestrator mode off. Work normally again; the orch:* agents are gone.'],
      }
    }

    // For the user alone: the text goes in no request to the model, and no turn starts. During a turn the command waits until it
    // ends, as a command does that is not registered `immediate`: one answered in a turn has its text in that turn's requests.
    if (arg === 'briefing' || arg === 'questions' || arg === 'testcases') {
      return { text: await printed($, arg), isTextDisplayOnly: true }
    }

    if (arg === 'panel' || arg === 'refresh') {
      if (!(await isModeOn($))) {
        return { text: 'Orchestrator mode is off. Run /orch to turn it on.' }
      }

      await $.ui.open({ id: PANE, title: PANE_TITLE })
      await Promise.all([refresh($), refreshAgents($)])

      return { text: arg === 'panel' ? 'Panel opened.' : 'Panel refreshed.' }
    }

    // Stopping leaves the mode on: the model does the work (agents awaited, or stopped with `now`; state.md written) and
    // calls `safe_to_quit`, which puts it on the status line.
    const stopArg = /^stop(\s+now)?$/.exec(arg)

    if (stopArg !== null) {
      if (!(await isModeOn($))) {
        return { text: 'Orchestrator mode is off, so there is nothing to stop. /orch continue picks the saved work up.' }
      }

      const isNow = stopArg[1] !== undefined

      await setStop($, { isNow, at: await $.clock.now(), handover: null, lastChange: null, isSafe: false })
      startCommandTurn($, isNow ? '/orch stop now' : '/orch stop', isNow ? STOP_NOW_PROMPT : STOP_PROMPT)

      return {
        text: isNow
          ? `Stopping now: the agents, merges and watchers are stopped as they are, and state.md records what is pushed and what is not. Then the status line shows "${SAFE_TO_QUIT}".`
          : `Stopping: the agents finish their jobs, then state.md becomes a full handover. Then the status line shows "${SAFE_TO_QUIT}".`,
        context: [stopContextOf($.plugin.root, isNow)],
      }
    }

    // Continuing is `/orch` (the rules ride along only when the mode was off) plus the steps that pick the work up.
    if (arg === 'continue') {
      const wasOn = await isModeOn($)
      await turnOn($)
      const context = [...(wasOn ? [] : [await rulesContext($)]), continueContextOf($.plugin.root)]
      startCommandTurn($, '/orch continue', CONTINUE_PROMPT)

      return { text: wasOn ? 'Continuing.' : 'Orchestrator mode on. Continuing.', context }
    }

    // The setting lives in state.md, where the model records it and the panel reads it; the mod hands over the note.
    const agentsArg = /^agents(?:\s+(.*))?$/.exec(arg)

    if (agentsArg !== null) {
      const value = agentsArg[1] ?? ''
      const limit = value === 'edge' ? 'edge' : /^[1-9]\d*$/.test(value) ? Number(value) : null

      if (limit === null) {
        const said = value === '' ? 'No agent count given.' : `"${value}" is no agent count.`

        return { text: `${said} Use /orch agents <N> (1 or more) or /orch agents edge.` }
      }

      if (!(await isModeOn($))) {
        return { text: `Orchestrator mode is off. Run /orch first, then /orch agents ${limit}.` }
      }

      startCommandTurn($, `/orch agents ${limit}`, AGENTS_PROMPT)

      return {
        text: limit === 'edge' ? 'Agents: edge, paced to the usage windows.' : `Agents: at most ${limit} at once.`,
        context: [agentsContextOf($.plugin.root, limit)],
      }
    }

    if (arg !== '' && arg !== 'on') {
      return {
        text: `Unknown argument "${arg}". Use /orch, /orch off, /orch stop [now], /orch continue, /orch agents <N|edge>, /orch panel, /orch plan, /orch refresh, /orch briefing, /orch questions or /orch testcases.`,
      }
    }

    const wasOn = await isModeOn($)
    await turnOn($)
    const context = [await rulesContext($)]
    startCommandTurn($, `/orch ${arg}`.trim(), ON_PROMPT)

    return { text: wasOn ? 'Orchestrator mode is on; rules reloaded.' : 'Orchestrator mode on.', context }
  })

  // The orch:* agent types exist only while the mode is on.
  on('agent.offer', async ($, e, next) => {
    if (!e.agent.startsWith('orch:') || (await isModeOn($))) {
      return next(e)
    }

    return { isOffered: false }
  }).catch(($, e, next) => (next.called || !e.agent.startsWith('orch:') ? next(e) : { isOffered: false }))

  // The rules forbid commit trailers and PR footers; while the mode is on, nobody is told to add them.
  on('attribution.text', async ($, e, next) => {
    if ((e.kind === 'commit' || e.kind === 'pr') && (await isModeOn($))) {
      return { text: '' }
    }

    return next(e)
  })

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    // Only the orchestrator's own dispatches count: not a subagent's, and not an Agent call another plugin's hook raised.
    if (e.tool === 'Agent' && e.agentId === undefined && isOwnDispatch(next.origin) && (await isModeOn($))) {
      try {
        await recordDispatch($, e.prompt, e.subagent_type ?? 'general-purpose')
      } catch {
        // Counting briefs is a nicety; the dispatch goes on regardless.
      }
    }

    // An isolated agent gets a worktree under the repo root: warn the caller when that is RAM, and tell `agent.spawn` below.
    let warning: string | null = null

    if (e.tool === 'Agent' && e.isolation === 'worktree') {
      if (worktreeCalls.size >= MAX_AGENT_HOMES) {
        worktreeCalls.clear()
      }

      worktreeCalls.add(e.tool_use_id)

      try {
        const root = (await isModeOn($)) ? await repoRoot($) : null

        warning = root === null ? null : await ramWarningFor($, [{ what: 'worktree', path: `${root}/.claude/worktrees` }])
      } catch {
        // A warning is a nicety; the dispatch goes on regardless.
      }
    }

    const result = await next(e)

    if (await isModeOn($)) {
      background(refreshAgents($))
    }

    return withContext(result, warning)
  })

  // A message typed into an orch agent's transcript view resumes that agent, not the orchestrator: the first send
  // is held with a warning, and the same message sent again soon after goes through. A new agent is noted for the
  // root-checkout guard: the directory it was given, or a worktree of its own. New or resumed, an agent at work does
  // what the handover of a stop does not know.
  on('agent.spawn', async ($, e, next) => {
    if (e.resume !== undefined && isTypedToOrchAgent(e, next.origin)) {
      const sent = sendOrHold(heldMessages, e.resume.agentId, e.prompt, await $.clock.now())

      heldMessages = sent.held

      if (!sent.isSent) {
        return { deny: TYPED_TO_AGENT_WARNING }
      }
    }

    const isIsolated = worktreeCalls.delete(e.tool_use_id)
    const started = await next(e)

    if (started.deny === undefined) {
      if (started.agentId !== undefined) {
        startedAgents.add(started.agentId)
      }

      await noteChange($, `agent "${e.description}" started`)
    }

    if (e.resume === undefined && started.deny === undefined && started.agentId !== undefined) {
      const parent = e.parentAgentId === undefined ? undefined : (await read($, agentHomes))[e.parentAgentId]

      await rememberAgentHome($, started.agentId, {
        cwd: e.cwd ?? parent?.cwd ?? null,
        isWorktree: isIsolated || (parent?.isWorktree ?? false),
      })

      if (e.subagentType === 'orch:opener') {
        await startButtons($, started.agentId)
      }
    }

    return started
  })

  // An agent that enters a worktree runs there from then on; one that leaves it is back where it started.
  on('tool.call', { tool: 'EnterWorktree' }, async ($, e, next) => {
    const result = await next(e)

    if (e.agentId !== undefined && e.tool === 'EnterWorktree' && result.deny === undefined && result.isError !== true) {
      await rememberAgentHome($, e.agentId, { cwd: e.path ?? null, isWorktree: true })
    }

    return result
  })

  on('tool.call', { tool: 'ExitWorktree' }, async ($, e, next) => {
    const result = await next(e)

    if (e.agentId !== undefined && result.deny === undefined && result.isError !== true) {
      await rememberAgentHome($, e.agentId, { cwd: null, isWorktree: false })
    }

    return result
  })

  // Two guards on Bash while the mode is on. A subagent may not change the main checkout, the user's test checkout (the
  // main loop is the orchestrator, which sets it up). Any loop is warned, not stopped, when its command puts a worktree,
  // a cargo target dir or TMPDIR on RAM. A guard that fails lets the command through.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    if (e.tool !== 'Bash' || !(await isModeOn($))) {
      return next(e)
    }

    let warning: string | null = null

    if (e.agentId !== undefined && approvesTestRun(e.command)) {
      return { deny: APPROVE_BLOCK }
    }

    try {
      const blocked = await rootBlockFor($, e.command, e.agentId)

      if (blocked !== null) {
        return { deny: blocked }
      }

      const home = await $.env.get('HOME').catch(() => undefined)

      warning = await ramWarningFor($, placementsOf(e.command, await bashStartDir($, e.agentId), home))
    } catch {
      // A guard is a safety net, not a gate: the command goes on.
    }

    const result = await next(e)

    await noteTaskStart($, (result.result as { backgroundTaskId?: string } | undefined)?.backgroundTaskId, e.agentId)

    return withContext(result, warning)
  })

  // The opener hands over the buttons of the test. The tool answers at `tool.run`, behind the permission check, so that
  // check sees the whole script; this hook only closes the button when it refuses.
  on('tool.call', { tool: 'mcp__orch__test_button' }, async ($, e, next) => {
    const own = await buttonsOfOpener($, e.agentId)

    if (own === null) {
      return next(e)
    }

    const call: OpenerCall = { hasRun: false, isSavedText: false }

    openerCalls.set(e.tool_use_id, call)

    const answer = await next(e).finally(() => openerCalls.delete(e.tool_use_id))

    return call.hasRun ? answer : withContext(answer, await closeButton($, own, handedOver(e as unknown as Record<string, unknown>).button))
  })

  on('tool.run', { tool: 'mcp__orch__test_button' }, async ($, e) => {
    const call = openerCalls.get(e.tool_use_id)

    if (call !== undefined) {
      call.hasRun = true
    }

    return saveButton($, e.agentId, e as unknown as Record<string, unknown>)
  })

  // The opener tries each script once with its own Bash, under the normal permission check. A press later has no such
  // check, so a script that was refused here, or did not succeed as it was saved, is no button.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const tried = e.tool === 'Bash' ? await tryOf($, e.agentId, e.command) : null

    if (tried === null) {
      return next(e)
    }

    const call: OpenerCall = { hasRun: false, isSavedText: false, file: tried.file }

    openerCalls.set(e.tool_use_id, call)

    const answer = await next(e).finally(() => openerCalls.delete(e.tool_use_id))

    if (!call.hasRun) {
      return withContext(answer, await closeButton($, tried, tried.button))
    }

    const { backgroundTaskId, interrupted } = (answer.isError === true ? {} : (answer.result ?? {})) as { backgroundTaskId?: string; interrupted?: boolean }
    const failure = !call.isSavedText
      ? `${tried.file.path} changed since it was saved; save the button again`
      : backgroundTaskId !== undefined
        ? 'it ran in the background'
        : answer.deny !== undefined || answer.isError === true || interrupted === true
          ? 'it failed'
          : null

    return withContext(answer, await recordTry($, tried, failure))
  })

  on('tool.run', { tool: 'Bash' }, async ($, e, next) => {
    const call = openerCalls.get(e.tool_use_id)

    if (call?.file !== undefined) {
      call.hasRun = true
      call.isSavedText = (await readText($, call.file.path)) === call.file.text
    }

    return next(e)
  })

  on('tool.call', { tool: 'mcp__orch__news' }, async ($, e) => takeNews($, e.agentId, e as unknown as Record<string, unknown>))

  // The orchestrator opens a feature plan in the Plan pane with this tool.
  on('tool.call', { tool: 'mcp__orch__open_plan' }, async ($, e) => {
    const path = (e as unknown as { path?: unknown }).path

    if (!isPlanPath(path)) {
      return { deny: 'path must be the absolute path of the plan, a .md file.' }
    }

    const opened = await openPlan($, path.trim())

    return opened.view.error === null ? { result: planOpenedText(path.trim(), opened, opened.view.isAccepted) } : { deny: opened.view.error }
  })

  on('tool.call', { tool: 'Monitor' }, async ($, e, next) => {
    const result = await next(e)

    await noteTaskStart($, (result.result as { taskId?: string } | undefined)?.taskId, e.agentId)

    return result
  })

  on('tool.call', { tool: 'TaskStop' }, async ($, e, next) => {
    const result = await next(e)

    if (e.tool === 'TaskStop' && result.deny === undefined && result.isError !== true) {
      await noteTaskEnd($, e.task_id ?? e.shell_id ?? 'of the session', 'was stopped')
    }

    return result
  })

  // The engine tells the model that an agent or a background task is done, possibly after it wrote state.md.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind === 'task-notification') {
      await noteTaskEnd($, notifiedTaskOf(e.text) ?? 'of the session', 'reported')
    }

    return next(e)
  })

  // The orchestrator completes a stop with this tool; the end of the turn, below, puts "It's safe to quit" on the status line.
  on('tool.call', { tool: 'mcp__orch__safe_to_quit' }, async ($, e) =>
    e.agentId === undefined ? await takeHandover($) : { deny: 'Only the orchestrator completes a stop.' },
  )

  on('classic.Stop', async ($, e, next) => {
    const result = await next(e)

    // Another hook keeps the turn going: this is not its end.
    if (result.block !== undefined) {
      return result
    }

    const left = await settleStop($, e.background_tasks ?? [])

    return left === null ? result : { ...result, block: left }
  })

  // A session that ends (/clear too) takes its stop along: the next one says nothing of an old handover.
  on('session.end', async ($, e, next) => {
    await setStop($, null).catch(() => undefined)

    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    isInTurn = isInTurn || e.agentId === undefined

    // Quitting would cut the turn short, and what it does may outdate the handover: its end looks again.
    if (e.agentId === undefined) {
      const current = await read($, stop)

      if (current !== null && current.isSafe) {
        await changeStop($, now => ({ ...now, isSafe: false }))
      }
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)

    if (e.agentId !== undefined && (await isAgent($, e.agentId))) {
      await noteChange($, `agent ${e.agentId} finished`)
    }

    if (e.agentId === undefined) {
      await followPlan($).catch(() => undefined)
      isInTurn = false
      turnVersion = null

      if (await isModeOn($)) {
        background(notifyOfTurn($))
      }
    }

    if (e.agentId === undefined && (await isModeOn($)) && (await $.clock.now()) - lastRefreshAt > TURN_REFRESH_GAP_MS) {
      background(refresh($))
    }

    return result
  })

  // Compaction drops the rules the command handed over; remind the model where they are.
  on('session.append', { door: 'compaction' }, async ($, e, next) => {
    const result = await next(e)

    if (e.agentId === undefined && (await isModeOn($))) {
      const text = compactionReminderOf($.plugin.root, await walkthroughInstalled($))

      $.clock.after(100, () => {
        void $.session.append({ message: { type: 'user', content: [{ type: 'text', text }] } })
      })
    }

    return result
  })

  // The Plan pane: the newest version of a plan, read-only, or an older one with what the next one changed in it, with the user's
  // comments in between, and the Feedback field, Send and Accept below it. On the terminal only the plan scrolls, so the field and the buttons stay in view, and the
  // focus a click gives the Feedback button moves nothing. The other surfaces scroll the whole pane to the element with the
  // focus, so there the buttons work by hotkey alone.
  on('ui.render', { component: 'Pane', requestId: PLAN_PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Button, Markdown } = elements

    const isTerminal = e.surface === 'terminal'

    if (isTerminal) {
      planRow = e.props.scroll.offset
    }

    // A surface without text input (the phone app) can read, accept and send the comments made elsewhere, but not write.
    const Input = e.surface !== 'mobile' && 'Input' in elements ? elements.Input : undefined
    const view = await planInPane($)

    if (view === null) {
      return <Text dimColor>No plan open. /orch plan opens the last one.</Text>
    }

    if (view.error !== null) {
      return (
        <Box flexDirection="column">
          <Text dimColor wrap="wrap">
            {view.path}
          </Text>
          <Text color="error" wrap="wrap">
            {view.error}
          </Text>
        </Box>
      )
    }

    const rows = planRowsOf(view)
    const changeCount = changeCountOf(rows)
    const isDiff = view.from !== view.to
    const next = view.versions.find(version => version > view.to)
    const { comments, writing } = (await read($, planNotes))[view.path] ?? NO_NOTES
    const offer = await read($, planOffer)
    const doubt = acceptDoubt(view, comments.length)
    const isAsking = (await read($, planAsksAccept)) && doubt !== null && !view.isAccepted
    const commentCard = (comment: PlanComment) => (
      <Box flexDirection="column" borderStyle="round" borderColor="claude" paddingX={1}>
        <Text dimColor wrap="truncate-end">
          {`${comment.version === view.to ? '' : `v${comment.version}: `}“${shortOf(comment.quote, 200)}”`}
        </Text>
        {spotOf(rows, comment) === null && (
          <Text color="warning" wrap="wrap">
            {`v${view.to} does not have this text.`}
          </Text>
        )}
        <Text wrap="wrap">{comment.text}</Text>
        {Input !== undefined && (
          <Box flexDirection="row" columnGap={2}>
            <Button key={`edit-comment-${comment.id}`} label="Edit" plain dimColor onPress={() => void writeComment($, view.path, comment)} />
            <Button
              key={`delete-comment-${comment.id}`}
              label="Delete"
              plain
              dimColor
              onPress={() => void updateNotes($, view.path, notes => ({ ...notes, comments: notes.comments.filter(({ id }) => id !== comment.id) }))}
            />
          </Box>
        )}
      </Box>
    )
    const versionButton = (version: number) => {
      const button = { key: `version-${version}`, hotkey: version < 10 ? String(version) : undefined, onPress: () => void showVersion($, version) }

      return version > view.opened ? (
        <Button {...button} label={`v${version} is new`} variant="primary" />
      ) : (
        <Button {...button} label={`${version === view.from ? '● ' : ''}v${version}`} plain />
      )
    }
    const changesLabel = `v${view.from} → v${view.to}: ${planChange === null ? `${changeCount} change${changeCount === 1 ? '' : 's'}` : `change ${planChange + 1} of ${changeCount}`}`
    const header = (
      <Box flexDirection="column">
        <Text dimColor wrap="wrap">
          {view.path}
        </Text>
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          {view.versions.map(versionButton)}
        </Box>
        {isDiff ? (
          <Box flexDirection="row" columnGap={2}>
            <Text>{changesLabel}</Text>
            {changeCount > 0 && <Button key="previous-change" label="Previous" hotkey="p" plain onPress={() => void goToChange($, -1)} />}
            {changeCount > 0 && <Button key="next-change" label="Next" hotkey="n" plain onPress={() => void goToChange($, 1)} />}
          </Box>
        ) : (
          <Text wrap="truncate-end">
            {next !== undefined
              ? `v${view.to} shows what v${next} changed, v${newestOf(view)} the plan alone.`
              : view.versions.length > 1
                ? 'An older version shows what the next one changed.'
                : ' '}
          </Text>
        )}
      </Box>
    )
    // A row of the diff: the old text after a `-`, the new text after a `+`, and the words that differ in a reworded one marked.
    const diffRow = ({ side, block, parts }: DiffRow, indent: number) => {
      const name = side === 'old' ? 'diffRemoved' : 'diffAdded'

      return (
        <Box flexDirection="row" backgroundColor={side === 'both' ? undefined : name}>
          <Box flexShrink={0} width={2}>
            <Text>{side === 'both' ? '  ' : side === 'old' ? '- ' : '+ '}</Text>
          </Box>
          <Box flexGrow={1} flexShrink={1} paddingLeft={indent}>
            <Text wrap="wrap" bold={block.kind === 'heading'}>
              {block.marker === '' ? '' : `${block.marker} `}
              {parts.map((part, at) => (
                <Text>
                  {at === 0 ? '' : ' '}
                  {part.isChanged ? <Text backgroundColor={`${name}Word`}>{part.text}</Text> : part.text}
                </Text>
              ))}
            </Text>
          </Box>
        </Box>
      )
    }
    const pieces = piecesOf(rows, view.text, comments)
    const body = (
      <Box flexDirection="column" overflowY="scroll" paddingRight={1}>
        <Box key={`place-${planPlace}`} position="absolute" top={planPlace} width={1} height={1} />
        {pieces.map(({ text, row, indent, isApart, comments: own }, at) => {
          const change = row?.change ?? null

          return (
            <Box flexDirection="column" marginTop={isApart ? 1 : 0}>
              {change !== null && change !== pieces[at - 1]?.row?.change && (
                // Where Next and Previous scroll to: a little above the change, so what it is in shows too.
                <Box key={`change-${change}`} position="absolute" top={-3} width={1} height={1} />
              )}
              {row !== null && diffRow(row, indent)}
              {text !== '' && (
                <Box flexDirection="column" paddingLeft={indent + (isDiff ? 2 : 0)}>
                  <Markdown text={text} />
                </Box>
              )}
              {own.map(comment => commentCard(comment))}
            </Box>
          )
        })}
      </Box>
    )
    const field =
      Input === undefined ? (
        <Text dimColor>Write feedback from a terminal or the desktop app.</Text>
      ) : (
        <Input
          key="feedback"
          label="Feedback"
          placeholder="What should change? Enter sends it to the orchestrator, with your comments"
          value={planTexts[view.path]?.feedback ?? ''}
          submitLabel="send"
          onInput={(value: string) => setPlanText(view.path, 'feedback', value)}
          onSubmit={(value: string) => {
            setPlanText(view.path, 'feedback', value)
            void sendFeedback($)
          }}
        />
      )
    const buttons = (
      <Box flexDirection="row" columnGap={2}>
        {Input !== undefined && (
          <Button
            key="go-feedback"
            label="Feedback"
            hotkey="f"
            plain
            autoFocus={isTerminal ? true : undefined}
            onPress={() => void focusInPlan($, 'feedback')}
          />
        )}
        {(Input !== undefined || comments.length > 0) && (
          <Button
            key="send-feedback"
            label={comments.length === 0 ? 'Send' : `Send (${comments.length} comment${comments.length === 1 ? '' : 's'})`}
            hotkey="s"
            variant={comments.length === 0 ? 'secondary' : 'primary'}
            onPress={() => void sendFeedback($)}
          />
        )}
        {view.isAccepted ? (
          <Text color="success" bold>
            Accepted
          </Text>
        ) : (
          <Button key="accept" label="Accept" hotkey="a" variant={comments.length === 0 ? 'primary' : 'secondary'} onPress={() => void acceptPlan($)} />
        )}
      </Box>
    )
    const question = isAsking && (
      <Box flexDirection="row" columnGap={2}>
        <Text color="warning">{`${doubt} Accept anyway?`}</Text>
        <Button key="accept-no" label="Cancel" onPress={() => void update($, planAsksAccept, () => false)} />
        <Button key="accept-yes" label="Accept anyway" onPress={() => void acceptPlan($, true)} />
      </Box>
    )
    const selection = (
      <Box flexDirection="column">
        {Input !== undefined && offer !== null && offer.count === 1 && (
          <Box flexDirection="row" columnGap={1}>
            <Box flexShrink={0}>
              <Button key="comment" label="Comment" hotkey="c" variant="primary" onPress={() => void writeComment($, view.path, { id: null, quote: offer.quote, version: offer.isOld ? view.from : view.to, section: offer.section, line: offer.line })} />
            </Box>
            <Text wrap="truncate-end">{`on “${shortOf(offer.quote, 200)}”`}</Text>
          </Box>
        )}
        {Input !== undefined && offer !== null && offer.count > 1 && (
          <Text color="warning" wrap="wrap">
            {`“${shortOf(offer.quote, 40)}” is in the plan ${offer.count} times: select more of the text around it to comment on it.`}
          </Text>
        )}
        {isTerminal && offer === null && (
          <Text dimColor wrap="wrap">
            {e.viewport?.isFullscreen === false
              ? 'Commenting on selected text needs the fullscreen terminal (/tui fullscreen).'
              : 'Select text in the plan to comment on it.'}
          </Text>
        )}
      </Box>
    )
    const writer = Input !== undefined && writing !== null && (
      <Box flexDirection="column">
        <Text dimColor wrap="truncate-end">{`On “${shortOf(writing.quote, 200)}”`}</Text>
        <Input
          key="comment-text"
          label="Comment"
          placeholder="Enter keeps it here until you send"
          value={planTexts[view.path]?.comment ?? comments.find(({ id }) => id === writing.id)?.text ?? ''}
          submitLabel="keep"
          onInput={(value: string) => setPlanText(view.path, 'comment', value)}
          onSubmit={(value: string) => void saveComment($, view.path, value)}
        />
        <Button
          key="cancel-comment"
          label="Cancel"
          onPress={() => {
            planSelection = ''
            void saveComment($, view.path, '')
          }}
        />
      </Box>
    )
    const answer = writer || (
      <Box flexDirection="column">
        {field}
        {buttons}
        {question}
      </Box>
    )

    // The terminal keeps the focus by position in the tree: a button that appears before the field takes it off the field, and
    // what the user types next is hotkeys. So there the field comes first, and the pane is drawn from the bottom up.
    return isTerminal ? (
      <Box flexDirection="column-reverse">
        <Box flexDirection="column-reverse" marginTop={1}>
          {answer}
          {!writer && selection}
        </Box>
        {body}
        {header}
      </Box>
    ) : (
      <Box flexDirection="column">
        {header}
        {body}
        <Box flexDirection="column" marginTop={1}>
          {!writer && selection}
          {answer}
        </Box>
      </Box>
    )
  })

  // The Questions pane: the open questions one at a time, from the one clicked in the panel. Nothing is picked until the user
  // picks, and a pick goes on to the next question (the last stays); Next question (Enter) steps on, Previous question steps
  // back, and Send sends only the questions that have an answer.
  on('ui.render', { component: 'Pane', requestId: QUESTIONS_PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Button, Code } = elements
    // A surface without text input (the phone app) can pick but not type.
    const Input = e.surface !== 'mobile' && 'Input' in elements ? elements.Input : undefined

    if (!(await read($, isOn))) {
      return <Text dimColor>Orchestrator mode is off. /orch turns it on.</Text>
    }

    const { root, open } = await unsentQuestionsOf($)
    const question = shownQuestion(open, await read($, questionAt))

    if (question === undefined) {
      return <Text dimColor>No open questions.</Text>
    }

    const picks = (await read($, questionPicks))[root] ?? {}
    const picked = picks[question.id]
    const text = questionTexts[root]?.[question.id] ?? ''
    const answeredCount = answeredQuestions(open, picks, questionTexts[root] ?? {}).length
    const references = [question.pr === null ? null : `PR #${question.pr}`, question.issue === null ? null : `issue #${question.issue}`].filter(Boolean)
    // A paragraph wraps; a block keeps its lines and spaces, each line cut at the pane's edge.
    const piece = (block: TextBlock, isApart = block.isApart) => (
      <Box marginTop={isApart ? 1 : 0}>{block.isPreformatted ? <Code source={block.text} wrap="truncate-end" /> : <Text wrap="wrap">{block.text}</Text>}</Box>
    )

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" columnGap={1}>
          <Text dimColor>{`Question ${open.indexOf(question) + 1} of ${open.length}`}</Text>
          {question.isBlocking && <Text color="warning">blocking</Text>}
          {references.length > 0 && <Text dimColor>{references.join(' · ')}</Text>}
        </Box>
        <Text bold wrap="wrap">
          {question.label}
        </Text>
        {blocksOf(question.explanation).map((block, at) => piece(block, at === 0 || block.isApart))}
        {question.options.length > 0 && (
          <Box flexDirection="column" marginTop={1}>
            {question.options.flatMap((option, index) => {
              const { head, rest } = optionParts(option.text)

              return [
                <Button
                  key={`option-${question.id}-${index}`}
                  plain
                  onPress={() => void pickOption($, question.id, option.letter)}
                >
                  <Text bold={picked === option.letter} wrap="wrap">
                    {`${picked === option.letter ? '●' : '○'} ${option.letter}) ${head}`}
                  </Text>
                  {option.isRecommended && <Text color="success"> recommended</Text>}
                </Button>,
                ...rest.map(block => piece(block)),
              ]
            })}
          </Box>
        )}
        <Box flexDirection="column" marginTop={1}>
          {Input === undefined ? (
            <Text dimColor>Type changes from a terminal or the desktop app.</Text>
          ) : (
            <Input
              key={`text-${question.id}`}
              label="Changes or extra wishes:"
              placeholder={question.hint ?? 'Anything to change or add (optional)'}
              value={text}
              rows={3}
              submitLabel="next question"
              onInput={(value: string) => {
                questionTexts = { ...questionTexts, [root]: { ...questionTexts[root], [question.id]: value } }
              }}
              onSubmit={(value: string) => {
                questionTexts = { ...questionTexts, [root]: { ...questionTexts[root], [question.id]: value } }
                void stepQuestion($)
              }}
            />
          )}
          <Box flexDirection="row" columnGap={2}>
            {open.length > 1 && <Button key="previous-question" label="Previous question" onPress={() => void stepQuestion($, previousQuestionId)} />}
            {open.length > 1 && <Button key="next-question" label="Next question" variant="primary" autoFocus onPress={() => void stepQuestion($)} />}
            {open.length > 1 ? (
              <Button key="send-answers" label="Send" onPress={() => void sendAnswers($)} />
            ) : (
              <Button key="send-answers" label="Send" variant="primary" autoFocus onPress={() => void sendAnswers($)} />
            )}
            <Text dimColor>{answeredCount === 0 ? 'nothing answered yet' : `${answeredCount} answered`}</Text>
          </Box>
        </Box>
      </Box>
    )
  })

  // The "see" pane: what one test button does, the script a press runs word for word, and how the last run went.
  on('ui.render', { component: 'Pane', requestId: SEE_PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const seen = await read($, buttonSeen)
    const set = seen === null ? undefined : (await read($, buttons))[seen.root]
    const button = set?.buttons.find(item => item.id === seen?.id)

    if (seen === null || set === undefined || button === undefined) {
      return <Text dimColor>This button is gone: another test was opened.</Text>
    }

    const state = set.states[button.id] ?? NEW_BUTTON_STATE
    const cases = ((await read($, snapshot))?.testGroups ?? []).flatMap(group => group.features.flatMap(feature => feature.cases))
    const caseText = button.case === '' ? 'no case, for the whole test' : (cases.find(item => isCaseNamed(item.text, button.case))?.text ?? button.case)
    const variables = Object.entries(testVariablesOf(button.folder)).map(([name, value]) => `${name}=${value}`)
    const part = (title: string, text: string) => (
      <Box flexDirection="column" marginTop={1}>
        <Text bold>{title}</Text>
        <Text mono wrap="wrap">
          {text}
        </Text>
      </Box>
    )

    return (
      <Box flexDirection="column">
        <Text bold wrap="wrap">
          {button.label}
        </Text>
        <Text dimColor wrap="wrap">
          {caseText}
        </Text>
        <Text wrap="wrap">{button.about}</Text>
        {button.does === 'refill' && <Text wrap="wrap">What you did in the app since it was filled is gone then.</Text>}
        <Text color="warning" wrap="wrap">
          A press runs this as you. Claude Code does not check it then.
        </Text>
        {button.off === null ? part('Script', button.on) : [part('Script for on', button.on), part('Script for off', button.off)]}
        {part('It runs in', [seen.root, ...variables].join('\n'))}
        {part("The repo's Test run list, which orch-test-run follows", seen.howTo ?? 'reading...')}
        {button.triedAt !== null && part('Tried by the opener', timeOf(button.triedAt))}
        {part('Last press', statusText(button, state))}
        {state.lastRun !== null && part('Its last lines', state.lastRun.output === '' ? 'no output' : state.lastRun.output)}
      </Box>
    )
  })

  // The focus moving to a button other than the answers of the pending one (Tab, the arrows, a click) closes the question.
  on('ui.focus', { requestId: PANE }, async ($, e, next) => {
    const waiting = await read($, pending)

    if (waiting !== null && !pendingKeys(waiting).includes(e.element ?? '')) {
      await setPending($, null)
    }

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Link, Button } = elements
    // A surface without text input (the phone app) cannot take what was seen, so Problem found is left out there.
    const Input = e.surface !== 'mobile' && 'Input' in elements ? elements.Input : undefined
    const data = await read($, snapshot)
    const running = await read($, agents)
    const repeated = await read($, candidates)

    if (!(await read($, isOn))) {
      return <Text dimColor>Orchestrator mode is off. /orch turns it on.</Text>
    }

    if (data === null) {
      return <Text dimColor>Reading git and GitHub…</Text>
    }

    const now = await $.clock.now()
    const lists = await progressLists($)
    // The walk button and the walked marks need the walkthrough mod; a snapshot from before a reload may lack the flag.
    const isWalkthrough = data.hasWalkthrough === true
    const walked = isWalkthrough ? await walkedMarks($) : undefined
    // The heads found to have the patch an accept or a walk saw, though the PR's head moved since.
    const foundSame = (await read($, carried))[data.repoRoot] ?? {}
    // The button waiting on a second answer. A panel that held the keyboard and lost it (Esc, a click elsewhere) stops asking.
    let waiting = await read($, pending)

    if (waiting !== null && e.props.isFocused) {
      pendingSawFocus = true
    } else if (waiting !== null && pendingSawFocus) {
      const lapsed = waiting

      waiting = null
      $.clock.after(0, () => {
        void read($, pending).then(now => (now?.kind === lapsed.kind && now.pr === lapsed.pr ? setPending($, null) : undefined))
      })
    }

    const prs = data.pullRequests
    const checkout = data.testCheckout
    const testingNumber = checkout?.pullRequest?.number
    // PRs whose branch is in the worktree of a running agent are not up to the user yet, drafts and ready ones alike.
    const { inProgress, ready, toTest, waiting: waitingDrafts } = splitPullRequests(prs, data.worktrees, running, data.holds ?? [])
    const prLink = (pr: { number: number; url: string }, isLong = false) => (
      <Link href={pr.url} label={`${isLong ? 'PR ' : ''}#${pr.number}`} />
    )
    const heading = (label: string, count?: number | string) => (
      <Text bold color="claude">
        {label}
        {count === undefined ? '' : ` (${count})`}
      </Text>
    )
    // The question files, as the panel's collapsed lines: the ones not sent yet, numbered, and the ones sent, which wait for the orchestrator to move them.
    const sentIds = (await read($, questionsSent))[data.repoRoot] ?? []
    const questionLines = unsentQuestions(data.questionFiles ?? [], sentIds)
    const sentQuestions = (data.questionFiles ?? []).filter(question => sentIds.includes(question.id))
    // The user's to-do list; a snapshot taken before a reload may lack it until the next refresh.
    const todo = data.todo ?? []
    // Up next and Only you; a snapshot from before a reload may lack them until the next refresh.
    const upNext = data.upNext ?? []
    const onlyYou = data.onlyYou ?? []
    const isUpNextFolded = (await read($, upNextFolded))[data.repoRoot] === true
    const checkoutPr = checkout?.pullRequest ?? null
    const linkable = checkoutPr === null || prs.some(pr => pr.number === checkoutPr.number) ? prs : [...prs, checkoutPr]
    // An item's text with each `#<n>` of an open PR turned into a link to it.
    const withPrLinks = (text: string) =>
      text.split(/(#\d+)/).map(part => {
        const pr = /^#\d+$/.test(part) ? linkable.find(other => `#${other.number}` === part) : undefined

        return pr === undefined ? part : <Link href={pr.url} label={part} />
      })
    const stack = (pr: { baseRefName: string }) => {
      const below = prs.find(other => other.headRefName === pr.baseRefName)

      return below === undefined ? null : <Text dimColor> on #{below.number}</Text>
    }
    // The end of a PR row with the walkthrough mod installed: whether the PR was walked.
    const walkMark = (pr: PullRequest) => {
      const label = isWalkthrough ? walkedLabelOf(walked, data.repoRoot, pr.number, pr.headRefOid, foundSame) : null

      return label === null ? null : (
        <Box flexShrink={0}>
          <Text color={label === 'walked' ? 'success' : 'warning'}>{` ${label}`}</Text>
        </Box>
      )
    }
    // A button with chrome (`[ label ]` on the terminal, a native button elsewhere), so it reads as a button in either theme.
    const action = (key: string, label: string, onPress: () => void, variant: 'primary' | 'secondary' = 'secondary') => (
      <Button key={key} label={label} variant={variant} onPress={onPress} />
    )
    const walkButton = (pr: PullRequest) =>
      isWalkthrough ? action(`walk-${pr.number}`, 'walk', () => void startWalk($, pr.number)) : null
    const sendButton = (key: string, label: string, number: number, text: string | null) =>
      text === null ? null : action(key, label, () => void sendPanelPrompt($, number, text))
    // The PRs held back (`## Hold` in state.md), by number: what they wait for shows under their row.
    const holds = new Map((data.holds ?? []).map(hold => [hold.pr, hold.reason === '' ? 'on hold' : hold.reason]))
    const holdLine = (pr: { number: number }) => {
      const reason = holds.get(pr.number)

      return reason === undefined ? null : (
        <Box paddingLeft={4}>
          <Text color="warning" wrap="wrap">
            held: {reason}
          </Text>
        </Box>
      )
    }
    // Accept on a held PR shows the hold first, with Accept anyway and Cancel in its place. `place` keeps the keys of the
    // testing line apart from those of the PR's row; `accepted` is what Accept anyway does.
    const holdQuestion = (pr: { number: number }, place: '' | 'now-', accepted: () => void) => [
      <Text color="warning">Held: {holds.get(pr.number)}. Accept anyway?</Text>,
      action(`hold-yes-${place}${pr.number}`, 'Accept anyway', accepted, 'primary'),
      action(`hold-no-${place}${pr.number}`, 'Cancel', () => void setPending($, null)),
    ]
    const isAskingHold = (pr: { number: number }) => waiting?.kind === 'hold' && waiting.pr === pr.number
    // The Accepts pressed in this repo. Once one is sent its button is hidden, and `accepted at <sha7>` stands in its place, until
    // the head moves to another patch or the PR is under "Accept again". A moved head with the same patch (`foundSame`) keeps it.
    const records = (await read($, accepts))[data.repoRoot] ?? []
    const seenAgain = (await read($, againSeenAt))[data.repoRoot] ?? {}
    const acceptedNote = (pr: PullRequest, kind: AcceptKind) => {
      const record = acceptedRecord(records, pr, kind, seenAgain, foundSame)

      return record === undefined ? null : <Text color="success">{acceptedText(record, pr)}</Text>
    }
    // The PRs the orchestrator asks to accept again (`## Accept again` in state.md), by number: why shows under the row while
    // its Accept is there to press.
    const againReasons = new Map((data.acceptAgain ?? []).map(item => [item.pr, item.reason]))
    const acceptAgainLine = (pr: PullRequest, kind: AcceptKind) => {
      const reason = againReasons.get(pr.number)

      return reason === undefined || acceptedRecord(records, pr, kind, seenAgain, foundSame) !== undefined ? null : (
        <Box paddingLeft={4}>
          <Text color="warning" wrap="wrap">
            {reason === '' ? 'accept again' : `accept again: ${reason}`}
          </Text>
        </Box>
      )
    }
    // Accept on a To test row and on the testing line: the manual test passed.
    const testedButton = (key: string, pr: PullRequest, place: '' | 'now-' = '') => {
      const text = testedPrompt(pr)

      if (text === null) {
        return null
      }

      const accepted = acceptedNote(pr, 'tested')

      if (accepted !== null) {
        return accepted
      }

      const send = () =>
        void sendPanelPrompt($, pr.number, text).then(isSent => (isSent ? recordAccept($, data.repoRoot, pr, 'tested') : undefined))

      if (isAskingHold(pr)) {
        return holdQuestion(pr, place, () => void setPending($, null).then(send))
      }

      return action(key, 'Accept', holds.has(pr.number) ? () => void setPending($, { kind: 'hold', pr: pr.number }) : send, 'primary')
    }
    // The PRs a local merge on the test checkout tests together; none on a single-PR checkout, or in a snapshot taken before a reload.
    const together = checkout?.testedTogether ?? []
    // Accept on the testing line of a local merge: the PRs in it passed the test together, so one prompt accepts every one,
    // and no hold of theirs is asked (the merge being tested is what such a hold waits for). Each gets its accept mark, and the
    // button stays until all of them have one.
    const testedTogetherButton = (key: string, line: PullRequest, prs: PullRequest[]) => {
      const text = testedTogetherPrompt(prs)

      if (text === null) {
        return null
      }

      if (prs.every(pr => acceptedRecord(records, pr, 'tested', seenAgain, foundSame) !== undefined)) {
        return acceptedNote(line, 'tested')
      }

      const send = () =>
        void sendPanelPrompt($, line.number, text).then(async isSent => {
          for (const pr of isSent ? prs : []) {
            await recordAccept($, data.repoRoot, pr, 'tested')
          }
        })

      return action(key, 'Accept', send, 'primary')
    }
    // The test groups under Testing now, and the one the test checkout holds; a snapshot taken before a reload may lack them.
    const testGroups = data.testGroups ?? []
    const groupNow = groupOnCheckout(testGroups, checkout)
    const grouped = new Set(testGroups.flatMap(group => group.pullRequests.map(item => item.number)))
    // Accept group: one prompt accepts every PR of the group at the head its combination holds, and asks no hold (the group's
    // test is what such a hold waits for). It reads `group accepted` once every open PR of the group has that accept.
    const acceptGroupButton = (key: string, group: TestGroup) => {
      const text = acceptGroupPrompt(group)
      const members = group.pullRequests.map(item => ({ number: item.number, headRefOid: item.sha }))
      const open = linkable.filter(pr => members.some(member => member.number === pr.number))

      if (text === null) {
        return null
      }

      if (open.length > 0 && open.every(pr => acceptedRecord(records, pr, 'tested', seenAgain, foundSame) !== undefined)) {
        return <Text color="success">group accepted</Text>
      }

      const send = () =>
        void sendPanelPrompt($, members[0]?.number ?? 0, text).then(async isSent => {
          for (const member of isSent ? members : []) {
            await recordAccept($, data.repoRoot, member, 'tested')
          }
        })

      return action(key, 'Accept group', send, 'primary')
    }
    // The buttons the opener made for this test. In every status one keeps its one line and the width of the longest label: only
    // the text at the end of the line changes, and that is cut off. A single PR shows no cases, so there all of them are on top.
    const buttonSet = (await read($, buttons))[data.repoRoot]
    const testButtons = buttonsToShow(buttonSet, checkout?.head, running)
    const placedButtons = placeButtons(testButtons, groupNow?.features ?? [])
    const labelWidth = labelWidthOf(testButtons)
    const note = await read($, buttonNote)
    const testButtonRow = (button: SavedButton, indent: number) => {
      const { id } = button
      const state = buttonSet?.states[id] ?? NEW_BUTTON_STATE
      const said = note?.id === id ? note.text : null
      const isFailed = said === null && !state.isRunning && state.lastRun?.isOk === false

      return (
        <Box flexDirection="row" columnGap={1} paddingLeft={indent}>
          <Box width={labelWidth + 4} flexShrink={0}>
            <Button key={`press-${id}`} label={paddedLabel(buttonLabel(button, state), labelWidth)} onPress={() => background(pressButton($, data.repoRoot, id))} />
          </Box>
          <Box flexShrink={0} marginRight={1}>
            <Button key={`see-${id}`} label="see" plain dimColor onPress={() => seeButton($, data.repoRoot, button)} />
          </Box>
          <Text color={isFailed ? 'error' : undefined} dimColor={!isFailed} wrap="truncate-end" maxLines={1}>
            {said ?? statusText(button, state)}
          </Text>
        </Box>
      )
    }
    const changedMark = (isChanged: boolean) => (isChanged ? <Text color="warning"> changed</Text> : null)
    // What there is to test in a group: one line per feature, its cases indented under it, the changed ones marked, each with its buttons.
    const featureList = (group: TestGroup) =>
      group.features.map((feature, i) => (
        <Box flexDirection="column" paddingLeft={2}>
          <Text wrap="wrap">
            - {withPrLinks(feature.text)}
            {changedMark(feature.isChanged)}
          </Text>
          {feature.cases.map((item, j) => (
            <Box flexDirection="column">
              <Box paddingLeft={4}>
                <Text dimColor={!item.isChanged} wrap="wrap">
                  {item.text}
                  {changedMark(item.isChanged)}
                </Text>
              </Box>
              {(placedButtons.cases[i]?.[j] ?? []).map(button => testButtonRow(button, 4))}
            </Box>
          ))}
        </Box>
      ))
    // Accept on a Ready for code review row asks "Add mark?" first, with Yes and No in its place; on a held PR it
    // shows the hold before that.
    const reviewButtons = (pr: PullRequest) => {
      if (reviewAcceptedPrompt(pr) === null) {
        return null
      }

      const accepted = acceptedNote(pr, 'review')

      if (accepted !== null) {
        return accepted
      }

      if (isAskingHold(pr)) {
        return holdQuestion(pr, '', () => void setPending($, { kind: 'mark', pr: pr.number }))
      }

      if (waiting?.kind === 'mark' && waiting.pr === pr.number) {
        return [
          <Text>Add mark?</Text>,
          action(`mark-yes-${pr.number}`, 'Yes', () => void answerMark($, data.repoRoot, pr, true), 'primary'),
          action(`mark-no-${pr.number}`, 'No', () => void answerMark($, data.repoRoot, pr, false)),
        ]
      }

      return action(
        `accept-review-${pr.number}`,
        'Accept',
        () => void setPending($, { kind: holds.has(pr.number) ? 'hold' : 'mark', pr: pr.number }),
        'primary',
      )
    }
    // Problem found on the testing line opens a field for what was seen, with Cancel in its place; the field itself sits under the line.
    const isAskingProblem = (pr: { number: number }) => waiting?.kind === 'problem' && waiting.pr === pr.number
    const problemButton = (pr: PullRequest) =>
      Input === undefined
        ? null
        : isAskingProblem(pr)
          ? action(`problem-cancel-${pr.number}`, 'Cancel', () => void setPending($, null))
          : action(`problem-${pr.number}`, 'Problem found', () => void setPending($, { kind: 'problem', pr: pr.number }))
    // The field Problem found opens, under the testing line; `prompt` puts what was seen as the PR's or the group's prompt.
    const problemField = (pr: PullRequest, prompt: (number: number, text: string) => string) =>
      Input !== undefined &&
      isAskingProblem(pr) && (
        <Box paddingLeft={4}>
          <Input
            key={`problem-input-${pr.number}`}
            label="What did you see?"
            placeholder="Enter sends it to the orchestrator"
            submitLabel="send"
            autoFocus
            onSubmit={(value: string) => void sendProblem($, pr.number, value, prompt(pr.number, value))}
          />
        </Box>
      )
    // Stop is a warning, and the first press only asks: "Confirm stop" for a few seconds.
    const stopButton = (pr: PullRequest) => {
      const isArmed = waiting?.kind === 'stop' && waiting.pr === pr.number

      return (
        <Button key={`stop-${pr.number}`} label={isArmed ? 'Confirm stop' : 'Stop'} variant="secondary" onPress={() => void pressStop($, pr.number)}>
          <Text color={isArmed ? 'error' : 'warning'} bold={isArmed}>
            {isArmed ? 'Confirm stop' : 'Stop'}
          </Text>
        </Button>
      )
    }
    // The buttons of a row, side by side on an indented line of their own under it; no line when there are none.
    const buttonLine = (...buttons: unknown[]) => {
      const shown = buttons.flat().filter(button => button !== null && button !== undefined)

      return shown.length === 0 ? null : (
        <Box flexDirection="row" flexWrap="wrap" gap={1} paddingLeft={4}>
          {shown as never}
        </Box>
      )
    }

    // A draft's row: To test rows get Test this; Waiting rows (drafts under Hold) do not, as they cannot be tested yet.
    const draftRow = (pr: PullRequest, canTest: boolean) => (
      <Box flexDirection="column">
        <Box flexDirection="row">
          <Text>  </Text>
          {prLink(pr)}
          <Text wrap="truncate-end" dimColor={testingNumber !== pr.number}>
            {' '}
            {pr.title}
            {testingNumber === pr.number ? ' ◀ testing' : ''}
          </Text>
          {stack(pr)}
          {walkMark(pr)}
        </Box>
        {holdLine(pr)}
        {acceptAgainLine(pr, 'tested')}
        {buttonLine(
          walkButton(pr),
          canTest ? sendButton(`test-${pr.number}`, 'Test this', pr.number, testThisPrompt(pr.number)) : null,
          testedButton(`accept-test-${pr.number}`, pr),
        )}
      </Box>
    )
    // The groups To test lists, each with its open drafts in the group's order; a PR an agent works on keeps its group waiting.
    const groupsToTest = testGroups.flatMap(group => {
      const rows = group.pullRequests.flatMap(item => prs.find(pr => pr.number === item.number && pr.isDraft) ?? [])

      return rows.length === 0 ? [] : [{ group, rows, busy: rows.filter(pr => inProgress.includes(pr)) }]
    })
    const toTestAlone = toTest.filter(pr => !grouped.has(pr.number))
    const waitingAlone = waitingDrafts.filter(pr => !grouped.has(pr.number))
    // A group under To test: its title, its PRs with no buttons of their own but walk, then Test group and Accept group.
    const groupBlock = ({ group, rows, busy }: (typeof groupsToTest)[number]) => {
      const number = group.pullRequests[0]?.number ?? 0

      return (
        <Box flexDirection="column">
          <Text bold wrap="wrap">
            {'  '}Group: {group.title}
            {group === groupNow ? ' ◀ testing' : ''}
          </Text>
          {rows.map(pr => (
            <Box flexDirection="column">
              <Box flexDirection="row">
                <Text>    </Text>
                {prLink(pr)}
                <Text wrap="truncate-end" dimColor={group !== groupNow}>
                  {' '}
                  {pr.title}
                </Text>
                {stack(pr)}
                {walkMark(pr)}
              </Box>
              {holdLine(pr)}
              {buttonLine(walkButton(pr))}
            </Box>
          ))}
          {busy.length > 0 ? (
            <Box paddingLeft={4}>
              <Text color="warning" wrap="wrap">
                waiting: {withPrLinks(busy.map(pr => `#${pr.number}`).join(', '))} in progress
              </Text>
            </Box>
          ) : (
            buttonLine(
              sendButton(`test-group-${number}`, 'Test group', number, testGroupPrompt(group.title)),
              acceptGroupButton(`accept-group-${number}`, group),
            )
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        <Text dimColor wrap="truncate-end">
          {data.repoName} · {changedLabel(now - (data.changedAt ?? data.fetchedAt))}
        </Text>
        {data.errors.map(error => (
          <Text color="error" wrap="truncate-end">
            {error}
          </Text>
        ))}

        {checkout?.pullRequest != null && groupNow !== undefined ? (
          <Box flexDirection="column">
            <Text bold wrap="wrap">
              You are testing group {groupNow.title} now
            </Text>
            {placedButtons.top.map(button => testButtonRow(button, 2))}
            {featureList(groupNow)}
            {buttonLine(
              sendButton(`open-${checkout.pullRequest.number}`, 'Open', checkout.pullRequest.number, testGroupPrompt(groupNow.title)),
              acceptGroupButton(`accept-now-${checkout.pullRequest.number}`, groupNow),
              problemButton(checkout.pullRequest),
            )}
            {problemField(checkout.pullRequest, (_number, text) => groupProblemPrompt(groupNow.title, text))}
          </Box>
        ) : checkout?.pullRequest != null ? (
          <Box flexDirection="column">
            <Text bold wrap="wrap">
              You are testing {prLink(checkout.pullRequest, true)} now
              {data.testingSummary === null ? `: ${checkout.pullRequest.title}` : `, where ${data.testingSummary}`}
            </Text>
            {together.length === 0 && holdLine(checkout.pullRequest)}
            {acceptAgainLine(checkout.pullRequest, 'tested')}
            {placedButtons.top.map(button => testButtonRow(button, 2))}
            {buttonLine(
              sendButton(`open-${checkout.pullRequest.number}`, 'Open', checkout.pullRequest.number, openPrompt(checkout.pullRequest.number)),
              together.length === 0
                ? testedButton(`accept-now-${checkout.pullRequest.number}`, checkout.pullRequest, 'now-')
                : testedTogetherButton(`accept-now-${checkout.pullRequest.number}`, checkout.pullRequest, together),
              problemButton(checkout.pullRequest),
            )}
            {problemField(checkout.pullRequest, problemFoundPrompt)}
          </Box>
        ) : (
          <Text dimColor wrap="truncate-end">
            {checkout === null
              ? 'Test checkout unknown.'
              : checkout.isOnMain
                ? 'Nothing to test now: the test checkout is on main.'
                : `Nothing to test now: the test checkout is on no open PR (${checkout.branch ?? checkout.head.slice(0, 7)}).`}
          </Text>
        )}

        {todo.length > 0 && heading('To do')}
        {todo.map((item, index) => (
          <Text wrap="wrap">
            {'  '}
            {index + 1}. {withPrLinks(item)}
          </Text>
        ))}

        {heading('Running', agentCountOf(running.length, data.agentLimit ?? null))}
        {running.length === 0 && <Text dimColor>  nothing</Text>}
        {running.map((agent: RunningAgent) => {
          const line = (
            <Text wrap="truncate-end">
              <Text color={agent.status === 'running' ? 'success' : 'warning'}>  ● </Text>
              {agent.description} <Text dimColor>{agent.type}</Text>
            </Text>
          )
          // The agent's task list, when the progress mod has one; the counter stays when the task is cut short.
          const task = taskLineOf(lists, agent.id)

          return task === null ? (
            line
          ) : (
            <Box flexDirection="column">
              {line}
              <Box flexDirection="row">
                <Text dimColor wrap="truncate-end">
                  {'    '}
                  {task.current}
                </Text>
                <Box flexShrink={0}>
                  <Text dimColor>
                    {task.current === '' ? '' : ' '}
                    {task.counter}
                  </Text>
                </Box>
              </Box>
            </Box>
          )
        })}

        {heading('In progress', inProgress.length)}
        {inProgress.length === 0 && <Text dimColor>  nothing</Text>}
        {inProgress.map(pr => (
          <Box flexDirection="column">
            <Box flexDirection="row">
              <Text>  </Text>
              {prLink(pr)}
              <Text wrap="truncate-end" dimColor={testingNumber !== pr.number}>
                {' '}
                {pr.title}
                {testingNumber === pr.number ? ' ◀ testing' : ''}
              </Text>
              {stack(pr)}
              {walkMark(pr)}
            </Box>
            {holdLine(pr)}
            {buttonLine(
              walkButton(pr),
              sendButton(`status-${pr.number}`, 'Status', pr.number, statusPrompt(pr.number)),
              stopButton(pr),
            )}
          </Box>
        ))}

        {upNext.length > 0 && (
          <Box flexDirection="column">
            <Button key="up-next-toggle" plain onPress={() => void toggleUpNext($, data.repoRoot)}>
              <Text bold color="claude">
                {isUpNextFolded ? '▸' : '▾'} Up next ({upNext.length})
              </Text>
            </Button>
            {!isUpNextFolded &&
              upNext.map((item, index) => (
                <Text wrap="wrap">
                  {'  '}
                  {index + 1}. {withPrLinks(item)}
                </Text>
              ))}
          </Box>
        )}

        {heading('Ready for code review', ready.length)}
        {ready.map(pr => (
          <Box flexDirection="column">
            <Box flexDirection="row">
              <Text>  </Text>
              {prLink(pr)}
              <Text wrap="truncate-end">
                {' '}
                {pr.title}
                {pr.reviewDecision === 'APPROVED' ? ' ✓' : ''}
                {testingNumber === pr.number ? ' ◀ testing' : ''}
              </Text>
              {stack(pr)}
              {walkMark(pr)}
            </Box>
            {holdLine(pr)}
            {acceptAgainLine(pr, 'review')}
            {buttonLine(walkButton(pr), reviewButtons(pr))}
          </Box>
        ))}

        {heading('To test', toTestAlone.length + groupsToTest.reduce((count, entry) => count + entry.rows.length, 0))}
        {toTestAlone.length + groupsToTest.length === 0 && <Text dimColor>  nothing</Text>}
        {groupsToTest.map(groupBlock)}
        {toTestAlone.map(pr => draftRow(pr, true))}

        {waitingAlone.length > 0 && heading('Waiting', waitingAlone.length)}
        {waitingAlone.map(pr => draftRow(pr, false))}

        {heading('Worktrees', data.worktrees.length)}
        {data.worktrees.map(tree => {
          const pr = pullRequestFor(tree, prs)

          return (
            <Box flexDirection="row">
              <Text wrap="truncate-end">
                {'  '}
                {tree.branch ?? `detached ${tree.head.slice(0, 9)}`}{' '}
              </Text>
              {pr !== undefined && prLink(pr, true)}
            </Box>
          )
        })}

        {heading('Open questions', questionLines.length + data.questions.length)}
        {questionLines.length + sentQuestions.length + data.questions.length === 0 && <Text dimColor>  nothing</Text>}
        {questionLines.map((question, index) => (
          <Box flexDirection="row">
            <Text>  {index + 1}. </Text>
            <Button key={`question-${question.id}`} plain onPress={() => openQuestions($, question.id)}>
              <Text wrap="truncate-end">{question.label}</Text>
            </Button>
            {question.isBlocking && <Text color="warning"> blocking</Text>}
          </Box>
        ))}
        {sentQuestions.map(question => (
          <Text dimColor wrap="truncate-end">
            {'  '}- {question.label} (sent)
          </Text>
        ))}
        {data.questions.map((question, index) => (
          <Text wrap="wrap">
            {'  '}
            {questionLines.length + index + 1}. {question}
          </Text>
        ))}

        {onlyYou.length > 0 && heading('Only you', onlyYou.length)}
        {onlyYou.map(item => (
          <Text wrap="wrap">
            {'  '}- {withPrLinks(item)}
          </Text>
        ))}

        {heading('Saved for later', data.savedForLater.length)}
        {data.savedForLater.length === 0 && <Text dimColor>  nothing</Text>}
        {data.savedForLater.map(item => (
          <Text wrap="truncate-end">
            {'  '}- {item}
          </Text>
        ))}

        {repeated.length > 0 && heading('Agent candidates', repeated.length)}
        {repeated.slice(0, 5).map((candidate: Candidate) => (
          <Box flexDirection="row">
            <Text wrap="truncate-end">
              {'  '}
              {candidate.count}× {candidate.excerpt}{' '}
            </Text>
            <Button key={`dismiss-${candidate.hash}`} plain dimColor onPress={() => void dismissCandidate($, candidate.hash)}>
              dismiss
            </Button>
          </Box>
        ))}
      </Box>
    )
  })
}
