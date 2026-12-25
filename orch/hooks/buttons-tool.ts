/**
 * The tool the opener hands the test buttons over with, as pure functions: its spec (`BUTTON_TOOL`), the button in a call
 * (`handedOver`), where its scripts go, what is in them and the command that tries one (`scriptPathOf`, `scriptFileOf`,
 * `tryCommandOf`), what a try and a refusal do to a button (`afterTry`, `isClosedBy`), and what orch-test-run noted in the
 * test folder (`notedRunOf`). What a script may call is in buttons.ts.
 */

import type { ButtonSet, ButtonState, ClosedButton, NotedRun, SavedButton, TestButton } from '../types'
import { isCaseNamed } from './buttons'

/** The tool the opener calls; the model sees it as `mcp__orch__test_button`. */
export const BUTTON_TOOL = {
  name: 'test_button',
  description:
    'Orchestrator mode, for orch:opener only: saves a script as a button in the Orchestrator panel, for a case where something has to happen during ' +
    "the user's manual test. The answer gives one exact command per script. Run it once with Bash, in the foreground; for a switch first the \"on\", then " +
    'the "off". Only a button whose scripts ran that way and succeeded appears in the panel. A press later runs the script as the user, and nothing checks ' +
    'it then. When Claude Code refuses this call or a try, the button and its case are closed: do not try it another way, report it.',
  inputSchema: {
    type: 'object',
    properties: {
      folder: { type: 'string', description: 'The test folder, as `orch-test-run new` printed it.' },
      id: { type: 'string', description: 'A short name, 1 to 40 of a-z, 0-9 and -. Saving the same id again replaces the button.' },
      label: { type: 'string', description: 'The text on the button, up to 24 characters.' },
      about: { type: 'string', description: 'One sentence on what a press does.' },
      case: { type: 'string', description: "The start of the case's text, such as `c2`; empty for a button that belongs to no case." },
      on: { type: 'string', description: 'The bash script a press runs, from the repo root with `bash -euo pipefail`. For a switch, the script that turns it on.' },
      off: { type: 'string', description: 'Only for a switch: the script that turns it off.' },
      effect: {
        type: 'string',
        enum: ['app', 'data', 'outside'],
        description: "Only for a switch, and needed there: where its effect lives. app: in the app's memory; data: in the test data; outside: in something else, such as a test service.",
      },
      does: {
        type: 'string',
        enum: ['restart', 'refill'],
        description: 'Only for a button that restarts the app (restart), or that replaces the test data: puts the clean set back or empties it (refill).',
      },
    },
    required: ['folder', 'id', 'label', 'about', 'case', 'on'],
  },
} as const

/** The most buttons one case may have. */
export const MAX_PER_CASE = 3

const FIELDS = ['folder', 'id', 'label', 'about', 'case', 'on', 'off', 'effect', 'does'] as const
const isOneLine = (text: string): boolean => text !== '' && !/\p{Cc}/u.test(text)

/** The test folder and the button in a call of the tool, and what is wrong with them. What is missing or no text reads as empty. */
export function handedOver(input: Readonly<Record<string, unknown>>): { folder: string; button: TestButton; problems: string[] } {
  const given = (field: (typeof FIELDS)[number]): string => (typeof input[field] === 'string' ? input[field] : '')
  const problems = FIELDS.filter(field => input[field] != null && typeof input[field] !== 'string').map(field => `${field}: a text`)
  const [id, label, about, caseName] = [given('id').trim(), given('label').trim(), given('about').trim(), given('case').trim()]
  const effect = (['app', 'data', 'outside'] as const).find(known => known === given('effect')) ?? null
  const does = (['restart', 'refill'] as const).find(known => known === given('does')) ?? null
  const off = given('off') === '' ? null : given('off')

  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) {
    problems.push('id: 1 to 40 of a-z, 0-9 and -, not starting with -')
  }

  if (!isOneLine(label) || [...label].length > 24) {
    problems.push('label: 1 to 24 characters on one line')
  }

  if (!isOneLine(about)) {
    problems.push('about: one sentence on what a press does, on one line')
  }

  if (caseName !== '' && !isOneLine(caseName)) {
    problems.push("case: the start of the case's text on one line, or empty")
  }

  if ((off === null) !== (effect === null) || (effect === null && given('effect') !== '')) {
    problems.push('effect: a switch has both an "off" script and an effect (app, data or outside), any other button has neither')
  }

  if (does === null && given('does') !== '') {
    problems.push('does: restart, refill or left out')
  }

  return { folder: given('folder'), button: { id, label, about, case: caseName, on: given('on'), off, effect, does }, problems }
}

/** Where the scripts of the buttons go; `.ai/orchestrator/` git-ignores itself. */
export const buttonsDirOf = (root: string): string => `${root}/.ai/orchestrator/buttons`

/** Every file a button with this id can have. */
export const scriptPathsOf = (root: string, id: string): string[] => ['sh', 'off.sh', 'cleanup.sh'].map(ending => `${buttonsDirOf(root)}/${id}.${ending}`)

/** The file of one script of a button. The "off" of a switch with an effect outside the app and its data is also what cleans up after the test. */
export function scriptPathOf(root: string, button: Pick<TestButton, 'id' | 'effect'>, which: 'on' | 'off'): string {
  return `${buttonsDirOf(root)}/${button.id}.${which === 'on' ? 'sh' : button.effect === 'outside' ? 'cleanup.sh' : 'off.sh'}`
}

