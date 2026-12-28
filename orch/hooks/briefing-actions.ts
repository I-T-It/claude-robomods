/**
 * What the mod keeps of the briefing per repo and what changes it: the news, the folds of the panel, what the user collected
 * for Send (`draft`) and what they were notified of. Each is in `$.state`, for the panel to draw, and in the store, for the
 * next session. The rules themselves are pure functions in news.ts, folds.ts, draft.ts and notices.ts; Send is in register.tsx, as
 * it takes the answers of the Questions pane along.
 */

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { BrokenTest, Candidate, Draft, Folds, LiveTest, News, NewsItem, PullRequest, Question, Reaction, RunningAgent, Snapshot, TestCheckout } from '../types'
import { allOk, collectedOn, draftOf, endSending, isAnswered, react, reactionKey, sendAgain, settled, takeBack } from './draft'
import type { Sources } from './draft'
import { foldKey, foldsOf, groupName, isFoldedAtFirst, keptFolds, newsName, testName, toggleFold } from './folds'
import type { PanelSection } from './folds'
import { headsOf, liveTestOf, pullRequestsNamedIn, readTests, testsDirOf } from './live-tests'
import { newsOf, recentNews, seeNews } from './news'
import { markNotified, notifiedOf, noticeOf } from './notices'
import type { Notable } from './notices'
import { nameOf, orderQuestions, parseQuestionFile, questionFileNames, questionsDirOf } from './questions'
import { MAIN_REFS } from './status'

const newsAtom = atom({ plugin: 'orch', key: 'news' } as const, {})
const foldsAtom = atom({ plugin: 'orch', key: 'folds' } as const, {})
const draftAtom = atom({ plugin: 'orch', key: 'draft' } as const, {})
const notifiedAtom = atom({ plugin: 'orch', key: 'notified' } as const, {})
const writingAtom = atom({ plugin: 'orch', key: 'writing' } as const, {})
const cannotNotify = atom({ plugin: 'orch', key: 'cannotNotify' } as const, false)

export const PANE = 'orch'
export const PANE_TITLE = 'Orchestrator'
/** The key of the text field at the bottom of the panel. */
export const FIELD = 'words'

/** The most commits of the test checkout that are looked through for the heads of a test. */
const MAX_COMMITS = 500
const NOTIFY_SEND_TIMEOUT_MS = 10_000

/**
 * The words typed in the text field of the panel and not kept yet, by repo root and then by `reactionKey` of what they are about (`''`:
 * nothing chosen yet). They are here, not in `$.state`, as a write there draws the field again with a text that may be old by then.
 */
let typed: Record<string, Record<string, string>> = {}

export const typedOn = (root: string, target: Reaction | null): string => typed[root]?.[target === null ? '' : reactionKey(target)] ?? ''

export function setTyped(root: string, target: Reaction | null, text: string): void {
  typed = { ...typed, [root]: { ...typed[root], [target === null ? '' : reactionKey(target)]: text } }
}

/** One of the values kept per repo, `all` of them by repo root. The engine wants every read and write of the state spelled out, so each brings its own. */
type Kept<T> = {
  key: 'news' | 'folds' | 'draft' | 'notified'
  all: () => Promise<Record<string, T>>
  update: (make: (all: Record<string, T>) => Record<string, T>) => Promise<unknown>
  /** The value in what the store held, which may be anything. */
  parse: (stored: unknown) => T
}

// Functions, not constants, here and below: the engine follows its `$` past an import into those alone.
function keptNews($: EngineInterface): Kept<News> {
  return { key: 'news', all: () => read($, newsAtom), update: make => update($, newsAtom, make), parse: newsOf }
}

function keptFoldsOf($: EngineInterface): Kept<Folds> {
  return { key: 'folds', all: () => read($, foldsAtom), update: make => update($, foldsAtom, make), parse: foldsOf }
}

/** What was on its way when the session ended did not go in, as far as anyone can tell: it is collected again. */
function keptDraft($: EngineInterface): Kept<Draft> {
  return { key: 'draft', all: () => read($, draftAtom), update: make => update($, draftAtom, make), parse: stored => endSending(draftOf(stored), null) }
}

