/**
 * What the user collects in the panel until they press Send, as pure functions: what a press does (`react`, `takeBack`, `allOk`),
 * what no longer fits and what the orchestrator handled (`settled`), what Send accepts with it (`acceptOf`), and the prompt and its
 * consent (`briefingPrompt`, `consentOf`). The answers picked in the Questions pane are kept apart, and only join in the prompt.
 */

import type { BrokenTest, Collected, Draft, LiveTest, LiveTestCase, PullRequest, Question, Reaction } from '../types'
import { isToTest } from './live-tests'
import { reviewAcceptedMarkedPrompt, reviewAcceptedPrompt, shaOf, testedPrompt, testedTogetherPrompt } from './prompts'
import { answerBlock, nameOf } from './questions'
import type { Answered } from './questions'

export const NO_DRAFT: Draft = { collected: [], changed: [] }

const caseKey = (test: string, id: string): string => `case/${test}/${id}`

/** Which item of the panel a reaction is on; an item has one reaction at most, next to a remark. Two lines can be about the same thing, so a remark goes by its line too. */
export function reactionKey(reaction: Reaction): string {
  switch (reaction.kind) {
    case 'case':
      return caseKey(reaction.test, reaction.case)
    case 'review':
      return `review/${reaction.pr}`
    case 'approval':
      return `approval/${reaction.question}`
    case 'remark':
      return `remark/${reaction.about}/${reaction.line}`
  }
}

/** The reaction kept on an item, by its `reactionKey`. */
export const collectedOn = (draft: Draft, key: string): Collected | undefined => draft.collected.find(item => reactionKey(item.reaction) === key)

/** Whether the user has nothing to do on a case now: it is no longer to test, or it has an answer, sent or not. */
export const isAnswered = (draft: Draft, test: Pick<LiveTest, 'id'>, item: LiveTestCase): boolean => !isToTest(item) || collectedOn(draft, caseKey(test.id, item.id)) !== undefined

/** What Send would send now. */
export const unsentOf = (draft: Draft): Collected[] => draft.collected.filter(item => item.sent === null)

/** The free text of a reaction; null for one that has none. */
const wordsOf = (reaction: Reaction): string | null => (reaction.kind === 'case' ? reaction.problem : reaction.kind === 'remark' ? reaction.text : null)

/** Takes the reaction on an item back, unless it was sent. */
export function takeBack(draft: Draft, key: string): Draft {
  return { ...draft, collected: draft.collected.filter(item => item.sent !== null || reactionKey(item.reaction) !== key) }
}

/**
 * A press or typed words on an item: they replace its reaction. The same press again takes it back, and so do words that were
 * emptied. While an item is being sent a press does nothing.
 */
export function react(draft: Draft, given: Reaction): Draft {
  const key = reactionKey(given)
  const before = collectedOn(draft, key)
  const words = wordsOf(given)?.trim() ?? null

  if (before?.sent === 'sending') {
    return draft
  }

  const reaction: Reaction = given.kind === 'case' ? { ...given, problem: words } : given.kind === 'remark' ? { ...given, text: words ?? '' } : given
  const isAgain = before?.sent === null && JSON.stringify(before.reaction) === JSON.stringify(reaction)

  if (words === '' || (words === null && isAgain)) {
    return takeBack(draft, key)
  }

  return {
    collected: [...draft.collected.filter(item => item !== before), { reaction, sent: null }],
    changed: draft.changed.filter(other => other !== key),
  }
}

/** All OK: every case still to test that has no reaction yet. */
export function allOk(draft: Draft, test: LiveTest): Draft {
  return test.cases
    .filter(item => isToTest(item) && collectedOn(draft, caseKey(test.id, item.id)) === undefined)
    .reduce((current, item) => react(current, { kind: 'case', test: test.id, round: test.round, case: item.id, problem: null }), draft)
}

