import type { Attempt, Ignored, Question } from '../types'

const SOURCE = /\.(php|ts|tsx|js|jsx|mjs|vue|py|go|rb|java|kt|cs|rs|swift)$/
const SKIPPED = /(^|\/)(vendor|node_modules|dist|build|public|storage|bootstrap\/cache|tests?|spec|__tests__|database\/migrations|robot)\/|\.(test|spec|d)\.[a-z]+$|\.min\.js$/

export const GENERATOR = `You are a senior developer quizzing a teammate about their own codebase, so they stay able to work on it without AI help.
Write ONE question about the file below and its role in the system.
Good questions ask what a class or module is responsible for, which part of the system handles something, how a flow works end to end, why it is designed this way, or what happens when something occurs.
Avoid trivia: no line numbers, exact signatures, variable names, or details one only knows by staring at the file. Someone who knows the project should be able to answer in 1-3 sentences.
Reply with one JSON object and nothing else:
{"topic": "<2-5 words>", "question": "<the question>", "answer": "<a model answer, 1-3 sentences>", "explanation": "<how this part of the system works, 3-6 sentences>"}`

export const GRADER = `You grade a teammate's answer to a quiz question about their own codebase, and coach them when it is wrong.
Be fair: the gist counts, and exact names are not needed unless the question asks for them.
Reply with one JSON object and nothing else:
{"verdict": "correct" | "wrong", "feedback": "<markdown, at most 120 words>"}
When correct: confirm in one or two sentences and add one detail they may not know.
When wrong: start from what they said. Name what is right in it, then explain how this part of the system actually works, so they can try again. Do not give the model answer away word for word; nudge them towards it. From their third try on you may be direct.`

/** Source files worth a question: application code, not tests, vendored or generated files. */
export function isQuizzable(path: string): boolean {
  return SOURCE.test(path) && !SKIPPED.test(path)
}

/**
 * Picks a file: two times in three one changed lately (what the AI has been writing),
 * otherwise any tracked one, so the whole system comes round. `random` is in [0, 1).
 */
export function pickFile(tracked: readonly string[], recent: readonly string[], random: () => number): string | undefined {
  const candidates = tracked.filter(isQuizzable)
  const known = new Set(candidates)
  const lately = recent.filter(path => known.has(path))
  const pool = lately.length > 0 && random() < 2 / 3 ? lately : candidates

  return pool[Math.floor(random() * pool.length)]
}

/** How often a fresh quiz is about a stop of a recent walkthrough, when there is one. */
export const WALKTHROUGH_CHANCE = 1 / 3
/** A walkthrough map older than this is not asked about any more. */
export const WALKTHROUGH_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000

/** One `### n.` stop of a walkthrough map. `file` is the first `Where:` place without its line; '' when it has none, or none inside the repository. */
export type MapStop = { title: string; file: string; where: string[]; why: string; text: string }

const STOP_HEADING = /^### \d+\.\s*(.*)$/
const FENCE = /^\s*(```|~~~)/

function fileOf(place: string): string {
  const path = place.replace(/:\d+$/, '')

  return path === '' || path.startsWith('/') || path.startsWith('~') || path.split('/').includes('..') ? '' : path
}

/**
 * The stops of a walkthrough map (the file the walkthrough mod writes to `.ai/walkthroughs`),
 * those of delta walks included: each `### n.` heading up to the next heading of any level.
 * Headings inside a code fence belong to the stop's text.
 */
export function parseMapStops(map: string): MapStop[] {
  const sections: { title: string; lines: string[] }[] = []
  let open: { title: string; lines: string[] } | undefined
  let isFenced = false

  for (const line of map.split('\n')) {
    if (FENCE.test(line)) {
      isFenced = !isFenced
    } else if (!isFenced) {
      const heading = STOP_HEADING.exec(line)

      if (heading !== null) {
        open = { title: (heading[1] ?? '').trim(), lines: [] }
        sections.push(open)

        continue
      }

      if (line.startsWith('#')) {
        open = undefined
      }
    }

    open?.lines.push(line)
  }

  return sections.map(({ title, lines }) => {
    const where = (lines.find(line => line.startsWith('Where:')) ?? 'Where:')
      .slice('Where:'.length)
      .split(',')
      .map(place => place.trim())
      .filter(place => place !== '')

    return {
      title,
      file: fileOf(where[0] ?? ''),
      where,
      why: (lines.find(line => line.startsWith('Why:')) ?? 'Why:').slice('Why:'.length).trim(),
      text: [title, ...lines].join('\n').trim(),
    }
  })
}

/** A random stop that names a file to ask about; undefined when there is none. `random` is in [0, 1). */
export function pickWalkthroughStop(stops: readonly MapStop[], random: () => number): MapStop | undefined {
  const usable = stops.filter(stop => stop.file !== '')

  return usable[Math.floor(random() * usable.length)]
}

/** The name of the newest `.md` map in a folder listing that is younger than `maxAgeMs`; undefined when there is none. */
export function newestRecentMap(
  entries: readonly { name: string; kind: string; mtimeMs: number }[],
  now: number,
  maxAgeMs: number = WALKTHROUGH_MAX_AGE_MS,
): string | undefined {
  return entries
    .filter(entry => entry.kind === 'file' && entry.name.endsWith('.md') && now - entry.mtimeMs < maxAgeMs)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)[0]?.name
}