function keptNotified($: EngineInterface): Kept<string[]> {
  return { key: 'notified', all: () => read($, notifiedAtom), update: make => update($, notifiedAtom, make), parse: notifiedOf }
}

/** The value of a repo: as this session has it, else as the last one left it. A store that cannot be read holds nothing. */
async function load<T>($: EngineInterface, { key, all, update: updateAll, parse }: Kept<T>, root: string): Promise<T> {
  const known = (await all())[root]

  if (known !== undefined) {
    return known
  }

  const stored = parse(await $.store.get(`${key}:${root}`).catch(() => null))

  await updateAll(current => (current[root] === undefined ? { ...current, [root]: stored } : current))

  return (await all())[root] ?? stored
}

/** Changes the value of a repo, in the state and in the store, and gives what it is now. */
async function change<T>($: EngineInterface, kept: Kept<T>, root: string, make: (value: T) => T): Promise<T> {
  const loaded = await load($, kept, root)
  let after: T = loaded
  let isChanged = false

  await kept.update(current => {
    const before = current[root] ?? loaded

    after = make(before)
    isChanged = JSON.stringify(after) !== JSON.stringify(before)

    return isChanged ? { ...current, [root]: after } : current
  })

  if (isChanged) {
    try {
      // As it is now: another change may have come in between, and the store has to end with the last one.
      await $.store.set(`${kept.key}:${root}`, (await kept.all())[root])
    } catch {
      $.ui.toast('orch: could not keep the last change in the panel for the next session')
    }
  }

  return after
}

export async function newsIn($: EngineInterface, root: string): Promise<News> {
  return load($, keptNews($), root)
}

export async function changeNews($: EngineInterface, root: string, make: (news: News) => News): Promise<News> {
  return change($, keptNews($), root, make)
}

export async function draftIn($: EngineInterface, root: string): Promise<Draft> {
  return load($, keptDraft($), root)
}

export async function changeDraft($: EngineInterface, root: string, make: (draft: Draft) => Draft): Promise<Draft> {
  return change($, keptDraft($), root, make)
}

/** Reads what the panel draws from into the state, for a mode that turns on; what the session already has stays. */
export async function loadKept($: EngineInterface, root: string): Promise<void> {
  await Promise.all([newsIn($, root), load($, keptFoldsOf($), root), draftIn($, root)])
}

/** Seen: the items on screen (`shown`) go to Earlier. */
export async function markSeen($: EngineInterface, root: string, shown: readonly NewsItem[]): Promise<void> {
  const now = await $.clock.now()

  await changeNews($, root, news => seeNews(news, shown, now))
}

/** A press on the title of a section or item: `key` is its `foldKey`, `atFirst` whether it starts folded (`isFoldedAtFirst`). */
export async function pressFold($: EngineInterface, root: string, key: string, atFirst: boolean): Promise<void> {
  await change($, keptFoldsOf($), root, folds => toggleFold(folds, key, atFirst))
}

/** Forgets the folds of items that are gone; `atFirst` as `keptFolds` takes it, so never after a refresh that could not reach GitHub. */
export async function pruneFolds($: EngineInterface, root: string, atFirst: Readonly<Record<string, boolean>>): Promise<void> {
  await change($, keptFoldsOf($), root, folds => keptFolds(folds, atFirst))
}

/** OK, Problem with the words, Yes, No, Accept, or a remark: collected for Send, or taken back by the same press. */
export async function collect($: EngineInterface, root: string, reaction: Reaction): Promise<void> {
  await changeDraft($, root, draft => react(draft, reaction))

  // A case folds as it is answered and unfolds as that is taken back, also one that was opened or folded by hand before.
  if (reaction.kind === 'case') {
    await change($, keptFoldsOf($), root, ({ [foldKey('live', reaction.case)]: _byHand, ...others }) => others)
  }
}

/** Takes back what was collected on an item, by its `reactionKey`. */
export async function takeReactionBack($: EngineInterface, root: string, key: string): Promise<void> {
  await changeDraft($, root, draft => takeBack(draft, key))
}

/** All OK. */
export async function collectAllOk($: EngineInterface, root: string, test: LiveTest): Promise<void> {
  await changeDraft($, root, draft => allOk(draft, test))
}

