import { describe, expect, test } from 'claude-code/testing'

import {
  checksOf,
  isCodeReviewOff,
  mergeWaitsFor,
  WAKE_GRACE_MS,
  agentCountOf,
  backgroundOutputsOf,
  changedLabel,
  groupOnCheckout,
  hasCommandEnded,
  isOnMain,
  isWaitOver,
  hasHandedBack,
  mergeUnderTip,
  openPullRequestsOfGroup,
  parseAcceptAgain,
  parseAgentLimit,
  parseHolds,
  parseOnlyYou,
  parseParents,
  parsePullRequests,
  parseQueue,
  parseQuestions,
  parseSavedForLater,
  parseTestGroups,
  parseTestingCases,
  parseToDo,
  parseUpNext,
  parseWorktrees,
  pullRequestFor,
  pullRequestOfCheckout,
  pullRequestOfMergeCheckout,
  pullRequestsTestedTogether,
  repoRootOf,
  rootCheckoutOf,
  splitPullRequests,
  stackBasesOf,
  taskLineOf,
  testingPullRequest,
  testingSummary,
  withChangedAt,
} from './status'

/** The rows the progress mod keeps, as one agent writes them: `tasks` with `subject`, not TodoWrite's `todos` with `content`. */
const rows = (id: string, tasks: { subject: string; activeForm?: string; status: string }[]) => [
  { id: 'main', description: 'main', type: '', isDone: false, tasks: [] },
  { id, description: 'S1', type: 'orch:worker', isDone: false, tasks },
]

const PORCELAIN = `worktree /repo
HEAD 1111111111111111111111111111111111111111
detached

worktree /repo/.claude/worktrees/agent-a1
HEAD 2222222222222222222222222222222222222222
branch refs/heads/feat/panel
`

const PRS = JSON.stringify([
  { number: 12, title: 'Panel', url: 'https://github.com/o/r/pull/12', isDraft: true, headRefName: 'feat/panel', baseRefName: 'main', headRefOid: '1111111111111111111111111111111111111111', reviewDecision: '' },
  { number: 9, title: 'Fix', url: 'https://github.com/o/r/pull/9', isDraft: false, headRefName: 'fix/x', baseRefName: 'main', headRefOid: '3333', reviewDecision: 'APPROVED' },
])

