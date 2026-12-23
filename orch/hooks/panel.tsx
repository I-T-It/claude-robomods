/**
 * The Orchestrator panel, as it is drawn: `drawPanel` reads the state and gives the tree. What its buttons do is in register.tsx
 * and briefing-actions.ts. Each atom is named here again, and `$` only goes to imported functions that are declared as one, as the
 * engine follows it no further.
 */

import { atom, read } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { Candidate, PullRequest, RunningAgent, SavedButton, TestGroup } from '../types'
import { acceptedRecord, acceptedText } from './accepted'
import type { AcceptKind } from './accepted'
import { buttonLabel, NEW_BUTTON_STATE, placeButtons, statusText } from './buttons'
import { buttonsToShow, labelWidthOf, paddedLabel } from './buttons-panel'
import {
  acceptGroupPrompt,
  groupProblemPrompt,
  openPrompt,
  problemFoundPrompt,
  reviewAcceptedPrompt,
  statusPrompt,
  testedPrompt,
  testedTogetherPrompt,
  testGroupPrompt,
  testThisPrompt,
} from './prompts'
import { unsentQuestions } from './questions'
import {
  answerMark,
  background,
  dismissCandidate,
  openQuestions,
  pendingIn,
  pressButton,
  pressStop,
  progressLists,
  recordAccept,
  seeButton,
  sendPanelPrompt,
  sendProblem,
  setPending,
  startWalk,
  toggleUpNext,
  walkedMarks,
} from './register'
import { agentCountOf, changedLabel, groupOnCheckout, pullRequestFor, splitPullRequests, taskLineOf } from './status'
import { walkedLabelOf } from './walked'

const isOn = atom({ plugin: 'orch', key: 'isOn' } as const, false)
const snapshot = atom({ plugin: 'orch', key: 'snapshot' } as const, null)
const agents = atom({ plugin: 'orch', key: 'agents' } as const, [])
const candidates = atom({ plugin: 'orch', key: 'candidates' } as const, [])
const upNextFolded = atom({ plugin: 'orch', key: 'upNextFolded' } as const, {})
const accepts = atom({ plugin: 'orch', key: 'accepts' } as const, {})
const againSeenAt = atom({ plugin: 'orch', key: 'againSeenAt' } as const, {})
const carried = atom({ plugin: 'orch', key: 'carried' } as const, {})
const questionsSent = atom({ plugin: 'orch', key: 'questionsSent' } as const, {})
const buttons = atom({ plugin: 'orch', key: 'buttons' } as const, {})
const buttonNote = atom({ plugin: 'orch', key: 'buttonNote' } as const, null)

export async function drawPanel($: EngineInterface, e: RenderInput<'Pane'>) {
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
  // The button waiting on a second answer.
  const waiting = await pendingIn($, e.props.isFocused)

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
}
