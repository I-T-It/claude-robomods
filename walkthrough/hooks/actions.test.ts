import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { approvalBody, approvalsOf, approvalShasOf, deltaStartOf } from './actions'
import { BASE, GUIDE_REPLY, guideAnswer, HEAD, host, PANE_PROPS, walkCommand } from './fixtures'
import type { HostOptions } from './fixtures'

const SHA12 = HEAD.slice(0, 12)
const MAP = '/repo/.ai/walkthroughs/pr-12.md'

/** `/walkthrough <args>` walked to its end screen on the terminal. */
async function atEnd($: Engine, on: On, options: HostOptions = {}, args = '12') {
  const state = host(on, options)

  await $.command.run(walkCommand(args))
  await $.turn.complete(guideAnswer(GUIDE_REPLY))

  const ui = await $.ui.mount({ plugin: 'walkthrough', surface: 'terminal', ...PANE_PROPS })

  await ui.press({ key: 'start' })

  return { ui, state }
}

async function toEnd(ui: Awaited<ReturnType<typeof atEnd>>['ui']): Promise<void> {
  await ui.press({ key: 'next' })
  await ui.press({ key: 'next' })
  await ui.press({ key: 'next' })
}

const ghCalls = (argvs: string[][], verb: string) => argvs.filter(argv => argv[0] === 'gh' && argv[1] === 'pr' && argv[2] === verb)

/**
 * An accepted ending closes the pane and drops the walk: no end screen is left. With no prompt to carry
 * the outcome (orch off) it is the one toast after the "ready" one; a prompt leaves no toast.
 */
async function expectSettled(ui: Awaited<ReturnType<typeof atEnd>>['ui'], state: Awaited<ReturnType<typeof atEnd>>['state'], toast?: string): Promise<void> {
  expect(state.toasts.filter(text => !text.endsWith(' is ready'))).toEqual(toast === undefined ? [] : [toast])
  expect(state.closed).toEqual(['walkthrough'])
  expect(await ui.find({ key: 'approve' })).toBeUndefined()
  expect(await ui.find({ key: 'merge' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /End of the walk/ })).toBeUndefined()
}

