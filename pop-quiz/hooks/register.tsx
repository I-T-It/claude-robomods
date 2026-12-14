import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Ledger, Question, Quiz } from '../types'
import {
  contextOf,
  GENERATOR,
  generatorPrompt,
  GRADER,
  graderPrompt,
  ignoreQuestion,
  isDue,
  isIgnored,
  newestRecentMap,
  parseMapStops,
  parseQuestion,
  parseVerdict,
  pickFile,
  pickWalkthroughStop,
  questionKey,
  skipNotes,
  WALKTHROUGH_CHANCE,
  walkthroughNotes,
  withoutIgnored,
} from './quiz'
import type { MapStop } from './quiz'

const PANE = 'pop-quiz'
const quiz = atom({ plugin: 'pop-quiz', key: 'quiz' } as const, null)
/** Whether Claude's main loop is working now: a quiz that asks itself never opens then. */
const isWorking = atom({ plugin: 'pop-quiz', key: 'isWorking' } as const, false)

const MODEL = 'sonnet'
/** At least this long between two quizzes that ask themselves, and then this chance after each finished turn (the store's `chance` overrides it). */
const GAP_MS = 40 * 60 * 1000
const CHANCE = 0.35
/** How often a quiz brings back a question missed before, when there is one. */
const REVIEW_CHANCE = 0.4
const KEPT_MISSED = 30
/** How many times the generator may write a question before one turns up that was not marked "Not important". */
const GENERATOR_TRIES = 3
const NOTE_FILES = ['CLAUDE.md', 'AGENTS.md', 'README.md']

const COLOR = { accent: '#39ff88', right: '#39d97a', wrong: '#ff9f43', muted: '#6fb89a' } as const

const EMPTY_LEDGER: Ledger = { lastAt: 0, asked: 0, firstTry: 0, streak: 0, missed: [], ignored: [] }

async function repoRoot($: EngineInterface): Promise<string> {
  const root = await $.session.root()
  const found = await $.process.run(['git', 'rev-parse', '--show-toplevel'], { cwd: root, timeoutMs: 10_000 })

  return found.exitCode === 0 ? found.stdout.trim() : root
}

async function gitLines($: EngineInterface, root: string, argv: string[]): Promise<string[]> {
  const ran = await $.process.run(argv, { cwd: root, timeoutMs: 20_000 })

  return ran.exitCode === 0 ? ran.stdout.split('\n').map(line => line.trim()).filter(line => line !== '') : []
}

async function readText($: EngineInterface, path: string): Promise<string> {
  try {
    return await $.fs.read(path)
  } catch {
    return ''
  }
}

/** Quiz statistics are kept per repository, across sessions. */
async function readLedger($: EngineInterface, root: string): Promise<Ledger> {
  return { ...EMPTY_LEDGER, ...(((await $.store.get(`ledger:${root}`)) ?? {}) as Partial<Ledger>) }
}

async function writeLedger($: EngineInterface, root: string, ledger: Ledger): Promise<void> {
  await $.store.set(`ledger:${root}`, { ...ledger, missed: ledger.missed.slice(-KEPT_MISSED) })
}

async function isEnabled($: EngineInterface): Promise<boolean> {
  return (await $.store.get('enabled')) !== false
}

async function fail($: EngineInterface, error: string): Promise<void> {
  await update($, quiz, current => ({ ...(current ?? { attempts: [], isReview: false }), status: 'failed' as const, error }))
}

/**
 * A random stop of the newest walkthrough map of the repository younger than 14 days, one time in three
 * (the store's `walkthroughChance` overrides that). The walkthrough mod is not needed: the maps are plain files,
 * and no folder, no recent map, an unreadable one or a roll that says no all come to undefined.
 */
async function walkthroughStop($: EngineInterface, root: string): Promise<MapStop | undefined> {
  try {
    const chance = Number((await $.store.get('walkthroughChance')) ?? WALKTHROUGH_CHANCE)

    if (!(Math.random() < chance)) {
      return undefined
    }

    const folder = `${root}/.ai/walkthroughs`
    const name = newestRecentMap(await $.fs.list(folder), await $.clock.now())

    return name === undefined ? undefined : pickWalkthroughStop(parseMapStops(await $.fs.read(`${folder}/${name}`)), Math.random)
  } catch {
    return undefined
  }
}