describe('status', () => {
  test('worktrees keep the root first, with branches stripped of refs/heads', async () => {
    const worktrees = parseWorktrees(PORCELAIN)

    expect(worktrees).toEqual([
      { path: '/repo', branch: null, head: '1111111111111111111111111111111111111111' },
      { path: '/repo/.claude/worktrees/agent-a1', branch: 'feat/panel', head: '2222222222222222222222222222222222222222' },
    ])
    expect(rootCheckoutOf(worktrees)).toEqual({ branch: null, head: '1111111111111111111111111111111111111111' })
  })

  test('a detached checkout is matched to its PR by head commit, a branch by name', async () => {
    const prs = parsePullRequests(PRS)

    expect(prs.map(pr => pr.number)).toEqual([9, 12])
    expect(pullRequestOfCheckout({ branch: null, head: '1111111111111111111111111111111111111111' }, prs)?.number).toBe(12)
    expect(pullRequestOfCheckout({ branch: 'fix/x', head: 'moved-on' }, prs)?.number).toBe(9)
    expect(pullRequestOfCheckout({ branch: null, head: 'abc' }, prs)).toBeUndefined()
    expect(pullRequestOfCheckout({ branch: 'main', head: 'abc' }, prs)).toBeUndefined()
  })

  test('a stack that shares a head commit is the newest PR', async () => {
    const stack = parsePullRequests(
      JSON.stringify([
        { number: 20, title: 'Bottom', url: 'u20', headRefName: 'a', headRefOid: 'same' },
        { number: 21, title: 'Top', url: 'u21', headRefName: 'b', headRefOid: 'same' },
      ]),
    )

    expect(pullRequestOfCheckout({ branch: null, head: 'same' }, stack)?.number).toBe(21)
  })

  test('the parents of a commit are the shas after its own on the `git rev-list --parents` line', async () => {
    expect(parseParents('eeee aaaa bbbb\n')).toEqual(['aaaa', 'bbbb'])
    expect(parseParents('eeee aaaa bbbb cccc')).toEqual(['aaaa', 'bbbb', 'cccc'])
    expect(parseParents('eeee aaaa\n')).toEqual(['aaaa'])
    expect(parseParents('eeee\n')).toEqual([])
    expect(parseParents('')).toEqual([])
  })

  describe('a detached local merge of several PR heads', () => {
    const prs = parsePullRequests(
      JSON.stringify([
        { number: 159, title: 'Shop page', url: 'u159', headRefName: 'feat/shop', headRefOid: '42507f3' },
        { number: 160, title: 'Status links', url: 'u160', headRefName: 'feat/links', headRefOid: 'ac7589d' },
        { number: 170, title: 'Other', url: 'u170', headRefName: 'feat/other', headRefOid: 'cccc' },
      ]),
    )

    test('each parent that is a PR head is tested; the one the Testing now line names wins, else the first', async () => {
      expect(pullRequestOfMergeCheckout(['42507f3', 'ac7589d'], prs, 160)?.number).toBe(160)
      expect(pullRequestOfMergeCheckout(['42507f3', 'ac7589d'], prs, 159)?.number).toBe(159)
      expect(pullRequestOfMergeCheckout(['42507f3', 'ac7589d'], prs, null)?.number).toBe(159)
      expect(pullRequestOfMergeCheckout(['ac7589d', '42507f3'], prs, null)?.number).toBe(160)
    })

    test('a line naming a PR that is no parent is ignored, and a parent that is no PR head is skipped', async () => {
      expect(pullRequestOfMergeCheckout(['42507f3', 'ac7589d'], prs, 170)?.number).toBe(159)
      expect(pullRequestOfMergeCheckout(['mainmain', 'ac7589d'], prs, 159)?.number).toBe(160)
    })

    test('no parent being a PR head, or no parent at all, is no PR', async () => {
      expect(pullRequestOfMergeCheckout(['mainmain', 'other'], prs, 159)).toBeUndefined()
      expect(pullRequestOfMergeCheckout([], prs, null)).toBeUndefined()
    })

    test('a parent shared by a stack is the newest PR', async () => {
      const stack = parsePullRequests(
        JSON.stringify([
          { number: 20, title: 'Bottom', url: 'u20', headRefName: 'a', headRefOid: 'same' },
          { number: 21, title: 'Top', url: 'u21', headRefName: 'b', headRefOid: 'same' },
        ]),
      )

      expect(pullRequestOfMergeCheckout(['same', 'mainmain'], stack, null)?.number).toBe(21)
    })
  })

  describe('the PRs a local merge tests together', () => {
    // #155 and #156 are both stacked on #154, which is stacked on main; #170 is on main and not in the merge.
    const prs = parsePullRequests(
      JSON.stringify([
        { number: 154, title: 'Keys', url: 'u154', headRefName: 'feat/keys', baseRefName: 'main', headRefOid: '1540000' },
        { number: 155, title: 'Closed shop', url: 'u155', headRefName: 'feat/closed', baseRefName: 'feat/keys', headRefOid: '1550000' },
        { number: 156, title: 'No mails', url: 'u156', headRefName: 'feat/mails', baseRefName: 'feat/keys', headRefOid: '1560000' },
        { number: 170, title: 'Other', url: 'u170', headRefName: 'feat/other', baseRefName: 'main', headRefOid: '1700000' },
      ]),
    )
    const tested = prs.filter(pr => pr.number === 155 || pr.number === 156)

    test('the base of a stack is followed down through the PRs it stacks on, to a branch that is no open PR', async () => {
      expect(stackBasesOf(tested, prs)).toEqual(['main'])
      expect(stackBasesOf(prs.filter(pr => pr.number === 170), prs)).toEqual(['main'])
      const onDevelop = parsePullRequests(JSON.stringify([{ number: 180, headRefName: 'feat/elsewhere', baseRefName: 'develop', headRefOid: '1800000' }]))

      expect(stackBasesOf([...onDevelop, ...tested], prs)).toEqual(['develop', 'main'])
    })

    test('a stack that loops back on itself still ends', async () => {
      const loop = parsePullRequests(
        JSON.stringify([
          { number: 1, title: 'A', url: 'u1', headRefName: 'a', baseRefName: 'b', headRefOid: '1' },
          { number: 2, title: 'B', url: 'u2', headRefName: 'b', baseRefName: 'a', headRefOid: '2' },
        ]),
      )

      expect(stackBasesOf(loop, loop)).toEqual([])
    })

    test("the PRs of the merge's parents and every PR whose head is among the merge's commits off the base, in number order", async () => {
      const commits = ['eeee', '1560000', '1550000', '1540000', 'aaaa']

      expect(pullRequestsTestedTogether(['1550000', '1560000'], commits, prs).map(pr => pr.number)).toEqual([154, 155, 156])
    })

    test("the parents count without the merge's commits, as when they could not be read", async () => {
      expect(pullRequestsTestedTogether(['1560000', '1550000'], [], prs).map(pr => pr.number)).toEqual([155, 156])
    })

    test('a merge that tests one PR (with its base, say) tests none together', async () => {
      expect(pullRequestsTestedTogether(['1700000', 'mainmain'], ['eeee', '1700000'], prs)).toEqual([])
      expect(pullRequestsTestedTogether(['mainmain', 'other'], ['eeee'], prs)).toEqual([])
    })

    test('a PR with no known head is never among them', async () => {
      const headless = [...prs, ...parsePullRequests(JSON.stringify([{ number: 171, headRefName: 'feat/new', baseRefName: 'main', headRefOid: '' }]))]

      expect(pullRequestsTestedTogether(['1550000', '1560000'], ['eeee', ''], headless).map(pr => pr.number)).toEqual([155, 156])
    })
  })

  describe('a local merge under ordinary commits at the tip', () => {
    // #159 and #160 are on main (mmmm). The combination is m1m1 (main + #159) and m2m2 (m1m1 + #160); j1j1 and j2j2 are join code on top of it.
    const prs = parsePullRequests(
      JSON.stringify([
        { number: 159, title: 'Shop page', url: 'u159', headRefName: 'feat/shop', baseRefName: 'main', headRefOid: 'a159' },
        { number: 160, title: 'Status links', url: 'u160', headRefName: 'feat/links', baseRefName: 'main', headRefOid: 'a160' },
        { number: 170, title: 'Other', url: 'u170', headRefName: 'feat/other', baseRefName: 'main', headRefOid: 'a170' },
      ]),
    )
    const offBase = (tip: string[]) => [...tip, 'm2m2 m1m1 a160', 'm1m1 mmmm a159', 'a160 mmmm', 'a159 mmmm'].join('\n')

    test("the first merge under one or several ordinary commits gives its parents and every commit off the base", async () => {
      for (const [head, tip] of [
        ['m2m2', []],
        ['j1j1', ['j1j1 m2m2']],
        ['j2j2', ['j2j2 j1j1', 'j1j1 m2m2']],
      ] as const) {
        const found = mergeUnderTip(offBase([...tip]), head, prs)

        expect(found?.parents).toEqual(['m1m1', 'a160'])
        expect(found?.commits).toEqual(expect.arrayContaining(['m2m2', 'm1m1', 'a160', 'a159']))
      }
    })

    test('the PRs it finds are those a plain merge at that commit finds', async () => {
      const found = mergeUnderTip(offBase(['j1j1 m2m2']), 'j1j1', prs)

      expect(pullRequestOfMergeCheckout(found?.parents ?? [], prs, null)?.number).toBe(160)
      expect(pullRequestsTestedTogether(found?.parents ?? [], found?.commits ?? [], prs).map(pr => pr.number)).toEqual([159, 160])
    })

    test('a PR whose head moved since is not found, as for a plain merge', async () => {
      const moved = prs.map(pr => (pr.number === 160 ? { ...pr, headRefOid: 'b160' } : pr))
      const found = mergeUnderTip(offBase(['j1j1 m2m2']), 'j1j1', prs)
      const plain = mergeUnderTip(offBase([]), 'm2m2', moved)

      expect(pullRequestOfMergeCheckout(found?.parents ?? [], moved, null)).toBeUndefined()
      expect(pullRequestsTestedTogether(found?.parents ?? [], found?.commits ?? [], moved)).toEqual([])
      expect(pullRequestOfMergeCheckout(plain?.parents ?? [], moved, null)).toBeUndefined()
    })

    test('ordinary commits with no merge under them, down to the base, are no merge', async () => {
      expect(mergeUnderTip('j2j2 j1j1\nj1j1 mmmm', 'j2j2', prs)).toBeUndefined()
      expect(mergeUnderTip('j1j1 mmmm', 'j1j1', prs)).toBeUndefined()
      expect(mergeUnderTip('j1j1', 'j1j1', prs)).toBeUndefined()
    })

    test('a merge that is not among the commits off the base (an old one in the base) is never reached', async () => {
      expect(mergeUnderTip('j2j2 j1j1\nj1j1 oldmerge', 'j2j2', prs)).toBeUndefined()
      expect(mergeUnderTip('', 'j1j1', prs)).toBeUndefined()
    })

    test("the walk stops at a PR's head: ordinary commits on a PR's own commits are no merge of PRs", async () => {
      // a159 holds a merge of main into the PR, below its own commit.
      expect(mergeUnderTip('j1j1 a159\na159 side1 mmmm\nside1 mmmm a000', 'j1j1', prs)).toBeUndefined()
    })

    test('an empty head in the PR list stops nothing', async () => {
      const headless = [...prs, ...parsePullRequests(JSON.stringify([{ number: 171, headRefName: 'feat/new', baseRefName: 'main', headRefOid: '' }]))]

      expect(mergeUnderTip(offBase(['j1j1 m2m2']), 'j1j1', headless)?.parents).toEqual(['m1m1', 'a160'])
    })
  })

  test('a worktree is matched to its PR by branch, or by head commit when detached', async () => {
    const prs = parsePullRequests(PRS)

    expect(pullRequestFor({ branch: 'fix/x', head: 'zzzz' }, prs)?.number).toBe(9)
    expect(pullRequestFor({ branch: null, head: '3333' }, prs)?.number).toBe(9)
    expect(pullRequestFor({ branch: 'no-pr', head: '3333' }, prs)).toBeUndefined()
    expect(pullRequestFor({ branch: null, head: 'nope' }, prs)).toBeUndefined()
  })

  describe('splitPullRequests', () => {
    const prs = parsePullRequests(
      JSON.stringify([
        { number: 12, title: 'Panel', url: 'u12', isDraft: true, headRefName: 'feat/panel', baseRefName: 'main', headRefOid: 'aaaa' },
        { number: 9, title: 'Fix', url: 'u9', isDraft: false, headRefName: 'fix/x', baseRefName: 'main', headRefOid: 'bbbb' },
        { number: 20, title: 'Docs', url: 'u20', isDraft: false, headRefName: 'docs', baseRefName: 'main', headRefOid: 'cccc' },
        { number: 21, title: 'Wip', url: 'u21', isDraft: true, headRefName: 'wip', baseRefName: 'main', headRefOid: 'dddd' },
      ]),
    )
    const worktrees = [
      { path: '/repo/.claude/worktrees/agent-a1', branch: 'feat/panel', head: 'aaaa' },
      { path: '/repo/.claude/worktrees/agent-a2', branch: 'fix/x', head: 'bbbb' },
      { path: '/repo/.claude/worktrees/agent-a3', branch: null, head: 'cccc' },
      { path: '/elsewhere/checkout', branch: 'docs', head: 'cccc' },
    ]
    const numbers = (list: { number: number }[]) => list.map(pr => pr.number)

    test('a draft or ready PR whose branch is in a running agent\'s worktree is in progress, the rest keep the ready and to-test split', async () => {
      const split = splitPullRequests(prs, worktrees, [{ id: 'a1' }, { id: 'a2' }])

      expect(numbers(split.inProgress)).toEqual([9, 12])
      expect(numbers(split.ready)).toEqual([20])
      expect(numbers(split.toTest)).toEqual([21])
    })

    test('with no agent running, or only agents of other worktrees, nothing is in progress', async () => {
      for (const agents of [[], [{ id: 'zzz' }]]) {
        const split = splitPullRequests(prs, worktrees, agents)

        expect(numbers(split.inProgress)).toEqual([])
        expect(numbers(split.ready)).toEqual([9, 20])
        expect(numbers(split.toTest)).toEqual([12, 21])
      }
    })

    test('a detached worktree holds no branch, and a directory that is not agent-<id> belongs to no agent', async () => {
      const split = splitPullRequests(prs, worktrees, [{ id: 'a3' }, { id: 'checkout' }])

      expect(numbers(split.inProgress)).toEqual([])
    })

    test('the id must match the whole directory name', async () => {
      expect(numbers(splitPullRequests(prs, worktrees, [{ id: 'a' }, { id: 'a11' }]).inProgress)).toEqual([])
    })

    test('no PRs, worktrees or agents split into four empty groups', async () => {
      expect(splitPullRequests([], [], [])).toEqual({ inProgress: [], ready: [], toTest: [], waiting: [] })
    })

    test('an agent the host still lists whose wait is over holds no PR in progress', async () => {
      const split = splitPullRequests(prs, worktrees, [{ id: 'a1', isWaitOver: true }, { id: 'a2', isWaitOver: false }])

      expect(numbers(split.inProgress)).toEqual([9])
      expect(numbers(split.toTest)).toEqual([12, 21])
    })

    test('a draft under Hold waits instead of being to test; with no holds, nothing waits', async () => {
      const split = splitPullRequests(prs, worktrees, [], [{ pr: 21, reason: 'waiting on #12' }])

      expect(numbers(split.waiting)).toEqual([21])
      expect(numbers(split.toTest)).toEqual([12])
      expect(numbers(splitPullRequests(prs, worktrees, []).waiting)).toEqual([])
      expect(numbers(splitPullRequests(prs, worktrees, [], []).toTest)).toEqual([12, 21])
    })

    test('a ready PR under Hold stays ready, and a held draft whose agent is running stays in progress', async () => {
      const split = splitPullRequests(prs, worktrees, [{ id: 'a1' }], [
        { pr: 9, reason: 'migration not merged' },
        { pr: 12, reason: 'waiting on #9' },
        { pr: 21, reason: '' },
      ])

      expect(numbers(split.inProgress)).toEqual([12])
      expect(numbers(split.ready)).toEqual([9, 20])
      expect(numbers(split.toTest)).toEqual([])
      expect(numbers(split.waiting)).toEqual([21])
    })

    test('a hold for a PR that is not open waits for nothing, and waiting drafts keep the order of the PRs', async () => {
      const split = splitPullRequests(prs, worktrees, [], [
        { pr: 77, reason: 'not open' },
        { pr: 21, reason: 'b' },
        { pr: 12, reason: 'a' },
      ])

      expect(numbers(split.waiting)).toEqual([12, 21])
      expect(numbers(split.toTest)).toEqual([])
    })
  })

  describe('waiting agents', () => {
    const shell = (id: string, path: string) =>
      `Command running in background with ID: ${id}. Output is being written to: ${path}. You will be notified when it completes.`

    test('the output files of the background commands an agent started, from the answers it read, once each', async () => {
      const rows = [
        { role: 'user', text: 'Fix the self-check', toolUses: [] },
        {
          role: 'assistant',
          text: '',
          toolUses: [
            { tool_use_id: 't1', tool: 'Bash', input: { command: 'gh pr checks 63', run_in_background: true }, text: shell('b1', '/tmp/s/tasks/b1.output') },
            { tool_use_id: 't2', tool: 'Bash', input: { command: 'cargo test' }, text: 'ok' },
          ],
        },
        {
          role: 'user',
          text: '',
          toolUses: [],
          toolResults: [
            { tool_use_id: 't1', text: shell('b1', '/tmp/s/tasks/b1.output'), isError: false },
            {
              tool_use_id: 't3',
              text: 'Command did not complete within its 120s timeout and was moved to the background (ID: b2). Output is being written to: /tmp/s/tasks/b2.output.',
              isError: false,
            },
          ],
        },
      ]

      expect(backgroundOutputsOf(rows)).toEqual(['/tmp/s/tasks/b1.output', '/tmp/s/tasks/b2.output'])
    })

    test('only the engine’s answer to a launch counts, in each of its forms, not a command that prints the phrase', async () => {
      const answer = (start: string, path: string) => ({ toolUses: [{ tool: 'Bash', text: `${start} Output is being written to: ${path}. You will be notified when it completes.` }] })
      const quotes = [
        { toolUses: [{ tool: 'Bash', text: '  for (const match of text.matchAll(/Output is being written to: (\\S+?\\.output)\\b/g)) {' }] },
        { toolUses: [{ tool: 'Bash', text: `- test: ${shell('b2', '/tmp/s/tasks/b2.output')}` }] },
        { toolUses: [{ tool: 'Read', text: `1\t${shell('b3', '/tmp/s/tasks/b3.output')}` }] },
      ]

      expect(backgroundOutputsOf(quotes)).toEqual([])
      expect(
        backgroundOutputsOf([
          ...quotes,
          answer('Command running in background with ID: b4.', '/tmp/s/tasks/b4.output'),
          answer('Command was moved to the background (ID: b5) after running for 180s.', '/tmp/s/tasks/b5.output'),
          answer('Command was moved to the background (ID: b6) so that a message that arrived while it was running can reach you; it was not interrupted.', '/tmp/s/tasks/b6.output'),
          answer('Command did not complete within its 600s timeout and was moved to the background (ID: b7).', '/tmp/s/tasks/b7.output'),
        ]),
      ).toEqual(['b4', 'b5', 'b6', 'b7'].map(id => `/tmp/s/tasks/${id}.output`))
    })

    test('an agent that started nothing in the background has no outputs, and one with a Monitor cannot be followed', async () => {
      expect(backgroundOutputsOf([{ toolUses: [{ tool: 'Bash', text: 'done' }] }])).toEqual([])
      expect(backgroundOutputsOf([])).toEqual([])
      expect(
        backgroundOutputsOf([
          { toolUses: [{ tool: 'Bash', text: shell('b1', '/tmp/s/tasks/b1.output') }] },
          { toolUses: [{ tool: 'Monitor', text: 'Monitor started (task b9, timeout 300000ms).' }] },
        ]),
      ).toBeNull()
    })

    test('a Monitor call that was refused started nothing, so the rest can still be followed', async () => {
      const refused = {
        tool: 'Monitor',
        isError: true as const,
        text: '<tool_use_error>InputValidationError: Monitor failed due to the following issue:\nThe required parameter `description` is missing</tool_use_error>',
      }

      expect(backgroundOutputsOf([{ toolUses: [refused, { tool: 'Bash', text: shell('b1', '/tmp/s/tasks/b1.output') }] }])).toEqual(['/tmp/s/tasks/b1.output'])
    })

    test('an agent has handed back its report until it gets a message or calls a tool again', async () => {
      const call = (tool: string, isError?: true) => ({ tool_use_id: tool, tool, text: 'ok', ...(isError === undefined ? {} : { isError }) })
      const row = (role: 'user' | 'assistant', text: string, ...toolUses: ReturnType<typeof call>[]) => ({ role, text, toolUses })
      const report = [row('user', 'Open it'), row('assistant', '', call('Bash')), row('assistant', '', call('TaskUpdate'), call('SubagentHandback'))]

      expect(hasHandedBack(report)).toBe(true)
      expect(hasHandedBack([...report, row('user', ''), row('assistant', 'Done.')])).toBe(true)
      expect(hasHandedBack([...report, row('user', 'Prepare round 2')])).toBe(false)
      expect(hasHandedBack([...report, row('assistant', '', call('Bash'))])).toBe(false)
      expect(hasHandedBack([...report, row('user', 'Round 2'), row('assistant', '', call('SubagentHandback'))])).toBe(true)
      expect(hasHandedBack([row('assistant', '', call('SubagentHandback', true))])).toBe(false)
      expect(hasHandedBack([row('assistant', '', call('Bash'))])).toBe(false)
    })

    test('a background command has ended when its output closes with the line the engine adds at its end', async () => {
      expect(hasCommandEnded('Flatpak (x64)\tpass\n\n[exited with code 0]\n')).toBe(true)
      expect(hasCommandEnded('error\n[exited with code 1]')).toBe(true)
      expect(hasCommandEnded('\n[killed]\n')).toBe(true)
      expect(hasCommandEnded('\n[stopped at its deadline]\n')).toBe(true)
      expect(hasCommandEnded('Compiling thiserror v1.0.69\n')).toBe(false)
      expect(hasCommandEnded('[exited with code 0]\nand it went on\n')).toBe(false)
      expect(hasCommandEnded('')).toBe(false)
    })

    test('a wait is over once every background command ended, the last a while ago, so a wake that is due can still come', async () => {
      const now = 10 * WAKE_GRACE_MS

      expect(isWaitOver([now - 3 * WAKE_GRACE_MS, now - WAKE_GRACE_MS], now)).toBe(true)
      // The last one ended just now: the engine wakes the agent for it in a moment.
      expect(isWaitOver([now - 3 * WAKE_GRACE_MS, now - 1_000], now)).toBe(false)
      // One still runs, or could not be read.
      expect(isWaitOver([now - 3 * WAKE_GRACE_MS, null], now)).toBe(false)
    })

    test('a wait the panel cannot follow, or one on no background command, is not called over', async () => {
      expect(isWaitOver(null, 10 * WAKE_GRACE_MS)).toBe(false)
      expect(isWaitOver([], 10 * WAKE_GRACE_MS)).toBe(false)
    })
  })

  test('the root checkout is on main by branch name or by a main ref pointing at its head', async () => {
    const refs = 'main aaaa\norigin/main bbbb\norigin/HEAD bbbb\n'

    expect(isOnMain({ branch: 'main', head: 'cccc' }, '')).toBe(true)
    expect(isOnMain({ branch: null, head: 'bbbb' }, refs)).toBe(true)
    expect(isOnMain({ branch: null, head: 'aaaa' }, refs)).toBe(true)
    expect(isOnMain({ branch: null, head: 'cccc' }, refs)).toBe(false)
    expect(isOnMain({ branch: null, head: 'cccc' }, '')).toBe(false)
    expect(isOnMain({ branch: 'feat/x', head: 'bbbb' }, refs)).toBe(true)
  })

  test('unreadable gh output is no PRs', async () => {
    expect(parsePullRequests('gh: not logged in')).toEqual([])
    expect(parsePullRequests('{}')).toEqual([])
  })

  test('questions are the list items under the questions heading only', async () => {
    const stateMd = [
      '# State',
      '- in flight: worker on #12',
      '## Open questions',
      '1. **Blocking:** fold #12 into #9? Recommend: no',
      '- Rename the panel?',
      'loose prose line',
      '## Next',
      '- merge #9',
    ].join('\n')

    expect(parseQuestions(stateMd)).toEqual(['Blocking: fold #12 into #9? Recommend: no', 'Rename the panel?'])
    expect(parseQuestions('# State\n- nothing')).toEqual([])
  })

  test('saved for later is the first line of each item under its heading, and questions stay apart', async () => {
    const stateMd = [
      '## Open questions',
      '- Merge #9 first?',
      '## Saved for later',
      '- Dark mode for the panel',
      '  more detail on a continuation line',
      '    - a nested bullet',
      '* **Parked:** retry the importer',
      '2) numbered works too',
      '## Testing now',
      '- Test PR #12',
    ].join('\n')

    expect(parseSavedForLater(stateMd)).toEqual(['Dark mode for the panel', 'Parked: retry the importer', 'numbered works too'])
    expect(parseQuestions(stateMd)).toEqual(['Merge #9 first?'])
    expect(parseSavedForLater('# State\n- nothing')).toEqual([])
  })

  test('the to-do list is the items under the to-do heading in the order written, bullets or numbers', async () => {
    const stateMd = [
      '## Testing now',
      '- #12: a size toggle',
      '## To do',
      '1. Test **#12** on the test checkout: click the size toggle',
      '2. Review and merge #9, then #12',
      '  continuation line',
      '- Answer question 1',
      'loose prose line',
      '## Open questions',
      '- Merge #9 first?',
    ].join('\n')

    expect(parseToDo(stateMd)).toEqual(['Test #12 on the test checkout: click the size toggle', 'Review and merge #9, then #12', 'Answer question 1'])
    expect(parseToDo('## Todo\n- one')).toEqual(['one'])
    expect(parseToDo('### To-do\n- one')).toEqual(['one'])
    expect(parseToDo('## TO DO (user)\n- one')).toEqual(['one'])
    expect(parseToDo('## To do\n\n## Questions\n- x')).toEqual([])
    expect(parseToDo('## Questions\n- what to do next?')).toEqual([])
    expect(parseQuestions(stateMd)).toEqual(['Merge #9 first?'])
  })

  test('the hold list is one line per PR under a Hold heading: #<n>: <reason>, bulleted or plain, in the order written', () => {
    const stateMd = [
      '## Testing now',
      '- #9: not a hold',
      '## Hold',
      '- #9: waiting on #12 to be tested',
      '#12 - wait for the **migration** PR',
      '2. PR #14: user asked to wait',
      '#15',
      'a line that names no PR',
      '## Questions',
      '- #20: not a hold either',
    ].join('\n')

    expect(parseHolds(stateMd)).toEqual([
      { pr: 9, reason: 'waiting on #12 to be tested' },
      { pr: 12, reason: 'wait for the migration PR' },
      { pr: 14, reason: 'user asked to wait' },
      { pr: 15, reason: '' },
    ])
  })

  test('the Hold heading is found by its word at any level, and "On hold" counts; other headings with the letters do not', () => {
    expect(parseHolds('### Hold\n- #1: a')).toEqual([{ pr: 1, reason: 'a' }])
    expect(parseHolds('## On hold\n- #1: a')).toEqual([{ pr: 1, reason: 'a' }])
    expect(parseHolds('## HOLDS\n- #1: a')).toEqual([{ pr: 1, reason: 'a' }])
    expect(parseHolds('## Placeholder\n- #1: a')).toEqual([])
    expect(parseHolds('## Saved for later\n- #1: a')).toEqual([])
    expect(parseHolds('## Hold\n\n## Questions\n- #1: a')).toEqual([])
    expect(parseHolds('')).toEqual([])
  })

  test('a PR held twice keeps the first reason', () => {
    expect(parseHolds('## Hold\n- #1: first\n- #1: second')).toEqual([{ pr: 1, reason: 'first' }])
  })

  test('the testing summary is the first line under its heading, for the PR it names', async () => {
    const written = (line: string) => `# State\n## Testing now\n\n${line}\n- second line\n## Other\n- x`

    expect(testingSummary(written('- a size toggle has been added'), 212)).toBe('a size toggle has been added')
    expect(testingSummary(written('plain **bold** line'), 212)).toBe('plain bold line')
    expect(testingSummary(written('- #212: a size toggle has been added'), 212)).toBe('a size toggle has been added')
    expect(testingSummary(written('- PR #212: a size toggle has been added'), 212)).toBe('a size toggle has been added')
    expect(testingSummary(written('- #211: left over from the PR before'), 212)).toBeNull()
    expect(testingSummary('## Testing now\n## Saved for later\n- x', 212)).toBeNull()
    expect(testingSummary('## Next\n- merge #9', 212)).toBeNull()
  })

  test('the PR the testing line names is its #<n>: or PR #<n>: prefix, or none', async () => {
    const written = (line: string) => `# State\n## Testing now\n\n${line}\n- second line\n## Other\n- x`

    expect(testingPullRequest(written('- #212: a size toggle has been added'))).toBe(212)
    expect(testingPullRequest(written('- **PR #212**: a size toggle has been added'))).toBe(212)
    expect(testingPullRequest(written('- a size toggle has been added'))).toBeNull()
    expect(testingPullRequest('## Testing now\n## Saved for later\n- #3: x')).toBeNull()
    expect(testingPullRequest('## Next\n- merge #9')).toBeNull()
    expect(testingPullRequest('')).toBeNull()
  })

  test('nested case bullets under the testing line are left to the line: the summary and the PR come from its first line', async () => {
    const stateMd = [
      '## Testing now',
      '- #483: the app shell shows its text in English or Dutch',
      '  - Case 1, language switch: Settings > Language; data: none',
      '  - Case 2, encoder count: main window status bar; data: 2 encoders "orch-test-483-*"',
      '## Questions',
      '- Merge #9 first?',
    ].join('\n')

    expect(testingSummary(stateMd, 483)).toBe('the app shell shows its text in English or Dutch')
    expect(testingSummary(stateMd, 12)).toBeNull()
    expect(testingPullRequest(stateMd)).toBe(483)
    expect(parseQuestions(stateMd)).toEqual(['Merge #9 first?'])
  })

  test('the repo root comes from the common git dir, also inside a worktree', async () => {
    expect(repoRootOf('/repo/.git\n')).toBe('/repo')
  })

  test('a snapshot keeps its change time while only the fetch time moves, and takes the fetch time when the content differs', async () => {
    const fresh = {
      repoRoot: '/repo',
      repoName: 'repo',
      testCheckout: null,
      testingSummary: null,
      pullRequests: [],
      worktrees: [],
      holds: [],
      todo: [],
      questions: ['Merge #9 first?'],
      savedForLater: [],
      fetchedAt: 1000,
      errors: [],
    }
    const first = withChangedAt(null, fresh)

    expect(first.changedAt).toBe(1000)
    expect(withChangedAt(first, { ...fresh, fetchedAt: 61_000 }).changedAt).toBe(1000)
    expect(withChangedAt(first, { ...fresh, fetchedAt: 61_000, questions: [] }).changedAt).toBe(61_000)
    expect(withChangedAt(first, { ...fresh, fetchedAt: 61_000, errors: ['gh pr list failed'] }).changedAt).toBe(61_000)
    // A snapshot kept from before the field existed counts its fetch time as its change time.
    const { changedAt: _changedAt, ...old } = first

    expect(withChangedAt(old as never, { ...fresh, fetchedAt: 61_000 }).changedAt).toBe(1000)
  })

  test('the task line is the running task by its active form, with its place in the list', async () => {
    const list = rows('a1', [
      { subject: 'Read plan', activeForm: 'Reading plan', status: 'completed' },
      { subject: 'Scaffold', activeForm: 'Scaffolding', status: 'completed' },
      { subject: 'Tokens', activeForm: 'Writing tokens, app.html, hooks', status: 'in_progress' },
      { subject: 'Contracts', status: 'pending' },
    ])

    expect(taskLineOf(list, 'a1')).toEqual({ current: 'Writing tokens, app.html, hooks', counter: '3/4' })
    // Without an active form the subject stands in; a blank one counts as none.
    expect(taskLineOf(rows('a1', [{ subject: 'Tokens', status: 'in_progress' }]), 'a1')).toEqual({ current: 'Tokens', counter: '1/1' })
    expect(taskLineOf(rows('a1', [{ subject: 'Tokens', activeForm: ' ', status: 'in_progress' }]), 'a1')).toEqual({
      current: 'Tokens',
      counter: '1/1',
    })
  })

  test('with no task running the counter is the done count, and a finished list says done', async () => {
    const between = rows('a1', [
      { subject: 'One', status: 'completed' },
      { subject: 'Two', status: 'pending' },
      { subject: 'Three', status: 'pending' },
    ])
    const finished = rows('a1', [
      { subject: 'One', status: 'completed' },
      { subject: 'Two', status: 'completed' },
    ])

    expect(taskLineOf(between, 'a1')).toEqual({ current: '', counter: '1/3' })
    expect(taskLineOf(finished, 'a1')).toEqual({ current: 'done', counter: '2/2' })
  })

  test('no line without the progress mod, a row for the agent or a list, and none from data of another shape', async () => {
    const some = [{ subject: 'One', status: 'in_progress' }]

    expect(taskLineOf(undefined, 'a1')).toBeNull()
    expect(taskLineOf(null, 'a1')).toBeNull()
    expect(taskLineOf([], 'a1')).toBeNull()
    expect(taskLineOf(rows('a2', some), 'a1')).toBeNull()
    expect(taskLineOf(rows('a1', []), 'a1')).toBeNull()
    expect(taskLineOf({ agents: rows('a1', some) }, 'a1')).toBeNull()
    expect(taskLineOf([null, 'a1', 7, { id: 'a1' }, { id: 'a1', tasks: 'x' }], 'a1')).toBeNull()
    expect(taskLineOf([{ id: 'a1', tasks: [null, 3, 'x'] }], 'a1')).toBeNull()
    // A malformed task is skipped, not a reason to fail the panel.
    expect(taskLineOf([{ id: 'a1', tasks: [null, { subject: 'One', status: 'in_progress' }] }], 'a1')).toEqual({
      current: 'One',
      counter: '1/1',
    })
  })

  test('the change label counts whole minutes, then hours', async () => {
    expect(changedLabel(0)).toBe('changed just now')
    expect(changedLabel(-5000)).toBe('changed just now')
    expect(changedLabel(59_999)).toBe('changed just now')
    expect(changedLabel(60_000)).toBe('changed 1 min ago')
    expect(changedLabel(59 * 60_000 + 59_000)).toBe('changed 59 min ago')
    expect(changedLabel(60 * 60_000)).toBe('changed 1 h ago')
    expect(changedLabel(150 * 60_000)).toBe('changed 2 h ago')
  })
})