const quoted = (path: string): string => (/^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`)

/** What `orch-test-run` sets for the how-to's commands. A button's script gets them too, in its try and in a press. */
export const testVariablesOf = (folder: string): Record<string, string> => ({
  ORCH_TEST_NAME: `orch_test_${folder.slice(folder.lastIndexOf('/') + 1)}`,
  ORCH_TEST_FOLDER: folder,
})

/** The file of a script: the test's variables on the first line, so that whoever runs the file has them, then its text. */
export function scriptFileOf(script: string, folder: string): string {
  const variables = Object.entries(testVariablesOf(folder)).map(([name, value]) => `${name}=${quoted(value)}`)

  return `export ${variables.join(' ')}\n${script}`
}

/** The one command that counts as the try of a script: it runs the file as a press runs its text, and fails where a press would not end. */
export const tryCommandOf = (testRun: string, path: string): string => `${quoted(testRun)} try ${quoted(path)}`

/** Whether `orch-test-run show` answered for this test folder, made for this repo: each repo has a list of its own. */
export const isFolderOf = (shown: string, folder: string, root: string): boolean => shown.startsWith(`folder: ${folder}\nrepo: ${root}\n`)

/** The how-to's list in what `orch-test-run show` prints, word for word: what stands behind the folder and the repo. */
export const listOf = (shown: string): string => shown.split('\n').slice(2).join('\n').trim()

/** The commands under `buttons may use` in what `orch-test-run show` prints; none when the list has no such line. */
export function usesOf(shown: string): string[] {
  const line = shown.split('\n').find(text => text.startsWith('buttons may use: ')) ?? ''

  return [...line.matchAll(/(`+)(?!`)(.+?)(?<!`)\1(?!`)/g)].map(match => (match[2] ?? '').trim())
}

/**
 * The button after a try of one of its scripts: `at` is when it ended, null when it does not count. The last run decides,
 * and the "off" counts only behind an "on", so a switch that is a button was left off.
 */
export function afterTry(button: SavedButton, which: 'on' | 'off', at: number | null): SavedButton {
  return which === 'on'
    ? { ...button, isOnTried: at !== null, triedAt: button.off === null ? at : null }
    : { ...button, triedAt: button.isOnTried ? at : null }
}

type InCase = Pick<TestButton, 'case' | 'does'>

const isSameCase = (one: InCase, other: InCase): boolean => isCaseNamed(one.case, other.case) || isCaseNamed(other.case, one.case)

/** "Restart app" and "Fill data again": they belong to the test, not to a case. */
const isOfWholeTest = (button: InCase): boolean => button.case === '' && button.does !== null

/** Whether two buttons count for the same `MAX_PER_CASE`. Those without a case count together, but for the ones of the whole test. */
export function countsWith(one: InCase, other: InCase): boolean {
  return isSameCase(one, other) || (one.case === '' && other.case === '' && !isOfWholeTest(one) && !isOfWholeTest(other))
}

/**
 * Whether the refusal of one button closes another: the same button (its id or its label), or one of the same case. The
 * buttons without a case are no case together, so there it is the one that does the same (`does`).
 */
export function isClosedBy(refused: ClosedButton, button: ClosedButton): boolean {
  const doesSame = refused.does !== null && refused.does === button.does && refused.case === '' && button.case === ''

  return refused.id === button.id || refused.label === button.label || isSameCase(refused, button) || doesSame
}

/** Where orch-test-run keeps its record of a test folder. */
export const recordPathOf = (folder: string): string => `${folder}/.orch-test-run.json`

/** What a record of orch-test-run says about the run of the app and the test data; null when it is no such record. */
export function notedRunOf(record: string): NotedRun | null {
  try {
    const { app, filled, hidden } = JSON.parse(record) as { app?: unknown; filled?: unknown; hidden?: unknown }

    return app === undefined ? null : { app: JSON.stringify(app), data: JSON.stringify(filled ?? null), ...(hidden == null ? {} : { isHidden: true }) }
  } catch {
    return null
  }
}

const isText = (value: unknown): boolean => typeof value === 'string'

function isSavedButton(item: Partial<Record<keyof SavedButton, unknown>> | null): boolean {
  return (
    typeof item === 'object' &&
    item !== null &&
    [item.id, item.label, item.about, item.case, item.on, item.folder, item.commit].every(isText) &&
    [item.off, item.effect, item.does].every(value => value === null || isText(value)) &&
    (item.triedAt === null || typeof item.triedAt === 'number')
  )
}

function isButtonState(value: unknown): value is ButtonState {
  const { isRunning, onSince, lastRun, okCount, during } = (value ?? {}) as Partial<ButtonState>
  const isRun = lastRun === null || (typeof lastRun?.at === 'number' && typeof lastRun.isOk === 'boolean' && isText(lastRun.output))

  return typeof isRunning === 'boolean' && (onSince === null || typeof onSince === 'number') && isRun && typeof okCount === 'number' && (during === undefined || isText(during))
}

/** The buttons in what the store held, without what is no button or no state; null when it is no set of buttons. */
export function buttonSetOf(value: unknown): ButtonSet | null {
  const set = value as ButtonSet | null | undefined

  return typeof set?.opener === 'string' && Array.isArray(set.buttons) && Array.isArray(set.closed)
    ? { ...set, buttons: set.buttons.filter(isSavedButton), states: Object.fromEntries(Object.entries(set.states ?? {}).filter(([, state]) => isButtonState(state))) }
    : null
}