describe('approve and merge', () => {
  test('approving your own PR posts a comment with the 12-char SHA and the full-SHA marker', async ($, on) => {
    const { ui, state } = await atEnd($, on, { comment: true })

    await toEnd(ui)
    await ui.press({ key: 'approve' })

    const comments = ghCalls(state.argvs, 'comment')

    expect(comments).toHaveLength(1)
    expect(comments[0]?.slice(0, 5)).toEqual(['gh', 'pr', 'comment', '12', '--body'])
    expect(comments[0]?.[5]).toBe(`✅ Personal code check: approved (${SHA12})\n\n<!-- walkthrough-approved: ${HEAD} -->`)
    expect(ghCalls(state.argvs, 'review')).toHaveLength(0)
    // Standalone: nothing is said to orch; the pane closes and the outcome is a toast.
    expect(state.prompts).toEqual([])
    await expectSettled(ui, state, `Approved at ${SHA12}; the comment is on #12.`)
  })

  test('someone else\'s PR is approved with a review', async ($, on) => {
    const { ui, state } = await atEnd($, on, { comment: true, pr: { author: { login: 'colleague' } } })

    await toEnd(ui)
    await ui.press({ key: 'approve' })

    const reviews = ghCalls(state.argvs, 'review')

    expect(reviews).toHaveLength(1)
    expect(reviews[0]?.slice(0, 6)).toEqual(['gh', 'pr', 'review', '12', '--approve', '--body'])
    expect(ghCalls(state.argvs, 'comment')).toHaveLength(0)
  })

  test('a head already approved gets no second comment', async ($, on) => {
    const { ui, state } = await atEnd($, on, { comment: true, comments: [{ body: approvalBody(HEAD) }] })

    await toEnd(ui)
    await ui.press({ key: 'approve' })

    expect(ghCalls(state.argvs, 'comment')).toHaveLength(0)
    await expectSettled(ui, state, `Already approved at ${SHA12}; no second comment.`)
  })

  test('a standalone merge approves first, then squash-merges guarded by the walked head', async ($, on) => {
    const { ui, state } = await atEnd($, on, { comment: true })

    await toEnd(ui)
    await ui.press({ key: 'merge' })

    const comment = state.ran.findIndex(command => command.startsWith('gh pr comment 12'))
    const merge = state.ran.findIndex(command => command.startsWith('gh pr merge 12'))

    expect(comment).toBeGreaterThan(-1)
    expect(merge).toBeGreaterThan(comment)
    expect(ghCalls(state.argvs, 'merge')[0]).toEqual(['gh', 'pr', 'merge', '12', '--squash', '--match-head-commit', HEAD])
    await expectSettled(ui, state, `Merged #12 (squash) at ${SHA12}.`)
  })

  test('a refused merge shows gh\'s first line, keeps the end screen and the approval comment', async ($, on) => {
    const { ui, state } = await atEnd($, on, { comment: true, mergeError: 'GraphQL: Head branch was modified. Review and try the merge again.' })

    await toEnd(ui)
    await ui.press({ key: 'merge' })

    expect(await ui.find({ type: 'Text', text: /Merge refused: GraphQL: Head branch was modified\. Review and try the merge again\.\. The approval comment stays/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /more detail/ })).toBeUndefined()
    expect(await ui.find({ key: 'merge' })).toBeDefined()
    expect(state.closed).toEqual([])
    expect(state.toasts.filter(text => !text.endsWith(' is ready'))).toEqual([])
    expect(ghCalls(state.argvs, 'comment')).toHaveLength(1)
    expect(state.ran.some(command => command.includes('gh api') && command.includes('DELETE'))).toBe(false)
  })

  test('in orch mode, Merge hands the merge to orch and runs no gh pr merge', async ($, on) => {
    const { ui, state } = await atEnd($, on, { orch: true, comment: true })

    await toEnd(ui)
    await ui.press({ key: 'merge' })

    expect(ghCalls(state.argvs, 'comment')).toHaveLength(1)
    expect(ghCalls(state.argvs, 'merge')).toHaveLength(0)
    expect(state.prompts).toEqual([
      `Walkthrough #12: approved at ${SHA12}, merge it in merge order (only if its head is still ${SHA12}; otherwise ask me for a delta walkthrough).`,
    ])
    // The prompt says it: no toast, and the pane closes.
    await expectSettled(ui, state)
  })

  test('in orch mode, Approve tells orch not to merge yet', async ($, on) => {
    const { ui, state } = await atEnd($, on, { orch: true })

    await toEnd(ui)
    await ui.press({ key: 'approve' })

    expect(state.prompts).toEqual([`Walkthrough #12: approved at ${SHA12}; do not merge yet. Update ## To do.`])
    await expectSettled(ui, state)
  })

  test('with the orch mod absent, Merge is standalone', async ($, on) => {
    // No `orch` option: nothing answers for that plugin's state, as in a session without the mod.
    const { ui, state } = await atEnd($, on)

    await toEnd(ui)
    await ui.press({ key: 'merge' })

    expect(ghCalls(state.argvs, 'merge')).toHaveLength(1)
    expect(state.prompts).toEqual([])
  })

  test('with orch\'s state unreadable, Merge is standalone', async ($, on) => {
    const { ui, state } = await atEnd($, on, { orch: 'throws' })

    await toEnd(ui)
    await ui.press({ key: 'merge' })

    expect(ghCalls(state.argvs, 'merge')).toHaveLength(1)
    expect(state.prompts).toEqual([])
  })
})

const OLD = 'c'.repeat(40)
const mark = (overrides = {}) => ({ repoRoot: '/repo', pr: 12, sha: OLD, approvedSha: OLD, at: 1, ...overrides })
const onGitHub = (argvs: string[][]) => argvs.filter(argv => argv[0] === 'gh' && argv[1] === 'pr' && (argv[2] === 'comment' || argv[2] === 'review'))

