import { expect, mock, test } from 'claude-code/testing'

const SOURCE = `<?php\n\nfinal class PetitionCreateAction\n{\n${'    // creates a petition in one transaction\n'.repeat(30)}}\n`
const USAGE = { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const ENDED = { answer: 'Done.', durationMs: 1000, isAborted: false, reason: 'answer' } as const

test('a quiz that is ready while Claude works waits until the turn is over', async ($, on) => {
  const clock = mock.clock(on)
  mock.store(on, { chance: 1 })
  const opened: string[] = []

  on('session.root', () => ({ value: '/repo' }))
  on('process.run', ($, e) => {
    const command = e.argv.join(' ')
    const stdout = command.includes('rev-parse') ? '/repo\n' : command.includes('ls-files') ? 'app/Actions/PetitionCreateAction.php\n' : ''

    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.read', () => ({ value: SOURCE }))
  on('ui.open', ($, e) => {
    opened.push(e.id)

    return { value: { isPlaced: true } }
  })
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: 'Done.' }))
  on('model.complete', () => ({
    value: {
      isAnswered: true,
      usage: USAGE,
      text: '{"topic": "Petitions", "question": "What does PetitionCreateAction do?", "answer": "Creates a petition.", "explanation": "…"}',
    },
  }))

  await clock.set(3 * 60 * 60 * 1000)
  await $.turn.complete({ ...ENDED, turnId: 't1' })
  // The person sends a new prompt while the question is being written.
  await $.turn.start({ text: 'Next task', turnId: 't2' })
  await clock.advance(5)

  expect(opened).toEqual([])

  await $.turn.complete({ ...ENDED, turnId: 't2' })

  expect(opened).toEqual(['pop-quiz'])
})