/** Gives a text field of the panel the keyboard, so that the user can type at once: a press with the mouse leaves it with the prompt. */
export async function typeIn($: EngineInterface, key: string): Promise<void> {
  await $.ui.open({ id: PANE, title: PANE_TITLE, focus: true }).catch(() => undefined)
  await $.ui.focus({ requestId: PANE, key }).catch(() => undefined)
}

/** What the text field at the bottom is about. */
async function setWriting($: EngineInterface, root: string, target: Reaction | null): Promise<void> {
  await update($, writingAtom, current => ({ ...current, [root]: target }))

  if (target !== null) {
    await typeIn($, FIELD)
  }
}

/** The words of the field are collected on what they are about, by Enter or as the user goes on to something else. Nothing typed collects nothing. */
export async function keepWords($: EngineInterface, root: string): Promise<void> {
  const target = (await read($, writingAtom))[root] ?? null
  const words = typedOn(root, target)

  if (target === null) {
    return
  }

  setTyped(root, target, '')

  if (words.trim() !== '' && target.kind === 'case') {
    await collect($, root, { ...target, problem: words })
  } else if (words.trim() !== '' && target.kind === 'remark') {
    await collect($, root, { ...target, text: words })
  }

  await setWriting($, root, null)
}

/**
 * Problem or remark: the field is now about `target`, a reaction with its words still empty. What was collected on it is taken back:
 * an OK, or the words, which go into the field again. The same press again leaves it at that. What was typed for something else is
 * kept there; what was typed before anything was chosen is about this.
 */
export async function writeOn($: EngineInterface, root: string, target: Reaction): Promise<void> {
  const key = reactionKey(target)
  const before = (await read($, writingAtom))[root] ?? null

  if (before !== null && reactionKey(before) === key) {
    return setWriting($, root, null)
  }

  await keepWords($, root)

  const collected = collectedOn(await draftIn($, root), key)

  if (collected?.sent === 'sending') {
    return
  }

  if (collected?.sent === null) {
    const words = collected.reaction.kind === 'case' ? collected.reaction.problem : collected.reaction.kind === 'remark' ? collected.reaction.text : null

    await takeReactionBack($, root, key)
    setTyped(root, target, words ?? '')
  }

  if (typedOn(root, target) === '') {
    setTyped(root, target, typedOn(root, null))
    setTyped(root, null, '')
  }

  await setWriting($, root, target)
}

/** Send again, on an item that stays on sent: it is collected once more, by its `reactionKey`. */
export async function collectAgain($: EngineInterface, root: string, key: string): Promise<void> {
  await changeDraft($, root, draft => sendAgain(draft, key))
}

/** The question and test files of a repo. `namedInTests` also reads the finished tests (`pullRequestsNamedIn`). `isRead` is false for a folder that is there but could not be read in full, which says nothing about what is gone. */
export type BriefingFiles = { questions: Question[]; tests: LiveTest[]; broken: BrokenTest[]; namedInTests: number[] | null; isRead: { questions: boolean; tests: boolean } }

/** The `.md` files in a folder with their texts. No folder is an empty one, and a file that was moved away meanwhile is not in it. */
async function readFolder($: EngineInterface, dir: string): Promise<{ files: { name: string; text: string }[]; isRead: boolean }> {
  const isGone = async (path: string): Promise<boolean> => !(await $.fs.exists(path).catch(() => true))
  const entries = await $.fs.list(dir).catch(() => null)

  if (!Array.isArray(entries)) {
    return { files: [], isRead: await isGone(dir) }
  }

  const found = await Promise.all(
    questionFileNames(entries).map(async name => {
      const text = await $.fs.read(`${dir}/${name}`).catch(() => null)

      return { name, text, isRead: text !== null || (await isGone(`${dir}/${name}`)) }
    }),
  )

  return { files: found.flatMap(({ name, text }) => (text === null ? [] : [{ name, text }])), isRead: found.every(file => file.isRead) }
}

/** The open questions (one per sub-question in a file that has them, blocking first) and the user's tests, as their files are now. */
export async function readBriefingFiles($: EngineInterface, root: string): Promise<BriefingFiles> {
  const [questions, tests, done] = await Promise.all([readFolder($, questionsDirOf(root)), readFolder($, testsDirOf(root)), readFolder($, `${testsDirOf(root)}/done`)])

  return {
    questions: orderQuestions(questions.files.flatMap(({ name, text }) => parseQuestionFile(name.replace(/\.md$/, ''), text))),
    ...readTests(tests.files),
    namedInTests: pullRequestsNamedIn([...tests.files, ...done.files]),
    isRead: { questions: questions.isRead, tests: tests.isRead },
  }
}

