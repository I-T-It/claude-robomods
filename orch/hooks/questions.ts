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
export function splitFrontmatter(text: string): { fields: Map<string, string>; body: string } {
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
export function numberOf(value: string | undefined): number | null {
  const found = /^#?(\d+)$/.exec(value?.trim() ?? '')

  return found?.[1] === undefined ? null : Number(found[1])
}

const OPTION_LINE = /^\s{0,3}[-*+]\s+([a-z])\)\s+(\S.*)$/i
const RECOMMENDED = /[ \t]*\(recommended\)/gi

/** An option line's text with its `(recommended)` marks and bold marks taken out. */
function optionOf(letter: string, line: string): QuestionOption {
  return {
    letter: letter.toLowerCase(),
    text: line.replace(RECOMMENDED, '').replace(/\*\*/g, '').trim(),
    isRecommended: /\(recommended\)/i.test(line),
  }
}

/** The approval a file asks for (`approve`, `typed`): none without an action. A `typed` that says anything but no asks to type the yes. */
function approvalOf(fields: ReadonlyMap<string, string>): Pick<Question, 'approval'> {
  const action = fields.get('approve')?.trim() ?? ''

  return action === '' ? {} : { approval: { action, isTyped: !/^(?:|false|no)$/i.test(fields.get('typed')?.trim() ?? '') } }
}

/**
 * One question file: `text` is the file, `id` its name without `.md`. The frontmatter has `label` (the id when missing),
 * `pr`, `issue`, `hint`, `blocking: true`, and for an approval `approve` and `typed: true`. The body is the explanation, then
 * the options, one per line as `- a) text`; an option may say `(recommended)`, and so may several. A line after an option that
 * is no option goes on that option's text. Both texts keep their line breaks and indentation, for `blocksOf`. A file with
 * nothing in it is no question (null); one with no options is a question for free text only.
 */
export function parseQuestion(id: string, text: string): Question | null {
  if (text.trim() === '') {
    return null
  }

  const { fields, body } = splitFrontmatter(text)
  const explanation: string[] = []
  const rawOptions: { letter: string; text: string }[] = []

  for (const line of body.split('\n').map(each => each.trimEnd())) {
    const option = OPTION_LINE.exec(line)
    const last = rawOptions.at(-1)

    if (option?.[1] !== undefined && option[2] !== undefined) {
      rawOptions.push({ letter: option[1], text: option[2] })
    } else if (last === undefined) {
      explanation.push(line)
    } else {
      last.text += `\n${line}`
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
    // Not `trim`: the first line may be a sketch's, and keeps its indent.
    explanation: explanation.join('\n').replace(/^\n+|\n+$/g, ''),
    options: rawOptions.map(option => optionOf(option.letter, option.text)),
    ...approvalOf(fields),
  }
}

/**
 * A piece of a question's text as the pane draws it: a paragraph, or a block drawn as written. `isApart`: a blank line comes
 * before it. `italicIndent`: a line shown in italics, this many spaces in (`stepBlocksOf`).
 */
export type TextBlock = { text: string; isPreformatted: boolean; isApart: boolean; italicIndent?: number }

// A backtick fence has no backtick later on its line: that is inline code.
const FENCE = /^[ \t]*(`{3,}(?=[^`]*$)|~{3,})/
const INDENTED = /^(?: {4}|\t)/
// The whole line between single asterisks: `**bold**` and a `* ` bullet are none.
const ITALIC_LINE = /^( *)\*(?![*\s])(.*\S)\*$/

/**
 * A question's text in the pieces the pane draws. A paragraph keeps its lines and their spaces, without bold marks. A
 * fenced block (without its fences), and lines indented by four spaces or a tab after a blank line or at the start, are
 * drawn as written. Blank lines outside those blocks only set the pieces apart, however many there are.
 */
export const blocksOf = (text: string): TextBlock[] => scanText(text).blocks

/** `blocksOf` for the steps of a test case, where a line wholly between single asterisks is what to see, a piece of its own. */
export const stepBlocksOf = (text: string): TextBlock[] => scanText(text, true).blocks

/** `blocksOf`, and the mark of a fence that `text` leaves open (null: none). */
function scanText(text: string, hasItalicLines = false): { blocks: TextBlock[]; openFence: string | null } {
  const lines = text.split('\n')
  const blocks: TextBlock[] = []
  let isApart = false
  let openFence: string | null = null

  const push = (part: string, isPreformatted: boolean, italicIndent?: number): void => {
    const last = blocks.at(-1)

    // An empty fenced block is nothing, and the blank line before it still counts.
    if (part === '') {
      return
    }

    if (italicIndent !== undefined) {
      blocks.push({ text: part, isPreformatted, isApart, italicIndent })
    } else if (!isPreformatted && !isApart && last?.isPreformatted === false && last.italicIndent === undefined) {
      last.text += `\n${part}`
    } else {
      blocks.push({ text: part, isPreformatted, isApart })
    }

    isApart = false
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? ''
    const fence = FENCE.exec(line)?.[1]

    if (fence !== undefined) {
      const closing = new RegExp(`^[ \\t]*${fence[0]}{${fence.length},}[ \\t]*$`)
      const end = lines.findIndex((each, at) => at > index && closing.test(each))
      const inside = lines.slice(index + 1, end === -1 ? lines.length : end)

      push(inside.join('\n'), true)
      openFence = end === -1 ? fence : null
      index = end === -1 ? lines.length : end
    } else if (line.trim() === '') {
      isApart = true
    } else if (INDENTED.test(line) && (isApart || index === 0)) {
      let end = index

      for (let at = index + 1; at < lines.length && (lines[at]?.trim() === '' || INDENTED.test(lines[at] ?? '')); at++) {
        end = lines[at]?.trim() === '' ? end : at
      }

      push(lines.slice(index, end + 1).join('\n'), true)
      index = end
    } else {
      const italic = hasItalicLines ? ITALIC_LINE.exec(line) : null

      push((italic?.[2] ?? line).replace(/\*\*/g, ''), false, italic?.[1]?.length)
    }
  }

  return { blocks, openFence }
}

