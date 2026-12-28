import { describe, expect, test } from 'claude-code/testing'

import type { LiveTest, LiveTestCase, PullRequest, Question } from '../types'
import { briefingText, forYou, questionsText, testCasesText } from './briefing-text'
import type { Briefing } from './briefing-text'

const at = (hour: number, minute: number, day = 23): number => new Date(2026, 11, day, hour, minute).getTime()
const headOf = (digit: string): string => digit.repeat(40)
const pr = (number: number, title: string, extra: Partial<PullRequest> = {}): PullRequest => ({ number, title, url: `https://example.test/${number}`, isDraft: false, headRefName: `b${number}`, baseRefName: 'main', headRefOid: headOf('a'), reviewDecision: '', ...extra })
const question = (id: string, label: string, extra: Partial<Question> = {}): Question => ({ id, label, pr: null, issue: null, hint: null, isBlocking: false, explanation: '', options: [], ...extra })

const caseOf = (id: string, title: string, extra: Partial<LiveTestCase> = {}): LiveTestCase => ({ id, title, pr: 21, start: null, data: null, result: { kind: 'todo' }, steps: '', see: '', ...extra })
const BASKET: LiveTest = {
  id: 'basket',
  title: 'Messages in the basket',
  pullRequests: [{ number: 21, sha: 'aaaaaaa' }, { number: 99, sha: 'bbbbbbb' }],
  round: 3,
  waits: null,
  summary: 'Messages close at once.',
  cases: [
    caseOf('c18', 'A late payment', { result: { kind: 'accepted', on: '2026-12-20' }, steps: '1. Pay late.' }),
    caseOf('c19', 'Closing a message', {
      start: 'the basket',
      data: 'broken.csv',
      result: { kind: 'retest', why: 'the others move up' },
      steps: '1. Import broken.csv.\n2. Open `<name>.csv` or <name>.csv, see #21.\n\n    [x]  #21\n      <b>',
      see: 'the others move up at once.\nNothing jumps.',
    }),
  ],
}
const SEARCH: LiveTest = { ...BASKET, id: 'search', title: 'Search', pullRequests: [{ number: 22, sha: 'ccccccc' }], round: 1, summary: '', cases: [caseOf('c30', 'Empty search', { pr: 22, steps: '1. Press Enter.', see: 'all orders' })] }

const PRS = [pr(21, 'Close a message'), pr(22, 'Search', { isDraft: true }), pr(58, 'Export of orders')]
const STOP = question('q204-stop', 'The new stop commands', { approval: { action: 'merge the branch `stop` into the local main', isTyped: false }, isBlocking: true })
const PURGE = question('q210-purge', 'Old exports', { approval: { action: 'delete the folder exports/old', isTyped: true } })
const DROP = question('q201-drop', 'Dropping a folder', {
  pr: 58,
  explanation: 'A folder can hold folders.\nToday those are skipped.\n\n    a/\n      b/',
  options: [
    { letter: 'a', text: 'Take them along', isRecommended: true },
    { letter: 'b', text: 'Skip them:\n\n    a/', isRecommended: false },
  ],
})

/** A text with the two spaces that keep a line break in markdown drawn as a slash. */
const drawn = (text: string): string => text.replace(/ {2}\n/g, ' /\n')

const briefing = (extra: Partial<Briefing> = {}): Briefing => ({
  repoName: 'shop',
  now: at(14, 30),
  errors: [],
  news: { fresh: [], earlier: [] },
  tests: [],
  broken: [],
  live: undefined,
  checkout: null,
  forYou: [],
  holds: [],
  pullRequests: [],
  counts: { agents: 0, upNext: 0, onlyYou: 0, savedForLater: 0 },
  ...extra,
})

