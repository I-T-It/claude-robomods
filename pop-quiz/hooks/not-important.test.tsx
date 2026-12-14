import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { GENERATOR } from './quiz'

const SOURCE = `<?php\n\nfinal class PetitionCreateAction\n{\n${'    // creates a petition, its terms and its timeline in one transaction\n'.repeat(20)}}\n`
const USAGE = { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const TYPED = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 160 } } as const
const PANE = {
  plugin: 'pop-quiz',
  component: 'Pane',
  requestId: 'pop-quiz',
  props: { title: 'Pop quiz', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const
const FILE = 'app/Actions/Petition/PetitionCreateAction.php'
const ASKED = 'What does PetitionCreateAction do?'
const LEDGER = 'ledger:/repo'

const reply = (question: string) =>
  JSON.stringify({ topic: 'Petition creation', question, answer: 'Creates a petition in one transaction.', explanation: 'It is the write side of creating a petition.' })

/** A session in `/repo` with one tracked file; `questions(n)` is the generator's n-th reply (from 0). Returns the generator's prompts and the panes closed. */
function host(on: On, questions: (n: number) => string, store: Record<string, unknown> = {}) {
  const clock = mock.clock(on)
  const prompts: string[] = []
  const closed: string[] = []

  // The store lives in a map the test can read back.
  const data = new Map<string, unknown>(Object.entries(store))

  on('store.get', (_$, e) => ({ value: data.get(e.key) }))
  on('store.set', (_$, e) => {
    data.set(e.key, e.value)

    return { value: undefined }
  })
  on('session.root', () => ({ value: '/repo' }))
  on('process.run', (_$, e) => {
    const command = e.argv.join(' ')
    const stdout = command.includes('rev-parse') ? '/repo\n' : command.includes('ls-files') ? `${FILE}\n` : ''

    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.read', (_$, e) => (String(e.path).endsWith('.php') ? { value: SOURCE } : { deny: 'missing' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', (_$, e) => {
    closed.push(String(e.id))

    return { value: undefined }
  })
  on('model.complete', (_$, e) => {
    if (e.system === GENERATOR) {
      prompts.push(e.prompt)

      return { value: { isAnswered: true, usage: USAGE, text: reply(questions(prompts.length - 1)) } }
    }

    return { value: { isAnswered: true, usage: USAGE, text: '{"verdict": "wrong", "feedback": "Think again."}' } }
  })

  return { clock, prompts, closed, ledger: () => data.get(LEDGER) as Ledger }
}

type Ledger = { asked: number; missed: { question: string }[]; ignored?: { key: string; file: string; question: string }[] }

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: Not important closes the question, remembers it for the repository, and it is never asked again`, async ($, on) => {
    // The generator keeps coming back with the same question twice, then writes a new one.
    const { clock, prompts, closed, ledger } = host(on, n => (n < 3 ? ASKED : 'Which table holds the terms of a petition?'))

    await $.command.run({ command: 'quiz', args: '', ...TYPED })
    await clock.advance(5)

    const ui = await $.ui.mount({ ...PANE, surface })

    expect(await ui.find({ type: 'Text', text: /What does PetitionCreateAction do\?/ })).toBeDefined()
    expect(await ui.find({ type: 'Button', text: 'Not important' })).toBeDefined()
    expect(prompts[0]).not.toContain('not important')

    await ui.press({ key: 'not-important' })
    await clock.advance(5)

    expect(closed).toEqual(['pop-quiz'])
    expect(ledger().ignored).toEqual([{ key: 'what does petitioncreateaction do', file: FILE, question: ASKED }])
    // A dismissed question is not an answered one.
    expect(ledger().asked).toBe(0)
    await ui.unmount()

    await $.command.run({ command: 'quiz', args: '', ...TYPED })
    await clock.advance(5)

    const next = await $.ui.mount({ ...PANE, surface })

    // It was asked for again twice (the same question came back), and the third reply was new.
    expect(prompts).toHaveLength(4)
    expect(prompts[1]).toContain(`- ${ASKED}`)
    expect(await next.find({ type: 'Text', text: /Which table holds the terms/ })).toBeDefined()
    expect(await next.find({ type: 'Text', text: /What does PetitionCreateAction do\?/ })).toBeUndefined()
    await next.unmount()
  })

  test(`${surface}: a generator that only has the dismissed question to offer fails instead of asking it`, async ($, on) => {
    const { clock, prompts } = host(on, () => ASKED, { [LEDGER]: { ignored: [{ key: 'what does petitioncreateaction do', file: FILE, question: ASKED }] } })

    await $.command.run({ command: 'quiz', args: '', ...TYPED })
    await clock.advance(5)

    const ui = await $.ui.mount({ ...PANE, surface })

    expect(prompts).toHaveLength(3)
    expect(await ui.find({ type: 'Text', text: /Could not come up with a question/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /What does PetitionCreateAction do\?/ })).toBeUndefined()
    await ui.unmount()
  })

  test(`${surface}: after giving up, Not important takes the question off the review list too`, async ($, on) => {
    const { clock, ledger } = host(on, () => ASKED)

    await $.command.run({ command: 'quiz', args: '', ...TYPED })
    await clock.advance(5)

    const ui = await $.ui.mount({ ...PANE, surface })

    await ui.press({ key: 'give-up' })
    await clock.advance(5)
    expect(ledger().missed.map(one => one.question)).toEqual([ASKED])
    expect(await ui.find({ type: 'Button', text: 'Not important' })).toBeDefined()

    await ui.press({ key: 'not-important' })
    await clock.advance(5)

    expect(ledger().missed).toEqual([])
    expect(ledger().ignored?.map(one => one.question)).toEqual([ASKED])
    expect((await $.command.run({ command: 'quiz', args: 'stats', ...TYPED })).text).toContain('1 answered · 0% right on the first try · streak 0 · 0 to review')
    await ui.unmount()
  })

  test(`${surface}: a missed question that was marked not important before does not come back as a review`, async ($, on) => {
    const stale = { topic: 't', question: ASKED, answer: 'a', explanation: 'e', file: FILE }
    const { clock } = host(on, n => `Fresh question number ${n}?`, {
      [LEDGER]: { missed: [stale], ignored: [{ key: 'what does petitioncreateaction do', file: FILE, question: ASKED }] },
    })

    // A review comes up two times in five when there is one to bring back: ten rounds would show it.
    for (let round = 0; round < 10; round += 1) {
      await $.command.run({ command: 'quiz', args: '', ...TYPED })
      await clock.advance(5)

      const ui = await $.ui.mount({ ...PANE, surface })

      expect(await ui.find({ type: 'Text', text: new RegExp(`Fresh question number ${round}\\?`) })).toBeDefined()
      await ui.press({ key: 'not-important' })
      await clock.advance(5)
      await ui.unmount()
    }
  })
}

test('a ledger saved before Not important existed still works', async ($, on) => {
  host(on, () => ASKED, { [LEDGER]: { lastAt: 0, asked: 2, firstTry: 1, streak: 1, missed: [] } })

  expect((await $.command.run({ command: 'quiz', args: 'stats', ...TYPED })).text).toContain('2 answered · 50% right on the first try · streak 1 · 0 to review')
})