describe('the approval comment option', () => {
  test('off by default: Approve on your own PR posts nothing to GitHub and still records the approval here', async ($, on) => {
    const { ui, state } = await atEnd($, on)

    await toEnd(ui)
    await ui.press({ key: 'approve' })

    expect(onGitHub(state.argvs)).toEqual([])
    await expectSettled(ui, state, `Approved at ${SHA12}. No GitHub comment: it is off for this repository.`)

    const walked = state.states.filter(write => write.key === 'walked').at(-1)?.value

    expect(walked).toEqual({ '/repo#12': { repoRoot: '/repo', pr: 12, sha: HEAD, approvedSha: HEAD, at: expect.any(Number) } })
    expect(state.store.get('walked:/repo')).toEqual(walked)
    expect(state.files[MAP]).toBeDefined()
  })

  test('off: someone else\'s PR gets no GitHub review either', async ($, on) => {
    const { ui, state } = await atEnd($, on, { pr: { author: { login: 'colleague' } } })

    await toEnd(ui)
    await ui.press({ key: 'approve' })

    expect(onGitHub(state.argvs)).toEqual([])
    expect((state.store.get('walked:/repo') as Record<string, { approvedSha?: string }>)['/repo#12']?.approvedSha).toBe(HEAD)
  })

  test('off: Merge still squash-merges, without a comment', async ($, on) => {
    const { ui, state } = await atEnd($, on)

    await toEnd(ui)
    await ui.press({ key: 'merge' })

    expect(onGitHub(state.argvs)).toEqual([])
    expect(ghCalls(state.argvs, 'merge')[0]).toEqual(['gh', 'pr', 'merge', '12', '--squash', '--match-head-commit', HEAD])
    await expectSettled(ui, state, `Merged #12 (squash) at ${SHA12}.`)
  })

  test('off: a refused merge says the approval is recorded here, not on GitHub', async ($, on) => {
    const { ui } = await atEnd($, on, { mergeError: 'GraphQL: Head branch was modified.' })

    await toEnd(ui)
    await ui.press({ key: 'merge' })

    expect(await ui.find({ type: 'Text', text: `Merge refused: GraphQL: Head branch was modified.. The approval is recorded here for ${SHA12}.` })).toBeDefined()
  })

  test('off: in orch mode Approve and Merge still tell orch', async ($, on) => {
    const approving = await atEnd($, on, { orch: true })

    await toEnd(approving.ui)
    await approving.ui.press({ key: 'approve' })

    expect(approving.state.prompts).toEqual([`Walkthrough #12: approved at ${SHA12}; do not merge yet. Update ## To do.`])
    expect(onGitHub(approving.state.argvs)).toEqual([])
  })

  test('off: in orch mode Merge hands the merge to orch without a comment', async ($, on) => {
    const { ui, state } = await atEnd($, on, { orch: true })

    await toEnd(ui)
    await ui.press({ key: 'merge' })

    expect(onGitHub(state.argvs)).toEqual([])
    expect(ghCalls(state.argvs, 'merge')).toHaveLength(0)
    expect(state.prompts).toEqual([
      `Walkthrough #12: approved at ${SHA12}, merge it in merge order (only if its head is still ${SHA12}; otherwise ask me for a delta walkthrough).`,
    ])
  })

  test('the end screen shows the option, and the toggle turns it on for this repository only', async ($, on) => {
    const { ui, state } = await atEnd($, on)

    state.store.set('settings:/other', { postApprovalComment: true })
    await toEnd(ui)

    expect((await ui.find({ key: 'comment' }))?.props.label).toBe('[ ] Post "Personal code check" comment on GitHub')

    await ui.press({ key: 'comment' })

    expect((await ui.find({ key: 'comment' }))?.props.label).toBe('[x] Post "Personal code check" comment on GitHub')
    expect(state.store.get('settings:/repo')).toEqual({ postApprovalComment: true })
    expect(state.store.get('settings:/other')).toEqual({ postApprovalComment: true })

    await ui.press({ key: 'approve' })

    expect(ghCalls(state.argvs, 'comment')).toHaveLength(1)
    await expectSettled(ui, state, `Approved at ${SHA12}; the comment is on #12.`)

    // The walk is gone with the pane, so the switch is the command's from here on.
    expect((await $.command.run(walkCommand('comment off'))).text).toBe('Approval comment on GitHub: off for /repo.')
    expect(state.store.get('settings:/repo')).toEqual({ postApprovalComment: false })
  })

  test('a repository where it was turned on shows it on at the end of the next walk', async ($, on) => {
    const { ui } = await atEnd($, on, { comment: true })

    await toEnd(ui)

    expect((await ui.find({ key: 'comment' }))?.props.label).toBe('[x] Post "Personal code check" comment on GitHub')
  })

  test('/walkthrough comment on, off and status set and read it for the repository', async ($, on) => {
    const state = host(on)

    expect((await $.command.run(walkCommand('comment status'))).text).toBe('Approval comment on GitHub: off for /repo.')
    expect((await $.command.run(walkCommand('comment on'))).text).toBe('Approval comment on GitHub: on for /repo.')
    expect(state.store.get('settings:/repo')).toEqual({ postApprovalComment: true })
    expect((await $.command.run(walkCommand('comment status'))).text).toBe('Approval comment on GitHub: on for /repo.')
    expect((await $.command.run(walkCommand('comment off'))).text).toBe('Approval comment on GitHub: off for /repo.')
    expect(state.store.get('settings:/repo')).toEqual({ postApprovalComment: false })
  })

  test('the command changes the end screen of a walk that is open', async ($, on) => {
    const { ui, state } = await atEnd($, on)

    await toEnd(ui)
    await $.command.run(walkCommand('comment on'))

    expect((await ui.find({ key: 'comment' }))?.props.label).toBe('[x] Post "Personal code check" comment on GitHub')

    await ui.press({ key: 'approve' })

    expect(ghCalls(state.argvs, 'comment')).toHaveLength(1)
  })

  test('no toggle is offered where there is nothing to approve', async ($, on) => {
    const { ui } = await atEnd($, on, {}, 'wip')

    await toEnd(ui)

    expect(await ui.find({ key: 'comment' })).toBeUndefined()
  })
})

