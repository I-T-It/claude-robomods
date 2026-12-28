import { expect, mock, test } from 'claude-code/testing'
import type { Mounted } from 'claude-code/testing'
import type { On } from 'claude-code'

import { linesOf, titlesOf, under } from './test-lines'

const PANEL = {
  component: 'Pane',
  requestId: 'orch',
  props: { title: 'Orchestrator', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const QUESTIONS = {
  component: 'Pane',
  requestId: 'orch-questions',
  props: { title: 'Questions', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const DIR = '/repo/.ai/orchestrator/questions'

const orch = (args: string) => ({ command: 'orch', args }) as never

/** The question files of the tests, by file name. q58 is blocking, so it comes first; q44 and q57 follow in file order. */
const FILES: Record<string, string> = {
  'q57-deck-loading.md': [
    '---',
    'label: Loading onto a playing deck',
    'pr: 588',
    'hint: Say what should happen to the song on air',
    '---',
    'A song that plays on the deck can be replaced by loading a new one.',
    '',
    'Today the old song keeps playing until the new one is ready.',
    '',
    '- a) Keep playing until the new one is ready (recommended)',
    '- b) Refuse the load while the deck plays',
    '- c) Ask first (recommended)',
  ].join('\n'),
  'q44-audio-host.md': ['---', 'label: Audio host select', '---', 'Where does the audio host setting live?', '', '- a) A small select in the main window', '- b) Strings only, no control (recommended)'].join('\n'),
  'q58-last-started.md': [
    '---',
    'label: When does a song count as started',
    'blocking: true',
    'issue: 12',
    '---',
    'The deck sets "last started at" when you press Play on a paused song.',
    '',
    '- a) Only on Play',
    '- b) Also when a new song is loaded onto a playing deck (recommended)',
  ].join('\n'),
}

type Host = {
  /** The question files by file name; the plugin lists and reads them. */
  files: Record<string, string>
  /** The prompts submitted, the toasts, the calls to `$.ui.open` and the ids of the open panes. */
  prompts: { text: string; asUser: boolean }[]
  toasts: string[]
  opened: Record<string, unknown>[]
  open: string[]
  /** Makes sending a prompt fail. */
  isSubmitFailing: boolean
  /** A pane that is opened gets its place once this is done. */
  placing: Promise<void>
  clock: ReturnType<typeof mock.clock>
}

/** What the host answers beneath the plugin: a repo at /repo, the question files, and a `state.md` that is `stateMd`. */
function host(on: On, files: Record<string, string> = FILES, stateMd = ''): Host {
  const state: Host = { files: { ...files }, prompts: [], toasts: [], opened: [], open: [], isSubmitFailing: false, placing: Promise.resolve(), clock: mock.clock(on) }

  mock.store(on)
  on('session.cwd', () => ({ value: '/repo' }))
  on('process.run', (_$, e) => {
    const command = e.argv.join(' ')
    const stdout = command.includes('rev-parse')
      ? '/repo/.git\n'
      : command.includes('worktree')
        ? 'worktree /repo\nHEAD aaaa\ndetached\n'
        : command.startsWith('gh ')
          ? '[]'
          : ''

    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.read', (_$, e) => {
    const path = String(e.path)

    return { value: path === '/repo/.ai/orchestrator/state.md' ? stateMd : path.startsWith(`${DIR}/`) ? (state.files[path.slice(DIR.length + 1)] ?? '') : '' }
  })
  on('fs.list', (_$, e) => {
    if (String(e.path) !== DIR || Object.keys(state.files).length === 0) {
      throw new Error('ENOENT')
    }

    return {
      value: [
        ...Object.keys(state.files).map(name => ({ name, kind: 'file', size: 1, mtimeMs: 1, isLink: false })),
        { name: 'answered', kind: 'dir', size: 0, mtimeMs: 0, isLink: false },
      ],
    } as never
  })
  on('ui.open', async (_$, e) => {
    state.opened.push(e as Record<string, unknown>)
    await state.placing

    if (!state.open.includes((e as { id: string }).id)) {
      state.open.push((e as { id: string }).id)
    }

    return { value: { isPlaced: true } } as never
  })
  on('ui.panes', () => ({ value: state.open.map(id => ({ id, title: id, isShown: true, isFocused: false, isPlaced: true })) }) as never)
  on('ui.close', (_$, e) => {
    state.open = state.open.filter(id => id !== (e as { id: string }).id)

    return { value: undefined }
  })
  on('ui.focus', () => ({ value: {} }) as never)
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_$, e) => {
    state.toasts.push(e.text)

    return { value: undefined }
  })
  on('command.list', () => ({ value: [] }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', (_$, e) => {
    if (state.isSubmitFailing) {
      throw new Error('busy')
    }

    state.prompts.push({ text: e.text, asUser: (e.origin as { asUser?: boolean }).asUser === true })

    return { text: e.text }
  })

  return state
}

/** The questions the panel has an Answer button for, by the button's key. */
const toAnswer = async (ui: Pick<Mounted, 'findAll'>): Promise<(string | undefined)[]> =>
  (await ui.findAll({ type: 'Button' })).map(button => button.key).filter(key => key?.startsWith('question-'))

/** The titles of the items under For you that fold, each on a line of its own. */
const titlesForYou = async (ui: Pick<Mounted, 'drawn'>): Promise<string[]> => (await under(ui, 'FOR YOU')).filter(line => /^[▾▸]/.test(line))

/** The texts drawn in the Questions pane, in order. */
async function paneTexts(ui: Pick<Mounted, 'findAll'>): Promise<string[]> {
  return (await ui.findAll({ type: 'Text' })).map(item => item.text)
}

/** The option buttons of the question the pane shows, as drawn: `○ a) text` or `● a) text`, with ` recommended` where it says so. */
async function optionLines(ui: Pick<Mounted, 'findAll'>): Promise<string[]> {
  return (await ui.findAll({ type: 'Button' })).filter(button => button.key?.startsWith('option-')).map(button => button.text.trim())
}

/** A file with two parts and a text for both. */
const EXPORTS = [
  '---',
  'label: Export limits',
  '---',
  'Exports run in the background.',
  '',
  '## 1. Is a large export refused?',
  'Today it fills the disk.',
  '',
  '- a) Yes',
  '- b) No',
  '',
  '## 2. Is an export stopped after an hour?',
  '- a) Yes',
  '- b) No',
].join('\n')

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the panel has one row for each question, its number, label and Answer, blocking ones first`, async ($, on) => {
    host(on)
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    expect(await titlesOf(ui)).toContain('▾ FOR YOU (3)')
    // Only the blocking one is marked.
    expect(await under(ui, 'FOR YOU')).toEqual([
      'q58 When does a song count as started blocks work [ Answer ]',
      'q44 Audio host select [ Answer ]',
      'q57 Loading onto a playing deck [ Answer ]',
    ])
    expect(await toAnswer(ui)).toEqual(['question-q58-last-started', 'question-q44-audio-host', 'question-q57-deck-loading'])
    expect(await ui.find({ key: 'fold-you/q58' })).toBeUndefined()
    expect(await ui.find({ text: /q57-deck-loading|answered/ })).toBeUndefined()
    await ui.unmount()
  })

  test(`${surface}: a click on a label opens the Questions pane, asking for the keyboard, at that question`, async ($, on) => {
    const state = host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    await panel.press({ key: 'question-q44-audio-host' })

    expect(state.opened.at(-1)).toEqual({ id: 'orch-questions', title: 'Questions', focus: true, rows: 24 })
    expect(state.open).toContain('orch-questions')

    const pane = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })
    const texts = await paneTexts(pane)

    expect(texts).toContain('Question 2 of 3')
    expect(texts).toContain('Audio host select')
    await pane.unmount()
    await panel.unmount()
  })

  // A pane opened once the press is over counts as one the user did not ask for, and a narrow terminal shows none of those.
  test(`${surface}: the press on a label lasts until the Questions pane has its place`, async ($, on) => {
    const state = host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })
    let place = (): void => undefined
    let isOver = false

    state.placing = new Promise(resolve => (place = resolve))

    const pressed = panel.press({ key: 'question-q44-audio-host' }).then(() => (isOver = true))

    await state.clock.settle()
    expect(state.opened.at(-1)?.id).toBe('orch-questions')
    expect(isOver).toBe(false)
    place()
    await pressed
    await panel.unmount()
  })
}

test('the old ## Questions bullets of state.md still show as plain numbered lines when there are no question files', async ($, on) => {
  host(on, {}, ['## Questions', '- Merge #9 first?', '- Rename the panel?'].join('\n'))
  await $.command.run(orch(''))

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANEL })

  expect(await titlesOf(ui)).toContain('▾ FOR YOU (2)')
  expect(await titlesForYou(ui)).toEqual(['▾ 1. Merge #9 first? remark', '▾ 2. Rename the panel? remark'])
  expect(await toAnswer(ui)).toEqual([])
  await ui.unmount()
})

test('bullets left in state.md show after the question files, with numbers of their own', async ($, on) => {
  host(on, FILES, ['## Questions', '- Merge #9 first?'].join('\n'))
  await $.command.run(orch(''))

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANEL })

  expect(await titlesOf(ui)).toContain('▾ FOR YOU (4)')
  expect((await titlesForYou(ui)).at(-1)).toBe('▾ 1. Merge #9 first? remark')
  await ui.unmount()
})

test('without a questions folder or any bullet the panel says nothing waits', async ($, on) => {
  host(on, {})
  await $.command.run(orch(''))

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANEL })

  expect(await titlesOf(ui)).toContain('▾ FOR YOU (0) nothing waits for you')
  expect(await toAnswer(ui)).toEqual([])
  await ui.unmount()
})

test('a file that is blank, not .md or in answered/ is no question', async ($, on) => {
  host(on, { 'q1-real.md': 'Real one?\n- a) yes', 'q2-blank.md': '  \n', 'notes.txt': 'not a question' })
  await $.command.run(orch(''))

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANEL })

  expect(await toAnswer(ui)).toEqual(['question-q1-real'])
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: the pane shows the explanation as paragraphs, every option as a button with recommended marked, and nothing preselected`, async ($, on) => {
    host(on)
    await $.command.run(orch(''))
    await $.ui.mount({ plugin: 'orch', surface, ...PANEL }).then(panel => panel.press({ key: 'question-q57-deck-loading' }))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })
    const texts = await paneTexts(ui)

    expect(texts).toContain('Question 3 of 3')
    expect(texts).toContain('PR #588')
    expect(texts).toContain('Loading onto a playing deck')
    expect(texts).toContain('A song that plays on the deck can be replaced by loading a new one.')
    expect(texts).toContain('Today the old song keeps playing until the new one is ready.')
    expect(await optionLines(ui)).toEqual([
      '○ a) Keep playing until the new one is ready recommended',
      '○ b) Refuse the load while the deck plays',
      '○ c) Ask first recommended',
    ])
    expect((await ui.findAll({ type: 'Text', text: /recommended/ })).length).toBe(2)
    expect(texts.some(text => text.includes('●'))).toBe(false)
    expect(texts).toContain('nothing answered yet')
    await ui.unmount()
  })

  test(`${surface}: the pane shows the question, its options, the field and the buttons, and only below those the text, under Context`, async ($, on) => {
    host(on)
    await $.command.run(orch(''))
    await $.ui.mount({ plugin: 'orch', surface, ...PANEL }).then(panel => panel.press({ key: 'question-q57-deck-loading' }))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    expect(await linesOf(ui)).toEqual([
      'Question 3 of 3 PR #588',
      'Loading onto a playing deck',
      '○ a) Keep playing until the new one is ready recommended',
      '○ b) Refuse the load while the deck plays',
      '○ c) Ask first recommended',
      'Changes or extra wishes: <>',
      '[ Previous question ] [ Next question ] [ Send ] nothing answered yet',
      'Context',
      'A song that plays on the deck can be replaced by loading a new one.',
      'Today the old song keeps playing until the new one is ready.',
    ])
    expect((await ui.find({ type: 'Text', text: 'Loading onto a playing deck' }))?.props).toMatchObject({ bold: true, wrap: 'wrap' })
    expect((await ui.find({ type: 'Text', text: 'Context' }))?.props.dimColor).toBe(true)
    await ui.unmount()
  })

  test(`${surface}: a question without text has no Context heading`, async ($, on) => {
    host(on, { 'q1-shop.md': '---\nlabel: Is the basket kept?\n---\n- a) Yes\n- b) No' })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    expect(await linesOf(ui)).toEqual(['Question 1 of 1', 'Is the basket kept?', '○ a) Yes', '○ b) No', 'Changes or extra wishes: <>', '[ Send ] nothing answered yet'])
    await ui.unmount()
  })

  test(`${surface}: a part shows its own question, the file label small as the topic, and its own text before the shared one`, async ($, on) => {
    host(on, { 'q3-exports.md': EXPORTS })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    expect(await linesOf(ui)).toEqual([
      'Question 1 of 2 Export limits',
      'Is a large export refused?',
      '○ a) Yes',
      '○ b) No',
      'Changes or extra wishes: <>',
      '[ Previous question ] [ Next question ] [ Send ] nothing answered yet',
      'Context',
      'Today it fills the disk.',
      'Exports run in the background.',
    ])
    expect((await ui.find({ type: 'Text', text: 'Export limits' }))?.props.dimColor).toBe(true)
    await ui.unmount()
  })

  test(`${surface}: the field says the hint when the question has one, and a plain line when it has not`, async ($, on) => {
    host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })
    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    await panel.press({ key: 'question-q57-deck-loading' })
    expect((await ui.find({ type: 'Input' }))?.props.placeholder).toBe('Say what should happen to the song on air')
    expect((await ui.find({ type: 'Input' }))?.props.label).toBe('Changes or extra wishes')
    expect((await ui.find({ type: 'Input' }))?.props.value).toBe('')

    await panel.press({ key: 'question-q44-audio-host' })
    expect((await ui.find({ type: 'Input' }))?.props.placeholder).toBe('Anything to change or add (optional)')
    await ui.unmount()
    await panel.unmount()
  })

  test(`${surface}: Next question is the default button and steps through every question from the one clicked, round to the first`, async ($, on) => {
    host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    await panel.press({ key: 'question-q44-audio-host' })

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })
    const next = await ui.find({ key: 'next-question' })
    const heading = async () => (await paneTexts(ui)).find(text => text.startsWith('Question '))

    expect(next?.props.label).toBe('Next question')
    expect(next?.props.variant).toBe('primary')
    expect(next?.props.autoFocus).toBe(true)
    expect((await ui.find({ key: 'send-answers' }))?.props.label).toBe('Send')
    expect((await ui.find({ key: 'send-answers' }))?.props.autoFocus).toBeUndefined()
    expect(await heading()).toBe('Question 2 of 3')
    await ui.press({ key: 'next-question' })
    expect(await heading()).toBe('Question 3 of 3')
    await ui.press({ key: 'next-question' })
    expect(await heading()).toBe('Question 1 of 3')
    await ui.press({ key: 'next-question' })
    expect(await heading()).toBe('Question 2 of 3')
    await ui.unmount()
    await panel.unmount()
  })

  test(`${surface}: Previous question sits before Next question and steps back through every question from the one clicked, round to the last`, async ($, on) => {
    host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    await panel.press({ key: 'question-q44-audio-host' })

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })
    const previous = await ui.find({ key: 'previous-question' })
    const heading = async () => (await paneTexts(ui)).find(text => text.startsWith('Question '))
    const buttonKeys = async () => (await ui.findAll({ type: 'Button' })).map(button => button.key).filter(key => !key?.startsWith('option-'))

    expect(await buttonKeys()).toEqual(['previous-question', 'next-question', 'send-answers'])
    expect(previous?.props.label).toBe('Previous question')
    expect(previous?.props.variant).toBeUndefined()
    expect(previous?.props.autoFocus).toBeUndefined()
    expect((await ui.find({ key: 'next-question' }))?.props).toMatchObject({ variant: 'primary', autoFocus: true })
    expect(await heading()).toBe('Question 2 of 3')
    await ui.press({ key: 'previous-question' })
    expect(await heading()).toBe('Question 1 of 3')
    await ui.press({ key: 'previous-question' })
    expect(await heading()).toBe('Question 3 of 3')
    await ui.press({ key: 'previous-question' })
    expect(await heading()).toBe('Question 2 of 3')
    await ui.press({ key: 'next-question' })
    expect(await heading()).toBe('Question 3 of 3')
    await ui.unmount()
    await panel.unmount()
  })

  test(`${surface}: the pane keeps what was picked and typed while stepping back, until it is sent`, async ($, on) => {
    host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    await panel.press({ key: 'question-q44-audio-host' })

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    await ui.input({ key: 'text-q44-audio-host', text: 'strings first', kind: 'change' })
    await ui.press({ key: 'option-q44-audio-host-1' })
    await ui.press({ key: 'previous-question' })
    expect((await optionLines(ui)).map(line => line[0])).toEqual(['○', '●'])
    expect((await ui.find({ type: 'Input' }))?.props.value).toBe('strings first')
    await ui.press({ key: 'previous-question' })
    // The question before starts empty; its field has no text of the other.
    expect((await optionLines(ui)).every(line => line.startsWith('○'))).toBe(true)
    expect((await ui.find({ type: 'Input' }))?.props.value).toBe('')
    await ui.input({ key: 'text-q58-last-started', text: 'only on Play', kind: 'change' })
    await ui.press({ key: 'previous-question' })
    await ui.press({ key: 'previous-question' })
    expect((await optionLines(ui)).map(line => line[0])).toEqual(['○', '●'])
    expect((await ui.find({ type: 'Input' }))?.props.value).toBe('strings first')
    expect(await paneTexts(ui)).toContain('2 answered')
    await ui.press({ key: 'previous-question' })
    expect((await ui.find({ type: 'Input' }))?.props.value).toBe('only on Play')
    await ui.unmount()
    await panel.unmount()
  })

  test(`${surface}: picking an option goes on to the next question with the pick and the text kept, and Previous question comes back and stays until the next pick`, async ($, on) => {
    host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    await panel.press({ key: 'question-q58-last-started' })

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })
    const heading = async () => (await paneTexts(ui)).find(text => text.startsWith('Question '))

    await ui.input({ key: 'text-q58-last-started', text: 'also on load', kind: 'change' })
    await ui.press({ key: 'option-q58-last-started-1' })
    expect(await heading()).toBe('Question 2 of 3')
    await ui.press({ key: 'previous-question' })
    expect(await heading()).toBe('Question 1 of 3')
    expect((await optionLines(ui)).map(line => line[0])).toEqual(['○', '●'])
    expect((await ui.find({ type: 'Input' }))?.props.value).toBe('also on load')
    expect(await heading()).toBe('Question 1 of 3')
    // Another pick on the question goes on again, and replaces the first.
    await ui.press({ key: 'option-q58-last-started-0' })
    expect(await heading()).toBe('Question 2 of 3')
    await ui.press({ key: 'previous-question' })
    expect((await optionLines(ui)).map(line => line[0])).toEqual(['●', '○'])
    expect(await paneTexts(ui)).toContain('1 answered')
    await ui.unmount()
    await panel.unmount()
  })

  test(`${surface}: picking on the last question stays on it, and so does taking a pick back`, async ($, on) => {
    host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    await panel.press({ key: 'question-q57-deck-loading' })

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })
    const heading = async () => (await paneTexts(ui)).find(text => text.startsWith('Question '))

    await ui.press({ key: 'option-q57-deck-loading-1' })
    expect(await heading()).toBe('Question 3 of 3')
    expect((await optionLines(ui)).map(line => line[0])).toEqual(['○', '●', '○'])
    expect(await paneTexts(ui)).toContain('1 answered')
    await ui.press({ key: 'option-q57-deck-loading-1' })
    expect(await heading()).toBe('Question 3 of 3')
    expect((await optionLines(ui)).every(line => line.startsWith('○'))).toBe(true)
    // Not the last: the pick goes on, and taking it back from there stays.
    await ui.press({ key: 'previous-question' })
    await ui.press({ key: 'option-q44-audio-host-0' })
    expect(await heading()).toBe('Question 3 of 3')
    await ui.press({ key: 'previous-question' })
    await ui.press({ key: 'option-q44-audio-host-0' })
    expect(await heading()).toBe('Question 2 of 3')
    expect(await paneTexts(ui)).toContain('nothing answered yet')
    await ui.unmount()
    await panel.unmount()
  })

  test(`${surface}: Enter in the text field steps on too, and the blocking question says so`, async ($, on) => {
    host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    await panel.press({ key: 'question-q58-last-started' })

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    expect(await paneTexts(ui)).toContain('blocking')
    expect(await paneTexts(ui)).toContain('issue #12')
    await ui.input({ key: 'text-q58-last-started', text: 'only on Play', kind: 'submit' })
    expect(await paneTexts(ui)).toContain('Question 2 of 3')
    expect(await paneTexts(ui)).not.toContain('blocking')
    await ui.unmount()
    await panel.unmount()
  })

  test(`${surface}: picking an option marks it, another replaces it, the same again takes it back`, async ($, on) => {
    host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    await panel.press({ key: 'question-q57-deck-loading' })

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    await ui.press({ key: 'option-q57-deck-loading-1' })
    expect((await optionLines(ui)).map(line => line[0])).toEqual(['○', '●', '○'])
    expect(await paneTexts(ui)).toContain('1 answered')
    await ui.press({ key: 'option-q57-deck-loading-2' })
    expect((await optionLines(ui)).map(line => line[0])).toEqual(['○', '○', '●'])
    await ui.press({ key: 'option-q57-deck-loading-2' })
    expect((await optionLines(ui)).map(line => line[0])).toEqual(['○', '○', '○'])
    expect(await paneTexts(ui)).toContain('nothing answered yet')
    await ui.unmount()
    await panel.unmount()
  })

  test(`${surface}: the pane keeps what was picked and typed while stepping on, until it is sent`, async ($, on) => {
    host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    await panel.press({ key: 'question-q58-last-started' })

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    await ui.input({ key: 'text-q58-last-started', text: 'also on load', kind: 'change' })
    await ui.press({ key: 'option-q58-last-started-1' })
    // Another question starts empty; its field has no text of the first.
    expect((await optionLines(ui)).every(line => line.startsWith('○'))).toBe(true)
    expect((await ui.find({ type: 'Input' }))?.props.value).toBe('')
    await ui.press({ key: 'next-question' })
    await ui.press({ key: 'next-question' })
    expect((await optionLines(ui)).map(line => line[0])).toEqual(['○', '●'])
    expect((await ui.find({ type: 'Input' }))?.props.value).toBe('also on load')
    expect(await paneTexts(ui)).toContain('1 answered')
    await ui.unmount()
    await panel.unmount()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: Send sends one prompt, as the user's own words, with only the questions that got an answer`, async ($, on) => {
    const state = host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    await panel.press({ key: 'question-q58-last-started' })

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    // q58: an option picked, q44: only text typed, q57: nothing.
    await ui.press({ key: 'option-q58-last-started-1' })
    await ui.input({ key: 'text-q44-audio-host', text: 'make it a select in Settings later', kind: 'change' })
    await ui.press({ key: 'send-answers' })

    expect(state.prompts).toEqual([
      {
        asUser: true,
        text: [
          'Questions: my answers to 2 open questions.',
          '',
          'q58-last-started (When does a song count as started)',
          'Picked: b) Also when a new song is loaded onto a playing deck',
          '',
          'q44-audio-host (Audio host select)',
          'Text: make it a select in Settings later',
        ].join('\n'),
      },
    ])
    await ui.unmount()
    await panel.unmount()
  })

  test(`${surface}: after Send the answered questions are sent, the others stay open in the pane and the panel`, async ($, on) => {
    const state = host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    await panel.press({ key: 'question-q58-last-started' })

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    await ui.press({ key: 'option-q58-last-started-0' })
    await ui.press({ key: 'send-answers' })

    // The pane shows what is left, from the first: two questions, nothing answered.
    expect(state.open).toContain('orch-questions')
    expect(await paneTexts(ui)).toContain('Question 1 of 2')
    expect(await paneTexts(ui)).toContain('Audio host select')
    expect(await paneTexts(ui)).toContain('nothing answered yet')
    // The panel counts the two still to answer, and the sent one stays, folded, with when it was sent.
    expect(await titlesOf(panel)).toContain('▾ FOR YOU (2)')
    expect(await toAnswer(panel)).toEqual(['question-q44-audio-host', 'question-q57-deck-loading'])
    expect((await under(panel, 'FOR YOU'))[0]).toMatch(/^q58 When does a song count as started blocks work sent( \d\d:\d\d)? \[ Answer again \]$/)
    await ui.unmount()
    await panel.unmount()
  })

  test(`${surface}: Send with nothing answered sends nothing and says so`, async ($, on) => {
    const state = host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    await panel.press({ key: 'question-q44-audio-host' })

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    await ui.input({ key: 'text-q44-audio-host', text: '   ', kind: 'change' })
    await ui.press({ key: 'send-answers' })

    expect(state.prompts).toEqual([])
    expect(state.toasts).toEqual(['orch: answer a question first, by picking an option or typing text'])
    await ui.unmount()
    await panel.unmount()
  })

  test(`${surface}: a prompt that cannot be sent keeps the answers and marks nothing sent`, async ($, on) => {
    const state = host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    await panel.press({ key: 'question-q44-audio-host' })

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    await ui.press({ key: 'option-q44-audio-host-0' })
    state.isSubmitFailing = true
    await ui.press({ key: 'send-answers' })

    expect(state.toasts).toEqual(['orch: could not send it; everything is kept'])
    expect(state.open).toContain('orch-questions')
    expect(await paneTexts(ui)).toContain('1 answered')
    expect(await titlesOf(panel)).toContain('▾ FOR YOU (3)')
    expect(await panel.find({ text: /^sent / })).toBeUndefined()

    state.isSubmitFailing = false
    await ui.press({ key: 'send-answers' })

    expect(state.prompts.map(prompt => prompt.text)).toEqual([
      'Questions: my answers to 1 open question.\n\nq44-audio-host (Audio host select)\nPicked: a) A small select in the main window',
    ])
    await ui.unmount()
    await panel.unmount()
  })

  test(`${surface}: sending the last open questions closes the pane, and a file moved to answered/ leaves the panel`, async ($, on) => {
    const state = host(on)
    await $.command.run(orch(''))

    const panel = await $.ui.mount({ plugin: 'orch', surface, ...PANEL })

    await panel.press({ key: 'question-q58-last-started' })

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    for (const key of ['option-q58-last-started-0', 'option-q44-audio-host-1', 'option-q57-deck-loading-0']) {
      await ui.press({ key })
    }

    await ui.press({ key: 'send-answers' })

    expect(state.prompts[0]?.text.startsWith('Questions: my answers to 3 open questions.')).toBe(true)
    expect(state.open).not.toContain('orch-questions')
    expect(await titlesOf(panel)).toContain('▾ FOR YOU (0)')
    expect((await panel.findAll({ type: 'Text', text: /^sent/ })).length).toBe(3)

    // The orchestrator moves the files to answered/: the next refresh finds the folder empty, and the sent marks go with the files.
    state.files = {}
    await $.command.run(orch('refresh'))

    expect(await panel.find({ text: /^sent / })).toBeUndefined()
    expect(await titlesOf(panel)).toContain('▾ FOR YOU (0) nothing waits for you')
    await ui.unmount()
    await panel.unmount()
  })
}

