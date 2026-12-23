/** What is new for the user, as pure functions: what the orchestrator may report, what Seen does, and how long Earlier keeps it. */

import type { News, NewsItem } from '../types'
import { timeOf } from './buttons'
import { dayText } from './live-tests'

export const NO_NEWS: News = { fresh: [], earlier: [] }

export const MAX_NEWS_TEXT = 200

/** Why an item is urgent; the user then also reads it in chat and gets a notification. */
export const URGENT = ['damage', 'security', 'stopped'] as const

type Report = Omit<NewsItem, 'at'>

const lineOf = (value: unknown): string => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '')
const urgencyOf = (value: unknown): NewsItem['urgent'] => URGENT.find(known => known === value) ?? null

/** The items in a call of the news tool (`items`: `about`, `text` and optionally `urgent`), and what is wrong with them. A text that is too long is refused, as a cut one says something else. */
export function reportedNews(input: Readonly<Record<string, unknown>>): { items: Report[]; problems: string[] } {
  const given = (Array.isArray(input.items) ? input.items : []).map(item => (item ?? {}) as Partial<Record<keyof Report, unknown>>)
  const items = given.map(item => ({ about: lineOf(item.about), text: lineOf(item.text), urgent: urgencyOf(item.urgent) }))
  const problems = items.flatMap(({ about, text, urgent }, index) => {
    const length = [...text].length

    return [
      ...(about === '' ? ['about: what it is about, such as #12'] : []),
      ...(text === '' ? ['text: what happened'] : length > MAX_NEWS_TEXT ? [`text: at most ${MAX_NEWS_TEXT} characters (this has ${length})`] : []),
      ...(urgent === null && (given[index]?.urgent ?? null) !== null ? [`urgent: ${URGENT.join(', ')} or left out`] : []),
    ].map(problem => `item ${index + 1}, ${problem}`)
  })

  return { items, problems: items.length === 0 ? ['items: at least one'] : problems }
}

/** The news with what was reported at `now` on top. An item replaces the older one about the same thing, seen or not. */
export function addNews(news: News, reported: readonly Report[], now: number): News {
  const added = reported.filter((item, index) => !reported.some((later, at) => at > index && later.about === item.about)).map(item => ({ ...item, at: now }))
  const isReplaced = (item: NewsItem): boolean => added.some(newer => newer.about === item.about)

  return recentNews({ fresh: [...added, ...news.fresh.filter(item => !isReplaced(item))], earlier: news.earlier.filter(item => !isReplaced(item)) }, now)
}

/** Seen, pressed with the items `shown` on screen: they go to Earlier. What came in since stays new, also when it replaced one of them. */
export function seeNews(news: News, shown: readonly NewsItem[], now: number): News {
  const isShown = (item: NewsItem): boolean => shown.some(other => other.about === item.about && other.at === item.at && other.text === item.text)
  const seen = news.fresh.filter(isShown).map(item => ({ ...item, seenAt: now }))

  return recentNews({ fresh: news.fresh.filter(item => !isShown(item)), earlier: [...seen, ...news.earlier] }, now)
}

/** The news without what the user saw before yesterday. What was not seen yet stays, however old. */
export function recentNews(news: News, now: number): News {
  const today = new Date(now)
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).getTime()

  return { ...news, earlier: news.earlier.filter(item => item.seenAt >= yesterday) }
}

/** When an item came in: `14:09` for today, else with its day. */
export function whenOf(at: number, now: number): string {
  const [day, today] = [new Date(at), new Date(now)]

  return day.toDateString() === today.toDateString() ? timeOf(at) : `${dayText(day.getMonth() + 1, day.getDate())} ${timeOf(at)}`
}

function isNewsItem(value: unknown): value is NewsItem {
  const { about, text, urgent, at } = (value ?? {}) as Partial<Record<keyof NewsItem, unknown>>

  return typeof about === 'string' && typeof text === 'string' && typeof at === 'number' && urgent === urgencyOf(urgent)
}

/** The news in what the store held, without what is no news. */
export function newsOf(value: unknown): News {
  const { fresh, earlier } = (value ?? {}) as Partial<Record<keyof News, unknown>>

  return {
    fresh: Array.isArray(fresh) ? fresh.filter(isNewsItem) : [],
    earlier: Array.isArray(earlier) ? (earlier as News['earlier']).filter(item => isNewsItem(item) && typeof item.seenAt === 'number') : [],
  }
}
