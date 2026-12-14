import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { approvalBody } from './actions'
import { GUIDE_REPLY, guideAnswer, host, PANE_PROPS, walkCommand } from './fixtures'
import type { HostOptions } from './fixtures'

const SEED =
  'Write for an experienced developer (15+ years) who is new to Rust: plain, easy language; explain Rust-specific syntax and concepts (ownership, borrowing, lifetimes, traits, Result/Option, macros, unsafe, cfg attributes) briefly where they appear; don\'t explain general programming concepts.'
const NOTES = 'but keep language easy and for a developer that has 15+ years experience, just not with Rust.'

describe('notes after the target', () => {
  test('the words after the target and its separator reach the guide, and the reply says so', async ($, on) => {
    const { spawned } = host(on)
    const started = await $.command.run(walkCommand(`12 - ${NOTES}`))

    expect(started.text).toBe('Walkthrough of #12: writing the tour, following your notes.')
    expect(spawned).toHaveLength(1)
    expect(spawned[0]).toContain(`## Notes for this tour (typed with the command; they win over the audience where the two differ)\n${NOTES}\n`)
    expect(spawned[0]).toContain('Write the tour for a walkthrough of #12')
    expect(spawned[0]).not.toContain(`- ${NOTES}`)
  })

  test('a separator is optional and any of them works', async ($, on) => {
    const { spawned } = host(on)

    await $.command.run(walkCommand(`12 ${NOTES}`))
    await $.command.run(walkCommand('12 -- shorter please'))
    await $.command.run(walkCommand('12: focus on the route'))

    expect(spawned).toHaveLength(3)
    expect(spawned[0]).toContain(`\n${NOTES}\n`)
    expect(spawned[1]).toContain('\nshorter please\n')
    expect(spawned[2]).toContain('\nfocus on the route\n')
  })

  test('without notes nothing changes: no section, the old reply', async ($, on) => {
    const { spawned } = host(on)

    for (const args of ['12', '12 -', '  12  ', '12 :']) {
      const started = await $.command.run(walkCommand(args))

      expect(started.text).toBe('Walkthrough of #12: writing the tour.')
    }

    expect(spawned.length).toBeGreaterThan(0)
    expect(spawned.every(prompt => !prompt.includes('## Notes for this tour') && !prompt.includes('## Audience'))).toBe(true)
  })

  test('only the first word is the target: a bad one is named alone, and nothing starts', async ($, on) => {
    const { spawned, ran } = host(on)
    const bad = await $.command.run(walkCommand(`not?a?target - ${NOTES}`))

    expect(bad.text).toBe('Not a walkthrough target: "not?a?target". Use a PR number (5, #5 or its URL), a branch, a..b, a...b, a commit sha, wip or session.')

    const stray = await $.command.run(walkCommand(`- ${NOTES}`))

    expect(stray.text).toContain('Not a walkthrough target: "-".')
    expect(spawned).toHaveLength(0)
    expect(ran.filter(command => command.startsWith('gh '))).toEqual([])
  })

  test('the tour is kept per notes: the same notes reopen it, other notes or none write another', async ($, on) => {
    const { spawned } = host(on)

    await $.command.run(walkCommand('12 - easy words'))
    await $.turn.complete(guideAnswer(GUIDE_REPLY))

    const reopened = await $.command.run(walkCommand('12 - easy words'))

    expect(reopened.text).toBe('Walkthrough of #12.')
    expect(spawned).toHaveLength(1)

    const other = await $.command.run(walkCommand('12 - very short'))

    expect(other.text).toBe('Walkthrough of #12: writing the tour, following your notes.')
    expect(spawned).toHaveLength(2)
    expect(spawned[1]).toContain('\nvery short\n')
    await $.turn.complete(guideAnswer(GUIDE_REPLY, 'guide-2'))

    const none = await $.command.run(walkCommand('12'))

    expect(none.text).toBe('Walkthrough of #12: writing the tour.')
    expect(spawned).toHaveLength(3)
    expect(spawned[2]).not.toContain('## Notes for this tour')
  })

  test('a tour written without notes is still reopened by a plain /walkthrough', async ($, on) => {
    const { spawned } = host(on)

    await $.command.run(walkCommand('12'))
    await $.turn.complete(guideAnswer(GUIDE_REPLY))

    const again = await $.command.run(walkCommand('12'))

    expect(again.text).toBe('Walkthrough of #12.')
    expect(spawned).toHaveLength(1)
  })

  test('Retry starts the guide again with the same notes', async ($, on) => {
    const { spawned } = host(on)

    await $.command.run(walkCommand('12 - plain words'))
    await $.turn.complete(guideAnswer('no'))

    const ui = await $.ui.mount({ plugin: 'walkthrough', surface: 'terminal', ...PANE_PROPS })

    await ui.press({ key: 'retry' })

    expect(spawned).toHaveLength(2)
    expect(spawned[1]).toContain('\nplain words\n')
  })

  test('Full walk starts the guide on the whole PR with the same notes', async ($, on) => {
    const approved = 'c'.repeat(40)
    const { spawned } = host(on, { comments: [{ body: approvalBody(approved) }], ancestors: [approved] })

    await $.command.run(walkCommand('12 - plain words'))
    await $.turn.complete(guideAnswer(GUIDE_REPLY))

    const ui = await $.ui.mount({ plugin: 'walkthrough', surface: 'terminal', ...PANE_PROPS })

    await ui.press({ key: 'full' })

    expect(spawned).toHaveLength(2)
    expect(spawned[0]).toContain('delta walk')
    expect(spawned[1]).not.toContain('delta walk')
    expect(spawned[1]).toContain('\nplain words\n')
  })
})