describe('flags and the text field', () => {
  test('flags go to orch for the PR\'s agent in one prompt with path:line and the text', async ($, on) => {
    const { ui, state } = await atEnd($, on, { orch: true })

    await ui.press({ key: 'go-flag' })
    await ui.input({ key: 'flag', text: 'needs auth' })
    await toEnd(ui)
    await ui.input({ key: 'what-now', text: 'then rebase it', kind: 'change' })
    await ui.press({ key: 'send-flags' })

    expect(state.prompts).toEqual(["Walkthrough #12: flags for the PR's agent:\n- routes/web.php:2, The route: needs auth\n\nthen rebase it"])
    expect(ghCalls(state.argvs, 'comment')).toHaveLength(0)
    expect(await ui.find({ key: 'send-flags' })).toBeUndefined()
    // Flags are not an acceptance: the end screen stays, with what was sent.
    expect(state.closed).toEqual([])
    expect(await ui.find({ type: 'Text', text: 'Sent 1 flag.' })).toBeDefined()
  })

  test('standalone, flags are a prompt in this session', async ($, on) => {
    const { ui, state } = await atEnd($, on)

    await ui.press({ key: 'go-flag' })
    await ui.input({ key: 'flag', text: 'needs auth' })
    await toEnd(ui)
    await ui.press({ key: 'send-flags' })

    expect(state.prompts).toEqual(['Fix these from my walkthrough of #12:\n- routes/web.php:2, The route: needs auth'])
  })

  test('the text field goes to orch as Walkthrough #N, or standalone with its context', async ($, on) => {
    const { ui, state } = await atEnd($, on, { orch: true })

    await toEnd(ui)
    await ui.input({ key: 'what-now', text: 'Split the controller first' })

    expect(state.prompts).toEqual(['Walkthrough #12: Split the controller first'])
  })

  test('standalone, the text field is a prompt with the target, head and map file', async ($, on) => {
    const { ui, state } = await atEnd($, on)

    await toEnd(ui)
    await ui.input({ key: 'what-now', text: 'Split the controller first' })

    expect(state.prompts).toEqual([`Split the controller first\n\n(From my walkthrough of #12 at ${SHA12}; map: ${MAP})`])
    // Text is not an acceptance either: Approve and Merge are still there.
    expect(state.closed).toEqual([])
    expect(await ui.find({ type: 'Text', text: 'Sent.' })).toBeDefined()
    expect(await ui.find({ key: 'approve' })).toBeDefined()
  })
})

