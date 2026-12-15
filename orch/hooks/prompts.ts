import type { PullRequest, TestGroup } from '../types'

/**
 * The prompts the panel's PR buttons send, as the orchestrator's rules read them: every one starts
 * `PR #<n>:` (the Accept of a local merge `PRs #<n> at <sha>, ...:`, a test group's `Group "<title>":`), as the plan panel's
 * start `Plan <slug>:` and the walkthrough mod's `Walkthrough #<n>:`.
 */

/** How much of a head commit a prompt names. */
export const SHA_LENGTH = 12

/** The first `SHA_LENGTH` characters of a head commit. */
export function shaOf(headRefOid: string): string {
  return headRefOid.trim().slice(0, SHA_LENGTH)
}

/**
 * The user's code review accepts the PR. The head is in the prompt twice: the orchestrator merges only
 * if the PR's head still is the one that was reviewed. Null when the head is unknown (nothing to pin).
 */
export function reviewAcceptedPrompt(pr: Pick<PullRequest, 'number' | 'headRefOid'>): string | null {
  const sha = shaOf(pr.headRefOid)

  return sha === '' ? null : `PR #${pr.number}: code review accepted at ${sha}; merge it in merge order (only if its head is still ${sha}).`
}

/** The same acceptance, and the orchestrator also posts a PR comment saying the head was checked, before it merges. */
export function reviewAcceptedMarkedPrompt(pr: Pick<PullRequest, 'number' | 'headRefOid'>): string | null {
  const sha = shaOf(pr.headRefOid)

  return sha === ''
    ? null
    : `PR #${pr.number}: code review accepted at ${sha}; post a comment marking it checked, then merge it in merge order (only if its head is still ${sha}).`
}

/** The manual test passed. Null when the head is unknown. */
export function testedPrompt(pr: Pick<PullRequest, 'number' | 'headRefOid'>): string | null {
  const sha = shaOf(pr.headRefOid)

  return sha === '' ? null : `PR #${pr.number}: tested and works as intended at ${sha}; mark it ready.`
}

/**
 * The manual test of a local merge passed: it names every PR in the merge with the head that was tested, and starts
 * `PRs #<n> at <sha>, ...:`. Null when a head is unknown.
 */
export function testedTogetherPrompt(prs: Pick<PullRequest, 'number' | 'headRefOid'>[]): string | null {
  const named = prs.map(pr => ({ number: pr.number, sha: shaOf(pr.headRefOid) }))

  return named.some(pr => pr.sha === '')
    ? null
    : `PRs ${named.map(pr => `#${pr.number} at ${pr.sha}`).join(', ')}: tested together and work as intended; mark them ready.`
}

export const testThisPrompt = (number: number): string => `PR #${number}: put it on the test checkout and give me the test steps.`

export const openPrompt = (number: number): string =>
  `PR #${number}: open the app for testing: build it, prepare the test data for every case and go to the screen of each case.`

/** The test found a problem, and what the user saw, in their words (trimmed). */
export const problemFoundPrompt = (number: number, text: string): string => `PR #${number}: the test found a problem: ${text.trim()}`

export const statusPrompt = (number: number): string => `PR #${number}: ask its agent where it stands.`

export const stopPrompt = (number: number): string => `PR #${number}: stop the agent working on it.`

/** Test group and Open on a group: the orchestrator puts the group's combination on the test checkout and opens the app at every case. */
export const testGroupPrompt = (title: string): string =>
  `Group "${title}": test the group: put its combination on the test checkout, build the app, prepare the test data for every case and go to the screen of each case.`

/** The manual test of a group passed: every PR of it, at the head its combination holds, as the Accept of a local merge names them. */
export function acceptGroupPrompt(group: Pick<TestGroup, 'title' | 'pullRequests'>): string | null {
  const together = testedTogetherPrompt(group.pullRequests.map(pr => ({ number: pr.number, headRefOid: pr.sha })))

  return together === null ? null : `Group "${group.title}": ${together}`
}

/** The test of a group found a problem, in the user's words (trimmed); the orchestrator finds the PR each finding belongs to. */
export const groupProblemPrompt = (title: string, text: string): string => `Group "${title}": the test found a problem: ${text.trim()}`