/** An option's text for the pane: `head` goes on its button; from the first block drawn as written, which a button cannot hold, `rest` goes below it. */
export function optionParts(text: string): { head: string; rest: TextBlock[] } {
  const blocks = blocksOf(text)
  const first = blocks.findIndex(block => block.isPreformatted)
  const cut = first === -1 ? blocks.length : first

  return { head: blocks.slice(0, cut).map(block => block.text).join('\n\n'), rest: blocks.slice(cut) }
}

/** A sub-question's heading in a question file: `## 1. <label>` (any level, `1.` or `1)`). */
const SECTION = /^#{1,6}\s+(\d+)[.)]\s+(.*\S)\s*$/

/** `text` with a fence it leaves open closed, so that it does not run into what follows. */
function closed(text: string): string {
  const { openFence } = scanText(text)

  return openFence === null ? text : `${text}\n${openFence}`
}

/**
 * The questions of one file. A file whose body has numbered sections (`## 1. <question>`, see `SECTION`) holds one question
 * per section: id `<file id>#<n>`, the heading as its label, the file's label as its topic, the file's frontmatter fields,
 * the section's own text ahead of the text before the first section, and the section's own options, but no approval: one
 * yes would not say which part it is for. Any other file is the one question `parseQuestion` reads; a blank file is none.
 */
export function parseQuestionFile(id: string, text: string): Question[] {
  const question = parseQuestion(id, text)
  const lines = splitFrontmatter(text).body.split('\n')
  const starts = lines.flatMap((line, index) => (SECTION.test(line) ? [index] : []))

  if (question === null || starts.length === 0) {
    return question === null ? [] : [question]
  }

  const shared = parseQuestion(id, lines.slice(0, starts[0]).join('\n'))?.explanation ?? ''
  const { approval: _approval, ...fileFields } = question

  return starts.map((start, index) => {
    const [, number, label] = SECTION.exec(lines[start] ?? '') ?? []
    const part = parseQuestion(id, lines.slice(start + 1, starts[index + 1]).join('\n'))

    return {
      ...fileFields,
      id: `${id}#${number}`,
      label: (label ?? '').replace(/\*\*/g, ''),
      // A file without a label of its own has its id there, which names no topic.
      ...(question.label === id ? {} : { topic: question.label }),
      explanation: [closed(part?.explanation ?? ''), shared].filter(paragraph => paragraph !== '').join('\n\n'),
      options: part?.options ?? [],
    }
  })
}

/** A question's short, fixed name, in the panel and in chat: `q204` for `q204-stop-commands`, with its part `q204#2`; an id without a number is its own. */
export const nameOf = (id: string): string => id.replace(/^(q\d+)-[^#]*/i, '$1')

/** Two ids in natural order: `q9` before `q10`. */
export function compareIds(a: string, b: string): number {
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

/** The answers that went out, by question id: `sending` until the prompt went in, then when that was (0: a session from before this was kept has only the ids). */
export type SentAnswers = Record<string, number | 'sending'>

export const sentAnswersOf = (kept: SentAnswers | readonly string[] | undefined): SentAnswers =>
  kept === undefined ? {} : Array.isArray(kept) ? Object.fromEntries(kept.map(id => [id, 0])) : (kept as SentAnswers)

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
): Answered[] {
  return questions.flatMap(question => {
    const answer = { option: picks[question.id] ?? null, text: texts[question.id] ?? '' }

    return isAnswered(answer) ? [{ question, answer }] : []
  })
}

/** The question the Questions pane shows: the one with id `id`, else the first. */
export const shownQuestion = (questions: readonly Question[], id: string | null): Question | undefined => questions.find(question => question.id === id) ?? questions[0]

/** A question with the user's answer to it. */
export type Answered = { question: Question; answer: QuestionAnswer }

/** An answered question as a block of a prompt: its file id and label, the picked option (letter and text) and the text typed. */
export function answerBlock({ question, answer }: Answered): string {
  const picked = question.options.find(option => option.letter === answer.option)
  const lines = [`${question.id} (${question.label})`]

  if (answer.option !== null) {
    // An option's lines are one line in the prompt.
    lines.push(`Picked: ${picked === undefined ? answer.option : `${answer.option}) ${picked.text.replace(/\s*\n\s*/g, ' ')}`}`)
  }

  if (answer.text.trim() !== '') {
    lines.push(`Text: ${answer.text.trim()}`)
  }

  return lines.join('\n')
}

/** The prompt Send sends, as the rules read it: it starts `Questions:` and has a block for each answered question. Null when nothing is answered. */
export function answersPrompt(answered: readonly Answered[]): string | null {
  return answered.length === 0
    ? null
    : `Questions: my answers to ${answered.length} open ${answered.length === 1 ? 'question' : 'questions'}.\n\n${answered.map(answerBlock).join('\n\n')}`
}