/** A `state.md` with every heading the panel reads, each with one item, and handover detail the panel leaves out. */
const ALL_HEADINGS = [
  '## Testing now',
  '- #12: a size toggle',
  '## To do',
  '1. Test #12 on the test checkout',
  '## Hold',
  '- #9: waiting on #12',
  '## Questions',
  '- Merge #9 first?',
  '## In flight',
  '- orch-merge #55: waiting for CI on 1514998',
  '  - handover: the worktree is at /x',
  '## Open PRs',
  '- #12 Panel',
  '## Up next',
  '1. Start the website step',
  '- Then the docs step',
  '## Done (2026-10-22)',
  '- Linux packages merged',
  '## Saved for later',
  '- Dark mode for the panel',
  '## Only you',
  '- Set the repo topics',
].join('\n')

describe('where the user reviews no code', () => {
  test('the one line in orch-project.md says so, and only that exact line', () => {
    expect(isCodeReviewOff('# Project\n\nCode review by the user: no\n')).toBe(true)
    expect(isCodeReviewOff('Code review by the user: no\r\n')).toBe(true)

    for (const other of ['', 'Code review by the user: yes', '- Code review by the user: no', 'Code review by the user: no, for now', 'code review by the user: no']) {
      expect(isCodeReviewOff(other), other).toBe(false)
    }
  })

  test('of each check only its newest run counts, and one that was cancelled has failed, as for orch-merge', () => {
    const run = (name: string, status: string, conclusion: string, startedAt = '2026-12-23T10:00:00Z') => ({ __typename: 'CheckRun', name, workflowName: 'CI', status, conclusion, startedAt })
    const context = (state: string) => ({ __typename: 'StatusContext', context: 'deploy', state })

    expect(checksOf([])).toBe('passed')
    expect(checksOf([run('a', 'COMPLETED', 'SUCCESS'), run('b', 'COMPLETED', 'SKIPPED'), run('c', 'COMPLETED', 'NEUTRAL'), context('SUCCESS')])).toBe('passed')
    expect(checksOf([run('a', 'QUEUED', '')])).toBe('running')
    expect(checksOf([context('PENDING')])).toBe('running')
    expect(checksOf([run('a', 'IN_PROGRESS', ''), run('b', 'COMPLETED', 'FAILURE')])).toBe('failed')
    expect(checksOf([run('a', 'COMPLETED', 'CANCELLED')])).toBe('failed')
    expect(checksOf([context('ERROR')])).toBe('failed')
    expect(checksOf([run('a', 'COMPLETED', 'CANCELLED'), run('a', 'COMPLETED', 'SUCCESS', '2026-12-23T11:00:00Z')])).toBe('passed')
    expect(checksOf([run('a', 'COMPLETED', 'SUCCESS', '2026-12-23T11:00:00Z'), run('a', 'COMPLETED', 'FAILURE')])).toBe('passed')
  })

  test('the checks of a PR are there only when gh was asked for them', () => {
    const [plain] = parsePullRequests(JSON.stringify([{ number: 1 }]))
    const [checked] = parsePullRequests(JSON.stringify([{ number: 1, statusCheckRollup: [] }]))

    expect('checks' in (plain ?? {})).toBe(false)
    expect(checked?.checks).toBe('passed')
  })

  test('a ready PR waits for the merge alone, or first for its hold, the PR below it or its checks', () => {
    const [below, above] = parsePullRequests(JSON.stringify([
      { number: 1, headRefName: 'one', baseRefName: 'main', statusCheckRollup: [] },
      { number: 2, headRefName: 'two', baseRefName: 'one', statusCheckRollup: [{ status: 'IN_PROGRESS' }] },
    ]))
    const open = [below!, above!]

    expect(mergeWaitsFor(below!, open, false)).toBe('merges by itself')
    expect(mergeWaitsFor(above!, open, false)).toBe('waits for #1')
    expect(mergeWaitsFor(above!, [above!], false)).toBe('checks running')
    expect(mergeWaitsFor({ ...below!, checks: 'failed' }, open, false)).toBe('checks failed')
    expect(mergeWaitsFor(above!, open, true)).toBe('on hold')
  })
})

