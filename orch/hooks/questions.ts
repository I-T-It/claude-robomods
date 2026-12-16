import type { FsEntry } from 'claude-code'

import type { Question, QuestionAnswer, QuestionOption } from '../types'

/** Where the orchestrator writes its open questions, one file each, under the repo root; answered ones move to `answered/` below it. */
export const QUESTIONS_DIR = '.ai/orchestrator/questions'

export const questionsDirOf = (root: string): string => `${root}/${QUESTIONS_DIR}`

/** The entries of the questions folder that are question files: `.md` files, not the `answered/` folder or anything hidden. */
export function questionFileNames(entries: readonly Pick<FsEntry, 'name' | 'kind'>[]): string[] {
  return entries.filter(entry => entry.kind === 'file' && entry.name.endsWith('.md') && !entry.name.startsWith('.')).map(entry => entry.name)
}

/** A frontmatter value without the quotes around it. */
const unquoted = (value: string): string => value.trim().replace(/^(["'])(.*)\1$/, '$2')

/** The `key: value` lines between the `---` lines that open a file, and the rest. A file that does not open with `---` and close it has none. */
function splitFrontmatter(text: string): { fields: Map<string, string>; body: string } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  const end = lines[0]?.trim() === '---' ? lines.findIndex((line, index) => index > 0 && line.trim() === '---') : -1

  if (end === -1) {
    return { fields: new Map(), body: lines.join('\n') }
  }

  const fields = new Map<string, string>()

  for (const line of lines.slice(1, end)) {
    const field = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line.trim())

    if (field?.[1] !== undefined) {
      fields.set(field[1].toLowerCase(), unquoted(field[2] ?? ''))
    }
  }

  return { fields, body: lines.slice(end + 1).join('\n') }
}

/** A PR or issue number from `588` or `#588`; anything else is no number. */
function numberOf(value: string | undefined): number | null {
  const found = /^#?(\d+)$/.exec(value?.trim() ?? '')

  return found?.[1] === undefined ? null : Number(found[1])
}

const OPTION_LINE = /^\s{0,3}[-*+]\s+([a-z])\)\s+(\S.*)$/i
const RECOMMENDED = /\s*\(recommended\)/gi

/** An option line's text with its `(recommended)` marks and bold marks taken out. */
function optionOf(letter: string, line: string): QuestionOption {
  return {
    letter: letter.toLowerCase(),
    text: line.replace(RECOMMENDED, '').replace(/\*\*/g, '').trim(),
    isRecommended: /\(recommended\)/i.test(line),
  }
}

/**
 * One question file: `text` is the file, `id` its name without `.md`. The frontmatter has `label` (the id when missing),
 * `pr`, `issue`, `hint` and `blocking: true`. The body is the explanation, then the options, one per line as `- a) text`;
 * an option may say `(recommended)`, and so may several. A line after an option that is no option goes on that option's
 * text. A file with nothing in it is no question (null); one with no options is a question for free text only.
 */
export function parseQuestion(id: string, text: string): Question | null {
  if (text.trim() === '') {
    return null
  }

  const { fields, body } = splitFrontmatter(text)
  const explanation: string[] = []
  const rawOptions: { letter: string; text: string }[] = []

  for (const line of body.split('\n')) {
    const option = OPTION_LINE.exec(line)
    const last = rawOptions.at(-1)

    if (option?.[1] !== undefined && option[2] !== undefined) {
      rawOptions.push({ letter: option[1], text: option[2] })
    } else if (last === undefined) {
      explanation.push(line.trim())
    } else if (line.trim() !== '') {
      last.text += ` ${line.trim()}`
    }
  }

  const label = fields.get('label')?.trim()
  const hint = fields.get('hint')?.trim()

  return {
    id,
    label: label === undefined || label === '' ? id : label,
    pr: numberOf(fields.get('pr')),
    issue: numberOf(fields.get('issue')),
    hint: hint === undefined || hint === '' ? null : hint,
    isBlocking: /^(?:true|yes)$/i.test(fields.get('blocking')?.trim() ?? ''),
    explanation: explanation
      .join('\n')
      .split(/\n{2,}/)
      .map(paragraph => paragraph.replace(/\*\*/g, '').replace(/\s*\n\s*/g, ' ').trim())
      .filter(paragraph => paragraph !== '')
      .join('\n\n'),
    options: rawOptions.map(option => optionOf(option.letter, option.text)),
  }
}

/** A sub-question's heading in a question file: `## 1. <label>` (any level, `1.` or `1)`). */
const SECTION = /^#{1,6}\s+(\d+)[.)]\s+(.*\S)\s*$/

/**
 * The questions of one file. A file whose body has numbered sections (`## 1. <label>`, see `SECTION`) holds one question
 * per section: id `<file id>#<n>`, label `<file label>: <section label>`, the file's frontmatter fields, the text before
 * the first section as a shared explanation ahead of the section's own, and the section's own options. Any other file is
 * the one question `parseQuestion` reads; a blank file is none.
 */
