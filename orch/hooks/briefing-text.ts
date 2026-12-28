/**
 * What `/orch briefing`, `/orch questions` and `/orch testcases` print, in markdown, as pure functions, and the order of what
 * waits for the user (`forYou`), which the panel shares.
 */

import type { BrokenTest, Hold, LiveTest, LiveTestCase, News, PullRequest, Question, TestCheckout } from '../types'
import { isCheckoutWaiting, isReady, isToTest, orderedCases, resultText, withoutTest } from './live-tests'
import { oldestFirst, whenOf } from './news'
import { blocksOf, nameOf, orderQuestions, stepBlocksOf } from './questions'

export type ForYouItem =
  | { kind: 'approval' | 'question'; question: Question }
  | { kind: 'review'; pullRequest: PullRequest }
  | { kind: 'todo'; text: string }

/** The PRs by number, each after the one it sits on. */
function inStackOrder(pullRequests: readonly PullRequest[]): PullRequest[] {
  const ordered = new Set<PullRequest>()
  const add = (pr: PullRequest, above: readonly PullRequest[]): void => {
    const below = pullRequests.find(other => other.headRefName === pr.baseRefName)

    if (below !== undefined && !above.includes(below)) {
      add(below, [...above, pr])
    }

    ordered.add(pr)
  }

  for (const pr of [...pullRequests].sort((a, b) => a.number - b.number)) {
    add(pr, [pr])
  }

  return [...ordered]
}

/**
 * What waits for the user, in the order to do it: what blocks work, the other approvals, the PRs ready for their code review
 * (`reviews`, the lower one of a stack first; `pullRequests` are all the open ones), the other questions, and `## To do`.
 */
export function forYou({ questions, reviews, pullRequests, todo }: {
  questions: readonly Question[]
  reviews: readonly PullRequest[]
  pullRequests: readonly PullRequest[]
  todo: readonly string[]
}): ForYouItem[] {
  const asked = orderQuestions(questions).map(question => ({ kind: question.approval === undefined ? ('question' as const) : ('approval' as const), question }))
  const others = asked.filter(item => !item.question.isBlocking)
  const toReview = new Set(reviews.map(pr => pr.number))

  return [
    ...asked.filter(item => item.question.isBlocking),
    ...others.filter(item => item.kind === 'approval'),
    ...inStackOrder(pullRequests).flatMap(pullRequest => (toReview.has(pullRequest.number) ? [{ kind: 'review' as const, pullRequest }] : [])),
    ...others.filter(item => item.kind === 'question'),
    ...todo.map(text => ({ kind: 'todo' as const, text })),
  ]
}

type PullRequests = readonly PullRequest[]

/** Text for one or more lines of markdown: `#12` links to that PR, and what markdown would swallow (`<name>`, a lone `*`) stays as written. Code spans are left alone. */
function inline(text: string, pullRequests: PullRequests): string {
  return text.replace(/(`+)(?!`).*?(?<!`)\1(?!`)|^\s*\*\s|<(?=[A-Za-z/!?])|\*|(?<![\w&/[])#(\d+)\b/g, (found: string, _ticks: string | undefined, number: string | undefined) => {
    const url = number === undefined ? undefined : pullRequests.find(pr => pr.number === Number(number))?.url

    return url !== undefined && url !== '' ? `[${found}](${url})` : found === '<' || found === '*' ? `\\${found}` : found
  })
}

/** Lines that stay lines of their own on every surface. */
const linesOf = (lines: readonly string[]): string => lines.join('  \n')

