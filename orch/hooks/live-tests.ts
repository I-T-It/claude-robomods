/** The user's tests by hand, as the orchestrator writes them: one file each in `.ai/orchestrator/tests/`, with every case in full. */

import type { BrokenTest, CaseResult, LiveTest, LiveTestCase, PullRequest, TestCheckout } from '../types'
import { compareIds, numberOf, splitFrontmatter } from './questions'

/** Where the test files are under the repo root; a finished one moves to `done/` below it. `questionFileNames` tells the files apart. */
export const testsDirOf = (root: string): string => `${root}/.ai/orchestrator/tests`

const CASE_HEADING = /^##\s+(?:(c\d+)\b[.:)]?\s*)?(.*)$/i
const CASE_FIELD = /^(pr|start|data|result)\s*:\s*(.*)$/i
const SEE = /^see\s*:\s*/i

const orNull = (value: string | undefined): string | null => (value === undefined || value.trim() === '' ? null : value.trim())

/** Lines as one text, without the blank ones around it. The first line keeps its indent, as it may be a sketch's. */
const textOf = (lines: readonly string[]): string => lines.join('\n').replace(/^\n+|\n+$/g, '')

/** A `result` line. One that is not written as the rules say is still to test, so that nothing passes for accepted by mistake. */
function resultOf(value: string): CaseResult {
  const accepted = /^accepted(?:\s+(\d{4}-\d{2}-\d{2}))?$/i.exec(value)
  const retest = /^retest\b[\s:]*(.*)$/i.exec(value)
  const problem = /^problem\b\s*(\d{4}-\d{2}-\d{2})?[\s:]*(.*)$/i.exec(value)

  if (accepted !== null) {
    return { kind: 'accepted', on: accepted[1] ?? '' }
  }

  if (retest !== null) {
    return { kind: 'retest', why: retest[1] ?? '' }
  }

  return problem === null ? { kind: 'todo' } : { kind: 'problem', on: problem[1] ?? '', text: problem[2] ?? '' }
}

/** A case from the lines under its heading: the `key: value` lines on top, the steps, and from an older file's `See:` line on what to see. */
function caseOf(id: string, title: string, lines: readonly string[], onlyPr: number | null): LiveTestCase {
  const fields = new Map<string, string>()
  let at = 0

  for (; at < lines.length; at++) {
    const field = CASE_FIELD.exec(lines[at] ?? '')

    if (field?.[1] !== undefined) {
      fields.set(field[1].toLowerCase(), (field[2] ?? '').trim())
    } else if (fields.size > 0 || lines[at] !== '') {
      break
    }
  }

  const body = lines.slice(at)
  const see = body.findIndex(line => SEE.test(line))

  return {
    id,
    title,
    pr: numberOf(fields.get('pr')) ?? onlyPr,
    start: orNull(fields.get('start')),
    data: orNull(fields.get('data')),
    result: resultOf(fields.get('result') ?? ''),
    steps: textOf(see === -1 ? body : body.slice(0, see)),
    see: see === -1 ? '' : textOf([(body[see] ?? '').replace(SEE, ''), ...body.slice(see + 1)]),
  }
}