test('on the phone app, which has no text field, the options still pick and Send still sends', async ($, on) => {
  const state = host(on)
  await $.command.run(orch(''))

  const panel = await $.ui.mount({ plugin: 'orch', surface: 'mobile', ...PANEL })

  await panel.press({ key: 'question-q44-audio-host' })

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'mobile', ...QUESTIONS })

  expect(await ui.find({ type: 'Input' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /Type changes from a terminal or the desktop app/ })).toBeDefined()
  await ui.press({ key: 'option-q44-audio-host-1' })
  await ui.press({ key: 'send-answers' })

  expect(state.prompts.map(prompt => prompt.text)).toEqual(['Questions: my answers to 1 open question.\n\nq44-audio-host (Audio host select)\nPicked: b) Strings only, no control'])
  await ui.unmount()
  await panel.unmount()
})

test('with one question open, Send is the default button and there is no Previous question or Next question', async ($, on) => {
  host(on, { 'q1-only.md': '---\nlabel: Only one\n---\nShall we?\n- a) yes\n- b) no' })
  await $.command.run(orch(''))

  const panel = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANEL })

  await panel.press({ key: 'question-q1-only' })

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...QUESTIONS })

  expect(await ui.find({ key: 'previous-question' })).toBeUndefined()
  expect(await ui.find({ key: 'next-question' })).toBeUndefined()
  expect((await ui.find({ key: 'send-answers' }))?.props).toMatchObject({ variant: 'primary', autoFocus: true })
  expect(await paneTexts(ui)).toContain('Question 1 of 1')
  await ui.unmount()
  await panel.unmount()
})

