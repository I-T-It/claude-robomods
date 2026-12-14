import { atom, read, update } from 'claude-code'
import type { ClassicResult, EngineInterface, Register, SessionUsage } from 'claude-code'

import type { Snapshot, Windows } from '../types'
import { barWidthFor, buildGroups, hasGradient } from './format'
import {
  hasCrossed,
  MAIN,
  remember,
  STATE_FILE,
  stateBody,
  stateKey,
  stepsOf,
  usageLine,
  windowsOf,
} from './usage-context'

const snapshot = atom({ plugin: 'usage-line', key: 'snapshot' } as const, null)
const tokens = atom({ plugin: 'usage-line', key: 'tokens' } as const, 0)
const eurRate = atom({ plugin: 'usage-line', key: 'eurRate' } as const, null)
const now = atom({ plugin: 'usage-line', key: 'now' } as const, 0)
const told = atom({ plugin: 'usage-line', key: 'told' } as const, {})

const RATE_TTL_MS = 24 * 60 * 60 * 1000
const RATE_RETRY_MS = 15 * 60 * 1000
const FALLBACK_EUR_RATE = 0.92
const TICK_MS = 30 * 1000
const KEPT_SESSIONS = 50

type RateCache = { rate?: number; fetchedAt?: number; lastAttempt?: number }
type TokenLedger = Record<string, { tokens: number; at: number }>

function toSnapshot(usage: Pick<SessionUsage, 'context' | 'rateLimits' | 'cost'>): Snapshot {
  return {
    contextPercent: usage.context.percent,
    contextTokens: usage.context.tokens,
    contextWindow: usage.context.window,
    limits: usage.rateLimits.map(({ kind, percentUsed, resetsAt }) => ({ kind, percentUsed, resetsAt })),
    costUsd: usage.cost?.usd,
  }
}

/** USD to EUR, cached a day in the store; while the API is down it is asked at most every 15 minutes. */
async function loadEurRate($: EngineInterface): Promise<number> {
  const cache = ((await $.store.get('eurRate')) ?? {}) as RateCache
  const time = await $.clock.now()

  if (cache.rate && cache.fetchedAt && time - cache.fetchedAt < RATE_TTL_MS) {
    return cache.rate
  }

  if (cache.lastAttempt && time - cache.lastAttempt < RATE_RETRY_MS) {
    return cache.rate ?? FALLBACK_EUR_RATE
  }

  try {
    const response = await $.http.fetch('https://open.er-api.com/v6/latest/USD')
    const rate = (JSON.parse(response.text) as { rates?: { EUR?: unknown } }).rates?.EUR

    if (typeof rate === 'number' && rate > 0) {
      await $.store.set('eurRate', { rate, fetchedAt: time, lastAttempt: time })

      return rate
    }
  } catch {
    // Offline or the API is down: fall back to the cached or the fixed rate.
  }

  await $.store.set('eurRate', { ...cache, lastAttempt: time })

  return cache.rate ?? FALLBACK_EUR_RATE
}

/** Session token totals live in the store so a resumed session keeps counting; only the newest sessions are kept. */
async function readLedger($: EngineInterface): Promise<TokenLedger> {
  return ((await $.store.get('tokens')) ?? {}) as TokenLedger
}

async function writeLedger($: EngineInterface, ledger: TokenLedger): Promise<void> {
  const newest = Object.entries(ledger)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, KEPT_SESSIONS)

  await $.store.set('tokens', Object.fromEntries(newest))
}

/** What the state file held last from this module; a rewrite waits for a change in the windows. */
let lastSavedKey = ''

/**
 * Writes the two limit windows to `<config dir>/plugins/data/usage-line/usage.json` for scripts. Only when they
 * changed, and never without a reading: a session that has none yet must not wipe what another one wrote.
 */
async function saveState($: EngineInterface, windows: Windows, time: number): Promise<void> {
  if (windows.sevenDay === undefined && windows.fiveHour === undefined) {
    return
  }

  const key = stateKey(windows)

  if (key === lastSavedKey) {
    return
  }

  try {
    const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE'))
    const config = (await $.env.get('CLAUDE_CONFIG_DIR')) || (home === undefined ? undefined : `${home}/.claude`)

    if (config === undefined || key === lastSavedKey) {
      return
    }

    // Claimed before the write, so two hooks that see the same change in the same moment write it once.
    lastSavedKey = key
    await $.fs.write(`${config}/plugins/data/usage-line/${STATE_FILE}`, stateBody(windows, time))
  } catch {
    // A file that cannot be written must not cost the model its line; the next change tries again.
    lastSavedKey = ''
  }
}

