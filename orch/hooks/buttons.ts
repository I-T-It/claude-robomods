/**
 * The buttons the opener makes for a manual test, as pure functions: what a button's script may call
 * (`scriptRefusalsOf`), which case a button sits under (`placeButtons`), what a press changes (`switchesToTurnOff`,
 * `statesAfterRun`), which switches a restart by anyone ended (`statesStillOn`), and the text on and beside a button
 * (`buttonLabel`, `statusText`).
 *
 * The script check catches mistakes and is no sandbox: it reads the script, not what a command it calls does, so a script
 * written to get around it still can. It knows a small part of the shell and refuses everything else.
 */

import type { ButtonEffect, ButtonRun, ButtonState, NotedRun, TestButton } from '../types'
import { checkoutActionsOf, segmentsOf } from './guards'

const SHELLS = ['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash']
const HIDES = 'hide what it runs'

/**
 * What a script may never call, also when the how-to lists it: the kind, then its commands. A word behind a command may
 * stand anywhere after it, and an option also counts with its value attached. Git commands that change the checkout come
 * from `checkoutActionsOf`. A listed command is searched for these too, as it may run its arguments, except for the kind
 * `HIDES`: `exec` and `env` are ordinary words to many tools.
 */
const NEVER: Record<string, string[]> = {
  'act as administrator': ['sudo', 'su', 'doas', 'pkexec'],
  'change or publish the repo': ['git push', 'gh', 'glab'],
  'reach another machine': ['ssh', 'scp', 'sftp', 'rsync'],
  'delete or overwrite': ['rm', 'find -delete', 'dd', 'mkfs', 'shred'],
  'stop a process': ['kill', 'pkill', 'killall'],
  'start a shell': SHELLS,
  [HIDES]: [
    'eval', 'source', '.', 'exec', 'command', 'builtin', 'alias', 'trap', 'export', 'cd', 'env', 'xargs', 'nohup', 'nice', 'time', 'timeout', 'setsid',
    'find -exec', 'find -ok', 'git -c', 'git --config-env', 'git --exec-path', 'printf -v', 'test -v',
  ],
}

const BASICS = new Set(['echo', 'printf', 'test', 'true', 'sleep', 'cat', 'grep'])

/** The commands that work only inside the test folder, with the words that are not paths; every other word is taken as one. */
const FOLDER_COMMANDS: Record<string, RegExp> = {
  cp: /^-[rRapfnv]+$/,
  mkdir: /^-[pv]+$/,
  touch: /^-[acm]+$/,
  chmod: /^(-R|0?[0-7]{3}|[ugoa]*[-+=][rwxX]*(,[ugoa]*[-+=][rwxX]*)*)$/,
}

/** What a button may ask of `orch-test-run`: not `new`, `remove` and `approve`, which are not part of a test under way, and not `hide`, as a press opens the app for the user. */
const TEST_RUN_COMMANDS = ['start', 'stop', 'restart', 'refill', 'empty', 'save', 'show', 'service up', 'service down']

const SHELL_GRAMMAR = new Set(['if', 'then', 'elif', 'else', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'select', 'function', 'coproc', '{', '}', '!', '[', '[['])
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/
const MAX_SHOWN = 80

/** A word as written (`source`) and without its quotes (`text`). `isPlain`: the shell reads it as `text`, with nothing to fill in. */
type Word = { text: string; source: string; isPlain: boolean }
/** A simple command: its words, and the files it writes with `>`. */
type Command = { words: Word[]; writes: Word[] }

class Unreadable extends Error {}