/**
 * The test that is on the test checkout. The checkout only names the top PR of a stack, so its commits that are not on main are
 * looked through for the other heads, with one local git call; without a test there is none to look for.
 */
export async function liveTestIn($: EngineInterface, root: string, checkout: TestCheckout | null, tests: readonly LiveTest[]): Promise<LiveTest | undefined> {
  if (checkout === null || checkout.isOnMain || tests.length === 0) {
    return undefined
  }

  const run = await $.process
    .run(['git', 'rev-list', '--ignore-missing', `--max-count=${MAX_COMMITS}`, checkout.head, '--not', ...MAIN_REFS, '--'], { cwd: root })
    .catch(() => null)

  return liveTestOf(tests, [...headsOf(checkout), ...(run?.exitCode === 0 ? run.stdout.split('\n').filter(commit => commit !== '') : [])])
}

/** Every open PR the panel can show: the user's own, and those on the test checkout, which may be another's. */
export function openPullRequestsOf({ pullRequests, testCheckout }: Pick<Snapshot, 'pullRequests' | 'testCheckout'>): PullRequest[] {
  const tested = [...(testCheckout?.testedTogether ?? []), ...(testCheckout?.pullRequest == null ? [] : [testCheckout.pullRequest])]

  return [...pullRequests, ...tested].filter((pr, index, all) => all.findIndex(other => other.number === pr.number) === index)
}

/** The texts the panel lists, one per item: a remark is on one of these (its `line`), and counts as handled once that text is gone. */
export function panelLines(data: Snapshot, news: News, agents: readonly RunningAgent[]): string[] {
  return [
    ...[...news.fresh, ...news.earlier].map(item => item.text),
    ...(data.tests ?? []).flatMap(test => [test.title, ...test.cases.map(item => item.title)]),
    ...(data.questionFiles ?? []).map(question => question.label),
    ...openPullRequestsOf(data).map(pr => pr.title),
    ...agents.map(agent => agent.description),
    ...data.worktrees.map(tree => tree.branch ?? tree.head),
    ...data.questions,
    ...data.todo,
    ...(data.upNext ?? []),
    ...(data.onlyYou ?? []),
    ...data.savedForLater,
  ]
}

/** Every item the panel can have now and how it starts, by its key, for `keptFolds`. The sections name their items as the panel does. */
export function itemsAtFirst({ data, news, draft, agents, candidates }: { data: Snapshot; news: News; draft: Draft; agents: readonly RunningAgent[]; candidates: readonly Candidate[] }): Record<string, boolean> {
  const tests = data.tests ?? []
  const groups = data.testGroups ?? []
  const pullRequests = openPullRequestsOf(data).map(pr => `#${pr.number}`)
  const oldCases = [...groups.flatMap(group => group.features.flatMap(feature => feature.cases)), ...(data.testingCases ?? [])]
  // A question is one row with nothing to fold; an approval has its text behind a fold.
  const approvals = (data.questionFiles ?? []).filter(question => question.approval !== undefined).map(question => nameOf(question.id))
  const names: Record<PanelSection, string[]> = {
    new: news.fresh.map(newsName),
    earlier: news.earlier.map(newsName),
    live: oldCases.map(item => item.text),
    you: [...pullRequests, ...data.questions, ...data.todo],
    work: [
      ...agents.map(agent => agent.id),
      ...pullRequests,
      ...tests.flatMap(test => [testName(test), ...test.cases.map(item => item.id)]),
      ...groups.map(groupName),
      ...data.worktrees.map(tree => tree.branch ?? tree.path),
    ],
    candidates: candidates.map(candidate => candidate.hash),
    next: data.upNext ?? [],
    only: data.onlyYou ?? [],
    saved: data.savedForLater,
  }

  return Object.fromEntries([
    ...(Object.keys(names) as PanelSection[]).flatMap(section => names[section].map(name => [foldKey(section, name), isFoldedAtFirst(section)] as const)),
    ...approvals.map(name => [foldKey('you', name), isFoldedAtFirst('you', { isApproval: true })] as const),
    ...tests.flatMap(test => test.cases.map(item => [foldKey('live', item.id), isFoldedAtFirst('live', { isAnswered: isAnswered(draft, test, item) })] as const)),
  ])
}