describe('For you', () => {
  test('what blocks work first, then approvals, code reviews from the bottom of a stack up, other questions, and the rest', () => {
    const top = pr(30, 'Top', { baseRefName: 'b41' })
    const middle = pr(41, 'Middle, a draft', { baseRefName: 'b52', isDraft: true })
    const bottom = pr(52, 'Bottom')
    const items = forYou({
      questions: [question('q9', 'Other'), PURGE, question('q12', 'Blocks', { isBlocking: true }), STOP],
      reviews: [top, bottom, pr(35, 'Alone')],
      pullRequests: [top, pr(35, 'Alone'), middle, bottom],
      todo: ['Renew the certificate'],
    })

    expect(items.map(item => (item.kind === 'review' ? item.pullRequest.number : item.kind === 'todo' ? item.text : `${item.kind} ${item.question.id}`))).toEqual([
      'question q12',
      'approval q204-stop',
      'approval q210-purge',
      52,
      30,
      35,
      'question q9',
      'Renew the certificate',
    ])
  })

  test('PRs that sit on each other in a circle still come once each', () => {
    const [one, two] = [pr(1, 'One', { baseRefName: 'b2' }), pr(2, 'Two', { baseRefName: 'b1' })]

    expect(forYou({ questions: [], reviews: [one, two], pullRequests: [one, two], todo: [] })).toHaveLength(2)
  })
})

describe('/orch briefing', () => {
  test('one line for each item, PR numbers as links, and the rest as counts', () => {
    const text = briefingText(
      briefing({
        errors: ['GitHub cannot be reached'],
        news: {
          fresh: [
            { about: '#21', text: 'passed its review', urgent: null, at: at(14, 9) },
            { about: 'q204', text: 'blocks #58 and #77', urgent: null, at: at(23, 55, 22) },
          ],
          earlier: [{ about: '#58', text: 'was opened', urgent: null, at: at(9, 0), seenAt: at(10, 0) }],
        },
        tests: [BASKET, SEARCH],
        broken: [{ id: 'export', missing: ['a title', 'a `prs` line'] }],
        live: BASKET,
        forYou: forYou({ questions: [STOP, PURGE, DROP], reviews: [pr(58, 'Export of orders')], pullRequests: PRS, todo: ['Look at #21 on a phone'] }),
        holds: [{ pr: 58, reason: 'waits for #21' }],
        pullRequests: PRS,
        counts: { agents: 1, upNext: 59, onlyYou: 0, savedForLater: 2 },
      }),
    )

    expect(text).toBe(`**shop**

GitHub cannot be reached

**New** since 22 Dec 23:55 (2)
- 22 Dec 23:55 q204 blocks [#58](https://example.test/58) and #77
- 14:09 [#21](https://example.test/21) passed its review

**Live testing** Messages in the basket: 1 of 2 to do
- c19 Closing a message (test again: the others move up)
- c18 A late payment (accepted 20 Dec)
- export.md is no test yet, it lacks: a title, a \`prs\` line

**For you** (5)
- q204 The new stop commands (blocks work). Yes does: merge the branch \`stop\` into the local main
- q210 Old exports. Yes does: delete the folder exports/old
- [#58](https://example.test/58) Export of orders: ready for code review, held: waits for [#21](https://example.test/21)
- q201 Dropping a folder
- Look at [#21](https://example.test/21) on a phone

**Work** 1 agent, 3 open PRs, 1 more test ready, 59 up next, 2 saved for later`)
  })

  test('with nothing at all', () => {
    expect(briefingText(briefing())).toBe(`**shop**

**New** Nothing new.

**Live testing** Nothing to test now.

**For you** Nothing waits for you.

**Work** 0 agents, 0 open PRs`)
  })

  test('live testing without a test on the checkout: the next ready one, or a PR nobody wrote cases for', () => {
    const lineOf = (extra: Partial<Briefing>): string | undefined => briefingText(briefing({ pullRequests: PRS, ...extra })).split('\n\n').find(part => part.startsWith('**Live testing**'))
    const checkout = { branch: null, head: headOf('d'), isOnMain: false, pullRequest: PRS[1] ?? null }

    expect(lineOf({ tests: [{ ...BASKET, waits: 'a click-through runs' }, SEARCH] })).toBe('**Live testing** Nothing to test now. Next: Search')
    expect(lineOf({ checkout })).toBe('**Live testing**\n- [#22](https://example.test/22) Search: no cases written yet')
    expect(lineOf({ checkout: { ...checkout, testedTogether: [PRS[0], PRS[1]] as PullRequest[] } })).toBe(
      '**Live testing**\n- [#21](https://example.test/21) Close a message: no cases written yet\n- [#22](https://example.test/22) Search: no cases written yet',
    )
  })

  test('live testing when what is on the checkout waits: nothing to test, no cases, and no PR without cases', () => {
    const lineOf = (extra: Partial<Briefing>): string | undefined => briefingText(briefing({ pullRequests: PRS, ...extra })).split('\n\n').find(part => part.startsWith('**Live testing**'))
    const checkout = { branch: null, head: headOf('d'), isOnMain: false, pullRequest: PRS[1] ?? null }
    const waiting = { ...BASKET, waits: 'a click-through runs' }
    const HELD = '**Live testing** Nothing to test now: the test on the test checkout waits.'

    expect(lineOf({ tests: [waiting], live: waiting })).toBe(HELD)
    expect(lineOf({ tests: [waiting, SEARCH], live: waiting })).toBe(`${HELD} Next: Search`)
    // The head on `prs:` is not the one on the checkout: the PR there is still not offered without its cases.
    expect(lineOf({ tests: [{ ...SEARCH, waits: 'a click-through runs' }], checkout })).toBe(HELD)
    expect(lineOf({ tests: [{ ...BASKET, waits: 'a click-through runs' }], checkout: { ...checkout, testedTogether: [PRS[0], PRS[1]] as PullRequest[] } })).toBe(HELD)
  })
})