test('with one question open, picking an option moves nowhere', async ($, on) => {
  host(on, { 'q1-only.md': '---\nlabel: Only one\n---\nShall we?\n- a) yes\n- b) no' })
  await $.command.run(orch(''))

  const panel = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANEL })

  await panel.press({ key: 'question-q1-only' })

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...QUESTIONS })

  await ui.press({ key: 'option-q1-only-0' })
  expect(await paneTexts(ui)).toContain('Question 1 of 1')
  expect((await optionLines(ui)).map(line => line[0])).toEqual(['●', '○'])
  await ui.unmount()
  await panel.unmount()
})

test('a question without a label shows on its row what the pane shows for it', async ($, on) => {
  host(on, { 'q1-name.md': 'What should the module be called?' })
  await $.command.run(orch(''))

  const panel = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANEL })

  expect(await under(panel, 'FOR YOU')).toEqual(['q1 q1-name [ Answer ]'])

  await panel.press({ key: 'question-q1-name' })

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...QUESTIONS })

  expect(await paneTexts(ui)).toContain('q1-name')
  await ui.unmount()
  await panel.unmount()
})

test('a question without options is a free-text question: no option buttons, and its text alone is an answer', async ($, on) => {
  const state = host(on, { 'q1-name.md': '---\nlabel: Name it\n---\nWhat should the module be called?' })
  await $.command.run(orch(''))

  const panel = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANEL })

  await panel.press({ key: 'question-q1-name' })

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...QUESTIONS })

  expect(await optionLines(ui)).toEqual([])
  await ui.input({ key: 'text-q1-name', text: 'Deck', kind: 'change' })
  await ui.press({ key: 'send-answers' })

  expect(state.prompts.map(prompt => prompt.text)).toEqual(['Questions: my answers to 1 open question.\n\nq1-name (Name it)\nText: Deck'])
  await ui.unmount()
  await panel.unmount()
})

