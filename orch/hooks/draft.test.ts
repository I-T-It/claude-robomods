import { describe, expect, test } from 'claude-code/testing'

import type { CaseResult, Draft, LiveTest, LiveTestCase, PullRequest, Question, Reaction } from '../types'
import { acceptOf, allOk, briefingPrompt, collectedOn, consentOf, draftOf, endSending, MAX_CONSENT, NO_DRAFT, react, reactionKey, sendAgain, sendLabel, settled, startSending, takeBack, unsentOf } from './draft'
import type { Sources } from './draft'

const headOf = (digit: string): string => digit.repeat(40)
const pr = (number: number, headRefOid: string): PullRequest => ({ number, title: `Change ${number}`, url: '', isDraft: true, headRefName: `b${number}`, baseRefName: 'main', headRefOid, reviewDecision: '' })
const PRS = [pr(21, headOf('a')), pr(22, headOf('b')), pr(58, headOf('c'))]

const caseOf = (id: string, kind: 'todo' | 'accepted' | 'retest' | 'problem' = 'todo'): LiveTestCase => {
  const results: Record<typeof kind, CaseResult> = { todo: { kind: 'todo' }, accepted: { kind: 'accepted', on: '2026-12-20' }, retest: { kind: 'retest', why: 'fixed' }, problem: { kind: 'problem', on: '2026-12-20', text: 'x' } }

  return { id, title: `Title of ${id}`, pr: 21, start: null, data: null, result: results[kind], steps: '1. Do it.', see: 'it works' }
}
const testOf = (cases: LiveTestCase[], extra: Partial<LiveTest> = {}): LiveTest => ({
  id: 'basket',
  title: 'Messages in the basket',
  pullRequests: [{ number: 21, sha: headOf('a').slice(0, 12) }, { number: 22, sha: headOf('b').slice(0, 7) }],
  round: 2,
  waits: null,
  summary: '',
  cases,
  ...extra,
})
const question = (id: string, extra: Partial<Question> = {}): Question => ({ id, label: `Label of ${id}`, pr: null, issue: null, hint: null, isBlocking: false, explanation: '', options: [{ letter: 'a', text: 'keep it', isRecommended: true }], ...extra })
const STOP = question('q204-stop', { approval: { action: 'merge the stop commands', isTyped: false } })

const caseReaction = (id: string, problem: string | null = null): Reaction => ({ kind: 'case', test: 'basket', round: 2, case: id, problem })
const YES: Reaction = { kind: 'approval', question: 'q204-stop', action: 'merge the stop commands', isYes: true }
const REVIEW: Reaction = { kind: 'review', pr: 58, sha: headOf('c').slice(0, 12), isMarked: false }
const REMARK: Reaction = { kind: 'remark', about: '#54', line: 'passed its review', text: 'why was it slow?' }

const draftWith = (...reactions: Reaction[]): Draft => reactions.reduce(react, NO_DRAFT)
const reactionsOf = (draft: Draft): Reaction[] => draft.collected.map(item => item.reaction)
const BASKET = testOf([caseOf('c1'), caseOf('c2'), caseOf('c3', 'accepted')])
const sources = (extra: Partial<Sources> = {}): Sources => ({ tests: { tests: [BASKET], broken: [] }, questions: [STOP], pullRequests: PRS, lines: ['passed its review'], ...extra })