/** Every simple command of a script, those inside `$(...)` included. Throws `Unreadable` at what it does not know. */
function commandsOf(script: string): Command[] {
  const commands: Command[] = []
  let at = 0

  if (/[^\P{Cc}\n\t]/u.test(script)) {
    throw new Unreadable('a control character')
  }

  /** Reads `$name`, `${name}` or `$(...)`; null when the `$` is only a character. */
  const readExpansion = (isQuoted: boolean): string | null => {
    const start = at
    const name = /^\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\})/.exec(script.slice(at))?.[0]
    const next = script[at + 1]

    if (name !== undefined) {
      at += name.length
    } else if (next === '(' && script[at + 2] !== '(') {
      at += 2
      readCommands(true)
    } else if (next === undefined || ' \t\n'.includes(next) || (isQuoted && next === '"')) {
      return null
    } else {
      throw new Unreadable(`${script.slice(at, at + 3)} (only $name, \${name} and $(...) are read; put other text in single quotes)`)
    }

    return script.slice(start, at)
  }

  const readWord = (): Word => {
    const start = at
    let text = ''
    let isPlain = true

    /** Reads one character that is no quote: an expansion, a backslash with what follows, or the character itself. */
    const readCharacter = (isQuoted: boolean): void => {
      const char = script[at] ?? ''

      if (char === '`') {
        throw new Unreadable('` (write $(...) instead)')
      }

      if (char === '$') {
        const expansion = readExpansion(isQuoted)

        if (expansion !== null) {
          text += expansion
          isPlain = false

          return
        }
      } else if (char === '\\') {
        const next = script[at + 1]

        if (next === undefined) {
          throw new Unreadable('a \\ at the end')
        }

        if (next !== '\n') {
          text += isQuoted && !'$`"\\'.includes(next) ? `\\${next}` : next
        }

        at += 2

        return
      } else if (!isQuoted && '*?[{~'.includes(char)) {
        isPlain = false
      }

      text += char
      at++
    }

    while (at < script.length && !' \t\n;|&<>()'.includes(script[at] ?? '')) {
      if (script[at] === "'") {
        const close = script.indexOf("'", at + 1)

        if (close === -1) {
          throw new Unreadable("a ' that is never closed")
        }

        text += script.slice(at + 1, close)
        at = close + 1
      } else if (script[at] === '"') {
        for (at++; script[at] !== '"'; ) {
          if (at >= script.length) {
            throw new Unreadable('a " that is never closed')
          }

          readCharacter(true)
        }

        at++
      } else {
        readCharacter(false)
      }
    }

    return { text, source: script.slice(start, at), isPlain }
  }

  /** Reads what follows a `>`: the file it writes, or null for another output (`>&2`). */
  const readWrite = (): Word | null => {
    const output = /^>&(?:\d|-)(?=[\s;|&)]|$)/.exec(script.slice(at))?.[0]

    if (output !== undefined) {
      at += output.length

      return null
    }

    at += script[at + 1] === '>' ? 2 : 1

    while (script[at] === ' ' || script[at] === '\t') {
      at++
    }

    const word = readWord()

    if (word.source === '') {
      throw new Unreadable('a > without a file right behind it (write > file 2>&1)')
    }

    return word
  }

  /** Reads commands up to the end of the script, or up to the `)` of the `$(` they are in. */
  const readCommands = (isNested: boolean): void => {
    let command: Command = { words: [], writes: [] }
    const endCommand = (): void => {
      if (command.words.length + command.writes.length > 0) {
        commands.push(command)
      }

      command = { words: [], writes: [] }
    }

    while (at < script.length) {
      const char = script[at] ?? ''
      const next = script[at + 1]

      if (char === ' ' || char === '\t') {
        at++
      } else if (char === '\\' && next === '\n') {
        at += 2
      } else if (char === '#') {
        const newline = script.indexOf('\n', at)

        at = newline === -1 ? script.length : newline
      } else if (char === ')' && isNested) {
        endCommand()
        at++

        return
      } else if (char === '&' && next !== '&') {
        throw new Unreadable('& (nothing runs in the background; write > file 2>&1 for both outputs)')
      } else if (char === '<') {
        throw new Unreadable('< (no heredoc and no input file: write cat file | ...)')
      } else if (char === '(' || char === ')') {
        throw new Unreadable(`${char} (no functions and no subshells)`)
      } else if ('\n;|&'.includes(char)) {
        endCommand()
        at += char !== '\n' && char !== ';' && next === char ? 2 : 1
      } else if (char === '>') {
        const file = readWrite()

        if (file !== null) {
          command.writes.push(file)
        }
      } else {
        const word = readWord()
        const isOutputNumber = script[at] === '>' && /^\d+$/.test(word.source)

        if (!isOutputNumber) {
          command.words.push(word)
        }
      }
    }

    if (isNested) {
      throw new Unreadable('a $( that is never closed')
    }

    endCommand()
  }

  readCommands(false)

  return commands
}

