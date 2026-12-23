/** What is new for the user, as pure functions: what the orchestrator may report, what Seen does, and how long Earlier keeps it. */

import type { News, NewsItem } from '../types'
import { timeOf } from './buttons'
import { dayText } from './live-tests'

export const NO_NEWS: News = { fresh: [], earlier: [] }

export const MAX_NEWS_TEXT = 200

/** Why an item is urgent; the user then also reads it in chat and gets a notification. */
export const URGENT = ['damage', 'security', 'stopped'] as const

/** The tool the orchestrator reports news with; the model sees it as `mcp__orch__news`. It says when not to use it, as its rules are what tells the user where to read the news. */
export const NEWS_TOOL = {
  name: 'news',
  description:
    'Orchestrator mode, for the orchestrator only: reports what is new for the user, for `/orch briefing` and the Orchestrator panel. Use it only when the ' +
    "orchestrator rules you were given say so: the user does not see the news in chat, so without those rules tell them in chat. A newer item about the same thing " +
    'replaces the older one, so each text has to make sense by itself.',
  inputSchema: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          properties: {
            about: { type: 'string', description: 'What it is about, by the name the user knows it by: `#12`, `q204`, the title of a test.' },
            text: { type: 'string', description: `What happened, in plain words on one line, at most ${MAX_NEWS_TEXT} characters.` },
            urgent: {
              type: 'string',
              enum: [...URGENT],
              description: 'Only when the user has to know at once: damage or lost work (damage), a security problem (security), or all work stopped (stopped).',
            },
          },
          required: ['about', 'text'],
        },
      },
    },
    required: ['items'],
  },
} as const

/** What the model reads after reporting `count` items; `isShown` is whether the panel is on screen. */
export const newsNotedText = (count: number, isShown: boolean): string =>
  `Noted: ${count} ${count === 1 ? 'item' : 'items'}.${isShown ? '' : ' The Orchestrator panel is not on screen: add "`/orch panel` opens it" to what you tell the user.'}`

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

/** The items as the user reads them: the oldest first, the newest last. Items reported together keep their order. The news itself is stored newest first. */
export const oldestFirst = (items: readonly NewsItem[]): NewsItem[] => [...items].sort((first, second) => first.at - second.at)

/** Seen, pressed with the items `shown` on screen, one item or all of them: they go to Earlier. What came in since stays new, also when it replaced one of them. */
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