describe('collecting', () => {
  test('each item has one reaction: another press replaces it, the same press takes it back', () => {
    const ok = draftWith(caseReaction('c1'), YES)

    expect(ok.collected).toEqual([
      { reaction: caseReaction('c1'), sent: null },
      { reaction: YES, sent: null },
    ])
    expect(reactionsOf(react(ok, caseReaction('c1', ' the bar jumps ')))).toEqual([YES, caseReaction('c1', 'the bar jumps')])
    expect(reactionsOf(react(ok, { ...YES, isYes: false }))).toEqual([caseReaction('c1'), { ...YES, isYes: false }])
    expect(reactionsOf(react(ok, caseReaction('c1')))).toEqual([YES])
    expect(reactionsOf(react(ok, YES))).toEqual([caseReaction('c1')])
    expect(reactionsOf(react(draftWith(REVIEW), { ...REVIEW, isMarked: true }))).toEqual([{ ...REVIEW, isMarked: true }])
  })

  test('two remarks about the same thing are both kept when they are on another line', () => {
    const lines = (draft: Draft) => reactionsOf(draft).flatMap(reaction => (reaction.kind === 'remark' ? [reaction.line] : []))

    expect(lines(draftWith(REMARK, { ...REMARK, line: 'Faster search' }))).toEqual(['passed its review', 'Faster search'])
    expect(lines(draftWith(REMARK, { ...REMARK, text: 'never mind' }))).toEqual(['passed its review'])
  })

  test('words are kept when they are entered again, and taken back when they are emptied or by the button', () => {
    const problem = draftWith(caseReaction('c1', 'it jumps'), REMARK)

    expect(reactionsOf(react(problem, caseReaction('c1', 'it jumps')))).toHaveLength(2)
    expect(reactionsOf(react(problem, caseReaction('c1', '  ')))).toEqual([REMARK])
    expect(reactionsOf(react(problem, { ...REMARK, text: '' }))).toEqual([caseReaction('c1', 'it jumps')])
    expect(reactionsOf(takeBack(problem, reactionKey(REMARK)))).toEqual([caseReaction('c1', 'it jumps')])
    expect(react(NO_DRAFT, caseReaction('c1', ' '))).toEqual(NO_DRAFT)
  })

  test('All OK marks the cases still to test that have no reaction yet', () => {
    const test = testOf([caseOf('c1'), caseOf('c2', 'retest'), caseOf('c3', 'accepted'), caseOf('c4', 'problem'), caseOf('c5')])
    const all = allOk(draftWith(caseReaction('c1', 'it jumps')), test)

    expect(reactionsOf(all)).toEqual([caseReaction('c1', 'it jumps'), caseReaction('c2'), caseReaction('c5')])
    expect(allOk(all, test)).toEqual(all)
  })
})

describe('what no longer fits', () => {
  test('a new round drops an unsent OK or problem, and the case says so until the next reaction', () => {
    const before = draftWith(caseReaction('c1'), caseReaction('c2', 'it jumps'), REMARK)
    const newRound = sources({ tests: { tests: [{ ...BASKET, round: 3 }], broken: [] } })
    const after = settled(before, newRound)

    expect(reactionsOf(after)).toEqual([REMARK])
    expect(after.changed).toEqual([reactionKey(caseReaction('c1')), reactionKey(caseReaction('c2'))])
    expect(settled(after, newRound)).toEqual(after)

    const again = react(after, { ...caseReaction('c1'), round: 3 } as Reaction)

    expect(again.changed).toEqual([reactionKey(caseReaction('c2'))])
    expect(settled(before, sources())).toEqual(before)
  })

  test('another action drops the answer to an approval, and so does a yes that has to be typed from now on', () => {
    const withApproval = (approval: Question['approval']) => settled(draftWith(YES), sources({ questions: [{ ...STOP, approval }] }))

    expect(withApproval({ action: 'merge the stop commands', isTyped: false }).collected).toHaveLength(1)

    for (const approval of [{ action: 'merge and delete the branch', isTyped: false }, { action: 'merge the stop commands', isTyped: true }, undefined]) {
      expect(withApproval(approval)).toEqual({ collected: [], changed: [reactionKey(YES)] })
    }
  })

  test('a moved head drops the accept of a code review; a merged PR takes it along', () => {
    expect(settled(draftWith(REVIEW), sources({ pullRequests: [pr(58, headOf('d'))] }))).toEqual({ collected: [], changed: ['review/58'] })
    expect(settled(draftWith(REVIEW), sources({ pullRequests: [] }))).toEqual(NO_DRAFT)
  })

  test('what is gone leaves with its note; what could not be read leaves everything', () => {
    const draft = draftWith(caseReaction('c1', 'it jumps'), YES, REVIEW)
    const changed = { ...draft, changed: [reactionKey(caseReaction('c2')), 'approval/q9', 'review/3'] }

    expect(settled(changed, sources({ tests: { tests: [], broken: [] }, questions: [], pullRequests: [] }))).toEqual(NO_DRAFT)
    expect(settled(changed, sources({ tests: null, questions: null, pullRequests: null }))).toEqual(changed)
    // The orchestrator is writing the file.
    expect(settled(draft, sources({ tests: { tests: [], broken: [{ id: 'basket', missing: ['a title'] }] } }))).toEqual(draft)
  })

  test('words are never dropped with the line they are on', () => {
    expect(settled(draftWith(REMARK), sources({ lines: [] }))).toEqual(draftWith(REMARK))
  })
})