/** Fills the quiz with a question: a missed one coming back, or a fresh one about a stop of a recent walkthrough or a file of the repository. */
async function generate($: EngineInterface): Promise<void> {
  const root = await repoRoot($)
  const ledger = await readLedger($, root)
  const missed = withoutIgnored(ledger.missed, ledger.ignored)
  const review = missed[0]

  if (review !== undefined && Math.random() < REVIEW_CHANCE) {
    const source = await readText($, `${root}/${review.file}`)

    await writeLedger($, root, { ...ledger, missed: missed.slice(1) })
    await update($, quiz, () => ({
      status: 'asking' as const,
      question: { ...review, context: contextOf(review.file, source, []) },
      attempts: [],
      isReview: true,
    }))

    return
  }

  const tracked = await gitLines($, root, ['git', 'ls-files'])
  const recent = await gitLines($, root, ['git', 'log', '--since=30 days ago', '--name-only', '--pretty=format:'])
  const stop = await walkthroughStop($, root)
  let file: string | undefined = stop?.file
  let source = stop === undefined ? '' : await readText($, `${root}/${stop.file}`)

  for (let tries = 0; tries < 4 && file === undefined; tries += 1) {
    const candidate = pickFile(tracked, recent, Math.random)

    if (candidate === undefined) {
      break
    }

    const text = await readText($, `${root}/${candidate}`)

    if (text.length >= 600) {
      file = candidate
      source = text
    }
  }

  if (file === undefined) {
    await fail($, 'No source files to ask about in this folder (is it a git repository?).')

    return
  }

  const folder = file.includes('/') ? file.slice(0, file.lastIndexOf('/') + 1) : ''
  const siblings = tracked
    .filter(path => path !== file && path.startsWith(folder) && !path.slice(folder.length).includes('/'))
    .map(path => path.slice(folder.length))
  let notes = ''

  for (const name of NOTE_FILES) {
    notes = notes || (await readText($, `${root}/${name}`))
  }

  const context = contextOf(file, source, siblings)
  const prompt = generatorPrompt(context, notes, stop === undefined ? '' : walkthroughNotes(stop), skipNotes(file, ledger.ignored))
  let question: Question | null = null

  // A question marked "Not important" is never asked again: if the generator comes back with one, it writes another.
  for (let tries = 0; tries < GENERATOR_TRIES; tries += 1) {
    const reply = await $.model.complete({
      model: MODEL,
      system: GENERATOR,
      prompt,
      maxTokens: 800,
      effort: 'medium',
      timeoutMs: 90_000,
    })

    question = reply.isAnswered ? parseQuestion(reply.text, file, context) : null

    if (question === null || !isIgnored(question, ledger.ignored)) {
      break
    }

    question = null
  }

  if (question === null) {
    await fail($, 'Could not come up with a question this time; try /quiz again.')

    return
  }

  await update($, quiz, () => ({ status: 'asking' as const, question, attempts: [], isReview: false }))
}

/** Starts a quiz. Asked by the person (`/quiz`) the pane opens at once; asked by the dice only once a question is ready. */
async function startQuiz($: EngineInterface, isAsked: boolean): Promise<void> {
  await update($, quiz, () => ({ status: 'generating' as const, attempts: [], isReview: false }))

  if (isAsked) {
    await $.ui.open({ id: PANE, title: 'Pop quiz', focus: true, closeOnEscape: true })
  }

  $.clock.after(1, () => generateAndShow($, isAsked))
}

async function generateAndShow($: EngineInterface, isAsked: boolean): Promise<void> {
  await generate($)

  if (isAsked) {
    return
  }

  const current = await read($, quiz)

  if (current?.status !== 'asking') {
    await update($, quiz, () => null)

    return
  }

  // Writing the question took a while: if a new prompt set Claude to work meanwhile, wait for it to finish.
  if (await read($, isWorking)) {
    await update($, quiz, value => (value === null ? null : { ...value, isWaitingToOpen: true }))

    return
  }

  await openUnasked($)
}

async function openUnasked($: EngineInterface): Promise<void> {
  await update($, quiz, value => (value === null ? null : { ...value, isWaitingToOpen: false }))
  const opened = await $.ui.open({ id: PANE, title: 'Pop quiz', focus: true, closeOnEscape: true })

  if (!opened.isPlaced) {
    $.ui.toast('Pop quiz! Type /quiz to answer it.')
  }
}