describe('up next and only you parsers', () => {
  test('up next is the items under an Up next heading, in the order written, whatever their bullets', () => {
    expect(parseUpNext('## Up next\n1. Start the website step\n- Then the docs step\n3) **Release** the update\n## Done\n- x')).toEqual([
      'Start the website step',
      'Then the docs step',
      'Release the update',
    ])
  })

  test('the Up next heading is found at any level and in any case, with or without a hyphen, and a note after it does no harm', () => {
    expect(parseUpNext('### up next\n- one')).toEqual(['one'])
    expect(parseUpNext('# UP NEXT\n- one')).toEqual(['one'])
    expect(parseUpNext('## Up-next\n- one')).toEqual(['one'])
    expect(parseUpNext('## Up next (after the reset)\n- one')).toEqual(['one'])
  })

  test('up next keeps the first line of each item and leaves out nested bullets and continuation lines', () => {
    expect(parseUpNext('## Up next\n- one\n  continuation\n    - nested\n- two\n  - detail\n- three')).toEqual(['one', 'two', 'three'])
  })

  test('without an Up next heading, the old Next heading supplies the items, whatever it waits for', () => {
    expect(parseUpNext("## Next (after the reset or the user's go)\n1. one\n- two\n3) three")).toEqual(['one', 'two', 'three'])
    expect(parseUpNext('## Next\n- one')).toEqual(['one'])
    expect(parseUpNext('### next ()\n- one')).toEqual(['one'])
  })

  test('an Up next heading wins over a Next heading, also when it has no items', () => {
    expect(parseUpNext('## Next (after a merge)\n- old\n## Up next\n- new')).toEqual(['new'])
    expect(parseUpNext('## Next (after a merge)\n- old\n## Up next\n\n## Done\n- x')).toEqual([])
  })

  test('no heading, or a heading that only contains "next", is no items', () => {
    expect(parseUpNext('')).toEqual([])
    expect(parseUpNext('## To do\n- one')).toEqual([])
    expect(parseUpNext('## Questions for next week\n- one')).toEqual([])
    expect(parseUpNext('## What is next\n- one')).toEqual([])
    expect(parseUpNext('## Upnext\n- one')).toEqual([])
  })

  test('only you is the items under its heading, empty without it', () => {
    expect(parseOnlyYou('## Only you\n- Set the repo topics\n- **Reboot** the VM\n  detail\n## Up next\n- x')).toEqual(['Set the repo topics', 'Reboot the VM'])
    expect(parseOnlyYou('## Only you (any time)\n1. one')).toEqual(['one'])
    expect(parseOnlyYou('## Up next\n- x')).toEqual([])
    expect(parseOnlyYou('')).toEqual([])
  })

  test('with every heading in one file, each parser reads its own and the existing ones are unchanged', () => {
    expect(parseUpNext(ALL_HEADINGS)).toEqual(['Start the website step', 'Then the docs step'])
    expect(parseOnlyYou(ALL_HEADINGS)).toEqual(['Set the repo topics'])
    expect(parseToDo(ALL_HEADINGS)).toEqual(['Test #12 on the test checkout'])
    expect(parseQuestions(ALL_HEADINGS)).toEqual(['Merge #9 first?'])
    expect(parseHolds(ALL_HEADINGS)).toEqual([{ pr: 9, reason: 'waiting on #12' }])
    expect(parseSavedForLater(ALL_HEADINGS)).toEqual(['Dark mode for the panel'])
    expect(testingSummary(ALL_HEADINGS, 12)).toBe('a size toggle')
  })

  test('the same heading twice: the first one wins', () => {
    expect(parseOnlyYou('## Only you\n- one\n## Only you\n- two')).toEqual(['one'])
    expect(parseUpNext('## Up next\n- a\n## Up next\n- b')).toEqual(['a'])
  })
})