async function refresh($: EngineInterface): Promise<void> {
  const usage = await $.session.usage()
  const time = await $.clock.now()
  const current = toSnapshot(usage)

  await update($, now, () => time)
  await update($, snapshot, () => current)
  await saveState($, windowsOf(current), time)
}

/**
 * The Usage line for one conversation (the main one, or a subagent), or nothing when the limits have no reading or,
 * unless `isAlways`, when no window moved into another 5-point step since that conversation was last told.
 */
async function usageContext($: EngineInterface, conversation: string, isAlways: boolean): Promise<string | undefined> {
  try {
    const time = await $.clock.now()
    const windows = windowsOf(toSnapshot(await $.session.usage()))
    const line = usageLine(windows, time)

    await saveState($, windows, time)

    if (line === undefined) {
      return undefined
    }

    const steps = stepsOf(windows)
    let isDue = false

    await update($, told, last => {
      isDue = isAlways || hasCrossed(last[conversation], steps)

      return isDue ? remember(last, conversation, steps) : last
    })

    return isDue ? line : undefined
  } catch {
    return undefined
  }
}

const withContext = (result: ClassicResult, line: string | undefined): ClassicResult =>
  line === undefined ? result : { ...result, additionalContext: [...(result.additionalContext ?? []), line] }

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const ledger = await readLedger($)
    const sessionId = await $.session.id()

    await refresh($)
    await update($, tokens, () => ledger[sessionId]?.tokens ?? 0)

    $.clock.every(TICK_MS, () => {
      void refresh($)
    })

    void loadEurRate($).then(rate => update($, eurRate, () => rate))

    return result
  })

  on('session.measure', async ($, e, next) => {
    const current = toSnapshot(e)

    await update($, snapshot, () => current)
    await saveState($, windowsOf(current), await $.clock.now())

    return next(e)
  })

  // Claude reads the limits too, so it can stop at a cap the person sets: on every prompt, and from tool calls
  // (a subagent's, or deep in a long turn) only once a window moved into another 5-point step.
  on('classic.UserPromptSubmit', async ($, e, next) => withContext(await next(e), await usageContext($, MAIN, true)))

  on('classic.PostToolUse', async ($, e, next) =>
    withContext(await next(e), await usageContext($, e.agent_id === undefined ? MAIN : `agent:${e.agent_id}`, false)),
  )

  on('turn.complete', async ($, e, next) => {
    const usage = e.usage

    if (e.agentId === undefined && usage !== undefined) {
      const spent =
        usage.input_tokens +
        usage.output_tokens +
        usage.cache_creation_input_tokens +
        usage.cache_read_input_tokens
      const total = await update($, tokens, value => value + spent)
      const ledger = await readLedger($)

      ledger[await $.session.id()] = { tokens: total, at: await $.clock.now() }
      await writeLedger($, ledger)
    }

    return next(e)
  })

  // The terminal's status line, the first row under the prompt: drawn above whatever the line holds, never in its place.
  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const theirs = await next(e)

    // The engine does not report a terminal's colour depth; its environment says what it advertises.
    const isTerminal = e.surface === 'terminal'
    const isGradient = hasGradient(
      e.surface,
      isTerminal ? await $.env.get('COLORTERM') : undefined,
      isTerminal ? await $.env.get('TERM') : undefined,
    )

    const groups = buildGroups(
      await read($, snapshot),
      await read($, tokens),
      (await read($, eurRate)) ?? FALLBACK_EUR_RATE,
      (await read($, now)) || (await $.clock.now()),
      barWidthFor(e.props.columns),
      isGradient,
    )

    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" flexWrap="wrap" columnGap={3}>
          {groups.map(group => (
            <Box flexDirection="row">
              {group.map(segment => (
                <Text color={segment.color} dimColor={segment.isDim} bold={segment.isBold}>
                  {segment.text}
                </Text>
              ))}
            </Box>
          ))}
        </Box>
        {theirs}
      </Box>
    )
  })
}