async function finish($: EngineInterface, isCorrect: boolean, triesBefore: number): Promise<void> {
  const current = await read($, quiz)
  const question = current?.question

  if (question === undefined) {
    return
  }

  const root = await repoRoot($)
  const ledger = await readLedger($, root)
  const isFirstTry = isCorrect && triesBefore === 0
  const { context: _context, ...kept } = question

  await writeLedger($, root, {
    ...ledger,
    asked: ledger.asked + 1,
    firstTry: ledger.firstTry + (isFirstTry ? 1 : 0),
    streak: isFirstTry ? ledger.streak + 1 : 0,
    // Anything that took help comes back in a later quiz.
    missed: isFirstTry ? ledger.missed : [...ledger.missed.filter(one => one.question !== kept.question), kept],
  })
}

async function grade($: EngineInterface, answer: string): Promise<void> {
  const current = await read($, quiz)
  const question = current?.question

  if (current === null || question === undefined) {
    return
  }

  const reply = await $.model.complete({
    model: MODEL,
    system: GRADER,
    prompt: graderPrompt(question, current.attempts, answer),
    maxTokens: 600,
    effort: 'low',
    timeoutMs: 60_000,
  })
  const verdict = reply.isAnswered ? parseVerdict(reply.text) : null

  if (verdict === null) {
    await update($, quiz, value => (value === null ? null : { ...value, status: 'asking' as const, error: 'Could not check that answer; please send it again.' }))

    return
  }

  await update($, quiz, value =>
    value === null
      ? null
      : {
          ...value,
          status: verdict.isCorrect ? ('correct' as const) : ('asking' as const),
          attempts: [...value.attempts, { answer, ...verdict }],
          error: undefined,
        },
  )

  if (verdict.isCorrect) {
    await finish($, true, current.attempts.length)
  }
}

async function submit($: EngineInterface, answer: string): Promise<void> {
  if (answer.trim() === '') {
    return
  }

  await update($, quiz, value => (value === null ? null : { ...value, status: 'grading' as const, error: undefined }))
  $.clock.after(1, () => grade($, answer.trim()))
}

async function giveUp($: EngineInterface): Promise<void> {
  await update($, quiz, value => (value === null ? null : { ...value, status: 'revealed' as const }))
  await finish($, false, 1)
}

/**
 * "Not important": the question is kept in the repository's ledger and is never asked again, a missed one never comes
 * back as a review. It does not count as answered. The pane closes.
 */
async function dismiss($: EngineInterface): Promise<void> {
  const current = await read($, quiz)
  const question = current?.question

  if (question === undefined) {
    return
  }

  const root = await repoRoot($)
  const ledger = await readLedger($, root)
  const key = questionKey(question.question)

  await writeLedger($, root, {
    ...ledger,
    ignored: ignoreQuestion(ledger.ignored, question),
    missed: ledger.missed.filter(one => questionKey(one.question) !== key),
  })
  await update($, quiz, () => null)
  await $.ui.close({ id: PANE })
}

async function close($: EngineInterface): Promise<void> {
  const current = await read($, quiz)

  if (current !== null && current.status !== 'asking' && current.status !== 'grading' && current.status !== 'generating') {
    await update($, quiz, () => null)
  }

  await $.ui.close({ id: PANE })
}