/** What the panel shows now, to hold the reactions against. Null is what could not be read. `lines` are the texts a remark can be on. */
export type Sources = {
  tests: { tests: readonly LiveTest[]; broken: readonly BrokenTest[] } | null
  questions: readonly Question[] | null
  pullRequests: readonly PullRequest[] | null
  lines: readonly string[]
  /** When each PR under "Accept again" was first seen there, by number. */
  againSeenAt?: Readonly<Record<number, number>>
}

/** Whether the item of a `reactionKey` is still in the panel; what could not be read counts as there. A remark has no item of its own. */
function isThere(key: string, { tests, questions, pullRequests }: Sources): boolean {
  if (key.startsWith('case/')) {
    return tests === null || tests.broken.some(({ id }) => key.startsWith(caseKey(id, ''))) || tests.tests.some(test => test.cases.some(item => caseKey(test.id, item.id) === key))
  }

  if (key.startsWith('approval/')) {
    return questions === null || questions.some(({ id }) => key === `approval/${id}`)
  }

  return !key.startsWith('review/') || pullRequests === null || pullRequests.some(pr => key === `review/${pr.number}`)
}

/** Whether an item is no longer what the user reacted to: another round, another action, another head. */
function isOutdated(reaction: Reaction, { tests, questions, pullRequests }: Sources): boolean {
  switch (reaction.kind) {
    case 'case':
      return (tests?.tests.find(test => test.id === reaction.test)?.round ?? reaction.round) !== reaction.round
    case 'approval': {
      const question = questions?.find(item => item.id === reaction.question)

      return question !== undefined && (question.approval?.action !== reaction.action || (reaction.isYes && question.approval.isTyped))
    }
    case 'review':
      return pullRequests?.find(pr => pr.number === reaction.pr)?.headRefOid.startsWith(reaction.sha) === false
    case 'remark':
      return false
  }
}

/** Whether the orchestrator handled a reaction that was sent at `sentAt`, as far as the panel can see. */
function isHandled(reaction: Reaction, sentAt: number, { tests, lines, againSeenAt = {} }: Sources): boolean {
  if (reaction.kind === 'case') {
    const item = tests?.tests.find(test => test.id === reaction.test)?.cases.find(({ id }) => id === reaction.case)

    return item !== undefined && (reaction.problem === null ? !isToTest(item) : item.result.kind === 'problem')
  }

  return reaction.kind === 'remark' ? !lines.includes(reaction.line) : reaction.kind === 'review' && (againSeenAt[reaction.pr] ?? 0) > sentAt
}

/**
 * The draft after the panel read everything again, and right before Send. A reaction leaves with its item, and when the item is no
 * longer what the user reacted to; one that was not sent then leaves a note (`changed`). What was sent stays until it was handled,
 * and a remark that was not sent always stays.
 */
export function settled(draft: Draft, sources: Sources): Draft {
  const collected: Collected[] = []
  const changed = draft.changed.filter(key => isThere(key, sources))

  for (const item of draft.collected) {
    const key = reactionKey(item.reaction)

    if (item.sent === 'sending') {
      collected.push(item)
    } else if (!isThere(key, sources)) {
      continue
    } else if (isOutdated(item.reaction, sources)) {
      changed.push(...(item.sent === null && !changed.includes(key) ? [key] : []))
    } else if (item.sent === null || !isHandled(item.reaction, item.sent, sources)) {
      collected.push(item)
    }
  }

  return { collected, changed }
}

/** Send was pressed: what was not sent is on its way. */
export const startSending = (draft: Draft): Draft => ({ ...draft, collected: draft.collected.map(item => (item.sent === null ? { ...item, sent: 'sending' } : item)) })

/** The prompt went out `at`, or failed (null), which keeps everything. `keys` are the items it had, as another one can be on its way; left out, all that are. */
export const endSending = (draft: Draft, at: number | null, keys?: readonly string[]): Draft => ({
  ...draft,
  collected: draft.collected.map(item => (item.sent === 'sending' && (keys === undefined || keys.includes(reactionKey(item.reaction))) ? { ...item, sent: at } : item)),
})