describe('/orch questions', () => {
  test('each in full, what blocks work first, with its line breaks, its options and how to answer', () => {
    expect(drawn(questionsText({ questions: [DROP, PURGE, STOP], pullRequests: PRS }))).toBe(`### q204 The new stop commands (blocks work)

Yes does: merge the branch \`stop\` into the local main /
Type in chat: yes q204, or no q204

### q201 Dropping a folder ([#58](https://example.test/58))

- a) Take them along (recommended)
- b) Skip them:

  \`\`\`
      a/
  \`\`\`

Type in chat: q201 a, or q201 and your own words

Context:

A folder can hold folders. /
Today those are skipped.

\`\`\`
    a/
      b/
\`\`\`

### q210 Old exports

Yes does: delete the folder exports/old /
Type in chat: yes q210, or no q210`)
  })

  test('an approval keeps its text above what a yes does, without a Context heading', () => {
    const online = question('q2', 'Put it online?', { explanation: 'Nothing can undo it.', approval: { action: 'publish version 2', isTyped: false } })

    expect(drawn(questionsText({ questions: [online], pullRequests: [] }))).toBe('### q2 Put it online?\n\nNothing can undo it.\n\nYes does: publish version 2 /\nType in chat: yes q2, or no q2')
  })

  test('a part has its own name, a question without options takes words, and none at all is said', () => {
    expect(questionsText({ questions: [question('q208-letters#2', 'Letters: small ones')], pullRequests: [] })).toBe('### q208#2 Letters: small ones\n\nType in chat: q208#2 and your own words')
    expect(questionsText({ questions: [], pullRequests: PRS })).toBe('No open questions.')
  })
})