describe('up next and saved for later in next.md', () => {
  const NEXT_MD = '# Next\n\n## Up next\n- Start the website step\n  detail\n- Then the docs step\n\n## Saved for later\n- Dark mode for the panel\n'

  test('both lists come from next.md', () => {
    expect(parseQueue({ nextMd: NEXT_MD, stateMd: '## In flight\n- a job' })).toEqual({
      upNext: ['Start the website step', 'Then the docs step'],
      savedForLater: ['Dark mode for the panel'],
    })
  })

  test('a state.md that still has the headings keeps working, with no next.md', () => {
    expect(parseQueue({ nextMd: '', stateMd: ALL_HEADINGS })).toEqual({
      upNext: ['Start the website step', 'Then the docs step'],
      savedForLater: ['Dark mode for the panel'],
    })
    expect(parseQueue({ nextMd: '', stateMd: '## Next (after the reset)\n- one' }).upNext).toEqual(['one'])
  })

  test('items in both files are all there, those of next.md first and each once', () => {
    const stateMd = '## Up next\n- Then the docs step\n- Written here by habit\n## Saved for later\n- Another idea'

    expect(parseQueue({ nextMd: NEXT_MD, stateMd })).toEqual({
      upNext: ['Start the website step', 'Then the docs step', 'Written here by habit'],
      savedForLater: ['Dark mode for the panel', 'Another idea'],
    })
  })
})

