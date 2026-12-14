import { expect, mock, test } from 'claude-code/testing'

import { GENERATOR } from './quiz'

const SOURCE = `<?php\n\nfinal class PetitionCreateAction\n{\n${'    // creates a petition, its terms and its timeline in one transaction\n'.repeat(20)}}\n`
const USAGE = { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const TYPED = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 160 } } as const
const PANE = {
  component: 'Pane',
  requestId: 'pop-quiz',
  props: { title: 'Pop quiz', isFocused: true, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

test('a wrong answer is coached, and the second try is graded right', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on)
  const graded: string[] = []

  on('session.root', () => ({ value: '/repo' }))
  on('process.run', ($, e) => {
    const command = e.argv.join(' ')
    const stdout = command.includes('rev-parse')
      ? '/repo\n'
      : command.includes('ls-files')
        ? 'app/Actions/Petition/PetitionCreateAction.php\napp/Actions/Petition/PetitionUpdateAction.php\n'
        : ''

    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.read', ($, e) => (String(e.path).endsWith('.php') ? { value: SOURCE } : { deny: 'missing' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('model.complete', ($, e) => {
    if (e.system === GENERATOR) {
      return {
        value: {
          isAnswered: true,
          usage: USAGE,
          text: '{"topic": "Petition creation", "question": "What does PetitionCreateAction do?", "answer": "Creates a petition with its terms, events, timeline and status history in one transaction.", "explanation": "It is the write side of creating a petition."}',
        },
      }
    }

    graded.push(e.prompt)
    const isRight = e.prompt.includes('to grade now: it creates a petition and its terms in one transaction')

    return {
      value: {
        isAnswered: true,
        usage: USAGE,
        text: JSON.stringify(
          isRight
            ? { verdict: 'correct', feedback: 'Yes, and it also writes the status history.' }
            : { verdict: 'wrong', feedback: 'It is not about sending mail. Think about what happens when a petition is first saved.' },
        ),
      },
    }
  })

  await $.command.run({ command: 'quiz', args: '', ...TYPED })
  await clock.advance(5)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'pop-quiz', surface, ...PANE })

    if (surface === 'terminal') {
      expect(await ui.find({ type: 'Text', text: /What does PetitionCreateAction do\?/ })).toBeDefined()

      await ui.input({ key: 'answer-0', text: 'it sends the confirmation mail' })
      await clock.advance(5)
      expect(await ui.find({ type: 'Markdown', text: /Think about what happens/ })).toBeDefined()

      await ui.input({ key: 'answer-1', text: 'it creates a petition and its terms in one transaction' })
      await clock.advance(5)
      expect(graded[1]).toContain('Try 1: it sends the confirmation mail')
    }

    expect(await ui.find({ type: 'Text', text: /Correct after 2 tries/ })).toBeDefined()
    await ui.unmount()
  }

  expect((await $.command.run({ command: 'quiz', args: 'stats', ...TYPED })).text).toContain('1 answered · 0% right on the first try')
})