/** Send again, on an item that stays on sent: it goes along with the next Send. */
export const sendAgain = (draft: Draft, key: string): Draft => ({
  ...draft,
  collected: draft.collected.map(item => (typeof item.sent === 'number' && reactionKey(item.reaction) === key ? { ...item, sent: null } : item)),
})

/** The PRs of a test that Send accepts with it, each at the head that was tested. */
export type TestAccept = { title: string; pullRequests: Pick<PullRequest, 'number' | 'headRefOid'>[] }

/**
 * What Send accepts of a test, or null: every case was accepted or is OK now, none has a problem, nothing holds the test, and every
 * PR of it is open at the head that was tested. `accepted` are the PRs whose test was accepted at this head before (`isAccepted`).
 */
export function acceptOf(draft: Draft, test: LiveTest, pullRequests: readonly PullRequest[], accepted: readonly number[] = []): TestAccept | null {
  const isOk = (item: LiveTestCase): boolean => {
    const reaction = collectedOn(draft, caseKey(test.id, item.id))?.reaction

    return reaction?.kind === 'case' ? reaction.problem === null && reaction.round === test.round : item.result.kind === 'accepted'
  }
  const tested = test.pullRequests.flatMap(({ number, sha }) => pullRequests.find(pr => pr.number === number && pr.headRefOid.startsWith(sha)) ?? [])
  const isNew = test.pullRequests.some(({ number }) => !accepted.includes(number))

  return test.waits === null && test.cases.every(isOk) && tested.length === test.pullRequests.length && isNew ? { title: test.title, pullRequests: tested } : null
}

/** The text on Send: the PRs it accepts by number, or only how many where `room` (in characters) is too small for that. */
export function sendLabel(accepts: readonly TestAccept[], room: number): string {
  const numbers = accepts.flatMap(({ pullRequests }) => pullRequests.map(pr => `#${pr.number}`))
  const named = `Send and accept ${numbers.join(', ')}`

  return numbers.length === 0 ? 'Send' : numbers.length === 1 || named.length <= room ? named : `Send and accept ${numbers.length} PRs`
}

/** What goes out with one Send: the draft, the tests and questions its reactions are on, the answers, and the tests it accepts (`acceptOf`). */
export type Outgoing = {
  draft: Draft
  tests: readonly LiveTest[]
  questions: readonly Question[]
  answers: readonly Answered[]
  accepts: readonly TestAccept[]
}

/** A reaction as a block of the prompt; the accept of a code review reads as that of the panel's own button. */
function blockOf(reaction: Reaction, { tests, questions }: Outgoing): string {
  switch (reaction.kind) {
    case 'case': {
      const item = tests.find(test => test.id === reaction.test)?.cases.find(({ id }) => id === reaction.case)
      const title = item === undefined ? '' : `${item.title}; `
      const pr = item?.pr == null ? '' : `, #${item.pr}`

      return `${reaction.case} (${title}test ${reaction.test}, round ${reaction.round}${pr})\n${reaction.problem === null ? 'OK' : `Problem: ${reaction.problem}`}`
    }
    case 'review':
      return (reaction.isMarked ? reviewAcceptedMarkedPrompt : reviewAcceptedPrompt)({ number: reaction.pr, headRefOid: reaction.sha }) ?? ''
    case 'approval':
      return `${reaction.question} (${questions.find(({ id }) => id === reaction.question)?.label ?? 'approval'})\n${reaction.isYes ? 'Yes' : 'No'}: ${reaction.action}`
    case 'remark':
      return `${reaction.about}\nOn: ${reaction.line}\nRemark: ${reaction.text}`
  }
}

function acceptBlock({ title, pullRequests }: TestAccept): string {
  const [first, second] = pullRequests

  return `Test "${title}": ${(first !== undefined && second === undefined ? testedPrompt(first) : testedTogetherPrompt(pullRequests)) ?? ''}`
}