describe('accept again', () => {
  test('one line per PR under the heading: #<n>: <why>, plain, bulleted or numbered, in the order written', () => {
    const stateMd = [
      '## Hold',
      '- #9: not this one',
      '## Accept again',
      '- #55: merge refused, retry',
      '#12 - gh would not merge',
      '2. PR #14: draft again',
      '#15',
      'a line that names no PR',
      '## Questions',
      '- #20: not this one either',
    ].join('\n')

    expect(parseAcceptAgain(stateMd)).toEqual([
      { pr: 55, reason: 'merge refused, retry' },
      { pr: 12, reason: 'gh would not merge' },
      { pr: 14, reason: 'draft again' },
      { pr: 15, reason: '' },
    ])
  })

  test('a PR named twice keeps its first line, a line without a PR is ignored, and no heading gives no lines', () => {
    expect(parseAcceptAgain('## Accept again\n- #1: first\n- #1: second\n- nothing here')).toEqual([{ pr: 1, reason: 'first' }])
    expect(parseAcceptAgain('## Accept again\n\n## Questions\n- #1: a')).toEqual([])
    expect(parseAcceptAgain('')).toEqual([])
    expect(parseAcceptAgain('## Hold\n- #1: a')).toEqual([])
  })

  test('the heading is found at any level and in any case, and only by its two words', () => {
    expect(parseAcceptAgain('### accept again\n- #1: a')).toEqual([{ pr: 1, reason: 'a' }])
    expect(parseAcceptAgain('## Accept again (retry)\n- #1: a')).toEqual([{ pr: 1, reason: 'a' }])
    expect(parseAcceptAgain('## Accept\n- #1: a')).toEqual([])
    expect(parseAcceptAgain('## Again\n- #1: a')).toEqual([])
  })

  test('it does not collide with To do, Hold, Questions, Done, Up next, Next or In flight, nor they with it', () => {
    const stateMd = [
      '## To do',
      '1. Test #12',
      '## Hold',
      '- #9: waiting on #12',
      '## Accept again',
      '- #55: merge refused, retry',
      '## Questions',
      '- Merge #9 first?',
      '## In flight',
      '- orch-merge #55: waiting for CI',
      '## Up next',
      '- Start the website step',
      '## Done (2026-10-22)',
      '- Linux packages merged',
    ].join('\n')

    expect(parseAcceptAgain(stateMd)).toEqual([{ pr: 55, reason: 'merge refused, retry' }])
    expect(parseToDo(stateMd)).toEqual(['Test #12'])
    expect(parseHolds(stateMd)).toEqual([{ pr: 9, reason: 'waiting on #12' }])
    expect(parseQuestions(stateMd)).toEqual(['Merge #9 first?'])
    expect(parseUpNext(stateMd)).toEqual(['Start the website step'])
  })
})