/** A longer text in markdown, with its line breaks, and what is drawn as written in a fence no line in it can end. */
function markdownOf(text: string, pullRequests: PullRequests, blocks = blocksOf(text)): string {
  return blocks
    .map((block, index) => {
      const ticks = Math.max(2, ...[...block.text.matchAll(/`+/g)].map(run => run[0].length))
      const fence = '`'.repeat(ticks + 1)
      const lines = linesOf(block.text.split('\n').map(line => inline(line, pullRequests)))
      const shown = block.italicIndent === undefined ? lines : `${' '.repeat(block.italicIndent)}*${lines}*`
      const drawn = block.isPreformatted ? `${fence}\n${block.text}\n${fence}` : shown
      // With no indent it would go on the last step of the list above it.
      const isApart = block.isApart || block.italicIndent === 0
      const isNextLine = !block.isPreformatted && blocks[index - 1]?.isPreformatted === false

      return index === 0 ? drawn : `${isApart ? '\n\n' : isNextLine ? '  \n' : '\n'}${drawn}`
    })
    .join('')
}

const linkOf = (number: number, pullRequests: PullRequests): string => inline(`#${number}`, pullRequests)
const paragraphs = (parts: readonly string[]): string => parts.filter(part => part !== '').join('\n\n')
const counted = (count: number, one: string, more = `${one}s`): string => `${count} ${count === 1 ? one : more}`

const progressOf = (test: LiveTest): string => `${test.cases.filter(isToTest).length} of ${test.cases.length} to do`

const brokenLine = ({ id, missing }: BrokenTest): string => `${id}.md is no test yet, it lacks: ${missing.join(', ')}`

/** The PRs on the test checkout whose cases are still to be written (`withoutTest`), or all of them ahead of the cases in `state.md`; for when no test is live there. */
function withoutCases(checkout: TestCheckout | null, pullRequests: PullRequests, namedInTests: readonly number[] | null, oldCases = ''): string[] {
  return withoutTest(checkout, oldCases === '' ? namedInTests : null).map(pr => `${linkOf(pr.number, pullRequests)} ${inline(pr.title, pullRequests)}${oldCases === '' ? ': no cases written yet' : ''}`)
}

/** Everything the texts are made of: `live` is the test on the test checkout (`liveTestOf`), `pullRequests` all the open ones of the last refresh. */
export type Briefing = {
  repoName: string
  now: number
  errors: readonly string[]
  news: News
  tests: readonly LiveTest[]
  broken: readonly BrokenTest[]
  live: LiveTest | undefined
  checkout: TestCheckout | null
  forYou: readonly ForYouItem[]
  holds: readonly Hold[]
  pullRequests: PullRequests
  counts: { agents: number; upNext: number; onlyYou: number; savedForLater: number }
  /** What `state.md` says there is to test, as written, when a project has no test files yet. */
  oldCases?: string
  /** The PRs a test file names, open or finished; null or absent in a project without one. */
  namedInTests?: readonly number[] | null
}

/** `/orch briefing`: one line for each item that is new, in the live test or waits for the user, and the rest as counts. */
export function briefingText({ repoName, now, errors, news, tests, broken, live: onCheckout, checkout, forYou: items, holds, pullRequests, counts, oldCases, namedInTests = null }: Briefing): string {
  const said = (text: string): string => inline(text, pullRequests)
  const section = (title: string, summary: string, lines: readonly string[]): string => [`**${title}**${summary === '' ? '' : ` ${summary}`}`, ...lines.map(line => `- ${line}`)].join('\n')
  const oldest = Math.min(...news.fresh.map(item => item.at))
  const next = tests.find(isReady)
  const isHeld = isCheckoutWaiting(tests, onCheckout, checkout)
  const live = isHeld ? undefined : onCheckout
  const uncovered = isHeld || live !== undefined ? [] : withoutCases(checkout, pullRequests, namedInTests, oldCases)
  const cases = orderedCases(live ?? { cases: [] }).map(item => said(`${item.id} ${item.title} (${resultText(item.result)})`))
  const more = tests.filter(test => test.id !== live?.id && isReady(test)).length
  const lineOf = (item: ForYouItem): string => {
    switch (item.kind) {
      case 'todo':
        return said(item.text)
      case 'review': {
        const hold = holds.find(({ pr }) => pr === item.pullRequest.number)

        return said(`#${item.pullRequest.number} ${item.pullRequest.title}: ready for code review${hold === undefined ? '' : `, held: ${hold.reason}`}`)
      }
      case 'approval':
      case 'question': {
        const { id, label, isBlocking, approval } = item.question

        return said(`${nameOf(id)} ${label}${isBlocking ? ' (blocks work)' : ''}${approval === undefined ? '' : `. Yes does: ${approval.action}`}`)
      }
    }
  }

  return paragraphs([
    `**${repoName}**`,
    ...errors,
    news.fresh.length === 0
      ? section('New', 'Nothing new.', [])
      : section('New', `since ${whenOf(oldest, now)} (${news.fresh.length})`, oldestFirst(news.fresh).map(item => said(`${whenOf(item.at, now)} ${item.about} ${item.text}`))),
    section(
      'Live testing',
      live !== undefined
        ? said(`${live.title}: ${progressOf(live)}`)
        : oldCases !== undefined && oldCases !== ''
          ? '`/orch testcases` prints the cases.'
          : uncovered.length > 0
            ? ''
            : `Nothing to test now${isHeld ? ': the test on the test checkout waits' : ''}.${next === undefined ? '' : ` Next: ${said(next.title)}`}`,
      [...cases, ...uncovered, ...broken.map(brokenLine)],
    ),
    items.length === 0 ? section('For you', 'Nothing waits for you.', []) : section('For you', `(${items.length})`, items.map(lineOf)),
    section(
      'Work',
      [
        counted(counts.agents, 'agent'),
        counted(pullRequests.length, 'open PR'),
        ...(more === 0 ? [] : [`${counted(more, 'more test', 'more tests')} ready`]),
        ...(counts.upNext === 0 ? [] : [`${counts.upNext} up next`]),
        ...(counts.onlyYou === 0 ? [] : [`${counts.onlyYou} only you can do`]),
        ...(counts.savedForLater === 0 ? [] : [`${counts.savedForLater} saved for later`]),
      ].join(', '),
      [],
    ),
  ])
}

/**
 * `/orch questions`: every open question and approval in full, what blocks work first, with what to type in chat. A
 * question's text comes last, as context; an approval's stays ahead of what a yes does.
 */
export function questionsText({ questions, pullRequests }: { questions: readonly Question[]; pullRequests: PullRequests }): string {
  const textOf = ({ id, label, pr, isBlocking, explanation, options, approval }: Question): string => {
    const name = nameOf(id)
    const [first] = options
    const notes = [...(isBlocking ? ['blocks work'] : []), ...(pr === null ? [] : [linkOf(pr, pullRequests)])].join(', ')
    const listed = options.map(option => `- ${markdownOf(`${option.letter}) ${option.text}`, pullRequests).replace(/\n(?=.)/g, '\n  ')}${option.isRecommended ? ' (recommended)' : ''}`)
    const toType = approval !== undefined ? `yes ${name}, or no ${name}` : first === undefined ? `${name} and your own words` : `${name} ${first.letter}, or ${name} and your own words`
    const text = markdownOf(explanation, pullRequests)

    return paragraphs([
      `### ${name} ${inline(label, pullRequests)}${notes === '' ? '' : ` (${notes})`}`,
      approval === undefined ? '' : text,
      listed.join('\n'),
      linesOf([...(approval === undefined ? [] : [`Yes does: ${inline(approval.action, pullRequests)}`]), `Type in chat: ${toType}`]),
      ...(approval === undefined && text !== '' ? ['Context:', text] : []),
    ])
  }

  return questions.length === 0 ? 'No open questions.' : paragraphs(orderQuestions(questions).map(textOf))
}

/**
 * `/orch testcases`: every test with its cases in full, the one on the test checkout first and those that wait last; an accepted
 * case is one line.
 */
export function testCasesText({ tests, broken, live: onCheckout, checkout, pullRequests, oldCases = '', namedInTests = null }: Pick<Briefing, 'tests' | 'broken' | 'live' | 'checkout' | 'pullRequests' | 'oldCases' | 'namedInTests'>): string {
  if (oldCases !== '') {
    return markdownOf(oldCases, pullRequests)
  }

  const isHeld = isCheckoutWaiting(tests, onCheckout, checkout)
  const live = isHeld ? undefined : onCheckout
  const caseText = ({ id, title, start, data, result, steps, see }: LiveTestCase, waits: boolean): string => {
    const state = waits && result.kind === 'todo' ? '' : ` (${inline(resultText(result), pullRequests)})`
    const heading = `**${id} ${inline(title, pullRequests)}**${state}`
    const needs = [...(start === null ? [] : [`Start: ${inline(start, pullRequests)}`]), ...(data === null ? [] : [`Data: ${inline(data, pullRequests)}`])]

    return result.kind === 'accepted' ? heading : paragraphs([heading, linesOf(needs), markdownOf(steps, pullRequests, stepBlocksOf(steps)), see === '' ? '' : `You should see: ${markdownOf(see, pullRequests)}`])
  }
  const testText = (test: LiveTest): string => {
    const waits = test.waits !== null
    const where = waits ? ' (waiting)' : test.id === live?.id ? ' (on the test checkout)' : ''
    const state = waits ? `, waits: ${inline(test.waits ?? '', pullRequests)}` : `: ${progressOf(test)}`

    return paragraphs([
      `### ${inline(test.title, pullRequests)}${where}`,
      `${test.pullRequests.map(pr => linkOf(pr.number, pullRequests)).join(', ')}, round ${test.round}${state}`,
      markdownOf(test.summary, pullRequests),
      ...orderedCases(test).map(item => caseText(item, waits)),
    ])
  }
  const testable = [...(live === undefined ? [] : [live]), ...tests.filter(test => test.waits === null && test.id !== live?.id)]
  const waiting = tests.filter(test => test.waits !== null)
  const uncovered = isHeld || live !== undefined ? [] : withoutCases(checkout, pullRequests, namedInTests)
  const first = orderedCases(live ?? { cases: [] }).find(isToTest)
  const text = paragraphs([
    ...(waiting.length > 0 && testable.length + uncovered.length === 0 ? ['Nothing to test now.'] : []),
    ...uncovered,
    ...testable.map(testText),
    ...waiting.map(testText),
    ...broken.map(brokenLine),
    first === undefined ? '' : `Type in chat: ${first.id} ok, or ${first.id} problem: and what you saw`,
  ])

  return text === '' ? 'Nothing to test now.' : text
}
