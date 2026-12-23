import { describe, expect, test } from 'claude-code/testing'

import { foldKey, foldsOf, isFolded, isFoldedAtFirst, keptFolds, toggleFold } from './folds'

const C19 = foldKey('live', 'c19')
const NEXT = foldKey('next')

describe('folds', () => {
  test('New, Live testing and For you start open with their items; the rest and an accepted case start folded', () => {
    expect((['new', 'live', 'you'] as const).map(section => isFoldedAtFirst(section))).toEqual([false, false, false])
    expect((['earlier', 'work', 'candidates', 'next', 'only', 'saved'] as const).map(section => isFoldedAtFirst(section))).toEqual([true, true, true, true, true, true])
    expect(isFoldedAtFirst('live', { isAccepted: true })).toBe(true)
  })

  test('a section and an item in it have keys of their own', () => {
    expect([foldKey('live'), C19, foldKey('you', '#458')]).toEqual(['live', 'live/c19', 'you/#458'])
  })

  test('only what differs from how it starts is stored', () => {
    const folded = toggleFold({}, C19, false)

    expect(folded).toEqual({ [C19]: true })
    expect(isFolded(folded, C19, false)).toBe(true)
    expect(toggleFold(folded, C19, false)).toEqual({})

    const open = toggleFold(folded, NEXT, true)

    expect(open).toEqual({ [C19]: true, [NEXT]: false })
    expect(isFolded(open, NEXT, true)).toBe(false)
    expect(isFolded({}, NEXT, true)).toBe(true)
  })

  test('the fold of an item that is gone is dropped; that of a section stays, though it is empty now', () => {
    const folds = { [C19]: true, [foldKey('live', 'c20')]: true, [NEXT]: false }

    expect(keptFolds(folds, { [C19]: false })).toEqual({ [C19]: true, [NEXT]: false })
  })

  test('a case folded by hand and then accepted is open again when it has to be tested again', () => {
    const accepted = keptFolds({ [C19]: true }, { [C19]: true })

    expect(accepted).toEqual({})
    expect(isFolded(accepted, C19, false)).toBe(false)
  })

  test('what the store held, without what is no fold', () => {
    expect(foldsOf({ [C19]: true, [NEXT]: false, x: 'yes' })).toEqual({ [C19]: true, [NEXT]: false })
    expect([undefined, null, 'x', [true]].map(foldsOf)).toEqual([{}, {}, {}, {}])
  })
})