describe('agent count', () => {
  test('the Agents line above the first heading is a count or edge, any case, with text after it', () => {
    expect(parseAgentLimit('Agents: 5\n## To do\n- one')).toBe(5)
    expect(parseAgentLimit('Paused for the usage cap: 5-hour at 96%, cap 100%, resets 18:00.\nagents: 12 at once\n## To do')).toBe(12)
    expect(parseAgentLimit('Agents: Edge (since 2026-12-10)\n## To do')).toBe('edge')
  })

  test('no line, a line under a heading, zero or another value is no setting', () => {
    expect(parseAgentLimit('')).toBeNull()
    expect(parseAgentLimit('## To do\n- one')).toBeNull()
    expect(parseAgentLimit('## Notes\nAgents: 5')).toBeNull()
    expect(parseAgentLimit('Agents: 0\n## To do')).toBeNull()
    expect(parseAgentLimit('Agents: many\n## To do')).toBeNull()
    expect(parseAgentLimit('Agents: edgewise\n## To do')).toBeNull()
  })

  test('the Running count is the agents at work, out of the count or marked edge', () => {
    expect(agentCountOf(3, null)).toBe('3')
    expect(agentCountOf(3, 5)).toBe('3/5')
    expect(agentCountOf(7, 5)).toBe('7/5')
    expect(agentCountOf(4, 'edge')).toBe('4, edge')
  })
})