describe('sending', () => {
  const draft = draftWith(caseReaction('c1'), caseReaction('c2', 'it jumps'), YES, REVIEW, REMARK)

  test('everything is sending at once, so a second press has nothing to send and changes nothing', () => {
    const sending = startSending(draft)

    expect(unsentOf(sending)).toEqual([])
    expect(react(sending, caseReaction('c1'))).toEqual(sending)
    expect(takeBack(sending, reactionKey(YES))).toEqual(sending)
    expect(settled(sending, sources({ tests: { tests: [], broken: [] }, questions: [], pullRequests: [] })).collected).toEqual(sending.collected)
  })

  test('a send that failed keeps everything; one that went through says when, and what is kept later waits for the next', () => {
    const sending = startSending(draft)

    expect(endSending(sending, null)).toEqual(draft)
    expect(endSending(sending, 5).collected.every(item => item.sent === 5)).toBe(true)

    const later = react(sending, caseReaction('c4'))

    expect(endSending(later, 5).collected.at(-1)).toEqual({ reaction: caseReaction('c4'), sent: null })
  })

  test('what was sent stays until the orchestrator handled it', () => {
    const sent = endSending(startSending(draft), 5)
    const left = (extra: Partial<Sources>): string[] => settled(sent, sources(extra)).collected.map(item => reactionKey(item.reaction))
    const tests = (...cases: LiveTestCase[]) => ({ tests: { tests: [testOf(cases)], broken: [] } })
    const [c1, c2, yes, review, remark] = draft.collected.map(item => reactionKey(item.reaction))

    expect(left({})).toEqual([c1, c2, yes, review, remark] as string[])
    expect(left(tests(caseOf('c1', 'accepted'), caseOf('c2', 'problem')))).toEqual([yes, review, remark] as string[])
    // The problem on an accepted case is not handled while the case still says accepted.
    expect(left(tests(caseOf('c1'), caseOf('c2', 'accepted')))).toEqual([c1, c2, yes, review, remark] as string[])
    expect(left({ questions: [], pullRequests: [], lines: [] })).toEqual([c1, c2] as string[])
    // The orchestrator asks for the accept again, after it was sent.
    expect(left({ againSeenAt: { 58: 6 } })).toEqual([c1, c2, yes, remark] as string[])
    expect(left({ againSeenAt: { 58: 4, 21: 6 } })).toEqual([c1, c2, yes, review, remark] as string[])
    expect(settled(sent, sources({ tests: { tests: [{ ...BASKET, round: 3 }], broken: [] } })).changed).toEqual([])
  })

  test('an item that stays on sent can be sent again, by itself or with another reaction', () => {
    const sent = endSending(startSending(draft), 5)
    const key = reactionKey(caseReaction('c1'))

    expect(unsentOf(sendAgain(sent, key)).map(item => item.reaction)).toEqual([caseReaction('c1')])
    expect(sendAgain(startSending(draft), key)).toEqual(startSending(draft))
    expect(collectedOn(react(sent, caseReaction('c1', 'after all')), key)).toEqual({ reaction: caseReaction('c1', 'after all'), sent: null })
    expect(collectedOn(react(sent, caseReaction('c1', '')), key)?.sent).toBe(5)
  })
})