async function stats($: EngineInterface): Promise<string> {
  const ledger = await readLedger($, await repoRoot($))

  if (ledger.asked === 0) {
    return 'No quiz answered yet in this repository.'
  }

  const share = Math.round((ledger.firstTry / ledger.asked) * 100)

  return `${ledger.asked} answered · ${share}% right on the first try · streak ${ledger.streak} · ${ledger.missed.length} to review`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)

    await $.command.register({
      name: 'quiz',
      description: 'Pop quiz about this codebase: ask one now, or `off`, `on`, `stats`',
      argumentHint: '[off | on | stats]',
    })

    return result
  })

  on('command.run', { command: 'quiz' }, async ($, e) => {
    const action = e.args.trim().toLowerCase()

    if (action === 'off' || action === 'on') {
      await $.store.set('enabled', action === 'on')

      return { text: action === 'on' ? 'Pop quizzes will pop up again now and then.' : 'Pop quizzes are off; `/quiz` still asks one.' }
    }

    if (action === 'stats') {
      return { text: await stats($) }
    }

    const current = await read($, quiz)

    if (current !== null && (current.status === 'asking' || current.status === 'grading' || current.status === 'generating')) {
      await $.ui.open({ id: PANE, title: 'Pop quiz', focus: true, closeOnEscape: true })

      return { text: 'Back to your open question.' }
    }

    await startQuiz($, true)

    return { text: 'Pop quiz!' }
  })

  on('turn.start', async ($, e, next) => {
    await update($, isWorking, () => true)

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)

    if (e.agentId !== undefined) {
      return result
    }

    await update($, isWorking, () => false)

    if (e.reason !== 'answer' || !(await isEnabled($))) {
      return result
    }

    const current = await read($, quiz)

    if (current?.isWaitingToOpen === true) {
      await openUnasked($)

      return result
    }

    if (current !== null && current.status !== 'correct' && current.status !== 'revealed' && current.status !== 'failed') {
      return result
    }

    const root = await repoRoot($)
    const ledger = await readLedger($, root)
    const time = await $.clock.now()

    const chance = Number((await $.store.get('chance')) ?? CHANCE)

    if (isDue(ledger.lastAt, time, GAP_MS, chance, Math.random)) {
      await writeLedger($, root, { ...ledger, lastAt: time })
      await startQuiz($, false)
    }

    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Button, Markdown } = elements
    // A surface without text input (the phone app) shows the question and points at a terminal.
    const Input = 'Input' in elements ? elements.Input : undefined
    const current: Quiz | null = await read($, quiz)
    const question = current?.question

    if (current === null || current.status === 'generating' || current.status === 'failed' || question === undefined) {
      return (
        <Box flexDirection="column" paddingX={1}>
          {current?.status === 'failed' ? (
            <Text color={COLOR.wrong}>{current.error}</Text>
          ) : (
            <Text dimColor>Thinking of a question about your code…</Text>
          )}
          {current?.status !== 'generating' && <Button key="close" label="Close" onPress={() => close($)} />}
        </Box>
      )
    }

    const folder = question.file.includes('/') ? question.file.slice(0, question.file.lastIndexOf('/')) : 'the project root'
    const shown = current.attempts.slice(-2)

    return (
      <Box flexDirection="column" paddingX={1}>
        <Text bold color={COLOR.accent}>
          ❓ {question.question}
        </Text>
        <Text dimColor>
          {current.isReview ? '↺ one you missed before · ' : ''}
          {question.topic} · in {folder}
        </Text>
        {shown.map(attempt => (
          <Box flexDirection="column" marginTop={1}>
            <Text dimColor>You: {attempt.answer}</Text>
            <Box borderStyle="round" borderColor={attempt.isCorrect ? COLOR.right : COLOR.wrong} paddingX={1}>
              <Markdown text={attempt.feedback} />
            </Box>
          </Box>
        ))}
        {current.error !== undefined && <Text color={COLOR.wrong}>{current.error}</Text>}
        {current.status === 'asking' && (
          <Box flexDirection="column" marginTop={1}>
            {Input === undefined ? (
              <Text dimColor>Answer it from a terminal or the desktop app.</Text>
            ) : (
              <Input
                key={`answer-${current.attempts.length}`}
                label={current.attempts.length === 0 ? 'Your answer' : 'Try again'}
                placeholder="Type your answer and press Enter"
                autoFocus
                onSubmit={(value: string) => submit($, value)}
              />
            )}
            <Box flexDirection="row" columnGap={2}>
              <Button key="give-up" label="Give up" variant="secondary" onPress={() => giveUp($)} />
              <Button key="later" label="Later" variant="secondary" onPress={() => close($)} />
              <Button key="not-important" label="Not important" variant="secondary" onPress={() => dismiss($)} />
            </Box>
          </Box>
        )}
        {current.status === 'grading' && <Text dimColor>Checking your answer…</Text>}
        {current.status === 'correct' && (
          <Box flexDirection="column" marginTop={1}>
            <Text bold color={COLOR.right}>
              ✓ Correct{current.attempts.length === 1 ? ' on the first try' : ` after ${current.attempts.length} tries`}!
            </Text>
            <Button key="close" label="Close" autoFocus onPress={() => close($)} />
          </Box>
        )}
        {current.status === 'revealed' && (
          <Box flexDirection="column" marginTop={1}>
            <Box borderStyle="round" borderColor={COLOR.muted} paddingX={1}>
              <Markdown text={`**Answer:** ${question.answer}\n\n${question.explanation}`} />
            </Box>
            <Text dimColor>It will come back in a later quiz.</Text>
            <Box flexDirection="row" columnGap={2}>
              <Button key="close" label="Close" autoFocus onPress={() => close($)} />
              <Button key="not-important" label="Not important" variant="secondary" onPress={() => dismiss($)} />
            </Box>
          </Box>
        )}
      </Box>
    )
  })
}