describe('the standing audience', () => {
  test("the repository's .git/walkthrough-audience.md goes into every tour, with or without notes", async ($, on) => {
    const { spawned, reads } = host(on, { audience: `${SEED}\n` })

    await $.command.run(walkCommand('12'))

    // Inside the repository's .git, never the mod's folder.
    expect(reads.filter(path => path.endsWith('/walkthrough-audience.md'))).toEqual(['/repo/.git/walkthrough-audience.md'])
    expect(spawned[0]).toContain(`## Audience (standing preference, applies to every tour)\n${SEED}\n`)
    expect(spawned[0]).not.toContain('## Notes for this tour')

    await $.command.run(walkCommand('12 - and stress the error paths'))

    expect(spawned[1]).toContain(`## Audience (standing preference, applies to every tour)\n${SEED}\n`)
    expect(spawned[1]).toContain('\nand stress the error paths\n')
    expect(spawned[1]?.indexOf('## Audience')).toBeLessThan(spawned[1]?.indexOf('## Notes for this tour') ?? -1)
  })

  test('the audience is not part of the tour key: a tour written under it is reopened', async ($, on) => {
    const { spawned } = host(on, { audience: SEED })

    await $.command.run(walkCommand('12'))
    await $.turn.complete(guideAnswer(GUIDE_REPLY))

    const again = await $.command.run(walkCommand('12'))

    expect(again.text).toBe('Walkthrough of #12.')
    expect(spawned).toHaveLength(1)
  })

  test('no file is no audience', async ($, on) => {
    const none = host(on)

    await $.command.run(walkCommand('12'))
    expect(none.spawned[0]).not.toContain('## Audience')
  })

  test('an empty file is no audience either', async ($, on) => {
    const { spawned } = host(on, { audience: '  \n\n' })

    await $.command.run(walkCommand('12'))
    expect(spawned[0]).not.toContain('## Audience')
  })
})