describe('the accept of a test', () => {
  const done = draftWith(caseReaction('c1'), caseReaction('c2'))
  const accept = (draft: Draft, test = BASKET, prs = PRS, accepted: number[] = []) => acceptOf(draft, test, prs, accepted)

  test('comes with every case accepted or marked OK and every head the tested one', () => {
    expect(accept(done)).toEqual({ title: 'Messages in the basket', pullRequests: [PRS[0], PRS[1]] as PullRequest[] })
    expect(accept(endSending(startSending(done), 5))).not.toBeNull()
    expect(accept(NO_DRAFT, testOf([caseOf('c1', 'accepted')]))).not.toBeNull()
  })

  test('not with a case open, a problem, an OK of an older round, or something the test waits for', () => {
    expect(accept(draftWith(caseReaction('c1')))).toBeNull()
    expect(accept(react(done, caseReaction('c2', 'it jumps')))).toBeNull()
    expect(accept(react(done, caseReaction('c3', 'it broke since')))).toBeNull()
    expect(accept(done, testOf([caseOf('c1'), caseOf('c2'), caseOf('c4', 'problem')]))).toBeNull()
    expect(accept(done, { ...BASKET, round: 3 })).toBeNull()
    expect(accept(done, { ...BASKET, waits: 'a click-through runs' })).toBeNull()
  })

  test('not with a head that moved, a PR that is not open or a list that could not be read; and not twice', () => {
    expect(accept(done, BASKET, [pr(21, headOf('a')), pr(22, headOf('d'))])).toBeNull()
    expect(accept(done, BASKET, [pr(21, headOf('a'))])).toBeNull()
    expect(accept(done, BASKET, [])).toBeNull()
    expect(accept(done, BASKET, PRS, [21, 22])).toBeNull()
    expect(accept(done, BASKET, PRS, [21])).not.toBeNull()
  })
})

