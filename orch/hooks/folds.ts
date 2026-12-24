/** Which sections and items of the panel are folded, as pure functions. */

import type { Folds, NewsItem } from '../types'

/** The sections of the panel: New, its Earlier list, Live testing, For you, Work, Agent candidates, Up next, Only you and Saved for later. */
export type PanelSection = 'new' | 'earlier' | 'live' | 'you' | 'work' | 'candidates' | 'next' | 'only' | 'saved'

const OPEN_AT_FIRST: readonly PanelSection[] = ['new', 'live', 'you']

/** The key of a section, or of an item in it by a name that stays the same (`c19`, `q204`, `#458`, its text). */
export const foldKey = (section: PanelSection, item?: string): string => (item === undefined ? section : `${section}/${item}`)

/** How a section and the items in it start. A case with an answer is one line until it is to test again or the user opens it, and so is the text of an approval. */
export const isFoldedAtFirst = (section: PanelSection, { isAnswered = false, isApproval = false } = {}): boolean => isAnswered || isApproval || !OPEN_AT_FIRST.includes(section)

/** The names of a test and of a group of `state.md` among the items of Work. */
export const testName = ({ id }: { id: string }): string => `test ${id}`
export const groupName = ({ title }: { title: string }): string => `group ${title}`

export const isFolded = (folds: Folds, key: string, atFirst: boolean): boolean => folds[key] ?? atFirst

/** The folds after a press on the title of `key`. */
export function toggleFold(folds: Folds, key: string, atFirst: boolean): Folds {
  const { [key]: _before, ...others } = folds
  const next = !isFolded(folds, key, atFirst)

  return next === atFirst ? others : { ...others, [key]: next }
}

/**
 * The folds to keep, given how each item the panel has now starts (`atFirst`, by key): without those of items that are gone, and
 * without those that no longer differ. A section stays, as it can be empty for a while. Give it complete lists only: after a
 * refresh that could not reach GitHub, every PR would count as gone.
 */
export function keptFolds(folds: Folds, atFirst: Readonly<Record<string, boolean>>): Folds {
  return Object.fromEntries(Object.entries(folds).filter(([key, value]) => (key in atFirst ? atFirst[key] !== value : !key.includes('/'))))
}

/** The name of an item of the news. Newer news about the same thing is another item. */
export const newsName = ({ about, at }: Pick<NewsItem, 'about' | 'at'>): string => `${about} ${at}`

/** The folds in what the store held, without what is no fold. */
export function foldsOf(value: unknown): Folds {
  return typeof value !== 'object' || value === null || Array.isArray(value)
    ? {}
    : Object.fromEntries(Object.entries(value).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'))
}
