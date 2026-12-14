/** One answer the person gave and what the grader said of it. */
export type Attempt = { answer: string; isCorrect: boolean; feedback: string }

/** A question as the generator wrote it, about one file of the repository. */
export type Question = {
  topic: string
  question: string
  answer: string
  explanation: string
  file: string
  /** The file's text (clipped) and its folder's listing, for the grader. */
  context: string
}

export type QuizStatus = 'generating' | 'asking' | 'grading' | 'correct' | 'revealed' | 'failed'

export type Quiz = {
  status: QuizStatus
  question?: Question
  attempts: Attempt[]
  /** Set when the question is a missed one coming back. */
  isReview: boolean
  /** Ready while Claude was working: it opens once Claude is done, never during the work. */
  isWaitingToOpen?: boolean
  error?: string
}

/** A question marked "Not important": it is never asked again. `key` is the question's words, normalised; `question` is kept as written. */
export type Ignored = { key: string; file: string; question: string }

/** Per repository, across sessions, in the store. */
export type Ledger = {
  lastAt: number
  asked: number
  firstTry: number
  streak: number
  missed: Omit<Question, 'context'>[]
  /** Every question marked "Not important" in this repository. Not cut off: it is for good. */
  ignored: Ignored[]
}

declare module 'claude-code' {
  interface PluginState {
    'pop-quiz': { quiz: Quiz | null; isWorking: boolean }
  }
}
