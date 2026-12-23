import { describe, expect, test } from 'claude-code/testing'

import type { News, NewsItem } from '../types'
import { addNews, newsOf, NO_NEWS, oldestFirst, recentNews, reportedNews, seeNews, whenOf } from './news'

const at = (day: number, hour: number): number => new Date(2026, 11, day, hour).getTime()
const NOW = at(23, 14)
const report = (about: string, text: string, urgent: NewsItem['urgent'] = null) => ({ about, text, urgent })
const textsOf = (items: readonly NewsItem[]): string[] => items.map(item => `${item.about} ${item.text}`)

describe('what the orchestrator reports', () => {
  test('one or more items, each on one line, urgent or not', () => {
    expect(reportedNews({ items: [{ about: ' #754 ', text: 'passed its\n  review ' }, { about: 'q204', text: 'a key was in a log', urgent: 'security' }] })).toEqual({
      items: [report('#754', 'passed its review'), report('q204', 'a key was in a log', 'security')],
      problems: [],
    })
  })

  test('a text of 200 characters fits; a longer one is refused with its length, not cut', () => {
    expect(reportedNews({ items: [{ about: '#1', text: 'é'.repeat(200) }] }).problems).toEqual([])
    expect(reportedNews({ items: [{ about: '#1', text: 'fine' }, { about: '#2', text: 'x'.repeat(201) }] }).problems).toEqual(['item 2, text: at most 200 characters (this has 201)'])
  })

  test('what is missing or unknown is named', () => {
    expect(reportedNews({}).problems).toEqual(['items: at least one'])
    expect(reportedNews({ items: [] }).problems).toEqual(['items: at least one'])
    expect(reportedNews({ items: [{ about: '', text: 5, urgent: 'very' }, null] }).problems).toEqual([
      'item 1, about: what it is about, such as #12',
      'item 1, text: what happened',
      'item 1, urgent: damage, security, stopped or left out',
      'item 2, about: what it is about, such as #12',
      'item 2, text: what happened',
    ])
  })
})

describe('what is new', () => {
  test('the newest is on top, and items reported together keep their order', () => {
    const news = addNews(addNews(NO_NEWS, [report('#1', 'a')], NOW), [report('#2', 'b'), report('#3', 'c')], NOW + 1)

    expect(news.fresh).toEqual([
      { about: '#2', text: 'b', urgent: null, at: NOW + 1 },
      { about: '#3', text: 'c', urgent: null, at: NOW + 1 },
      { about: '#1', text: 'a', urgent: null, at: NOW },
    ])
  })

  test('a newer item about the same thing replaces the older one, also one that was seen or reported in the same call', () => {
    const first = addNews(NO_NEWS, [report('#1', 'in review'), report('#2', 'b')], NOW)

    expect(textsOf(addNews(first, [report('#1', 'passed')], NOW + 1).fresh)).toEqual(['#1 passed', '#2 b'])
    expect(textsOf(addNews(first, [report('#1', 'passed'), report('#1', 'merged')], NOW + 1).fresh)).toEqual(['#1 merged', '#2 b'])

    const again = addNews(seeNews(first, first.fresh, NOW + 1), [report('#1', 'passed')], NOW + 2)

    expect(textsOf(again.fresh)).toEqual(['#1 passed'])
    expect(textsOf(again.earlier)).toEqual(['#2 b'])
  })
})

describe('the order it is read in', () => {
  test('the oldest first and the newest last, items reported together in the order they were reported, and nothing stored changes', () => {
    const news = addNews(addNews(addNews(NO_NEWS, [report('#1', 'a')], NOW), [report('#2', 'b'), report('#3', 'c')], NOW + 1), [report('#4', 'd')], NOW + 2)
    const before = textsOf(news.fresh)

    expect(textsOf(oldestFirst(news.fresh))).toEqual(['#1 a', '#2 b', '#3 c', '#4 d'])
    expect(textsOf(news.fresh)).toEqual(before)
  })

  test('also for items that were stored in another order', () => {
    const items: NewsItem[] = [
      { about: '#2', text: 'b', urgent: null, at: at(23, 14) },
      { about: '#1', text: 'a', urgent: 'damage', at: at(22, 23) },
    ]

    expect(textsOf(oldestFirst(items))).toEqual(['#1 a', '#2 b'])
  })
})

