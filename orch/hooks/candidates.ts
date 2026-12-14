import type { Candidate, SeenBlock } from '../types'
import { isInstructionBlock } from './instructions'

/** A block shorter than this is a sentence of the task, not a reusable instruction. */
export const MIN_BLOCK_CHARS = 160
/** How many briefs a block must go into before it is a candidate. */
export const REPEAT_THRESHOLD = 2
/** How many blocks are remembered per repo; the least recently seen go first. */
export const KEPT_BLOCKS = 400
const EXCERPT_CHARS = 90

/**
 * Whether an `Agent` call is the orchestrator's own: made by the model, which the engine raises (`origin.plugin`
 * is `engine`). A call another plugin's hook raised (`$.tool.call`) carries that plugin's name, and its brief is
 * that plugin's text, not something the orchestrator wrote twice.
 */
export function isOwnDispatch(origin: { readonly plugin: string }): boolean {
  return origin.plugin === 'engine'
}

/** The paragraphs of a brief long enough to count, each with its normalized form. */
export function briefBlocks(prompt: string): { text: string; normalized: string }[] {
  return prompt
    .split(/\n\s*\n/)
    .map(text => text.trim())
    .filter(text => text.length >= MIN_BLOCK_CHARS)
    .map(text => ({ text, normalized: text.toLowerCase().replace(/\s+/g, ' ') }))
}

/** FNV-1a over the text, as 8 hex digits: a stable key for a block. */
export function hashOf(text: string): string {
  let hash = 0x811c9dc5

  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }

  return (hash >>> 0).toString(16).padStart(8, '0')
}

function excerptOf(text: string): string {
  const line = text.replace(/\s+/g, ' ')

  return line.length > EXCERPT_CHARS ? `${line.slice(0, EXCERPT_CHARS - 1)}…` : line
}

/**
 * Counts each block of one brief once, and says which blocks just reached the threshold
 * and have not been nudged about yet; those come back marked as nudged. A block that is text of
 * an instruction file (`instructions`, normalized: CLAUDE.md and its kin) never counts: every agent loads those.
 */
export function recordBrief(
  seen: Record<string, SeenBlock>,
  prompt: string,
  agentType: string,
  at: number,
  instructions: readonly string[] = [],
): { seen: Record<string, SeenBlock>; repeated: Candidate[] } {
  const next = { ...seen }
  const repeated: Candidate[] = []
  const hashes = new Set<string>()

  for (const block of briefBlocks(prompt)) {
    const hash = hashOf(block.normalized)

    if (hashes.has(hash) || isInstructionBlock(block.text, instructions)) {
      continue
    }

    hashes.add(hash)
    const before = next[hash]
    const agentTypes = before === undefined || before.agentTypes.includes(agentType) ? (before?.agentTypes ?? [agentType]) : [...before.agentTypes, agentType]
    const count = (before?.count ?? 0) + 1
    const isDue = count >= REPEAT_THRESHOLD && before?.isNudged !== true
    next[hash] = { excerpt: excerptOf(block.text), count, agentTypes, lastAt: at, isNudged: isDue || before?.isNudged === true }

    if (isDue) {
      repeated.push({ hash, excerpt: next[hash].excerpt, count, agentTypes })
    }
  }

  return { seen: prune(next), repeated }
}

/**
 * Drops the remembered blocks that were instruction-file text, counted before they were excluded. Only the
 * start of a block is kept (its excerpt), so that is what is compared.
 */
export function withoutInstructionBlocks(seen: Record<string, SeenBlock>, instructions: readonly string[]): Record<string, SeenBlock> {
  if (instructions.length === 0) {
    return seen
  }

  return Object.fromEntries(Object.entries(seen).filter(([, block]) => !isInstructionBlock(block.excerpt.replace(/…$/, ''), instructions)))
}

function prune(seen: Record<string, SeenBlock>): Record<string, SeenBlock> {
  const entries = Object.entries(seen)

  if (entries.length <= KEPT_BLOCKS) {
    return seen
  }

  return Object.fromEntries(entries.sort(([, a], [, b]) => b.lastAt - a.lastAt).slice(0, KEPT_BLOCKS))
}

/** The blocks the panel lists: repeated, not dismissed, most repeated first. */
export function candidatesOf(seen: Record<string, SeenBlock>, dismissed: readonly string[]): Candidate[] {
  return Object.entries(seen)
    .filter(([hash, block]) => block.count >= REPEAT_THRESHOLD && !dismissed.includes(hash))
    .sort(([, a], [, b]) => b.count - a.count || b.lastAt - a.lastAt)
    .map(([hash, block]) => ({ hash, excerpt: block.excerpt, count: block.count, agentTypes: block.agentTypes }))
}

/** The note the orchestrator reads when a block reaches the threshold. */
export function nudgeText(candidates: Candidate[]): string {
  const lines = candidates.map(
    candidate => `- "${candidate.excerpt}" (in ${candidate.count} briefs, to ${candidate.agentTypes.join(', ')})`,
  )

  return [
    'orch mod: Agent candidate. These instruction blocks have now gone into several briefs in this repo:',
    ...lines,
    'Per "Skill and agent candidates" in the orch rules, ask the user now, in one line, whether to turn this into an agent, a line in .claude/orch-executor.md, or a skill.',
  ].join('\n')
}