/** One file: the test, or what it lacks to be one. A case nobody can point at (no number, or one used twice) makes it no test, so that it is not missed. */
function parseTest(id: string, text: string): LiveTest | BrokenTest {
  const { fields, body } = splitFrontmatter(text)
  const lines = body.split('\n').map(line => line.trimEnd())
  const named = [...(fields.get('prs') ?? '').matchAll(/#(\d+)(?:\s*@\s*([0-9a-f]{7,40})\b)?/gi)].map(([, number, sha]) => ({ number: Number(number), sha: (sha ?? '').toLowerCase() }))
  const starts = lines.flatMap((line, index) => (CASE_HEADING.test(line) ? [index] : []))
  const onlyPr = named.length === 1 ? (named[0]?.number ?? null) : null
  const cases = starts.map((start, index) => {
    const [, caseId = '', title = ''] = CASE_HEADING.exec(lines[start] ?? '') ?? []

    return caseOf(caseId.toLowerCase(), title.replace(/\*\*/g, '').trim(), lines.slice(start + 1, starts[index + 1]), onlyPr)
  })
  const ids = cases.map(item => item.id).filter(caseId => caseId !== '')
  const missing = [
    ...(orNull(fields.get('title')) === null ? ['a title'] : []),
    ...(named.length === 0 ? ['a `prs` line'] : named.filter(pr => pr.sha === '').map(pr => `the head of #${pr.number} (\`#${pr.number}@<sha>\`)`)),
    ...(cases.length === 0 ? ['a case (`## c1 <title>`)'] : cases.filter(item => item.id === '').map(item => `a number for the case "${item.title}"`)),
    ...[...new Set(ids.filter((caseId, index) => ids.indexOf(caseId) !== index))].map(caseId => `a number of its own for each case named ${caseId}`),
  ]

  return missing.length > 0
    ? { id, missing }
    : {
        id,
        title: orNull(fields.get('title')) ?? id,
        pullRequests: named,
        round: numberOf(fields.get('round')) ?? 1,
        waits: orNull(fields.get('waits')),
        summary: textOf(lines.slice(0, starts[0])),
        cases,
      }
}

/** The files of the tests folder, by file name in natural order: the tests, and the files that are none with what they lack. */
export function readTests(files: readonly { name: string; text: string }[]): { tests: LiveTest[]; broken: BrokenTest[] } {
  const read = files.map(({ name, text }) => parseTest(name.replace(/\.md$/, ''), text)).sort((a, b) => compareIds(a.id, b.id))

  return { tests: read.filter(test => 'cases' in test), broken: read.filter(test => 'missing' in test) }
}

/** The PRs the `prs` lines of the test files name, open and finished ones; null without a file, as in a project that keeps its cases in `state.md`. */
export function pullRequestsNamedIn(files: readonly { text: string }[]): number[] | null {
  const named = files.flatMap(({ text }) => [...(splitFrontmatter(text).fields.get('prs') ?? '').matchAll(/#(\d+)/g)].map(([, number]) => Number(number)))

  return files.length === 0 ? null : named
}

const testedOn = (checkout: TestCheckout | null): PullRequest[] => checkout?.testedTogether ?? (checkout?.pullRequest == null ? [] : [checkout.pullRequest])

/**
 * The PRs on the test checkout whose cases are still to be written. Without test files that is every one of them. With them it
 * is a draft that no file names: any other one had its test, is not up for one, or has it for another head.
 */
export function withoutTest(checkout: TestCheckout | null, namedInTests: readonly number[] | null): PullRequest[] {
  return testedOn(checkout).filter(pr => namedInTests === null || (pr.isDraft && !namedInTests.includes(pr.number)))
}

/** Whether the user still has to test the case: one that is being fixed comes back as `retest`. */
export const isToTest = (item: Pick<LiveTestCase, 'result'>): boolean => item.result.kind === 'todo' || item.result.kind === 'retest'

const placeOf = (item: Pick<LiveTestCase, 'result'>): number => (isToTest(item) ? 0 : item.result.kind === 'problem' ? 1 : 2)

/**
 * The cases as the user goes through them: what is to test, a case to test again included, then what is being fixed, then what
 * was accepted. Within each the file's order holds, as it is the order in which the test is done.
 */
export function orderedCases(test: Pick<LiveTest, 'cases'>): LiveTestCase[] {
  return [...test.cases].sort((a, b) => placeOf(a) - placeOf(b))
}

/** Whether the user can do the test: nothing holds it, and a case is still to test. */
export const isReady = (test: Pick<LiveTest, 'waits' | 'cases'>): boolean => test.waits === null && test.cases.some(isToTest)

/**
 * Whether what is on the test checkout waits, so that nothing there is offered to test: the test its heads belong to (`live`), or
 * without one a waiting test that names a PR the checkout is at, as the head on its `prs:` line can differ from the checkout's.
 */
export function isCheckoutWaiting(tests: readonly LiveTest[], live: LiveTest | undefined, checkout: TestCheckout | null): boolean {
  if (live !== undefined) {
    return live.waits !== null
  }

  const at = testedOn(checkout)

  return tests.some(test => test.waits !== null && test.pullRequests.some(({ number }) => at.some(pr => pr.number === number)))
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** A day in words, `month` counted from 1: `23 Dec`. */
export const dayText = (month: number, day: number): string => `${day} ${MONTHS[month - 1] ?? ''}`.trimEnd()

/** What a case came to, in words: `accepted 23 Dec`. */
export function resultText(result: CaseResult): string {
  const said = (what: string, detail: string): string => (detail === '' ? what : `${what}: ${detail}`)

  switch (result.kind) {
    case 'todo':
      return 'to test'
    case 'retest':
      return said('test again', result.why)
    case 'problem':
      return said('being fixed', result.text)
    case 'accepted': {
      const [, month, day] = result.on.split('-').map(Number)

      return month === undefined || day === undefined ? 'accepted' : `accepted ${dayText(month, day)}`
    }
  }
}

/**
 * The commits the test checkout is known to hold: its own, and the heads of the PRs it tests. The PRs under the top one of a stack
 * are not among them, as the checkout only says which PR it is at.
 */
export function headsOf(checkout: TestCheckout | null): string[] {
  const tested = [...(checkout?.testedTogether ?? []), ...(checkout?.pullRequest == null ? [] : [checkout.pullRequest])]

  return checkout === null ? [] : [...new Set([checkout.head, ...tested.map(pr => pr.headRefOid)])].filter(head => head !== '')
}

/** The test whose PRs are on the test checkout, given the commits it holds: the one with the most of its heads among them, then the first by name. */
export function liveTestOf(tests: readonly LiveTest[], heads: readonly string[]): LiveTest | undefined {
  const count = (test: LiveTest): number => test.pullRequests.filter(pr => heads.some(head => head.startsWith(pr.sha))).length

  return tests.filter(test => count(test) > 0).sort((a, b) => count(b) - count(a) || compareIds(a.id, b.id))[0]
}