export function parseQuestionFile(id: string, text: string): Question[] {
  const question = parseQuestion(id, text)
  const lines = splitFrontmatter(text).body.split('\n')
  const starts = lines.flatMap((line, index) => (SECTION.test(line) ? [index] : []))

  if (question === null || starts.length === 0) {
    return question === null ? [] : [question]
  }

  const shared = parseQuestion(id, lines.slice(0, starts[0]).join('\n'))?.explanation ?? ''

  return starts.map((start, index) => {
    const [, number, label] = SECTION.exec(lines[start] ?? '') ?? []
    const part = parseQuestion(id, lines.slice(start + 1, starts[index + 1]).join('\n'))

    return {
      ...question,
      id: `${id}#${number}`,
      label: `${question.label}: ${(label ?? '').replace(/\*\*/g, '')}`,
      explanation: [shared, part?.explanation ?? ''].filter(paragraph => paragraph !== '').join('\n\n'),
      options: part?.options ?? [],
    }
  })
}

/** Two ids in natural order: `q9` before `q10`. */
function compareIds(a: string, b: string): number {
  const left = a.split(/(\d+)/)
  const right = b.split(/(\d+)/)

  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const x = left[index] ?? ''
    const y = right[index] ?? ''
    const order = index % 2 === 1 ? Number(x) - Number(y) : x < y ? -1 : x > y ? 1 : 0

    if (order !== 0) {
      return order
    }
  }

  return left.length - right.length
}

/** The questions in the order the panel numbers them: blocking ones first, each group by file name in natural order. */
export function orderQuestions(questions: readonly Question[]): Question[] {
  return [...questions].sort((a, b) => Number(b.isBlocking) - Number(a.isBlocking) || compareIds(a.id, b.id))
}

/** The questions the user still has to answer: those not yet sent with Send. */
export function unsentQuestions(questions: readonly Question[], sent: readonly string[]): Question[] {
  return questions.filter(question => !sent.includes(question.id))
}

/** The sent ids whose files are still in the folder: once the orchestrator moves a file to `answered/`, its id is forgotten. */
export function sentStill(sent: readonly string[], questions: readonly Pick<Question, 'id'>[]): string[] {
  return sent.filter(id => questions.some(question => question.id === id))
}

/** The id of the question after `currentId` in `questions`, the first one after the last; the first when `currentId` is not among them. */
export function nextQuestionId(questions: readonly Pick<Question, 'id'>[], currentId: string | null): string | null {
  const at = questions.findIndex(question => question.id === currentId)

  return questions[(at + 1) % questions.length]?.id ?? null
}

/** The id of the question before `currentId` in `questions`, the last one before the first; the last when `currentId` is not among them. */
export function previousQuestionId(questions: readonly Pick<Question, 'id'>[], currentId: string | null): string | null {
  const at = questions.findIndex(question => question.id === currentId)

  return questions[(at < 1 ? questions.length : at) - 1]?.id ?? null
}

/** What was answered to a question: the option picked (null: none) and the text typed. With neither there is no answer. */
export const isAnswered = (answer: QuestionAnswer): boolean => answer.option !== null || answer.text.trim() !== ''

/** `picks` (question id to option letter) with the option `letter` of a question picked; picking the picked one again takes the pick back, so nothing is ever forced. */
export function withPick(picks: Record<string, string>, id: string, letter: string): Record<string, string> {
  const { [id]: before, ...others } = picks

  return before === letter ? others : { ...others, [id]: letter }
}

/** `values`, a record by question id, without the questions `ids`. */
export function withoutIds<T>(values: Record<string, T>, ids: readonly string[]): Record<string, T> {
  return Object.fromEntries(Object.entries(values).filter(([id]) => !ids.includes(id)))
}

/** The questions that have an answer, in the order given, each with it: the pick (by `picks`) and the text (by `texts`). */
export function answeredQuestions(
  questions: readonly Question[],
  picks: Record<string, string>,
  texts: Record<string, string>,
): { question: Question; answer: QuestionAnswer }[] {
  return questions.flatMap(question => {
    const answer = { option: picks[question.id] ?? null, text: texts[question.id] ?? '' }

    return isAnswered(answer) ? [{ question, answer }] : []
  })
}

/** The question the Questions pane shows: the one with id `id`, else the first. */
export const shownQuestion = (questions: readonly Question[], id: string | null): Question | undefined => questions.find(question => question.id === id) ?? questions[0]

/**
 * The prompt Send sends, as the rules read it: it starts `Questions:` and gives each answered question as a block of
 * its file id and label, the picked option (letter and text) and the text typed. Null when nothing is answered.
 */
export function answersPrompt(answered: readonly { question: Question; answer: QuestionAnswer }[]): string | null {
  if (answered.length === 0) {
    return null
  }

  const blocks = answered.map(({ question, answer }) => {
    const picked = question.options.find(option => option.letter === answer.option)
    const lines = [`${question.id} (${question.label})`]

    if (answer.option !== null) {
      lines.push(`Picked: ${picked === undefined ? answer.option : `${answer.option}) ${picked.text}`}`)
    }

    if (answer.text.trim() !== '') {
      lines.push(`Text: ${answer.text.trim()}`)
    }

    return lines.join('\n')
  })

  return `Questions: my answers to ${answered.length} open ${answered.length === 1 ? 'question' : 'questions'}.\n\n${blocks.join('\n\n')}`
}