describe('the prompt', () => {
  const answers = [{ question: question('q201-drop'), answer: { option: 'a', text: 'for now' } }]
  const send = (draft: Draft, extra: Partial<Parameters<typeof briefingPrompt>[0]> = {}) => ({ draft, tests: [BASKET], questions: [STOP], answers: [], accepts: [], ...extra })

  test('one block for each item, with what the user saw', () => {
    const draft = draftWith(REMARK, caseReaction('c1'), caseReaction('c2', 'the bar jumps\nand stays there'), YES, { ...REVIEW, isMarked: true })
    const accepts = [{ title: 'Search', pullRequests: [pr(31, headOf('d'))] }]

    expect(briefingPrompt(send(draft, { answers, accepts }))).toBe(`Briefing: my reactions to 7 items.

c1 (Title of c1; test basket, round 2, #21)
OK

c2 (Title of c2; test basket, round 2, #21)
Problem: the bar jumps
and stays there

Test "Search": PR #31: tested and works as intended at dddddddddddd; mark it ready.

q204-stop (Label of q204-stop)
Yes: merge the stop commands

PR #58: code review accepted at cccccccccccc; post a comment marking it checked, then merge it in merge order (only if its head is still cccccccccccc).

q201-drop (Label of q201-drop)
Picked: a) keep it
Text: for now

#54
On: passed its review
Remark: why was it slow?`)
  })

  test('the accept of more PRs names each with its head; a no names the action too', () => {
    const accept = acceptOf(draftWith(caseReaction('c1'), caseReaction('c2')), BASKET, PRS)

    expect(briefingPrompt(send(draftWith({ ...YES, isYes: false }), { accepts: accept === null ? [] : [accept] }))).toBe(`Briefing: my reactions to 2 items.

Test "Messages in the basket": PRs #21 at aaaaaaaaaaaa, #22 at bbbbbbbbbbbb: tested together and work as intended; mark them ready.

q204-stop (Label of q204-stop)
No: merge the stop commands`)
  })

  test('only what is not sent yet is in it, and nothing collected is no prompt and no consent', () => {
    const sent = endSending(startSending(draftWith(caseReaction('c1'), YES)), 5)

    expect(briefingPrompt(send(react(sent, caseReaction('c2'))))).toBe('Briefing: my reactions to 1 item.\n\nc2 (Title of c2; test basket, round 2, #21)\nOK')
    expect([NO_DRAFT, sent].map(draft => [briefingPrompt(send(draft)), consentOf(send(draft))])).toEqual([
      [null, null],
      [null, null],
    ])
  })

  test('the consent names what was pressed, what lets the orchestrator act first', () => {
    const draft = draftWith(REMARK, caseReaction('c1'), caseReaction('c2', 'it jumps'), YES, { ...YES, question: 'q205-logs', isYes: false }, REVIEW)

    expect(consentOf(send(draft, { answers, accepts: [{ title: 'Search', pullRequests: [pr(31, headOf('d'))] }] }))).toBe(
      'The user pressed Send in the Orchestrator panel, with: Yes to q204: merge the stop commands; accept of the test "Search": #31 at dddddddddddd; accept of the code review of #58 at cccccccccccc; No to q205: merge the stop commands; c1 OK; c2 Problem; an answer to q201; a remark on #54.',
    )
  })

  test('a consent that would be too long leaves whole items out, never a part of an action', () => {
    const yes = (id: number): Reaction => ({ ...YES, question: `q${id}-x`, action: `delete ${'x'.repeat(1_500)}/${id}` })
    const text = consentOf(send(draftWith(yes(1), yes(2), yes(3), caseReaction('c1')))) ?? ''

    expect(text.length).toBeLessThanOrEqual(MAX_CONSENT)
    expect(text).toContain(`${'x'.repeat(1_500)}/2; c1 OK; and 1 more.`)
  })
})

test('what the store held, without what is no reaction', () => {
  const draft = { ...endSending(startSending(draftWith(caseReaction('c1', 'it jumps'), YES)), 5), changed: ['review/58'] }
  const both = [REVIEW, REMARK].reduce(react, draft)

  expect(draftOf(JSON.parse(JSON.stringify(both)))).toEqual(both)
  expect(draftOf({ collected: [null, { reaction: { kind: 'case' }, sent: null }, { reaction: YES, sent: 'soon' }, { reaction: { ...YES, isYes: 'no' }, sent: null }, { reaction: REVIEW, sent: null }], changed: [1, 'x'] })).toEqual({ collected: [{ reaction: REVIEW, sent: null }], changed: ['x'] })
  expect([undefined, null, 'x', {}].map(draftOf)).toEqual([NO_DRAFT, NO_DRAFT, NO_DRAFT, NO_DRAFT])
})

describe('the label of Send', () => {
  const accept = (...numbers: number[]) => ({ title: 'Search', pullRequests: numbers.map(number => ({ number, headRefOid: headOf('a') })) })

  test('names the PRs it accepts, and counts them when they do not fit', () => {
    expect(sendLabel([], 40)).toBe('Send')
    expect(sendLabel([accept(24)], 40)).toBe('Send and accept #24')
    expect(sendLabel([accept(21, 22), accept(24)], 40)).toBe('Send and accept #21, #22, #24')
    expect(sendLabel([accept(21, 22), accept(24)], 28)).toBe('Send and accept 3 PRs')
    expect(sendLabel([accept(24)], 5)).toBe('Send and accept #24')
  })
})
