/**
 * The Orchestrator panel, as it is drawn: `drawPanel` reads the state and gives the tree. What its buttons do is in register.tsx
 * and briefing-actions.ts. Each atom is named here again, and `$` only goes to imported functions that are declared as one, as the
 * engine follows it no further.
 *
 * From top to bottom: what is new, the test on the test checkout, what waits for the user, and the rest, folded. Below that, always
 * in view, are the one text field and Send. Every section and item folds, but a question, which is one row. A test that waits for
 * something is only under Waiting in Work, with nothing to press.
 */

import { atom, read } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import type { Candidate, LiveTest, LiveTestCase, NewsItem, PullRequest, Question, Reaction, RunningAgent, SavedButton, TestCase, TestGroup } from '../types'
import { acceptedRecord, acceptedText } from './accepted'
import type { AcceptKind } from './accepted'
import { collect, collectAgain, collectAllOk, FIELD, keepWords, openPullRequestsOf, PANE, panelLines, pressFold, setTyped, takeReactionBack, typedOn, writeOn } from './briefing-actions'
import { buttonLabel, NEW_BUTTON_STATE, placeButtons, statusText } from './buttons'
import { buttonsToShow, labelWidthOf, paddedLabel } from './buttons-panel'
import { collectedOn, isAnswered, NO_DRAFT, reactionKey, sendLabel, unsentOf } from './draft'
import { foldKey, groupName, isFolded, isFoldedAtFirst, newsName, testName } from './folds'
import type { PanelSection } from './folds'
import { isCheckoutWaiting, isReady, isToTest, orderedCases, resultText, withoutTest } from './live-tests'
import { NO_NEWS, oldestFirst, recentNews, whenOf } from './news'
import { shortOf } from './plan-comments'
import {
  acceptGroupPrompt,
  groupProblemPrompt,
  openPrompt,
  problemFoundPrompt,
  shaOf,
  statusPrompt,
  testedPrompt,
  testedTogetherPrompt,
  testGroupPrompt,
  testThisPrompt,
} from './prompts'
import { blocksOf, nameOf, sentAnswersOf, stepBlocksOf } from './questions'
import {
  answerAgain,
  answersIn,
  background,
  dismissCandidate,
  openQuestions,
  pendingIn,
  pressButton,
  pressSeen,
  pressSend,
  pressStop,
  progressLists,
  recordAccept,
  seeButton,
  sendPanelPrompt,
  sendProblem,
  setPending,
  startWalk,
  testAcceptsOf,
  waitingIn,
  walkedMarks,
} from './register'
import { agentCountOf, changedLabel, groupOnCheckout, mergeWaitsFor, pullRequestFor, splitPullRequests, taskLineOf } from './status'
import { walkedLabelOf } from './walked'

const isOn = atom({ plugin: 'orch', key: 'isOn' } as const, false)
const snapshot = atom({ plugin: 'orch', key: 'snapshot' } as const, null)
const agents = atom({ plugin: 'orch', key: 'agents' } as const, [])
const candidates = atom({ plugin: 'orch', key: 'candidates' } as const, [])
const accepts = atom({ plugin: 'orch', key: 'accepts' } as const, {})
const againSeenAt = atom({ plugin: 'orch', key: 'againSeenAt' } as const, {})
const carried = atom({ plugin: 'orch', key: 'carried' } as const, {})
const questionsSent = atom({ plugin: 'orch', key: 'questionsSent' } as const, {})
const buttons = atom({ plugin: 'orch', key: 'buttons' } as const, {})
const buttonNote = atom({ plugin: 'orch', key: 'buttonNote' } as const, null)
const allNews = atom({ plugin: 'orch', key: 'news' } as const, {})
const allFolds = atom({ plugin: 'orch', key: 'folds' } as const, {})
const allDrafts = atom({ plugin: 'orch', key: 'draft' } as const, {})
const allWriting = atom({ plugin: 'orch', key: 'writing' } as const, {})
const cannotNotify = atom({ plugin: 'orch', key: 'cannotNotify' } as const, false)

/** The least columns the title of an item keeps beside its buttons; with fewer they go on a line of their own below it. */
const MIN_TITLE = 26
/** The same for the row of a question, which stays one row as long as its label can still be told. */
const MIN_LABEL = 12
/** The mark of a question that blocks work, after its title. */
const BLOCKS_WORK = 'blocks work'

/** The news the terminal drew last. While the user reads further down, newer items wait above, so that what they read stays where it is. */
let shownNews: { root: string; items: NewsItem[] } | null = null

/** The element of the panel that has the focus, and those the panel drew last, by key in the order of the tree. */
let focusedKey: string | null = null
let drawnKeys: string[] = []

export function noteFocus(key: string | undefined): void {
  focusedKey = key ?? null
}

const keysIn = (node: unknown): string[] => {
  if (Array.isArray(node)) {
    return node.flatMap(keysIn)
  }

  if (typeof node !== 'object' || node === null || !('type' in node)) {
    return []
  }

  const { type, key, props, children } = node as { type: unknown; key?: unknown; props?: { key?: unknown; children?: unknown }; children?: unknown }
  const own = key ?? props?.key

  return [...((type === 'Button' || type === 'Input') && typeof own === 'string' ? [own] : []), ...keysIn(children ?? props?.children)]
}

/**
 * The terminal keeps the focus by position: a button that appears or goes before the focused one would hand it to another, and Enter
 * would then press that. So when its place changed, the focus is put back on it.
 */
export function keepFocus($: EngineInterface, tree: RenderElement, isFocused: boolean): void {
  const before = drawnKeys
  const key = focusedKey

  drawnKeys = keysIn(tree)

  if (isFocused && key !== null && drawnKeys.includes(key) && before.includes(key) && drawnKeys.indexOf(key) !== before.indexOf(key)) {
    $.clock.after(0, () => void $.ui.focus({ requestId: PANE, key }).catch(() => undefined))
  }
}

/** Something at the right end of an item's line, with the columns it takes on the terminal. */
type Part = { width: number; node: RenderElement; isMark?: true; canWrap?: true }

/** An item that folds: `name` among those of its section, how it starts, and what is at the right end of its line. `kept` shows under the title also when folded. */
type Item = { section: PanelSection; name: string; atFirst?: boolean; right?: (Part | null)[]; indent?: number; kept?: unknown[]; isBlocking?: boolean }

const lengthOf = (text: string): number => [...text].length

export async function drawPanel($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const tree = await panelTree($, e)

  // Elsewhere the surface keeps the focus by key itself.
  if (e.surface === 'terminal') {
    keepFocus($, tree, e.props.isFocused)
  }

  return tree
}