test('the Questions pane says so when mode is off or no question is open, and /orch off closes it', async ($, on) => {
  const state = host(on, {})

  const off = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...QUESTIONS })

  expect(await off.find({ type: 'Text', text: /Orchestrator mode is off/ })).toBeDefined()
  await off.unmount()
  await $.command.run(orch(''))

  const none = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...QUESTIONS })

  expect(await none.find({ type: 'Text', text: 'No open questions.' })).toBeDefined()
  await none.unmount()
  state.open.push('orch-questions')
  await $.command.run(orch('off'))
  expect(state.open).not.toContain('orch-questions')
})

test('a file with sub-questions lists each in the panel, and Send gives each its own answer', async ($, on) => {
  const state = host(on, {
    'q79-dev-inspect.md': [
      '---',
      'label: dev-inspect limits',
      '---',
      'PR #616 caps the dev-inspect server.',
      '',
      '## 1. Reply when a cap is hit',
      '- a) An error reply (recommended)',
      '- b) Close silently',
      '',
      '## 2. Stop stage',
      '- a) With the engine',
      '- b) Last (recommended)',
    ].join('\n'),
  })
  await $.command.run(orch(''))

  const panel = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...PANEL })

  expect(await under(panel, 'FOR YOU')).toEqual(['q79#1 Reply when a cap is hit [ Answer ]', 'q79#2 Stop stage [ Answer ]'])

  await panel.press({ key: 'question-q79-dev-inspect#1' })

  const ui = await $.ui.mount({ plugin: 'orch', surface: 'terminal', ...QUESTIONS })

  expect(await paneTexts(ui)).toContain('Question 1 of 2')
  expect(await optionLines(ui)).toEqual(['○ a) An error reply recommended', '○ b) Close silently'])

  await ui.press({ key: 'option-q79-dev-inspect#1-1' })

  expect(await optionLines(ui)).toEqual(['○ a) With the engine', '○ b) Last recommended'])

  await ui.press({ key: 'option-q79-dev-inspect#2-0' })
  await ui.press({ key: 'send-answers' })

  expect(state.prompts.at(-1)?.text).toBe(
    [
      'Questions: my answers to 2 open questions.',
      '',
      'q79-dev-inspect#1 (Reply when a cap is hit)',
      'Picked: b) Close silently',
      '',
      'q79-dev-inspect#2 (Stop stage)',
      'Picked: a) With the engine',
    ].join('\n'),
  )
  await ui.unmount()
  await panel.unmount()
})

