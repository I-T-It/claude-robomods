import { describe, expect, test } from 'claude-code/testing'

import { acceptedMarker, acceptedPathOf, acceptPrompt, feedbackPrompt, isAcceptedText, isPlanPath, isPlanText, markdownByAge, planDirOf, reopenedMarker, slugOf, versionPathOf, versionsOf } from './plan'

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

describe('the plan to open when none is named', () => {
  test('is looked for among the markdown files of the plans folder, the last changed one first', () => {
    const entries = [file('old.md', 10), file('new.md', 30), file('mid.md', 20), file('notes.txt', 60), file('versions', 70, 'dir'), file('dark-mode.accepted', 80)]

    expect(markdownByAge(entries)).toEqual(['new.md', 'mid.md', 'old.md'])
  })

  test('is one that starts with its slug: notes, reviews and data in the folder do not', () => {
    expect(isPlanText('Slug: dark-mode\n\n# Dark mode')).toBe(true)
    expect(isPlanText('\n  slug: dark-mode\n')).toBe(true)
    expect(isPlanText('# Review of #631\n\nSlug: x')).toBe(false)
    expect(isPlanText('')).toBe(false)
  })
})

describe('the versions of a plan', () => {
  const path = '/repo/.ai/orchestrator/plans/dark-mode.md'

  test('are files in the folder versions, next to the plan, so they are no plans themselves', () => {
    expect(versionPathOf(path, 2)).toBe('/repo/.ai/orchestrator/plans/versions/dark-mode.v2.md')
  })

  test('are not kept of a file that is in no plans folder', () => {
    expect(versionPathOf('/repo/docs/README.md', 1)).toBeNull()
    expect(versionPathOf('/repo/.ai/orchestrator/plans/versions/dark-mode.v1.md', 1)).toBeNull()
  })

  test('are the numbers in the file names, going up, of this plan alone', () => {
    const names = ['dark-mode.v10.md', 'dark-mode.v2.md', 'dark-mode.v1.md', 'dark-mode-2.v7.md', 'dark-mode.vx.md', 'notes.md']

    expect(versionsOf(names.map(name => ({ name })), path)).toEqual([1, 2, 10])
    expect(versionsOf([], path)).toEqual([])
  })
})

describe('prompts from the panel', () => {
  test('start with Plan and the slug, as the rules read them', () => {
    expect(acceptPrompt('/repo/.ai/orchestrator/plans/dark-mode.md')).toBe('Plan dark-mode: accepted. Start execution.')
    expect(feedbackPrompt('/repo/.ai/orchestrator/plans/dark-mode.md', '  drop step 3 \n')).toBe('Plan dark-mode: feedback: drop step 3')
  })
})

describe('the prompt of one Send', () => {
  const newest = { version: 3, text: '# Dark mode\n\n## 1. Scope\n\n- one\n- two\n' }
  const path = '/repo/.ai/orchestrator/plans/dark-mode.md'

  test('holds the general feedback, then each comment with its version, section, line and quoted text', () => {
    const comments = [
      { id: 1, quote: 'one', version: 3, section: 'Scope', line: 5, text: 'Why one?' },
      { id: 2, quote: 'one\ntwo', version: 2, section: 'Scope', line: 7, text: 'Swap these.\nTwo first.' },
    ]

    expect(feedbackPrompt(path, ' Nearly there. ', comments, newest)).toBe(
      [
        'Plan dark-mode: feedback: Nearly there.',
        'Comment 1 of 2, on v3, in section "Scope", line 5:\n> one\n\nWhy one?',
        'Comment 2 of 2, on v2, in section "Scope", line 7:\n> one\n> two\n\nSwap these.\nTwo first.',
      ].join('\n\n'),
    )
  })

  test('without general feedback says how many comments there are; a comment before any heading names none', () => {
    const top = { id: 1, quote: 'Slug: a', version: 1, section: '', line: 1, text: 'Other name.' }

    expect(feedbackPrompt(path, '', [top], { version: 1, text: 'Slug: a\n' })).toBe('Plan dark-mode: feedback: 1 comment on the plan.\n\nComment 1 of 1, on v1, line 1:\n> Slug: a\n\nOther name.')
  })

  test('says which version the quoted text is from when the newest one does not have it, and cuts a very long quote', () => {
    const gone = { id: 1, quote: 'three', version: 1, section: 'Scope', line: 7, text: 'Keep it.' }
    const long = { id: 2, quote: `one ${'x'.repeat(2_000)}`, version: 2, section: 'Scope', line: 9, text: 'Too long.' }
    const prompt = feedbackPrompt(path, '', [gone, long], newest)

    expect(prompt).toContain('Comment 1 of 2, on v1 (v3 no longer has this text), in section "Scope", line 7:\n> three')
    expect(prompt.length).toBeLessThan(1_200)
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
})