/** Where a command's own name stands, behind the assignments in front; -1 when it has only those. */
const nameIndexOf = (words: readonly Word[]): number => words.findIndex(word => !ASSIGNMENT.test(word.source))

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** The kind of `NEVER` a command is, from its name without a path and the words behind it; null when it is none. */
function neverKindOf(name: string, args: readonly string[], kinds: readonly string[]): string | null {
  for (const kind of kinds) {
    for (const entry of NEVER[kind] ?? []) {
      const [program, ...rest] = entry.split(' ')

      if (name === program && rest.every(word => args.some(arg => (word.startsWith('-') ? arg.startsWith(word) : arg === word)))) {
        return kind
      }
    }
  }

  // Every later word is tried as the subcommand: git has options in front of it that `checkoutActionsOf` does not know.
  const gitWords = args.map(arg => (/^[\w=./-]+$/.test(arg) ? arg : 'x'))
  const isCheckoutAction = name === 'git' && gitWords.some((_, index) => checkoutActionsOf(`git ${gitWords.slice(index).join(' ')}`, null, undefined).length > 0)

  return isCheckoutAction ? 'change or publish the repo' : null
}

/** The kind of `NEVER` a listed command would run with its arguments: as words of their own, or as one text holding commands. */
function neverKindInArguments(args: readonly string[]): string | null {
  const kinds = Object.keys(NEVER).filter(kind => kind !== HIDES)

  for (const words of [...args.map((_, index) => args.slice(index)), ...args.flatMap(segmentsOf)]) {
    const name = /^(?:\S*\/s?bin\/)?([^\s/]+)$/.exec(words[0] ?? '')?.[1]
    const kind = name === undefined ? null : neverKindOf(name, words.slice(1), kinds)

    if (kind !== null) {
      return kind
    }
  }

  return null
}

/** Whether a word is the full path of something in the test folder. A `..` is refused wherever it leads, as a link can be on the way. */
function isInFolder(word: Word, folder: string): boolean {
  const base = folder.replace(/\/+$/, '')

  return word.isPlain && /^\/[^/]/.test(base) && !word.text.split('/').includes('..') && word.text.startsWith(`${base}/`) && /[^/.]/.test(word.text.slice(base.length))
}

/** What a script is checked against: the test folder, the full path of `orch-test-run`, and the how-to's `buttons may use` commands as written. */
export type ScriptLimits = { folder: string; testRun: string; uses: readonly string[] }

/** The first words of a how-to command; none when it is no single command that can be read. */
function listedWordsOf(use: string): Word[] {
  try {
    const [command, ...more] = commandsOf(use)

    return command === undefined || more.length > 0 || command.writes.length > 0 || nameIndexOf(command.words) === -1 ? [] : command.words
  } catch (error) {
    if (error instanceof Unreadable) {
      return []
    }

    throw error
  }
}

const isSameWord = (one: Word, other: Word | undefined): boolean =>
  other !== undefined && (one.source === other.source || (one.isPlain && other.isPlain && one.text === other.text))

function commandRefusalsOf(command: Command, limits: ScriptLimits, listed: readonly Word[][]): string[] {
  const refusals = command.writes
    .filter(file => file.text !== '/dev/null' && !isInFolder(file, limits.folder))
    .map(file => `not a full path inside the test folder: ${file.source}`)
  const { words } = command

  if (words.length === 0) {
    return refusals
  }

  const shown = words.map(word => word.source).join(' ').replace(/\s+/g, ' ')
  const line = shown.length > MAX_SHOWN ? `${shown.slice(0, MAX_SHOWN)}...` : shown
  const nameIndex = nameIndexOf(words)
  const name = words[nameIndex]

  if (name === undefined) {
    return [...refusals, `not in the how-to: ${line}`]
  }

  if (SHELL_GRAMMAR.has(name.source)) {
    return [...refusals, 'only plain commands, no if, for, { or [: join them with && or ||, and write a condition with test']
  }

  const args = words.slice(nameIndex + 1)
  const program = baseName(name.text)
  const listedLength = Math.max(0, ...listed.filter(entry => entry.every((word, index) => isSameWord(word, words[index]))).map(entry => entry.length))
  // A shell may run one file when the how-to names both: `sh ./tools/x.sh`.
  const runsListedFile = SHELLS.includes(program) && nameIndex + 1 < listedLength && !(args[0]?.text.startsWith('-') ?? true)
  const argTexts = args.map(arg => arg.text)
  const ownKind = !name.isPlain ? HIDES : runsListedFile ? null : neverKindOf(program, argTexts, Object.keys(NEVER))
  const kind = ownKind ?? (listedLength > 0 ? neverKindInArguments(argTexts) : null)

  if (kind !== null) {
    return [...refusals, `never in a button (${kind}): ${line}`]
  }

  if (program === 'orch-test-run' && words[0]?.text !== limits.testRun) {
    return [...refusals, `call orch-test-run by its full path: ${limits.testRun}`]
  }

  if (name.text === limits.testRun) {
    const at = args.findIndex(arg => arg.isPlain && arg.text === limits.folder)
    const asked = args.slice(0, Math.max(at, 0))

    if (!asked.every(arg => arg.isPlain) || !TEST_RUN_COMMANDS.includes(asked.map(arg => arg.text).join(' '))) {
      return [...refusals, `a button calls orch-test-run only for ${TEST_RUN_COMMANDS.join(', ')}, with this test's folder right behind it (${limits.folder}): ${line}`]
    }
  }

  const isBasic = nameIndex === 0 && (BASICS.has(name.text) || Object.hasOwn(FOLDER_COMMANDS, name.text) || name.text === limits.testRun)

  if (!isBasic && listedLength === 0) {
    return [...refusals, `not in the how-to: ${line}`]
  }

  const notPath = Object.hasOwn(FOLDER_COMMANDS, program) ? FOLDER_COMMANDS[program] : undefined
  const outside = notPath === undefined ? [] : args.filter(arg => !(arg.isPlain && notPath.test(arg.text)) && !isInFolder(arg, limits.folder))

  return [...refusals, ...outside.map(arg => `not a full path inside the test folder: ${arg.source}`)]
}