/** A real question file, cut down: a sketch in an indented block, then a numbered part with options. */
const SKETCH = [
  '    NEW since 13:42 (3)                      [ Seen ]',
  '      14:09  #754 passed its review',
  '      13:55  #722 test failed twice, being looked into',
  '    LIVE TESTING  #724 messages in the Deck window       [ Open ]',
  '    FOR YOU (3)',
  '      Approve: merge the new stop commands  [ Yes ] [ No ]',
  '    > Work: 3 agents, 7 PRs     > Up next (59)     > Later',
].join('\n')
const BRIEFING = ['---', 'label: Briefing', '---', 'The brainstorm on your idea.', 'Cases keep fixed names.', '', 'A sketch of the panel:', '', SKETCH, '', '## 1. Where it lives', '- a) In the panel', '- b) In a pane'].join('\n')

const LOOK = [
  '---',
  'label: Look',
  '---',
  'Which one?',
  '',
  'Rules:',
  '- short',
  '- plain',
  '1. first',
  '2. second',
  '',
  '- a) Like this:',
  '  ```',
  '  [ OK ]   [ Problem ]',
  '  ```',
  '  and nothing else',
  '- b) Not at all (recommended)',
  '  as today',
].join('\n')

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a sketch is drawn as written, cut and not wrapped, and the text around it keeps its line breaks`, async ($, on) => {
    host(on, { 'q206-orch-briefing.md': BRIEFING })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    expect((await ui.findAll({ type: 'Code' })).map(code => code.props)).toEqual([{ source: SKETCH, wrap: 'truncate-end' }])
    expect(await paneTexts(ui)).toContain('The brainstorm on your idea.\nCases keep fixed names.')
    expect(await paneTexts(ui)).toContain('A sketch of the panel:')
    await ui.unmount()
  })

  test(`${surface}: lists stay one item per line, and a block under an option is drawn below its button`, async ($, on) => {
    const state = host(on, { 'q1-look.md': LOOK })
    await $.command.run(orch(''))

    const ui = await $.ui.mount({ plugin: 'orch', surface, ...QUESTIONS })

    expect(await paneTexts(ui)).toContain('Rules:\n- short\n- plain\n1. first\n2. second')
    expect(await optionLines(ui)).toEqual(['○ a) Like this:', '○ b) Not at all\n  as today recommended'])
    expect((await ui.findAll({ type: 'Code' })).map(code => code.props.source)).toEqual(['  [ OK ]   [ Problem ]'])
    expect(await paneTexts(ui)).toContain('  and nothing else')
    await ui.press({ key: 'option-q1-look-0' })
    await ui.press({ key: 'send-answers' })
    expect(state.prompts.map(prompt => prompt.text)).toEqual(['Questions: my answers to 1 open question.\n\nq1-look (Look)\nPicked: a) Like this: ``` [ OK ]   [ Problem ] ``` and nothing else'])
    await ui.unmount()
  })
}
