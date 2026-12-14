import { describe, expect, test } from 'claude-code/testing'

import { acceptedMarker, acceptedPathOf, acceptPrompt, feedbackPrompt, hasPlanChanged, isAcceptedText, isPlanPath, newestPlan, planDirOf, planViewOf, reopenedMarker, slugOf } from './plan'

const file = (name: string, mtimeMs: number, kind = 'file') => ({ name, kind, mtimeMs })

describe('plan path', () => {
  test('a plan is a non-empty markdown path', () => {
    expect(isPlanPath('/repo/.ai/orchestrator/plans/dark-mode.md')).toBe(true)
    expect(isPlanPath('  plans/x.MD ')).toBe(true)
    expect(isPlanPath('/repo/plans/x.csv')).toBe(false)
    expect(isPlanPath('')).toBe(false)
    expect(isPlanPath(undefined)).toBe(false)
    expect(isPlanPath('/repo/x.md\0.txt')).toBe(false)
  })

  test('the plans folder is under the orchestrator memory', () => {
    expect(planDirOf('/repo')).toBe('/repo/.ai/orchestrator/plans')
  })

  test('the slug is the file name without .md', () => {
    expect(slugOf('/repo/.ai/orchestrator/plans/dark-mode.md')).toBe('dark-mode')
    expect(slugOf(' C:\\repo\\plans\\dark-mode.MD ')).toBe('dark-mode')
  })
})

describe('newest plan', () => {
  test('is the most recently changed markdown file', () => {
    expect(newestPlan([file('old.md', 10), file('new.md', 30), file('mid.md', 20)])).toBe('new.md')
  })

  test('skips data files, other types and folders', () => {
    const entries = [file('new-input.csv', 50), file('new-input.md', 40), file('notes.txt', 60), file('sub.md', 70, 'dir'), file('plan.md', 5)]

    expect(newestPlan(entries)).toBe('plan.md')
  })

  test('is null without a plan', () => {
    expect(newestPlan([])).toBeNull()
    expect(newestPlan([file('a-input.csv', 1)])).toBeNull()
  })
})

describe('plan view and change check', () => {
  const view = planViewOf('/p/a.md', { text: '# A', mtimeMs: 10, size: 3 })

  test('a read file shows its text and no error', () => {
    expect(view).toEqual({ path: '/p/a.md', text: '# A', mtimeMs: 10, size: 3, error: null, isAccepted: false })
  })

  test('an unreadable file shows the error and no text', () => {
    expect(planViewOf('/p/a.md', null, 'gone')).toEqual({ path: '/p/a.md', text: '', mtimeMs: 0, size: 0, error: 'gone', isAccepted: false })
  })

  test('a newer time or another size is a change; the same stat is not', () => {
    expect(hasPlanChanged(view, { mtimeMs: 10, size: 3 })).toBe(false)
    expect(hasPlanChanged(view, { mtimeMs: 11, size: 3 })).toBe(true)
    expect(hasPlanChanged(view, { mtimeMs: 10, size: 4 })).toBe(true)
  })

  test('a file that went missing is a change once, and one that came back is a change', () => {
    expect(hasPlanChanged(view, null)).toBe(true)
    expect(hasPlanChanged(planViewOf('/p/a.md', null, 'gone'), null)).toBe(false)
    expect(hasPlanChanged(planViewOf('/p/a.md', null, 'gone'), { mtimeMs: 10, size: 3 })).toBe(true)
  })

  test('with no plan open nothing changes', () => {
    expect(hasPlanChanged(null, { mtimeMs: 1, size: 1 })).toBe(false)
  })
})

describe('prompts from the panel', () => {
  test('start with Plan and the slug, as the rules read them', () => {
    expect(acceptPrompt('/repo/.ai/orchestrator/plans/dark-mode.md')).toBe('Plan dark-mode: accepted. Start execution.')
    expect(feedbackPrompt('/repo/.ai/orchestrator/plans/dark-mode.md', '  drop step 3 \n')).toBe('Plan dark-mode: feedback: drop step 3')
  })
})

describe('accepted state', () => {
  test('is kept in a file beside the plan, named like it with .accepted', () => {
    expect(acceptedPathOf('/repo/.ai/orchestrator/plans/dark-mode.md')).toBe('/repo/.ai/orchestrator/plans/dark-mode.accepted')
    expect(acceptedPathOf(' plans/x.MD ')).toBe('plans/x.accepted')
  })

  test('the marker says accepted until feedback reopens the plan; anything else is not accepted', () => {
    expect(isAcceptedText(acceptedMarker('2026-10-22T10:00:00.000Z'))).toBe(true)
    expect(isAcceptedText(reopenedMarker('2026-10-22T10:00:00.000Z'))).toBe(false)
    expect(isAcceptedText('')).toBe(false)
    expect(isAcceptedText('acceptedish')).toBe(false)
  })

  test('a view is not accepted unless it says so', () => {
    expect(planViewOf('/p.md', { text: 'x', mtimeMs: 1, size: 1 }).isAccepted).toBe(false)
    expect(planViewOf('/p.md', { text: 'x', mtimeMs: 1, size: 1 }, undefined, true).isAccepted).toBe(true)
    expect(planViewOf('/p.md', null, 'gone').isAccepted).toBe(false)
  })
})