describe('every ending', () => {
  test('writes the map file and sets the walked mark, kept in the store', async ($, on) => {
    const { ui, state } = await atEnd($, on)

    await toEnd(ui)
    await ui.press({ key: 'approve' })

    expect(state.files[MAP]).toContain('# Walkthrough: Foo route')
    expect(state.files['/repo/.ai/walkthroughs/.gitignore']).toBe('*\n')

    const walked = state.states.filter(write => write.key === 'walked').at(-1)?.value

    expect(walked).toEqual({ '/repo#12': { repoRoot: '/repo', pr: 12, sha: HEAD, approvedSha: HEAD, at: expect.any(Number) } })
    expect(state.store.get('walked:/repo')).toEqual(walked)
  })

  test('an ending without approval marks the walked head alone', async ($, on) => {
    const { ui, state } = await atEnd($, on)

    await toEnd(ui)
    await ui.press({ key: 'close' })

    const walked = state.states.filter(write => write.key === 'walked').at(-1)?.value

    expect(walked).toEqual({ '/repo#12': { repoRoot: '/repo', pr: 12, sha: HEAD, at: expect.any(Number) } })
    expect(state.files[MAP]).toBeDefined()
  })

  test('an ending without approval keeps the approval an earlier walk recorded', async ($, on) => {
    const { ui, state } = await atEnd($, on, { walkedMark: mark() })

    await toEnd(ui)
    await ui.press({ key: 'close' })

    expect(state.store.get('walked:/repo')).toEqual({ '/repo#12': { repoRoot: '/repo', pr: 12, sha: HEAD, approvedSha: OLD, at: expect.any(Number) } })
  })

  test('a walk that is no PR ends with Done: the map, and no walked mark', async ($, on) => {
    const { ui, state } = await atEnd($, on, {}, 'wip')

    await toEnd(ui)
    await ui.press({ key: 'done' })

    expect(Object.keys(state.files).some(path => path.startsWith('/repo/.ai/walkthroughs/wip-'))).toBe(true)
    expect(state.states.filter(write => write.key === 'walked')).toHaveLength(0)
  })
})

