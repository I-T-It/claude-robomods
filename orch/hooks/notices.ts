/**
 * What the user gets a notification of at the end of a turn, as pure functions: urgent news, questions that block work and tests
 * that are ready. All of it goes in one text (`noticeOf`), and nothing in it comes back once it was sent (`markNotified`).
 */

import type { LiveTest, NewsItem, Question } from '../types'
import { isReady } from './live-tests'

/** What is there now: the news not seen yet, the open questions and the tests. */
export type Notable = { news: readonly NewsItem[]; questions: readonly Question[]; tests: readonly LiveTest[] }

/** How many names of what is gone are remembered, for when it comes back. */
const MAX_GONE = 500

const URGENT_TEXT: Record<NonNullable<NewsItem['urgent']>, string> = { damage: 'Damage', security: 'Security', stopped: 'All work stopped' }

/** What is worth a notification, each with the name it is remembered by: a test counts again in a new round, and news about the same thing when it is newer. */
function worthNotifying({ news, questions, tests }: Notable) {
  return {
    news: news.flatMap(item => (item.urgent === null ? [] : [{ name: `news/${item.about}@${item.at}`, text: `${URGENT_TEXT[item.urgent]}: ${item.about} ${item.text.replace(/\.$/, '')}.` }])),
    questions: questions.filter(question => question.isBlocking).map(question => ({ name: `question/${question.id}` })),
    tests: tests.filter(isReady).map(test => ({ name: `test/${test.id}@${test.round}`, title: test.title })),
  }
}

/** The one text for everything in `found` that was not notified before; null when there is nothing. */
export function noticeOf(found: Notable, notified: readonly string[]): string | null {
  const isNew = (item: { name: string }): boolean => !notified.includes(item.name)
  const worth = worthNotifying(found)
  const news = worth.news.filter(isNew).map(item => item.text)
  const questions = worth.questions.filter(isNew).length
  const titles = worth.tests.filter(isNew).map(test => test.title)
  const waiting = [
    ...(questions === 0 ? [] : [questions === 1 ? '1 question blocks work' : `${questions} questions block work`]),
    ...(titles.length === 0 ? [] : [`${titles.length === 1 ? '1 test is ready' : `${titles.length} tests are ready`}: ${titles.join(', ')}`]),
  ].join(', ')
  const text = [...news, waiting].filter(part => part !== '').join(' ')

  return text === '' ? null : text
}

/**
 * What to remember once the notification of `found` went out, and when the mode turns on, so that what is there already gives none.
 * A question or test round that goes away and comes back is not notified again.
 */
export function markNotified(found: Notable, notified: readonly string[]): string[] {
  const worth = worthNotifying(found)
  const now = [...worth.news, ...worth.questions, ...worth.tests].map(item => item.name)

  return [...notified.filter(name => !now.includes(name)).slice(-MAX_GONE), ...now]
}

/** The names in what the store held. */
export const notifiedOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter(name => typeof name === 'string') : [])