async function panelTree($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const elements = $.ui.resolve(e)
  const { Box, Text, Link, Button, Code } = elements
  const isTerminal = e.surface === 'terminal'
  // A surface without text input (the phone app) cannot take words, so what needs them is left out there.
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

  const root = data.repoRoot
  const now = await $.clock.now()
  const columns = e.props.bodyColumns - 1
  const lists = await progressLists($)
  // The walk button and the walked marks need the walkthrough mod; a snapshot from before a reload may lack the flag.
  const isWalkthrough = data.hasWalkthrough === true
  const walked = isWalkthrough ? await walkedMarks($) : undefined
  // The heads found to have the patch an accept or a walk saw, though the PR's head moved since.
  const foundSame = (await read($, carried))[root] ?? {}
  // The button waiting on a second answer.
  const waiting = await pendingIn($, e.props.isFocused)
  const news = recentNews((await read($, allNews))[root] ?? NO_NEWS, now)
  const folds = (await read($, allFolds))[root] ?? {}
  const draft = (await read($, allDrafts))[root] ?? NO_DRAFT
  const writing = (await read($, allWriting))[root] ?? null

  const prs = data.pullRequests
  const openPrs = openPullRequestsOf(data)
  const checkout = data.testCheckout
  const testingNumber = checkout?.pullRequest?.number
  // PRs whose branch is in the worktree of a running agent are not up to the user yet, drafts and ready ones alike.
  const { inProgress, ready, toTest, waiting: waitingDrafts } = splitPullRequests(prs, data.worktrees, running, data.holds ?? [])

  // ---- The parts every item is made of ----

  const prLink = (pr: { number: number; url: string }, isLong = false) => <Link href={pr.url} label={`${isLong ? 'PR ' : ''}#${pr.number}`} />
  // A text with each `#<n>` of an open PR turned into a link to it.
  const withPrLinks = (text: string) =>
    text.split(/(#\d+)/).map(part => {
      const pr = /^#\d+$/.test(part) ? openPrs.find(other => `#${other.number}` === part) : undefined

      return pr === undefined ? part : <Link href={pr.url} label={part} />
    })
  const isHere = (part: Part | null): part is Part => part !== null
  // A button with chrome (`[ label ]` on the terminal, a native button elsewhere), so it reads as a button in either theme.
  const action = (key: string, label: string, onPress: () => unknown, variant: 'primary' | 'secondary' = 'secondary'): Part => ({
    width: lengthOf(label) + 4,
    node: <Button key={key} label={label} variant={variant} onPress={async () => void (await onPress())} />,
  })
  // One of the answers to an item. The one given is colored, and `mark` says it without color; neither changes a width.
  const choice = (key: string, label: string, given: 'success' | 'error' | null, onPress: () => unknown): Part => ({
    width: lengthOf(label) + 4,
    node: (
      <Button key={key} label={label} onPress={async () => void (await onPress())}>
        <Text color={given ?? undefined} bold={given !== null}>
          {label}
        </Text>
      </Button>
    ),
  })
  const mark = (sign: '✓' | '✗' | ' '): Part => ({ width: 1, node: <Text color={sign === '✗' ? 'error' : 'success'}>{sign}</Text>, isMark: true })
  const note = (text: string, color?: 'success' | 'warning'): Part => ({
    width: lengthOf(text),
    node: (
      <Text color={color} dimColor={color === undefined}>
        {text}
      </Text>
    ),
  })
  // A press on `remark` opens the field for words about one line of the panel.
  const remarkOn = (about: string, line: string): Reaction => ({ kind: 'remark', about, line, text: '' })
  const isWritingOn = (target: Reaction) => writing !== null && reactionKey(writing) === reactionKey(target)
  const remark = (about: string, line: string): Part | null => {
    const target = remarkOn(about, line)

    return Input === undefined
      ? null
      : {
          width: 6,
          node: (
            <Button key={reactionKey(target)} label="remark" plain dimColor={!isWritingOn(target)} onPress={() => writeOn($, root, target)}>
              <Text dimColor={!isWritingOn(target)} bold={isWritingOn(target)}>
                remark
              </Text>
            </Button>
          ),
        }
  }
  const sentText = (sent: number | 'sending') => (sent === 'sending' ? 'sending' : sent === 0 ? 'sent' : `sent ${whenOf(sent, now)}`)
  const sentOn = (key: string): number | 'sending' | null => collectedOn(draft, key)?.sent ?? null
  const warning = (text: string) => (
    <Text color="warning" wrap="wrap">
      {text}
    </Text>
  )
  // The words collected on an item, when they went out, and why an answer is gone.
  const wordsLine = (key: string, lead: string) => {
    const item = collectedOn(draft, key)
    const words = item?.reaction.kind === 'case' ? item.reaction.problem : item?.reaction.kind === 'remark' ? item.reaction.text : null

    return words === null || words === undefined ? null : (
      <Text wrap="wrap">
        <Text bold>{lead} </Text>
        {words}
        {item?.reaction.kind === 'remark' && item.sent !== null ? <Text dimColor> ({sentText(item.sent)})</Text> : ''}
      </Text>
    )
  }
  const remarkLine = (about: string, line: string) => wordsLine(reactionKey(remarkOn(about, line)), 'Your remark:')
  const changedLine = (key: string) => (draft.changed.includes(key) ? warning('Changed since your answer, which was dropped.') : null)
  // What was sent stays until the orchestrator handled it; when that takes too long, it can go along once more.
  const sendAgainLine = (key: string) => (typeof sentOn(key) === 'number' ? line(action(`again-${key}`, 'Send again', () => collectAgain($, root, key))) : null)

  // Buttons and texts side by side, going on below when they do not fit.
  const line = (...parts: (Part | null)[]) => {
    const shown = parts.filter(isHere)

    return shown.length === 0 ? null : (
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        {shown.map(part => (
          <Box flexShrink={part.canWrap ? 1 : 0}>{part.node}</Box>
        ))}
      </Box>
    )
  }
  // `left` with buttons at the right end of its line; where the terminal is too narrow for both, the buttons go below it.
  const lineWith = (left: RenderElement, right: Part[], indent: number, { room = MIN_TITLE, below = 4 } = {}) => {
    const width = right.reduce((sum, part) => sum + part.width + 1, 0)
    const isBelow = isTerminal && columns - indent - width < room

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" columnGap={1}>
          <Box flexDirection="row" flexGrow={1} flexShrink={1}>
            {left}
          </Box>
          {!isBelow && right.map(part => <Box flexShrink={0}>{part.node}</Box>)}
        </Box>
        {isBelow && <Box paddingLeft={below}>{line(...right.filter(part => !part.isMark), ...right.filter(part => part.isMark))}</Box>}
      </Box>
    )
  }
  const keyOf = ({ section, name }: Item) => foldKey(section, name)
  const startsFolded = ({ section, atFirst }: Item) => atFirst ?? isFoldedAtFirst(section)
  const isOpen = (item: Item) => !isFolded(folds, keyOf(item), startsFolded(item))
  // The title of an item, or of a section: a press folds it, or opens it.
  const foldButton = (key: string, atFirst: boolean, isUnfolded: boolean, title: unknown, isBold = false) => (
    <Button key={`fold-${key}`} plain onPress={() => pressFold($, root, key, atFirst)}>
      <Box flexDirection="row">
        <Box flexShrink={0}>
          <Text bold={isBold} color={isBold ? 'claude' : undefined}>{isUnfolded ? '▾ ' : '▸ '}</Text>
        </Box>
        <Box flexShrink={1}>
          <Text wrap={isUnfolded ? 'wrap' : 'truncate-end'} bold={isBold} color={isBold ? 'claude' : undefined}>
            {title as never}
          </Text>
        </Box>
      </Box>
    </Button>
  )
  // A title, and after it the mark of one that blocks work, which stays when the title is cut off.
  const marked = (title: RenderElement, isBlocking: boolean) =>
    isBlocking ? (
      <Box flexDirection="row" columnGap={1}>
        <Box flexShrink={1}>{title}</Box>
        <Box flexShrink={0}>
          <Text color="warning">{BLOCKS_WORK}</Text>
        </Box>
      </Box>
    ) : (
      title
    )
  // An item: one line when folded, cut off; the whole title with `body` under it when open.
  const item = (given: Item, title: unknown, body: () => unknown[]) => {
    const { right = [], indent = 1, kept = [], isBlocking = false } = given
    const under = [...kept, ...(isOpen(given) ? body() : [])]

    return (
      <Box flexDirection="column" paddingLeft={indent}>
        {lineWith(marked(foldButton(keyOf(given), startsFolded(given), isOpen(given), title), isBlocking), right.filter(isHere), indent)}
        {under.some(Boolean) && (
          <Box flexDirection="column" paddingLeft={4}>
            {under as never}
          </Box>
        )}
      </Box>
    )
  }
  // An item that is only a text: open, the text stands beside what names it (its number, its time), with its PRs as links.
  const textItem = (given: Item, lead: string, text: string, body: unknown[] = [], color?: 'error') => {
    const { right = [], indent = 1 } = given
    const isUnfolded = isOpen(given)
    const name = lead === '' ? '' : `${lead} `

    return (
      <Box flexDirection="column" paddingLeft={indent}>
        {lineWith(
          <Box flexDirection="row" flexGrow={1} flexShrink={1}>
            <Box flexShrink={isUnfolded ? 0 : 1}>{foldButton(keyOf(given), startsFolded(given), isUnfolded, isUnfolded ? name : `${name}${text}`)}</Box>
            {isUnfolded && (
              <Box flexGrow={1} flexShrink={1}>
                <Text wrap="wrap" color={color}>
                  {withPrLinks(text)}
                </Text>
              </Box>
            )}
          </Box>,
          right.filter(isHere),
          indent,
        )}
        {isUnfolded && body.some(Boolean) && (
          <Box flexDirection="column" paddingLeft={4}>
            {body as never}
          </Box>
        )}
      </Box>
    )
  }
  const section = (name: PanelSection, title: string, summary: string, body: () => unknown[], right: Part[] = []) => {
    const atFirst = isFoldedAtFirst(name)
    const isUnfolded = !isFolded(folds, foldKey(name), atFirst)

    return (
      <Box flexDirection="column">
        {lineWith(
          foldButton(foldKey(name), atFirst, isUnfolded, summary === '' ? title : [title, <Text bold={false} color="text">{`  ${summary}`}</Text>], true),
          right,
          0,
        )}
        {isUnfolded && (body() as never)}
      </Box>
    )
  }
  const nothing = (text: string) => (
    <Box paddingLeft={2}>
      <Text dimColor wrap="wrap">
        {text}
      </Text>
    </Box>
  )
  // A text of a question or a case: a paragraph wraps, a block keeps its lines and spaces, each line cut at the panel's edge.
  // The indent of an italic line is its box's, so that it holds when the line wraps.
  const textBlocks = (text: string, lead = '', blocks = blocksOf(text)) =>
    blocks.map((block, index) =>
      block.isPreformatted ? (
        <Box marginTop={block.isApart ? 1 : 0}>
          <Code source={block.text} wrap="truncate-end" />
        </Box>
      ) : (
        <Box marginTop={block.isApart ? 1 : 0} paddingLeft={block.italicIndent ?? 0}>
          <Text italic={block.italicIndent !== undefined} wrap="wrap">
            {index === 0 ? lead : ''}
            {withPrLinks(block.text)}
          </Text>
        </Box>
      ),
    )

  // ---- What a PR shows, wherever it is listed ----

  const stackNote = (pr: { baseRefName: string }) => {
    const below = prs.find(other => other.headRefName === pr.baseRefName)

    return below === undefined ? '' : ` on #${below.number}`
  }
  // With the walkthrough mod installed: whether the PR was walked.
  const walkMark = (pr: PullRequest) => {
    const label = isWalkthrough ? walkedLabelOf(walked, root, pr.number, pr.headRefOid, foundSame) : null

    return label === null ? '' : <Text color={label === 'walked' ? 'success' : 'warning'}>{` ${label}`}</Text>
  }
  // The PR as a link, with its title, the PR it sits on and whether it was walked.
  const prLine = (pr: PullRequest) => (
    <Text wrap="wrap">
      {prLink(pr)} {pr.title}
      <Text dimColor>{stackNote(pr)}</Text>
      {walkMark(pr)}
    </Text>
  )
  const walkButton = (pr: PullRequest) => (isWalkthrough ? action(`walk-${pr.number}`, 'walk', () => startWalk($, pr.number)) : null)
  const sendButton = (key: string, label: string, number: number, text: string) => action(key, label, () => sendPanelPrompt($, number, text))
  // The PRs held back (`## Hold` in state.md), by number, with what they wait for.
  const holds = new Map((data.holds ?? []).map(hold => [hold.pr, hold.reason === '' ? 'on hold' : hold.reason]))
  const holdLine = (pr: { number: number }) => (holds.has(pr.number) ? warning(`held: ${holds.get(pr.number)}`) : null)
  // The Accepts pressed in this repo. Once one is sent its button is hidden, and `accepted at <sha7>` stands in its place, until
  // the head moves to another patch or the PR is under "Accept again". A moved head with the same patch (`foundSame`) keeps it.
  const records = (await read($, accepts))[root] ?? []
  const seenAgain = (await read($, againSeenAt))[root] ?? {}
  const recordOf = (pr: PullRequest, kind: AcceptKind) => acceptedRecord(records, pr, kind, seenAgain, foundSame)
  const acceptedNote = (pr: PullRequest, kind: AcceptKind) => {
    const record = recordOf(pr, kind)

    return record === undefined ? null : note(acceptedText(record, pr), 'success')
  }
  // The PRs the orchestrator asks to accept again (`## Accept again` in state.md), by number, with why.
  const againReasons = new Map((data.acceptAgain ?? []).map(({ pr, reason }) => [pr, reason]))
  const acceptAgainLine = (pr: PullRequest, kind: AcceptKind) => {
    const reason = againReasons.get(pr.number)

    return reason === undefined || recordOf(pr, kind) !== undefined ? null : warning(reason === '' ? 'accept again' : `accept again: ${reason}`)
  }

  // ---- The accept of a manual test whose cases are not in a file: it is sent at once ----

  // Accept on a held PR shows the hold first, with Accept anyway and Cancel in its place. `place` keeps the keys of the test
  // on the checkout apart from those of the PR's row; `accepted` is what Accept anyway does.
  const holdQuestion = (pr: { number: number }, place: '' | 'now-', accepted: () => unknown): Part[] => [
    { ...note(`Held: ${holds.get(pr.number)}. Accept anyway?`, 'warning'), canWrap: true },
    action(`hold-yes-${place}${pr.number}`, 'Accept anyway', accepted, 'primary'),
    action(`hold-no-${place}${pr.number}`, 'Cancel', () => setPending($, null)),
  ]
  const testedButton = (key: string, pr: PullRequest, place: '' | 'now-' = ''): (Part | null)[] => {
    const text = testedPrompt(pr)
    const accepted = acceptedNote(pr, 'tested')

    if (text === null || accepted !== null) {
      return [text === null ? null : accepted]
    }

    const send = async () => {
      if (await sendPanelPrompt($, pr.number, text)) {
        await recordAccept($, root, pr, 'tested')
      }
    }

    if (waiting?.kind === 'hold' && waiting.pr === pr.number) {
      return holdQuestion(pr, place, () => setPending($, null).then(send))
    }

    return [action(key, 'Accept', holds.has(pr.number) ? () => setPending($, { kind: 'hold', pr: pr.number }) : send, 'primary')]
  }
  // One prompt accepts every PR that was tested together, at the head that was tested, and asks no hold (the test is what such a
  // hold waits for). Each gets its accept, and the button stays until every one that is still open has one.
  const togetherButton = (key: string, label: string, text: string | null, tested: { number: number; headRefOid: string }[], accepted: Part | null): Part | null => {
    const stillOpen = openPrs.filter(pr => tested.some(other => other.number === pr.number))

    if (text === null) {
      return null
    }

    if (stillOpen.length > 0 && stillOpen.every(pr => recordOf(pr, 'tested') !== undefined)) {
      return accepted
    }

    return action(
      key,
      label,
      async () => {
        if (await sendPanelPrompt($, tested[0]?.number ?? 0, text)) {
          for (const pr of tested) {
            await recordAccept($, root, pr, 'tested')
          }
        }
      },
      'primary',
    )
  }
  const acceptGroupButton = (key: string, group: TestGroup) =>
    togetherButton(key, 'Accept group', acceptGroupPrompt(group), group.pullRequests.map(({ number, sha }) => ({ number, headRefOid: sha })), note('group accepted', 'success'))
  // Problem found opens a field for what was seen, with Cancel in its place; Enter sends it at once.
  const isAskingProblem = (pr: { number: number }) => waiting?.kind === 'problem' && waiting.pr === pr.number
  const problemButton = (pr: PullRequest) =>
    Input === undefined
      ? null
      : isAskingProblem(pr)
        ? action(`problem-cancel-${pr.number}`, 'Cancel', () => setPending($, null))
        : action(`problem-${pr.number}`, 'Problem found', () => setPending($, { kind: 'problem', pr: pr.number }))
  const problemField = (pr: PullRequest, prompt: (number: number, text: string) => string) =>
    Input !== undefined &&
    isAskingProblem(pr) && (
      <Box paddingLeft={2}>
        <Input
          key={`problem-input-${pr.number}`}
          label="What you saw"
          placeholder="Enter sends it to the orchestrator"
          submitLabel="send"
          autoFocus
          onSubmit={(value: string) => void sendProblem($, pr.number, value, prompt(pr.number, value))}
        />
      </Box>
    )

  // ---- The buttons the opener made for the test ----

  // In every status one keeps its one line and the width of the longest label: only the text at the end of the line changes, and
  // that is cut off.
  const tests = data.tests ?? []
  const onCheckout = tests.find(test => test.id === data.liveTest)
  const isHeld = isCheckoutWaiting(tests, onCheckout, checkout)
  // The test the user can do on the checkout.
  const live = isHeld ? undefined : onCheckout
  const testGroups = data.testGroups ?? []
  const groupNow = groupOnCheckout(testGroups, checkout)
  const oldCases = groupNow === undefined ? (data.testingCases ?? []) : groupNow.features.flatMap(feature => feature.cases)
  const buttonSet = (await read($, buttons))[root]
  const testButtons = buttonsToShow(buttonSet, checkout?.head, running)
  const placedButtons = placeButtons(testButtons, live === undefined ? oldCases.map(({ text }) => text) : live.cases.map(({ id, title }) => `${id} ${title}`))
  const labelWidth = labelWidthOf(testButtons)
  const said = await read($, buttonNote)
  const testButtonRow = (button: SavedButton) => {
    const { id } = button
    const state = buttonSet?.states[id] ?? NEW_BUTTON_STATE
    const answer = said?.id === id ? said.text : null
    const isFailed = answer === null && !state.isRunning && state.lastRun?.isOk === false

    return (
      <Box flexDirection="row" columnGap={1}>
        <Box width={labelWidth + 4} flexShrink={0}>
          <Button key={`press-${id}`} label={paddedLabel(buttonLabel(button, state), labelWidth)} onPress={() => background(pressButton($, root, id))} />
        </Box>
        <Box flexShrink={0} marginRight={1}>
          <Button key={`see-${id}`} label="see" plain dimColor onPress={() => seeButton($, root, button)} />
        </Box>
        <Text color={isFailed ? 'error' : undefined} dimColor={!isFailed} wrap="truncate-end" maxLines={1}>
          {answer ?? statusText(button, state)}
        </Text>
      </Box>
    )
  }
  const buttonsOfTest = placedButtons.top.map(button => <Box paddingLeft={2}>{testButtonRow(button)}</Box>)

  // ---- New ----

  const isReadingBelow = isTerminal && e.props.scroll.offset > 0 && shownNews?.root === root
  const fresh = isReadingBelow ? (shownNews?.items ?? []) : oldestFirst(news.fresh)
  const waitingAbove = news.fresh.filter(({ about, at }) => !fresh.some(shown => shown.about === about && shown.at === at)).length

  if (isTerminal) {
    shownNews = { root, items: fresh }
  }

  // Seen: what is on screen goes to Earlier, and the items that waited while the user read further down come in.
  const see = (shown: NewsItem[]) => () => {
    shownNews = null

    return pressSeen($, root, shown)
  }
  const newsItem = (news: NewsItem, name: 'new' | 'earlier') =>
    textItem(
      {
        section: name,
        name: newsName(news),
        right: [remark(news.about, news.text), name === 'new' ? action(`seen-${newsName(news)}`, 'Seen', see([news])) : null],
        indent: name === 'new' ? 1 : 2,
      },
      whenOf(news.at, now),
      `${news.urgent === null ? '' : `${news.urgent}: `}${news.about} ${news.text}`,
      [remarkLine(news.about, news.text), sendAgainLine(reactionKey(remarkOn(news.about, news.text)))],
      news.urgent === null ? undefined : 'error',
    )
  const earlier = { section: 'new', name: 'Earlier', atFirst: true } as const
  // A remark that was not sent yet stays, also when newer news took the place of the line it is on.
  const lines = panelLines(data, news, running)
  const loose = unsentOf(draft).flatMap(({ reaction }) => (reaction.kind === 'remark' && !lines.includes(reaction.line) ? [reaction] : []))
  const newSection = section(
    'new',
    fresh.length === 0 ? 'NEW' : `NEW since ${whenOf(Math.min(...fresh.map(news => news.at)), now)} (${fresh.length})`,
    fresh.length === 0 ? 'nothing new' : '',
    () => [
      ...fresh.map(news => newsItem(news, 'new')),
      ...loose.map(reaction => (
        <Box paddingLeft={2}>
          {lineWith(
            <Text wrap="wrap">
              <Text bold>Your remark on {reaction.about}: </Text>
              {reaction.text}
            </Text>,
            [action(`back-${reactionKey(reaction)}`, 'Take back', () => takeReactionBack($, root, reactionKey(reaction)))],
            1,
          )}
        </Box>
      )),
      news.earlier.length === 0 ? null : item(earlier, `Earlier (${news.earlier.length})`, () => []),
      ...(news.earlier.length > 0 && isOpen(earlier) ? news.earlier.map(news => newsItem(news, 'earlier')) : []),
    ],
    fresh.length === 0
      ? []
      : [action('seen', 'Seen', see(fresh))],
  )

  // ---- Live testing ----

  const caseReaction = (test: LiveTest, id: string): Extract<Reaction, { kind: 'case' }> => ({ kind: 'case', test: test.id, round: test.round, case: id, problem: null })
  const caseRow = (test: LiveTest, tested: LiveTestCase, own: SavedButton[], place: { section: 'live' | 'work'; indent: number }) => {
    const { id, title, result, start, data: needs } = tested
    const reaction = caseReaction(test, id)
    const key = reactionKey(reaction)
    const collected = collectedOn(draft, key)
    const isProblem = collected?.reaction.kind === 'case' && collected.reaction.problem !== null
    const sent = collected?.sent ?? null
    const right =
      sent !== null
        ? [note(sentText(sent))]
        : !isToTest(tested)
          ? [note(result.kind === 'problem' ? 'being fixed' : resultText(result), result.kind === 'accepted' ? 'success' : undefined)]
          : place.section === 'work'
            ? // Only the live test takes answers. One given while it was live stays in view.
              collected === undefined
              ? []
              : [mark(isProblem ? '✗' : '✓')]
            : [
                mark(collected === undefined ? ' ' : isProblem ? '✗' : '✓'),
                choice(`ok-${id}`, 'OK', collected !== undefined && !isProblem ? 'success' : null, () => collect($, root, reaction)),
                Input === undefined ? null : choice(`problem-${id}`, 'Problem', isProblem || isWritingOn(reaction) ? 'error' : null, () => writeOn($, root, reaction)),
              ]
    const needed = [start === null ? '' : `Start: ${start}`, needs === null ? '' : `Data: ${needs}`].filter(part => part !== '')

    return item(
      { section: place.section, name: id, atFirst: isFoldedAtFirst(place.section, { isAnswered: isAnswered(draft, test, tested) }), right, indent: place.indent },
      `${id} ${title}${result.kind === 'retest' ? ' (again)' : ''}`,
      () => [
        changedLine(key),
        wordsLine(key, 'You saw:'),
        sendAgainLine(key),
        result.kind === 'retest' || result.kind === 'problem' ? warning(resultText(result)) : null,
        needed.length === 0 ? null : (
          <Text dimColor wrap="wrap">
            {needed.map(part => (/[.!?]$/.test(part) ? part : `${part}.`)).join(' ')}
          </Text>
        ),
        ...own.map(testButtonRow),
        ...textBlocks(tested.steps, '', stepBlocksOf(tested.steps)),
        ...textBlocks(tested.see, 'You should see: '),
      ],
    )
  }
  const toDoIn = (test: LiveTest) => test.cases.filter(tested => isToTest(tested) && collectedOn(draft, reactionKey(caseReaction(test, tested.id))) === undefined).length
  const progressOf = (test: LiveTest) => `${toDoIn(test)} of ${test.cases.length} to do`
  // The PRs of a test as links, and what stops their accept: a head that moved after the test.
  const testedPrs = (test: Pick<LiveTest, 'pullRequests'>) => (
    <Text wrap="wrap">
      {test.pullRequests.map(({ number, sha }, index) => {
        const pr = openPrs.find(other => other.number === number)

        return (
          <Text>
            {index === 0 ? '' : '  '}
            {pr === undefined ? `#${number}` : prLink(pr)}
            {pr !== undefined && !pr.headRefOid.startsWith(sha) ? <Text color="warning"> has newer commits</Text> : ''}
          </Text>
        )
      })}
    </Text>
  )
  // Open and Test this name a test by its title, or by its PR when it has one.
  const [firstTested] = live?.pullRequests ?? []
  const openTest = (test: LiveTest) => (test.pullRequests.length > 1 || firstTested === undefined ? testGroupPrompt(test.title) : openPrompt(firstTested.number))
  const testThis = (key: string, test: LiveTest) => {
    const [first, second] = test.pullRequests

    return isReady(test) ? sendButton(key, 'Test this', first?.number ?? 0, first !== undefined && second === undefined ? testThisPrompt(first.number) : testGroupPrompt(test.title)) : null
  }
  const testHeader = (left: RenderElement, ...right: (Part | null)[]) => <Box paddingLeft={2}>{lineWith(left, right.filter(isHere), 2, { room: 14, below: 0 })}</Box>
  const indented = (body: unknown) =>
    body ? (
      <Box flexDirection="column" paddingLeft={2}>
        {body as never}
      </Box>
    ) : null
  // All OK stays, dimmed, once every case has an answer: were it gone, the next Enter would press what took its place.
  const allOkButton = (test: LiveTest) => {
    const isAnswerable = test.cases.some(tested => isToTest(tested) && sentOn(reactionKey(caseReaction(test, tested.id))) === null)

    return !isAnswerable
      ? null
      : {
          width: 10,
          node: <Button key="all-ok" label="All OK" variant="secondary" dimColor={toDoIn(test) === 0} onPress={() => (toDoIn(test) === 0 ? undefined : collectAllOk($, root, test))} />,
        }
  }
  const isAccepted = (test: LiveTest) => {
    const tested = openPrs.filter(pr => test.pullRequests.some(({ number }) => number === pr.number))

    return tested.length > 0 && tested.every(pr => recordOf(pr, 'tested') !== undefined)
  }
  const fileTest = (test: LiveTest) => [
    testHeader(
      testedPrs(test),
      sendButton('open-test', 'Open', firstTested?.number ?? 0, openTest(test)),
      allOkButton(test) ?? (isAccepted(test) ? note('accepted', 'success') : null),
    ),
    ...test.pullRequests.map(({ number }) => (holds.has(number) ? indented(warning(`#${number} held: ${holds.get(number)}`)) : null)),
    test.summary === '' ? null : indented(textBlocks(test.summary)),
    ...buttonsOfTest,
    ...orderedCases(test).map(tested => caseRow(test, tested, placedButtons.cases[test.cases.indexOf(tested)] ?? [], { section: 'live', indent: 1 })),
  ]

  // The form a project has that keeps its cases under `## Testing now` in state.md: the line and the cases as written there, with
  // buttons that send at once.
  const changedMark = (isChanged: boolean) => (isChanged ? <Text color="warning"> changed</Text> : '')
  const oldCase = (tested: TestCase, own: SavedButton[], indent: number) =>
    textItem({ section: 'live', name: tested.text, right: tested.isChanged ? [note('changed', 'warning')] : [], indent }, '', tested.text, own.map(testButtonRow))
  const groupTest = (group: TestGroup, pr: PullRequest) => [
    testHeader(
      testedPrs(group),
      sendButton(`open-${pr.number}`, 'Open', pr.number, testGroupPrompt(group.title)),
      acceptGroupButton(`accept-now-${pr.number}`, group),
      problemButton(pr),
    ),
    problemField(pr, (_number, text) => groupProblemPrompt(group.title, text)),
    ...buttonsOfTest,
    ...group.features.flatMap((feature, index) => {
      const at = group.features.slice(0, index).reduce((count, { cases }) => count + cases.length, 0)

      return [
        indented(
          <Text wrap="wrap">
            {withPrLinks(feature.text)}
            {changedMark(feature.isChanged)}
          </Text>,
        ),
        ...feature.cases.map((tested, i) => oldCase(tested, placedButtons.cases[at + i] ?? [], 2)),
      ]
    }),
  ]
  // The PRs a local merge on the test checkout tests together; none on a single-PR checkout, or in a snapshot taken before a reload.
  const together = checkout?.testedTogether ?? []
  const pullRequestTest = (pr: PullRequest, canAccept: boolean) => [
    testHeader(
      <Text wrap="wrap">{prLink(pr, true)}</Text>,
      sendButton(`open-${pr.number}`, 'Open', pr.number, openPrompt(pr.number)),
      ...(!canAccept
        ? []
        : together.length === 0
          ? testedButton(`accept-now-${pr.number}`, pr, 'now-')
          : [togetherButton(`accept-now-${pr.number}`, 'Accept', testedTogetherPrompt(together), together, acceptedNote(pr, 'tested'))]),
      canAccept ? problemButton(pr) : null,
    ),
    problemField(pr, problemFoundPrompt),
    indented(<Text wrap="wrap">{data.testingSummary === null ? pr.title : withPrLinks(data.testingSummary)}</Text>),
    together.length === 0 ? indented(holdLine(pr)) : null,
    indented(acceptAgainLine(pr, 'tested')),
    ...buttonsOfTest,
    ...(oldCases.length > 0 ? oldCases.map((tested, i) => oldCase(tested, placedButtons.cases[i] ?? [], 1)) : [canAccept ? null : nothing('No cases written yet.')]),
  ]
  const next = tests.find(isReady)
  const checkoutPr = checkout?.pullRequest ?? null
  const namedInTests = data.namedInTests ?? null
  // Without test files, open or finished, or with a line of its own in state.md, the PR on the checkout is tested the old way.
  const isOldForm = (namedInTests === null && tests.length + (data.brokenTests ?? []).length === 0) || data.testingSummary !== null
  // The PR that is offered without a test file for it: none when there is nothing on the checkout to test.
  const unwritten = withoutTest(checkout, namedInTests)
  const offeredPr = isOldForm ? checkoutPr : (unwritten.find(pr => pr.number === checkoutPr?.number) ?? unwritten[0] ?? null)
  const nothingNow = (why: string) => [nothing(why), next === undefined ? null : testHeader(<Text wrap="wrap">Next: {next.title}</Text>, testThis('test-next', next))]
  const liveBody = (): unknown[] => [
    ...(live !== undefined
      ? fileTest(live)
      : isHeld
        ? nothingNow('Nothing to test now: the test on the test checkout waits (under Work).')
        : checkoutPr === null
          ? nothingNow(
              checkout === null
                ? 'Test checkout unknown.'
                : checkout.isOnMain
                  ? 'Nothing to test now: the test checkout is on main.'
                  : `Nothing to test now: the test checkout is on no open PR (${checkout.branch ?? checkout.head.slice(0, 7)}).`,
            )
          : offeredPr === null
            ? nothingNow('Nothing to test now.')
            : groupNow !== undefined
              ? groupTest(groupNow, checkoutPr)
              : pullRequestTest(offeredPr, isOldForm)),
    ...(data.brokenTests ?? []).map(({ id, missing }) => indented(warning(`${id}.md is no test yet, it lacks: ${missing.join(', ')}`))),
  ]
  const liveSection = section(
    'live',
    'LIVE TESTING',
    live !== undefined ? live.title : isHeld || offeredPr === null ? '' : groupNow !== undefined ? groupNow.title : `#${offeredPr.number}`,
    liveBody,
    live === undefined ? [] : [note(progressOf(live))],
  )

  // ---- For you ----

  const forUser = await waitingIn($, data)
  const answers = sentAnswersOf((await read($, questionsSent))[root])
  const { answers: answered } = await answersIn($)
  const questionText = (question: Question) => [
    ...textBlocks(question.explanation),
    ...question.options.map(option => <Box flexDirection="column">{textBlocks(`${option.letter}) ${option.text}${option.isRecommended ? ' (recommended)' : ''}`)}</Box>),
  ]
  // One row: a question is read and answered in the Questions pane.
  const questionRow = (question: Question) => {
    const sent = answers[question.id] ?? null
    const isPicked = answered.some(other => other.question.id === question.id)
    const right =
      sent === null
        ? [isPicked ? note('answered', 'success') : null, action(`question-${question.id}`, 'Answer', () => openQuestions($, question.id))]
        : [note(sentText(sent)), typeof sent === 'number' ? action(`again-${question.id}`, 'Answer again', () => answerAgain($, root, question.id)) : null]
    const title = <Text wrap="truncate-end">{`${nameOf(question.id)} ${question.label}`}</Text>
    const room = MIN_LABEL + (question.isBlocking ? BLOCKS_WORK.length + 1 : 0)

    // Two columns further in than the other items, which have their fold mark there.
    return (
      <Box flexDirection="column" paddingLeft={3}>
        {lineWith(marked(title, question.isBlocking), right.filter(isHere), 3, { room, below: 2 })}
      </Box>
    )
  }
  const approvalRow = (question: Question, { action: does, isTyped }: NonNullable<Question['approval']>) => {
    const name = nameOf(question.id)
    const answer = (isYes: boolean): Reaction => ({ kind: 'approval', question: question.id, action: does, isYes })
    const key = reactionKey(answer(true))
    const collected = collectedOn(draft, key)
    const isYes = collected?.reaction.kind === 'approval' ? collected.reaction.isYes : null
    const sent = collected?.sent ?? null
    const right =
      sent !== null
        ? [note(sentText(sent))]
        : [
            mark(isYes === null ? ' ' : isYes ? '✓' : '✗'),
            isTyped ? null : choice(`yes-${question.id}`, 'Yes', isYes === true ? 'success' : null, () => collect($, root, answer(true))),
            choice(`no-${question.id}`, 'No', isYes === false ? 'error' : null, () => collect($, root, answer(false))),
          ]
    // What a yes does, and how to say it: in view for as long as it can be said.
    const asked = [
      <Text wrap="wrap"><Text bold>Yes does: </Text>{withPrLinks(does)}</Text>,
      isTyped ? warning(`Type in chat: yes ${name}`) : null,
    ]

    return item(
      { section: 'you', name, atFirst: isFoldedAtFirst('you', { isApproval: true }), right, isBlocking: question.isBlocking, kept: [changedLine(key), ...(sent === null ? asked : [])] },
      `${name} Approve: ${question.label}`,
      () => [
        ...(sent === null ? [] : asked),
        sendAgainLine(key),
        ...questionText(question),
        remarkLine(name, question.label),
        line(remark(name, question.label)),
      ],
    )
  }
  const reviewRow = (pr: PullRequest) => {
    const review = (isMarked: boolean): Reaction => ({ kind: 'review', pr: pr.number, sha: shaOf(pr.headRefOid), isMarked })
    const key = reactionKey(review(false))
    const collected = collectedOn(draft, key)
    const given = collected?.reaction.kind === 'review' ? collected.reaction.isMarked : null
    const sent = collected?.sent ?? null
    const right =
      sent !== null
        ? [note(sentText(sent))]
        : shaOf(pr.headRefOid) === ''
          ? []
          : [
              mark(given === null ? ' ' : '✓'),
              choice(`accept-review-${pr.number}`, holds.has(pr.number) ? 'Accept anyway' : 'Accept', given === false ? 'success' : null, () => collect($, root, review(false))),
              choice(`accept-marked-${pr.number}`, 'Accept with mark', given === true ? 'success' : null, () => collect($, root, review(true))),
            ]

    return item({ section: 'you', name: `#${pr.number}`, atFirst: sent !== null, right }, `#${pr.number} Ready for code review`, () => [
      changedLine(key),
      sendAgainLine(key),
      prLine(pr),
      holdLine(pr),
      acceptAgainLine(pr, 'review'),
      remarkLine(`#${pr.number}`, pr.title),
      line(walkButton(pr), remark(`#${pr.number}`, pr.title)),
    ])
  }
  // The user's own actions, numbered in the order to do them.
  const remarkItem = (place: Item, lead: string, about: string, text: string) =>
    textItem({ ...place, right: [remark(about, text)] }, lead, text, [remarkLine(about, text), sendAgainLine(reactionKey(remarkOn(about, text)))])
  const todo = forUser.flatMap(item => (item.kind === 'todo' ? [item.text] : []))
  const youSection = section('you', `FOR YOU (${forUser.filter(item => !item.isSent).length})`, forUser.length === 0 ? 'nothing waits for you' : '', () =>
    forUser.map(waits => {
      switch (waits.kind) {
        case 'question':
        case 'approval':
          return waits.question.approval === undefined ? questionRow(waits.question) : approvalRow(waits.question, waits.question.approval)
        case 'review':
          return reviewRow(waits.pullRequest)
        case 'todo':
          return remarkItem({ section: 'you', name: waits.text }, `${todo.indexOf(waits.text) + 1}.`, 'To do', waits.text)
      }
    }),
  )

  // ---- Work ----

  const heading = (label: string, count: number | string) => (
    <Box paddingLeft={2}>
      <Text bold>{`${label} (${count})`}</Text>
    </Box>
  )
  const group = (label: string, rows: unknown[], count: number | string = rows.length) => (rows.length === 0 ? [] : [heading(label, count), ...rows])
  const agentRow = (agent: RunningAgent) => {
    // The agent's task list, when the progress mod has one.
    const task = taskLineOf(lists, agent.id)

    return item(
      { section: 'work', name: agent.id, right: task === null ? [] : [note(task.counter)], indent: 2 },
      [<Text color={agent.status === 'running' ? 'success' : 'warning'}>● </Text>, agent.description],
      () => [
        <Text dimColor wrap="wrap">
          {[agent.type, agent.status === 'running' ? '' : agent.status, task?.current ?? ''].filter(part => part !== '').join(' · ')}
        </Text>,
        remarkLine('agent', agent.description),
        line(remark('agent', agent.description)),
      ],
    )
  }
  // Where the user reviews no code, a ready PR has nothing of theirs to accept or to walk.
  const isReviewOff = data.isCodeReviewOff === true
  const prRow = (pr: PullRequest, kind: AcceptKind, ...right: (Part | null)[]) => {
    const isMergeOnly = isReviewOff && !pr.isDraft

    return item({ section: 'work', name: `#${pr.number}`, right, indent: 2 }, `#${pr.number} ${pr.title}${testingNumber === pr.number ? ' ◀ testing' : ''}`, () => [
      prLine(pr),
      holdLine(pr),
      isMergeOnly ? null : acceptAgainLine(pr, kind),
      remarkLine(`#${pr.number}`, pr.title),
      line(isMergeOnly ? null : walkButton(pr), remark(`#${pr.number}`, pr.title)),
    ])
  }
  const mergeRow = (pr: PullRequest) => {
    const waitsFor = mergeWaitsFor(pr, openPrs, holds.has(pr.number))

    return prRow(pr, 'review', note(waitsFor, waitsFor === 'on hold' || waitsFor === 'checks failed' ? 'warning' : undefined))
  }
  // Stop is a warning, and the first press only asks: "Confirm stop" for a few seconds.
  const stopButton = (pr: PullRequest): Part => {
    const isArmed = waiting?.kind === 'stop' && waiting.pr === pr.number
    const label = isArmed ? 'Confirm stop' : 'Stop'

    return {
      width: lengthOf(label) + 4,
      node: (
        <Button key={`stop-${pr.number}`} label={label} variant="secondary" onPress={() => pressStop($, pr.number)}>
          <Text color={isArmed ? 'error' : 'warning'} bold={isArmed}>
            {label}
          </Text>
        </Button>
      ),
    }
  }
  // The tests that are not live: those to test elsewhere, and every one that waits. Their cases can be read there.
  const testRow = (test: LiveTest) =>
    item(
      {
        section: 'work',
        name: testName(test),
        right: test.waits === null ? [note(progressOf(test)), testThis(`test-file-${test.id}`, test)] : [],
        kept: test.waits === null ? [] : [warning(`Waits: ${test.waits}`)],
        indent: 2,
      },
      test.title,
      () => [testedPrs(test), ...textBlocks(test.summary), ...orderedCases(test).map(tested => caseRow(test, tested, [], { section: 'work', indent: 0 }))],
    )
  // The groups of state.md, each with its open drafts in the group's order; a PR an agent works on keeps its group waiting.
  const groupsToTest = testGroups.flatMap(group => {
    const rows = group.pullRequests.flatMap(({ number }) => prs.find(pr => pr.number === number && pr.isDraft) ?? [])

    return rows.length === 0 ? [] : [{ group, rows, busy: rows.filter(pr => inProgress.includes(pr)) }]
  })
  const groupRow = ({ group, rows, busy }: (typeof groupsToTest)[number]) => {
    const number = group.pullRequests[0]?.number ?? 0
    const right =
      busy.length > 0 ? [note('in progress', 'warning')] : [sendButton(`test-group-${number}`, 'Test group', number, testGroupPrompt(group.title)), acceptGroupButton(`accept-group-${number}`, group)]

    return item({ section: 'work', name: groupName(group), right, indent: 2 }, `Group: ${group.title}${group === groupNow ? ' ◀ testing' : ''}`, () => [
      busy.length === 0 ? null : warning(`waiting: ${busy.map(pr => `#${pr.number}`).join(', ')} in progress`),
      ...rows.flatMap(pr => [prLine(pr), holdLine(pr), line(walkButton(pr))]),
    ])
  }
  const covered = new Set([...tests, ...testGroups].flatMap(test => test.pullRequests.map(({ number }) => number)))
  const testsToDo = tests.filter(test => test !== live && test.waits === null)
  const testsWaiting = tests.filter(test => test.waits !== null)
  const toTestAlone = toTest.filter(pr => !covered.has(pr.number))
  const waitingAlone = waitingDrafts.filter(pr => !covered.has(pr.number))
  // A ready PR whose code review was accepted waits for its merge, not for the user.
  const reviewed = isReviewOff ? [] : ready.filter(pr => recordOf(pr, 'review') !== undefined)
  const counted = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`
  const workSection = section('work', 'WORK', `${counted(running.length, 'agent')}, ${counted(prs.length, 'PR')}`, () => [
    ...group('Running', running.map(agentRow), agentCountOf(running.length, data.agentLimit ?? null)),
    ...group(
      'In progress',
      inProgress.map(pr => prRow(pr, pr.isDraft ? 'tested' : 'review', sendButton(`status-${pr.number}`, 'Status', pr.number, statusPrompt(pr.number)), stopButton(pr))),
    ),
    ...group('Accepted', reviewed.map(pr => prRow(pr, 'review', acceptedNote(pr, 'review')))),
    ...group('To merge', isReviewOff ? ready.map(mergeRow) : []),
    ...group(
      'To test',
      [
        ...testsToDo.map(testRow),
        ...groupsToTest.map(groupRow),
        ...toTestAlone.map(pr => prRow(pr, 'tested', sendButton(`test-${pr.number}`, 'Test this', pr.number, testThisPrompt(pr.number)), ...testedButton(`accept-test-${pr.number}`, pr))),
      ],
      testsToDo.length + groupsToTest.length + toTestAlone.length,
    ),
    // A test that waits has nothing to press. Drafts the orchestrator holds back cannot be tested yet, so they have no Test this.
    ...group('Waiting', [...testsWaiting.map(testRow), ...waitingAlone.map(pr => prRow(pr, 'tested', ...testedButton(`accept-test-${pr.number}`, pr)))]),
    ...group(
      'Worktrees',
      data.worktrees.map(tree => {
        const pr = pullRequestFor(tree, prs)

        return item(
          { section: 'work', name: tree.branch ?? tree.path, right: pr === undefined ? [] : [{ width: lengthOf(`PR #${pr.number}`), node: prLink(pr, true) }], indent: 2 },
          tree.branch ?? `detached ${tree.head.slice(0, 9)}`,
          () => [<Text dimColor wrap="wrap">{tree.path}</Text>],
        )
      }),
    ),
  ])

  // ---- The rest ----

  const list = (name: 'next' | 'only' | 'saved', title: string, about: string, texts: readonly string[]) =>
    texts.length === 0 ? null : section(name, `${title} (${texts.length})`, '', () => texts.map((text, index) => remarkItem({ section: name, name: text }, `${index + 1}.`, about, text)))
  const candidatesSection =
    repeated.length === 0
      ? null
      : section('candidates', `AGENT CANDIDATES (${repeated.length})`, '', () =>
          repeated.slice(0, 5).map((candidate: Candidate) =>
            item(
              { section: 'candidates', name: candidate.hash, right: [action(`dismiss-${candidate.hash}`, 'Dismiss', () => dismissCandidate($, candidate.hash))] },
              `${candidate.count}× ${candidate.excerpt}`,
              () => [],
            ),
          ),
        )

  // ---- The bottom: the one text field, and Send ----

  const willAccept = await testAcceptsOf($, root, draft, tests, openPrs)
  const collectedCount = unsentOf(draft).length + answered.length
  const isSending = draft.collected.some(({ sent }) => sent === 'sending') || Object.values(answers).includes('sending')
  const readyWords =
    collectedCount > 0 ? `${counted(collectedCount, 'answer')} ready` : willAccept.length > 0 ? 'every case is OK' : isSending ? 'sending, after this turn' : 'nothing to send yet'
  const label = sendLabel(willAccept, columns - 4)
  // Beside a long label: the number alone, or nothing, as half a sentence says less.
  const readyText = [readyWords, collectedCount > 0 ? `${collectedCount} ready` : ''].find(text => lengthOf(text) <= columns - lengthOf(label) - 5) ?? ''
  const targetName = writing === null ? '' : writing.kind === 'case' ? writing.case : writing.kind === 'remark' ? (/^[#q]\d/.test(writing.about) ? writing.about : `“${shortOf(writing.line, 16)}”`) : ''
  const field =
    Input === undefined ? (
      <Text dimColor>Write from a terminal or the desktop app.</Text>
    ) : (
      <Input
        key={FIELD}
        label={writing === null ? 'Write' : `On ${targetName}`}
        placeholder={writing === null ? 'first press Problem or remark' : writing.kind === 'case' ? 'what did you see? Enter keeps it' : 'type here, Enter keeps it'}
        value={typedOn(root, writing)}
        rows={2}
        submitLabel="keep"
        onInput={(value: string) => setTyped(root, writing, value)}
        onSubmit={(value: string) => {
          setTyped(root, writing, value)
          background(keepWords($, root))
        }}
      />
    )
  const canSend = collectedCount + willAccept.length > 0 || writing !== null
  const send = (
    <Box flexDirection="row" columnGap={1}>
      <Box flexGrow={1} flexShrink={1}>
        <Text dimColor={collectedCount + willAccept.length === 0} wrap="truncate-end">
          {readyText}
        </Text>
      </Box>
      <Box flexShrink={0}>
        <Button key="send" label={label} variant={canSend ? 'primary' : 'secondary'} dimColor={!canSend} onPress={() => (canSend ? pressSend($, root, willAccept) : undefined)} />
      </Box>
    </Box>
  )
  const rule = <Text dimColor wrap="truncate-end">{'─'.repeat(Math.max(1, e.props.bodyColumns))}</Text>

  const header = (
    <Box flexDirection="column">
      <Text dimColor wrap="truncate-end">
        {data.repoName} · {changedLabel(now - (data.changedAt ?? data.fetchedAt))}
        {waitingAbove === 0 ? '' : ` · ${waitingAbove} more new, at the bottom of NEW`}
      </Text>
      {data.errors.map(error => (
        <Text color="error" wrap="truncate-end">
          {error}
        </Text>
      ))}
      {(await read($, cannotNotify)) && (
        <Text color="warning" wrap="truncate-end">
          This terminal shows no notifications.
        </Text>
      )}
    </Box>
  )
  const sections = [
    newSection,
    liveSection,
    youSection,
    workSection,
    list('next', 'UP NEXT', 'Up next', data.upNext ?? []),
    list('only', 'ONLY YOU', 'Only you', data.onlyYou ?? []),
    list('saved', 'SAVED FOR LATER', 'Saved for later', data.savedForLater),
    candidatesSection,
  ]

  // On the terminal only the sections scroll, and the bottom comes first in the tree, as the terminal keeps the focus by position:
  // what appears in the sections then never takes it off the field.
  return isTerminal ? (
    <Box flexDirection="column-reverse">
      <Box flexDirection="column">
        {rule}
        {field}
        {send}
      </Box>
      <Box flexDirection="column" overflowY="scroll" paddingRight={1}>
        {sections as never}
      </Box>
      {header}
    </Box>
  ) : (
    <Box flexDirection="column">
      {header}
      {sections as never}
      <Box flexDirection="column" marginTop={1}>
        {field}
        {send}
      </Box>
    </Box>
  )
}