describe('/orch testcases', () => {
  test('the test on the checkout first, every case to test in full, an accepted one on one line', () => {
    expect(drawn(testCasesText({ tests: [SEARCH, BASKET], broken: [{ id: 'export', missing: ['a title'] }], live: BASKET, checkout: null, pullRequests: PRS }))).toBe(`### Messages in the basket (on the test checkout)

[#21](https://example.test/21), #99, round 3: 1 of 2 to do

Messages close at once.

**c19 Closing a message** (test again: the others move up)

Start: the basket /
Data: broken.csv

1. Import broken.csv. /
2. Open \`<name>.csv\` or \\<name>.csv, see [#21](https://example.test/21).

\`\`\`
    [x]  #21
      <b>
\`\`\`

You should see: the others move up at once. /
Nothing jumps.

**c18 A late payment** (accepted 20 Dec)

### Search

[#22](https://example.test/22), round 1: 1 of 1 to do

**c30 Empty search** (to test)

1. Press Enter.

You should see: all orders

export.md is no test yet, it lacks: a title

Type in chat: c19 ok, or c19 problem: and what you saw`)
  })

  test('what to see under a step stays italic and indented under it, and any other asterisk stays as written', () => {
    const steps = '1. Press Export.\n   *You should see both orders.*\n2. Press * on the keypad: *.csv is listed.\n3. Close it.\n\n    *as typed*\n\n   *You should see 3 * 4 = 12 in #21.*\n*Before the fix the file was empty.*'
    const test = { ...SEARCH, cases: [caseOf('c30', 'Saving', { steps })] }

    expect(drawn(testCasesText({ tests: [test], broken: [], live: undefined, checkout: null, pullRequests: PRS }))).toContain(`**c30 Saving** (to test)

1. Press Export. /
   *You should see both orders.* /
2. Press \\* on the keypad: \\*.csv is listed. /
3. Close it.

\`\`\`
    *as typed*
\`\`\`

   *You should see 3 \\* 4 = 12 in [#21](https://example.test/21).*

*Before the fix the file was empty.*`)
  })

  test('nothing to test, and a PR on the checkout without cases', () => {
    const none = { tests: [], broken: [], live: undefined, checkout: null, pullRequests: PRS }

    expect(testCasesText({ ...none, oldCases: '- #22: search\n  - Case 1: type a word' })).toBe('- [#22](https://example.test/22): search  \n  - Case 1: type a word')
    expect(testCasesText(none)).toBe('Nothing to test now.')
    expect(testCasesText({ ...none, checkout: { branch: null, head: headOf('d'), isOnMain: false, pullRequest: PRS[1] ?? null } })).toBe('[#22](https://example.test/22) Search: no cases written yet')
  })
})

describe('/orch testcases of a test that waits', () => {
  test('comes last, with what it waits for, and nothing in it reads as to test', () => {
    const waiting: LiveTest = { ...BASKET, waits: 'a fix in #21' }
    const text = testCasesText({ tests: [waiting, SEARCH], broken: [], live: waiting, checkout: null, pullRequests: PRS })

    expect(text.indexOf('### Search')).toBe(0)
    expect(text).toContain('### Messages in the basket (waiting)\n\n[#21](https://example.test/21), #99, round 3, waits: a fix in [#21](https://example.test/21)\n\n')
    expect(text).toContain('**c19 Closing a message** (test again: the others move up)')
    expect(text).toContain('**c18 A late payment** (accepted 20 Dec)')
    expect(text).not.toContain('(on the test checkout)')
    expect(text).not.toContain('Type in chat')
  })

  test('with no test that is ready, that is said first', () => {
    const waiting: LiveTest = { ...SEARCH, waits: 'a click-through runs' }
    const checkout = { branch: null, head: headOf('d'), isOnMain: false, pullRequest: PRS[1] ?? null }

    expect(drawn(testCasesText({ tests: [waiting], broken: [], live: undefined, checkout, pullRequests: PRS }))).toBe(`Nothing to test now.

### Search (waiting)

[#22](https://example.test/22), round 1, waits: a click-through runs

**c30 Empty search**

1. Press Enter.

You should see: all orders`)
  })
})

test('text that markdown would swallow stays as written', () => {
  const said = (explanation: string): string => questionsText({ questions: [question('q1', 'A', { explanation })], pullRequests: PRS }).split('Context:\n\n')[1] ?? ''

  expect(said('a*b*c and <slug>, 1 < 2')).toBe('a\\*b\\*c and \\<slug>, 1 < 2')
  expect(said('* one\n* two')).toBe('* one  \n* two')
  expect(said('q208#21, `#21 <b>` and [#21](x)')).toBe('q208#21, `#21 <b>` and [#21](x)')
  expect(said('```\na ``` b\n```')).toBe('````\na ``` b\n````')
})