/** Two test groups under Testing now, as the orchestrator writes them; the headings after them are read as before. */
const GROUPS_MD = [
  '## Testing now',
  '### Group: Deck loading',
  'PRs: #588@6e85867ab12c, #590@5667ccf9d01a',
  '- #588: a load replaces the song of a playing deck',
  '  - Case 1, load onto a playing deck: Deck A playing; data: 2 songs "orch-test-588-*"',
  '- #590: **Shift**-drop replaces the song, and the refusal says so (changed)',
  '  - Case 2, Shift-drop onto a playing deck: Deck B playing; data: none (changed)',
  '  - Case 3, plain drop is refused: Deck B playing; data: none',
  '### Group: Hold the volume',
  '- PRs: #600@9aadfe5',
  '- #600: the volume fader has the marks of a mixing desk',
  '## Hold',
  '- #9: waiting on #12',
  '## To do',
  '1. Test the group Deck loading',
].join('\n')

describe('the cases of the testing line', () => {
  test('are the bullets nested under it, those of the groups left out', () => {
    const line = ['## Testing now', '- #12: the basket keeps its items', '  - Case 1, an order: the shop; data: none', '  - Case 2, a **late** payment: the shop (changed)', '### Group: Search', 'PRs: #13@aaaa', '- #13: search', '  - Case 3, a word: search', '## To do', '- Something', '  - with a detail'].join('\n')

    expect(parseTestingCases(line)).toEqual([
      { text: 'Case 1, an order: the shop; data: none', isChanged: false },
      { text: 'Case 2, a late payment: the shop', isChanged: true },
    ])
  })

  test('are none without nested bullets, a line or the heading', () => {
    expect(['', '## Testing now\n- #12: the basket', '## Testing now\n### Group: Search\nPRs: #13@aaaa\n- #13: search\n  - Case 3, a word: search', '- #12: x\n  - Case 1'].map(parseTestingCases)).toEqual([[], [], [], []])
  })
})

describe('test groups', () => {
  test('each Group heading under Testing now is a group: its title, its PRs with the head the combination holds, its features with their cases', () => {
    expect(parseTestGroups(GROUPS_MD)).toEqual([
      {
        title: 'Deck loading',
        pullRequests: [
          { number: 588, sha: '6e85867ab12c' },
          { number: 590, sha: '5667ccf9d01a' },
        ],
        features: [
          {
            text: '#588: a load replaces the song of a playing deck',
            isChanged: false,
            cases: [{ text: 'Case 1, load onto a playing deck: Deck A playing; data: 2 songs "orch-test-588-*"', isChanged: false }],
          },
          {
            text: '#590: Shift-drop replaces the song, and the refusal says so',
            isChanged: true,
            cases: [
              { text: 'Case 2, Shift-drop onto a playing deck: Deck B playing; data: none', isChanged: true },
              { text: 'Case 3, plain drop is refused: Deck B playing; data: none', isChanged: false },
            ],
          },
        ],
      },
      {
        title: 'Hold the volume',
        pullRequests: [{ number: 600, sha: '9aadfe5' }],
        features: [{ text: '#600: the volume fader has the marks of a mixing desk', isChanged: false, cases: [] }],
      },
    ])
  })

  test('a Group heading is no heading of its own for the other parsers: a title with their words leaves them as they were', () => {
    expect(parseHolds(GROUPS_MD)).toEqual([{ pr: 9, reason: 'waiting on #12' }])
    expect(parseToDo(GROUPS_MD)).toEqual(['Test the group Deck loading'])
    expect(parseQuestions('## Testing now\n### Group: Questions pane\nPRs: #3@abcd\n- #3: x\n## Questions\n- real one')).toEqual(['real one'])
  })

  test('the single-PR line still works before the groups, and with only groups there is no single-PR line', () => {
    const both = ['## Testing now', '- #12: a size toggle', '### Group: Deck loading', 'PRs: #588@6e85867', '- #588: a load'].join('\n')

    expect(testingSummary(both, 12)).toBe('a size toggle')
    expect(parseTestGroups(both).map(group => group.title)).toEqual(['Deck loading'])
    expect(testingSummary(GROUPS_MD, 588)).toBeNull()
    expect(testingPullRequest(GROUPS_MD)).toBeNull()
  })

  test('a group without a PRs line is left out, and a file without groups has none', () => {
    expect(parseTestGroups('## Testing now\n### Group: Nothing yet\n- a feature\n### Group: One\nPRs: #1@abcd')).toEqual([
      { title: 'One', pullRequests: [{ number: 1, sha: 'abcd' }], features: [] },
    ])
    expect(parseTestGroups(STATE_SINGLE)).toEqual([])
    expect(parseTestGroups('')).toEqual([])
  })

  test('a Group heading outside Testing now is no test group', () => {
    expect(parseTestGroups('## Notes\n### Group: Deck loading\nPRs: #588@6e85867\n## Testing now\n- #12: x')).toEqual([])
  })

  test('the group on the test checkout is the one with a PR the checkout tests, alone or in a local merge', () => {
    const groups = parseTestGroups(GROUPS_MD)
    const pr = (number: number) => ({ number, title: '', url: '', isDraft: true, headRefName: '', baseRefName: 'main', headRefOid: '', reviewDecision: '' })
    const checkout = { branch: null, head: 'eeee', isOnMain: false }

    expect(groupOnCheckout(groups, { ...checkout, pullRequest: pr(590), testedTogether: [pr(588), pr(590)] })?.title).toBe('Deck loading')
    expect(groupOnCheckout(groups, { ...checkout, pullRequest: pr(600) })?.title).toBe('Hold the volume')
    expect(groupOnCheckout(groups, { ...checkout, pullRequest: pr(12) })).toBeUndefined()
    expect(groupOnCheckout(groups, { ...checkout, isOnMain: true, pullRequest: null })).toBeUndefined()
    expect(groupOnCheckout(groups, null)).toBeUndefined()
  })

  test('the open PRs of a group are the ones of its PRs line that are in the list, in the group\'s order, whatever head they have now', () => {
    const group = parseTestGroups(GROUPS_MD)[0]
    const pr = (number: number, headRefOid: string) => ({ number, title: '', url: '', isDraft: true, headRefName: '', baseRefName: 'main', headRefOid, reviewDecision: '' })

    expect(group).toBeDefined()
    expect(openPullRequestsOfGroup(group!, [pr(590, 'new590'), pr(12, 'a'), pr(588, 'new588')]).map(item => item.number)).toEqual([588, 590])
    expect(openPullRequestsOfGroup(group!, [pr(590, 'new590')]).map(item => item.number)).toEqual([590])
    expect(openPullRequestsOfGroup(group!, [pr(12, 'a')])).toEqual([])
    expect(openPullRequestsOfGroup(group!, [])).toEqual([])
  })
})

const STATE_SINGLE = ['## Testing now', '- #483: the app shell shows its text in English or Dutch', '  - Case 1, language switch: Settings > Language; data: none'].join('\n')