/**
 * Why a script may not become a button, one reason per thing to change; empty when it may. Allowed are `orch-test-run`, a
 * few basics, `cp`, `mkdir`, `touch`, `chmod` and `>` inside the test folder, and the commands the how-to lists, each by
 * its first words.
 */
export function scriptRefusalsOf(script: string, limits: ScriptLimits): string[] {
  let commands: Command[]

  try {
    commands = commandsOf(script)
  } catch (error) {
    if (error instanceof Unreadable) {
      return [`cannot check this: ${error.message}`]
    }

    throw error
  }

  if (commands.length === 0) {
    return ['the script runs nothing']
  }

  const listed = limits.uses.map(listedWordsOf).filter(words => words.length > 0)

  return [...new Set(commands.flatMap(command => commandRefusalsOf(command, limits, listed)))]
}

/**
 * Whether a case's text starts with `name`, up to the end of a word or number: "Case 2" is not the start of "Case 23" or "Case 2.1".
 * The `c2` of a test file and the `Case 2` of a line in `state.md` count as the same name.
 */
export function isCaseNamed(text: string, name: string): boolean {
  const flat = (value: string): string => value.trim().replace(/\s+/g, ' ').toLowerCase().replace(/^case (?=\d)/, 'c')
  const start = flat(name).replace(/[^\p{L}\p{N}]+$/u, '')

  return start !== '' && flat(text).startsWith(start) && !/^[.-]?[\p{L}\p{N}]/u.test(flat(text).slice(start.length))
}

/**
 * Where each button goes, given the texts of the cases (`c2 Closing a message`): `cases[i]` are the buttons under case `i`, and `top`
 * those without a case, with a name no case has, or with one that more than one case has. Both are in the order saved.
 */
export function placeButtons<B extends TestButton>(buttons: readonly B[], texts: readonly string[]): { top: B[]; cases: B[][] } {
  const top: B[] = []
  const cases = texts.map((): B[] => [])

  for (const button of buttons) {
    const fitting = cases.filter((_, i) => isCaseNamed(texts[i] ?? '', button.case))
    const place = (fitting.length === 1 ? fitting[0] : undefined) ?? top

    place.push(button)
  }

  return { top, cases }
}

/** What each kind of press does to a switch that is on, by where its effect lives; `first`: its own "off" script has to run before. */
const SWITCH_AFTER: Record<NonNullable<TestButton['does']>, Record<ButtonEffect, 'stays' | 'off' | 'first'>> = {
  restart: { app: 'off', data: 'stays', outside: 'stays' },
  refill: { app: 'off', data: 'off', outside: 'first' },
}

export const NEW_BUTTON_STATE: ButtonState = { isRunning: false, onSince: null, lastRun: null, okCount: 0 }