/** The prompt Send sends, as the rules read it: it starts `Briefing:` and has one block for each item. Null when nothing is collected. */
export function briefingPrompt(outgoing: Outgoing): string | null {
  const reactions = unsentOf(outgoing.draft).map(({ reaction }) => reaction)
  const blocksOf = (kind: Reaction['kind']): string[] => reactions.filter(reaction => reaction.kind === kind).map(reaction => blockOf(reaction, outgoing))
  const blocks = [...blocksOf('case'), ...outgoing.accepts.map(acceptBlock), ...blocksOf('approval'), ...blocksOf('review'), ...outgoing.answers.map(answerBlock), ...blocksOf('remark')]

  return blocks.length === 0 ? null : [`Briefing: my reactions to ${blocks.length} ${blocks.length === 1 ? 'item' : 'items'}.`, ...blocks].join('\n\n')
}

/** The most characters the `consent` of a prompt may have. */
export const MAX_CONSENT = 4_096

/**
 * The `consent` of that prompt: what the user pressed, first what lets the orchestrator act. What does not fit is left out as a whole
 * and counted, as part of an action can allow more than the action. Null when nothing is collected.
 */
export function consentOf({ draft, answers, accepts }: Outgoing): string | null {
  const reactions = unsentOf(draft).map(({ reaction }) => reaction)
  const approvals = (isYes: boolean): string[] =>
    reactions.flatMap(item => (item.kind === 'approval' && item.isYes === isYes ? [`${isYes ? 'Yes' : 'No'} to ${nameOf(item.question)}: ${item.action}`] : []))
  const parts = [
    ...approvals(true),
    ...accepts.map(({ title, pullRequests }) => `accept of the test "${title}": ${pullRequests.map(pr => `#${pr.number} at ${shaOf(pr.headRefOid)}`).join(', ')}`),
    ...reactions.flatMap(item => (item.kind === 'review' ? [`accept of the code review of #${item.pr} at ${shaOf(item.sha)}`] : [])),
    ...approvals(false),
    ...reactions.flatMap(item => (item.kind === 'case' ? [`${item.case} ${item.problem === null ? 'OK' : 'Problem'}`] : [])),
    ...answers.map(({ question }) => `an answer to ${nameOf(question.id)}`),
    ...reactions.flatMap(item => (item.kind === 'remark' ? [`a remark on ${item.about}`] : [])),
  ]
  const textOf = (named: readonly string[]): string => {
    const left = parts.length - named.length

    return `The user pressed Send in the Orchestrator panel, with: ${[...named, ...(left > 0 ? [`and ${left} more`] : [])].join('; ')}.`
  }
  const named = parts.reduce<string[]>((fitting, part) => (textOf([...fitting, part]).length <= MAX_CONSENT ? [...fitting, part] : fitting), [])

  return parts.length === 0 ? null : textOf(named)
}

function isReaction(value: unknown): value is Reaction {
  const item = (value ?? {}) as Record<string, unknown>
  const areTexts = (...fields: string[]): boolean => fields.every(field => typeof item[field] === 'string')

  switch (item.kind) {
    case 'case':
      return areTexts('test', 'case') && typeof item.round === 'number' && (item.problem === null || areTexts('problem'))
    case 'review':
      return typeof item.pr === 'number' && areTexts('sha') && item.sha !== '' && typeof item.isMarked === 'boolean'
    case 'approval':
      return areTexts('question', 'action') && typeof item.isYes === 'boolean'
    case 'remark':
      return areTexts('about', 'line', 'text')
    default:
      return false
  }
}

function isCollected(value: unknown): value is Collected {
  const { reaction, sent } = (value ?? {}) as Partial<Record<keyof Collected, unknown>>

  return isReaction(reaction) && (sent === null || sent === 'sending' || typeof sent === 'number')
}

/** The draft in what the store held, without what is no reaction. */
export function draftOf(value: unknown): Draft {
  const { collected, changed } = (value ?? {}) as Partial<Record<keyof Draft, unknown>>

  return {
    collected: Array.isArray(collected) ? collected.filter(isCollected) : [],
    changed: Array.isArray(changed) ? changed.filter(key => typeof key === 'string') : [],
  }
}