/** What the generator reads about a stop: it asks about this part of the change, not the whole file. */
export function walkthroughNotes(stop: MapStop): string {
  return [
    'Walkthrough stop: the teammate was just walked through this part of a recent change. Ask about it (what it does, why it is there, how it fits in), not about the whole file.',
    clip(stop.text, 3_000),
  ].join('\n')
}

/** The JSON object in a model reply, through prose or a code fence; null when there is none. */
export function jsonOf(text: string): Record<string, unknown> | null {
  const match = /\{[\s\S]*\}/.exec(text)

  if (match === null) {
    return null
  }

  try {
    const value: unknown = JSON.parse(match[0])

    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function parseQuestion(reply: string, file: string, context: string): Question | null {
  const value = jsonOf(reply)

  if (value === null || text(value.question) === '' || text(value.answer) === '') {
    return null
  }

  return {
    topic: text(value.topic) || file.split('/').slice(-2, -1)[0] || 'the codebase',
    question: text(value.question),
    answer: text(value.answer),
    explanation: text(value.explanation),
    file,
    context,
  }
}

export function parseVerdict(reply: string): { isCorrect: boolean; feedback: string } | null {
  const value = jsonOf(reply)

  if (value === null || (value.verdict !== 'correct' && value.verdict !== 'wrong')) {
    return null
  }

  return { isCorrect: value.verdict === 'correct', feedback: text(value.feedback) }
}

function clip(value: string, length: number): string {
  return value.length > length ? `${value.slice(0, length)}\n…(cut)` : value
}

/** What the generator and the grader read about the file: its folder, then its text. */
export function contextOf(file: string, source: string, siblings: readonly string[]): string {
  return [
    `File: ${file}`,
    `Other files in its folder: ${siblings.slice(0, 40).join(', ') || '(none)'}`,
    `---\n${clip(source, 12_000)}`,
  ].join('\n')
}

/**
 * What identifies a question across sessions. Questions are written by the model on the fly and have no id,
 * so the key is their words: lower case, anything but letters and digits dropped, spaces collapsed.
 */
export function questionKey(question: string): string {
  return question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Whether the question, or one that only differs in case, punctuation or spacing, was marked "Not important". */
export function isIgnored(question: { question: string }, ignored: readonly Ignored[]): boolean {
  const key = questionKey(question.question)

  return ignored.some(one => one.key === key)
}

/** The list with this question added, once. */
export function ignoreQuestion(ignored: readonly Ignored[], question: { question: string; file: string }): Ignored[] {
  return isIgnored(question, ignored)
    ? [...ignored]
    : [...ignored, { key: questionKey(question.question), file: question.file, question: question.question }]
}

/** The questions without those marked "Not important". */
export function withoutIgnored<T extends { question: string }>(questions: readonly T[], ignored: readonly Ignored[]): T[] {
  return questions.filter(one => !isIgnored(one, ignored))
}

/** How many of a file's dismissed questions the generator is told about. */
const SKIPPED_QUESTIONS = 15

/** Tells the generator which questions about this file the teammate marked "Not important"; '' when there are none. */
export function skipNotes(file: string, ignored: readonly Ignored[]): string {
  const questions = ignored.filter(one => one.file === file).slice(-SKIPPED_QUESTIONS)

  if (questions.length === 0) {
    return ''
  }

  return [
    'The teammate marked these questions about this file as not important. Do not ask them again, nor a rewording of them; ask about something else in the file:',
    ...questions.map(one => `- ${one.question}`),
  ].join('\n')
}

export function generatorPrompt(context: string, projectNotes: string, stopNotes = '', skipped = ''): string {
  return [stopNotes, skipped, projectNotes === '' ? '' : `Project notes:\n${clip(projectNotes, 5_000)}`, context]
    .filter(part => part !== '')
    .join('\n\n')
}

export function graderPrompt(question: Question, attempts: readonly Attempt[], answer: string): string {
  const earlier = attempts.map((attempt, index) => `Try ${index + 1}: ${attempt.answer}\nYour feedback: ${attempt.feedback}`)

  return [
    `Question: ${question.question}`,
    `Model answer: ${question.answer}`,
    `How it works: ${question.explanation}`,
    earlier.length > 0 ? `Earlier tries:\n${earlier.join('\n\n')}` : '',
    `Try ${attempts.length + 1}, to grade now: ${answer}`,
    `The code it is about:\n${question.context}`,
  ]
    .filter(part => part !== '')
    .join('\n\n')
}

/** Whether a quiz is due after a finished turn: the gap has passed and the dice say so. */
export function isDue(lastAt: number, now: number, gapMs: number, chance: number, random: () => number): boolean {
  return now - lastAt >= gapMs && random() < chance
}