describe('Seen', () => {
  test('moves only the item it was given, and leaves the others new', () => {
    const news = addNews(NO_NEWS, [report('#1', 'a'), report('#2', 'b'), report('#3', 'c')], NOW)
    const seen = seeNews(news, news.fresh.filter(item => item.about === '#2'), NOW + 1)

    expect(textsOf(seen.fresh)).toEqual(['#1 a', '#3 c'])
    expect(textsOf(seen.earlier)).toEqual(['#2 b'])
    expect(seen.earlier[0]?.seenAt).toBe(NOW + 1)
  })

  test('moves what was on screen to Earlier, the last seen on top', () => {
    const first = addNews(NO_NEWS, [report('#1', 'a')], NOW)
    const second = addNews(seeNews(first, first.fresh, NOW + 1), [report('#2', 'b'), report('#3', 'c')], NOW + 2)
    const seen = seeNews(second, second.fresh, NOW + 3)

    expect(seen.fresh).toEqual([])
    expect(textsOf(seen.earlier)).toEqual(['#2 b', '#3 c', '#1 a'])
    expect(seen.earlier[0]).toEqual({ about: '#2', text: 'b', urgent: null, at: NOW + 2, seenAt: NOW + 3 })
  })

  test('news that arrived while the user pressed stays new, also when it replaced an item on screen', () => {
    const shown = addNews(NO_NEWS, [report('#1', 'in review'), report('#2', 'b')], NOW)
    const now = addNews(shown, [report('#1', 'passed'), report('#3', 'c')], NOW)
    const seen = seeNews(now, shown.fresh, NOW + 1)

    expect(textsOf(seen.fresh)).toEqual(['#1 passed', '#3 c'])
    expect(textsOf(seen.earlier)).toEqual(['#2 b'])
  })

  test('Earlier keeps what was seen today and yesterday, however long it had been waiting', () => {
    const old = addNews(NO_NEWS, [report('#1', 'a')], at(10, 9))
    const seen = seeNews(old, old.fresh, at(21, 23))
    const both = addNews(seen, [report('#2', 'b')], at(22, 0))

    expect(textsOf(recentNews(seen, at(22, 23)).earlier)).toEqual(['#1 a'])
    expect(textsOf(recentNews(seen, at(23, 0)).earlier)).toEqual([])
    expect(textsOf(seeNews(both, both.fresh, at(23, 1)).earlier)).toEqual(['#2 b'])
    // Not seen yet: it stays, whatever its age.
    expect(textsOf(recentNews(old, at(23, 0)).fresh)).toEqual(['#1 a'])
  })
})

test('when an item came in: the time today, with the day before that', () => {
  expect(whenOf(at(23, 9), NOW)).toBe('09:00')
  expect(whenOf(at(22, 23), NOW)).toBe('22 Dec 23:00')
})

test('what the store held, without what is no news', () => {
  const item: NewsItem = { about: '#1', text: 'a', urgent: null, at: 1 }
  const news: News = { fresh: [item], earlier: [{ ...item, seenAt: 2 }] }

  expect(newsOf(JSON.parse(JSON.stringify(news)))).toEqual(news)
  expect(newsOf({ fresh: [item, null, { ...item, at: '1' }, { ...item, urgent: 'very' }], earlier: [item] })).toEqual({ fresh: [item], earlier: [] })
  expect([undefined, null, 'x', {}].map(newsOf)).toEqual([NO_NEWS, NO_NEWS, NO_NEWS, NO_NEWS])
})