/** What the collected reactions are held against (`settled`): the files as just read, and the PRs of the last refresh unless GitHub could not be reached then. */
export function sourcesOf(data: Snapshot, { questions, tests, broken, isRead }: BriefingFiles, lines: readonly string[]): Sources {
  return {
    tests: isRead.tests ? { tests, broken } : null,
    questions: isRead.questions ? questions : null,
    // With no code review by the user, no accept of one is left to send.
    pullRequests: data.isCodeReviewOff === true ? [] : data.errors.length > 0 ? null : openPullRequestsOf(data),
    lines,
  }
}

/** After a refresh: the reactions that no longer fit leave, and so does old news. `before` is the panel as it was, for the lines of PRs GitHub did not list this time. */
export async function settleKept(
  $: EngineInterface,
  data: Snapshot,
  before: Snapshot | null,
  files: BriefingFiles,
  agents: readonly RunningAgent[],
  againSeenAt: Readonly<Record<number, number>>,
): Promise<void> {
  const news = await changeNews($, data.repoRoot, current => recentNews(current, data.fetchedAt))
  const lines = [...panelLines(data, news, agents), ...(data.errors.length > 0 && before !== null ? panelLines(before, news, agents) : [])]

  await changeDraft($, data.repoRoot, draft => settled(draft, { ...sourcesOf(data, files, lines), againSeenAt }))
}

async function notableIn($: EngineInterface, root: string): Promise<Notable> {
  const { questions, tests } = await readBriefingFiles($, root)

  return { news: (await newsIn($, root)).fresh, questions, tests }
}

/** The mode turns on: what is there already gives no notification. */
export async function markPresent($: EngineInterface, root: string): Promise<void> {
  const found = await notableIn($, root)

  await change($, keptNotified($), root, notified => markNotified(found, notified))
}

const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * Sends one notification, by the user's own channel for them or else, when this terminal has none, with `notify-send`. `later`
 * when there was nowhere to show it right now, `never` when nothing here can. One the user turned off, or a hook of theirs refused, is done.
 */
async function sendNotice($: EngineInterface, title: string, text: string): Promise<'done' | 'later' | 'never'> {
  const answer = await $.ui.notify(text, { title }).catch(() => ({ isSent: false as const, reason: 'no-surface' as const }))

  if (answer.isSent || answer.reason === 'disabled' || answer.reason === 'refused') {
    return 'done'
  }

  if (answer.reason === 'no-surface') {
    return 'later'
  }

  // The body of a desktop notification is markup.
  const run = await $.process.run(['notify-send', '--app-name=Claude Code', '--', title, escaped(text)], { timeoutMs: NOTIFY_SEND_TIMEOUT_MS }).catch(() => null)

  return run?.exitCode === 0 ? 'done' : 'never'
}

/**
 * The end of a turn of the orchestrator: one notification for everything that came up. It is marked before it is sent, so that a
 * turn that ends meanwhile does not send it too; the marks go again when it has to be tried after the next turn.
 */
export async function notifyUser($: EngineInterface, root: string, title: string): Promise<void> {
  // A session that has no marks yet, as after a reload from a version without them, did not see the mode turn on.
  if ((await read($, notifiedAtom))[root] === undefined) {
    return markPresent($, root)
  }

  const found = await notableIn($, root)
  const notice: { text: string | null; added: string[] } = { text: null, added: [] }

  await change($, keptNotified($), root, notified => {
    const marked = markNotified(found, notified)

    notice.text = noticeOf(found, notified)
    notice.added = marked.filter(name => !notified.includes(name))

    return marked
  })

  if (notice.text === null) {
    return
  }

  const how = await sendNotice($, title, notice.text)

  if (how === 'later') {
    await change($, keptNotified($), root, notified => notified.filter(name => !notice.added.includes(name)))
  } else {
    await update($, cannotNotify, () => how === 'never')
  }
}