/** The other switches that are on and that a press of `pressed` changes in that way. */
function switchesThat<B extends TestButton>(change: 'off' | 'first', pressed: TestButton, buttons: readonly B[], states: Readonly<Record<string, ButtonState>>): B[] {
  const { does } = pressed

  return does === null ? [] : buttons.filter(({ id, effect }) => id !== pressed.id && effect !== null && states[id]?.onSince != null && SWITCH_AFTER[does][effect] === change)
}

/** The switches whose "off" script has to succeed before `pressed` runs. `states` is by button id, as below. */
export function switchesToTurnOff<B extends TestButton>(pressed: TestButton, buttons: readonly B[], states: Readonly<Record<string, ButtonState>>): B[] {
  return switchesThat('first', pressed, buttons, states)
}

/** The part of what orch-test-run noted that the effect of a button lives in. */
const livesIn = ({ effect }: TestButton, noted: NotedRun | null): string | undefined => (effect === 'app' || effect === 'data' ? noted?.[effect] : undefined)

/**
 * The states without the switches whose app or data is gone: orch-test-run noted another run or other data since they went
 * on, whoever asked for that. One whose last run failed still says so. The same object when nothing changes.
 */
export function statesStillOn(buttons: readonly TestButton[], states: Record<string, ButtonState>, noted: NotedRun | null): Record<string, ButtonState> {
  const ended = buttons.flatMap(button => {
    const state = states[button.id]
    const isOver = noted !== null && state?.during !== undefined && !state.isRunning && livesIn(button, noted) !== state.during

    return isOver ? [[button.id, state.lastRun?.isOk === false ? { ...NEW_BUTTON_STATE, lastRun: state.lastRun, okCount: state.okCount } : NEW_BUTTON_STATE] as const] : []
  })

  return ended.length === 0 ? states : { ...states, ...Object.fromEntries(ended) }
}

/**
 * The states after a run of `pressed` ended; `noted` is what orch-test-run noted by then. A switch changes only when its
 * script succeeded, and so do the switches a restart or a refill ends: those are as if never pressed.
 */
export function statesAfterRun(
  pressed: TestButton,
  buttons: readonly TestButton[],
  states: Readonly<Record<string, ButtonState>>,
  run: ButtonRun,
  noted: NotedRun | null,
): Record<string, ButtonState> {
  const before = states[pressed.id] ?? NEW_BUTTON_STATE
  const ended = run.isOk ? switchesThat('off', pressed, buttons, states) : []
  const onSince = pressed.off !== null && run.isOk ? (before.onSince === null ? run.at : null) : before.onSince
  const during = onSince === null ? undefined : onSince === before.onSince ? before.during : livesIn(pressed, noted)

  return {
    ...states,
    ...Object.fromEntries(ended.map(({ id }) => [id, NEW_BUTTON_STATE])),
    [pressed.id]: {
      isRunning: false,
      onSince,
      lastRun: run,
      okCount: before.okCount + (run.isOk ? 1 : 0),
      ...(during === undefined ? {} : { during }),
    },
  }
}

/** The text on the button: a switch says which way it is. */
export function buttonLabel(button: TestButton, state: ButtonState): string {
  return button.off === null ? button.label : `${button.label}: ${state.onSince === null ? 'off' : 'ON'}`
}

export const timeOf = (at: number): string => {
  const date = new Date(at)

  return [date.getHours(), date.getMinutes()].map(part => String(part).padStart(2, '0')).join(':')
}

/** The lines of an output with text in them, without colors and other control characters. */
export const linesOf = (output: string): string[] =>
  output
    .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
    .split(/[\r\n]+/)
    .map(line => line.replace(/\p{Cc}+/gu, ' ').trimEnd())
    .filter(line => line !== '')

export const lastLineOf = (output: string): string => linesOf(output).at(-1)?.trim() ?? 'no output'

/** The text beside the button; a failure counts first, so a switch that did not go off says so instead of "on since". */
export function statusText(button: TestButton, { isRunning, onSince, lastRun, okCount }: ButtonState): string {
  if (isRunning) {
    return 'running...'
  }

  if (lastRun === null) {
    return 'not run yet'
  }

  if (!lastRun.isOk) {
    return `failed: ${lastLineOf(lastRun.output)}`
  }

  if (onSince !== null) {
    return `on since ${timeOf(onSince)}`
  }

  return `ok ${timeOf(lastRun.at)}${button.off === null && okCount > 1 ? `, ${okCount} times` : ''}`
}