describe('questions asked during a walk', () => {
  /** `/walkthrough <args>`, the guide's tour, stop 1, and one question; the prompt sonnet got. */
  async function asked($: Engine, on: On, args: string, options: HostOptions = {}): Promise<string> {
    const { clock, questions } = host(on, options)

    await $.command.run(walkCommand(args))
    await $.turn.complete(guideAnswer(GUIDE_REPLY))

    const ui = await $.ui.mount({ plugin: 'walkthrough', surface: 'terminal', ...PANE_PROPS })

    await ui.press({ key: 'start' })
    await ui.input({ key: 'ask', text: 'what is Result here?' })
    await clock.advance(5)

    expect(questions).toHaveLength(1)

    return questions[0] ?? ''
  }

  test('the audience file and the walk\'s notes go into the question, notes after the audience', async ($, on) => {
    const prompt = await asked($, on, '12 - answer in two plain sentences', { audience: SEED })

    expect(prompt).toContain(`## Audience (standing preference, applies to every tour)\n${SEED}\n`)
    expect(prompt).toContain('## Notes for this tour (typed with the command; they win over the audience where the two differ)\nanswer in two plain sentences\n')
    expect(prompt.indexOf('## Audience')).toBeLessThan(prompt.indexOf('## Notes for this tour'))
    expect(prompt.indexOf('## Notes for this tour')).toBeLessThan(prompt.indexOf('## Diff at this stop'))
    expect(prompt).toContain('## Question\nwhat is Result here?')
  })

  test('the audience alone counts', async ($, on) => {
    const prompt = await asked($, on, '12', { audience: SEED })

    expect(prompt).toContain('## Audience')
    expect(prompt).not.toContain('## Notes for this tour')
  })

  test('the notes alone count', async ($, on) => {
    const prompt = await asked($, on, '12 - keep it short')

    expect(prompt).not.toContain('## Audience')
    expect(prompt).toContain('## Notes for this tour (typed with the command; they win over the audience where the two differ)\nkeep it short\n')
  })

  test('without an audience file or notes the question is as before', async ($, on) => {
    const prompt = await asked($, on, '12')

    expect(prompt).not.toContain('## Audience')
    expect(prompt).not.toContain('## Notes for this tour')
    expect(prompt).toContain('## Diff at this stop')
  })

  test('the file is read again for each question: an edit counts at once', async ($, on) => {
    const options: HostOptions = { audience: 'First audience.' }
    const { clock, questions } = host(on, options)

    await $.command.run(walkCommand('12'))
    await $.turn.complete(guideAnswer(GUIDE_REPLY))

    const ui = await $.ui.mount({ plugin: 'walkthrough', surface: 'terminal', ...PANE_PROPS })

    await ui.press({ key: 'start' })
    await ui.input({ key: 'ask', text: 'one?' })
    await clock.advance(5)
    options.audience = 'Second audience.'
    await ui.input({ key: 'ask', text: 'two?' })
    await clock.advance(5)

    expect(questions).toHaveLength(2)
    expect(questions[0]).toContain('First audience.')
    expect(questions[1]).toContain('Second audience.')
    expect(questions[1]).not.toContain('First audience.')
  })

  test('/walkthrough audience sets it for the repository, shows it, and off clears it', async ($, on) => {
    const { spawned } = host(on, {})

    expect((await $.command.run(walkCommand('audience'))).text).toContain('No audience set for /repo')
    expect((await $.command.run(walkCommand('audience Someone new to Rust: explain ownership.'))).text).toBe(
      'Audience set for /repo; it counts from the next tour.',
    )
    expect((await $.command.run(walkCommand('audience'))).text).toBe(
      'Audience for /repo (/repo/.git/walkthrough-audience.md):\nSomeone new to Rust: explain ownership.',
    )

    await $.command.run(walkCommand('12'))

    expect(spawned[0]).toContain('## Audience (standing preference, applies to every tour)\nSomeone new to Rust: explain ownership.\n')
    expect((await $.command.run(walkCommand('audience off'))).text).toBe('Audience cleared for /repo.')
    expect((await $.command.run(walkCommand('audience'))).text).toContain('No audience set for /repo')
  })
})