describe('delta start', () => {
  const isIn = (shas: string[]) => async (sha: string) => shas.includes(sha)

  test('the newest approval marker that is still in the branch is where the walk starts', async () => {
    const one = '1'.repeat(40)
    const two = '2'.repeat(40)
    const shas = approvalShasOf([{ body: approvalBody(one) }, { body: 'looks good' }, { body: approvalBody(two) }])

    expect(shas).toEqual([one, two])
    expect(await deltaStartOf(shas, HEAD, isIn([one, two]))).toEqual({ from: two })
    expect(await deltaStartOf(shas, HEAD, isIn([one]))).toEqual({ from: one })
  })

  test('the approval recorded here is tried first, then the markers on GitHub, newest first', async () => {
    const one = '1'.repeat(40)
    const two = '2'.repeat(40)
    const comments = [{ body: approvalBody(one) }, { body: approvalBody(two) }]

    expect(approvalsOf(comments, undefined)).toEqual([one, two])
    expect(approvalsOf(comments, OLD)).toEqual([one, two, OLD])
    expect(approvalsOf(comments, one)).toEqual([two, one])
    expect(approvalsOf([], OLD)).toEqual([OLD])
    expect(await deltaStartOf(approvalsOf(comments, OLD), HEAD, isIn([one, two, OLD]))).toEqual({ from: OLD })
    expect(await deltaStartOf(approvalsOf(comments, OLD), HEAD, isIn([one, two]))).toEqual({ from: two })
  })

  test('with comments off, a PR approved here walks only the new commits, with no marker on GitHub', async ($, on) => {
    const state = host(on, { walkedMark: mark(), ancestors: [OLD] })

    await $.command.run(walkCommand('12'))

    expect(state.ran).toContain(`git diff -M --no-color ${OLD} ${HEAD}`)
    expect(state.spawned[0]).toContain(`delta walk: only what changed since the approved commit ${OLD}`)

    await $.turn.complete(guideAnswer(GUIDE_REPLY))

    const ui = await $.ui.mount({ plugin: 'walkthrough', surface: 'terminal', ...PANE_PROPS })

    expect(await ui.find({ type: 'Text', text: /Delta since cccccccccccc/ })).toBeDefined()
  })

  test('the approval recorded here wins over a marker on GitHub', async ($, on) => {
    const marker = 'd'.repeat(40)
    const state = host(on, { walkedMark: mark(), comments: [{ body: approvalBody(marker) }], ancestors: [OLD, marker] })

    await $.command.run(walkCommand('12'))
    expect(state.ran).toContain(`git diff -M --no-color ${OLD} ${HEAD}`)
  })

  test('an approval recorded here that left the branch falls back to the marker on GitHub', async ($, on) => {
    const marker = 'd'.repeat(40)
    const state = host(on, { walkedMark: mark(), comments: [{ body: approvalBody(marker) }], ancestors: [marker] })

    await $.command.run(walkCommand('12'))
    expect(state.ran).toContain(`git diff -M --no-color ${marker} ${HEAD}`)
  })

  test('an approval no longer in the branch gives a full walk with a note', async () => {
    expect(await deltaStartOf(['1'.repeat(40)], HEAD, isIn([]))).toEqual({ note: 'Approved commit no longer in the branch, full walk.' })
  })

  test('no approval gives a full walk', async () => {
    expect(await deltaStartOf(approvalShasOf([{ body: 'nice' }]), HEAD, isIn([]))).toEqual({})
    expect(await deltaStartOf(approvalShasOf(undefined), HEAD, isIn([]))).toEqual({})
  })

  test('a PR approved before walks only the new commits, with a Full walk button', async ($, on) => {
    const approved = 'c'.repeat(40)
    const state = host(on, { comments: [{ body: approvalBody(approved) }], ancestors: [approved] })

    await $.command.run(walkCommand('12'))

    expect(state.ran).toContain(`git diff -M --no-color ${approved} ${HEAD}`)
    expect(state.spawned[0]).toContain(`delta walk: only what changed since the approved commit ${approved}`)

    await $.turn.complete(guideAnswer(GUIDE_REPLY))

    const ui = await $.ui.mount({ plugin: 'walkthrough', surface: 'terminal', ...PANE_PROPS })

    expect(await ui.find({ type: 'Text', text: /Delta since cccccccccccc/ })).toBeDefined()

    await ui.press({ key: 'full' })

    expect(state.ran).toContain(`git diff -M --no-color ${BASE} ${HEAD}`)
    expect(state.spawned).toHaveLength(2)
  })

  test('an approval that is no ancestor walks the whole PR and says why', async ($, on) => {
    const state = host(on, { comments: [{ body: approvalBody('c'.repeat(40)) }] })

    await $.command.run(walkCommand('12'))
    await $.turn.complete(guideAnswer(GUIDE_REPLY))

    const ui = await $.ui.mount({ plugin: 'walkthrough', surface: 'terminal', ...PANE_PROPS })

    expect(state.ran).toContain(`git diff -M --no-color ${BASE} ${HEAD}`)
    expect(await ui.find({ type: 'Text', text: 'Approved commit no longer in the branch, full walk.' })).toBeDefined()
  })
})
