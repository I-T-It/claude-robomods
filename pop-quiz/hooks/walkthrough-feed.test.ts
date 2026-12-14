import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { GENERATOR, WALKTHROUGH_CHANCE } from './quiz'

const DAY = 24 * 60 * 60 * 1000
const NOW = 100 * DAY
const USAGE = { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const TYPED = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 160 } } as const
const SOURCE = `<?php\n\nfinal class Source\n{\n${'    // does one thing in the system, in one place\n'.repeat(20)}}\n`
const TRACKED = ['app/Actions/PetitionCreateAction.php', 'app/Http/Foo.php']
const FOLDER = '/repo/.ai/walkthroughs'

/** A map as the walkthrough mod writes it, with one stop. */
function mapOf(title: string, file: string): string {
  return [
    `# Walkthrough: ${title}`,
    'Target: #12 · base aaaaaaa · head bbbbbbb · 2026-10-15',
    '## Summary',
    'Adds a thing.',
    '## Map',
    `- \`${file}\`: the thing`,
    '## Stops',
    `### 1. ${title}`,
    `Where: ${file}:10`,
    'Why: It is where the thing starts.',
    `Explained in ${file}:10.`,
    '## Flags',
    '## Questions',
    '',
  ].join('\n')
}

type Disk = {
  /** The maps in the folder, by name; `age` is how long ago each was written. */
  maps?: Record<string, { text: string; age: number }>
  /** The folder is not there. */
  isFolderMissing?: boolean
  /** Reading a map fails. */
  isUnreadable?: boolean
}

/** A session in `/repo` with tracked files and a disk of maps; returns what the generator was asked and what was read. */
async function host(on: On, disk: Disk, options: Record<string, unknown> = {}) {
  const clock = mock.clock(on)
  mock.store(on, options)
  const prompts: string[] = []
  const listed: string[] = []
  const read: string[] = []

  on('session.root', () => ({ value: '/repo' }))
  on('process.run', (_$, e) => {
    const command = e.argv.join(' ')
    const stdout = command.includes('rev-parse') ? '/repo\n' : command.includes('ls-files') ? `${TRACKED.join('\n')}\n` : ''

    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.list', (_$, e) => {
    listed.push(String(e.path))

    if (disk.isFolderMissing === true || disk.maps === undefined) {
      return { deny: 'ENOENT' }
    }

    return {
      value: [
        { name: '.gitignore', kind: 'file', size: 2, mtimeMs: NOW - DAY, isLink: false },
        ...Object.entries(disk.maps).map(([name, map]) => ({ name, kind: 'file' as const, size: map.text.length, mtimeMs: NOW - map.age, isLink: false })),
      ],
    }
  })
  on('fs.read', (_$, e) => {
    const path = String(e.path)

    read.push(path)

    if (path.startsWith(`${FOLDER}/`)) {
      const map = disk.maps?.[path.slice(FOLDER.length + 1)]

      return disk.isUnreadable === true || map === undefined ? { deny: 'ENOENT' } : { value: map.text }
    }

    return TRACKED.some(file => path === `/repo/${file}`) ? { value: SOURCE } : { deny: 'missing' }
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('model.complete', (_$, e) => {
    prompts.push(e.system === GENERATOR ? e.prompt : '')

    return {
      value: {
        isAnswered: true,
        usage: USAGE,
        text: '{"topic": "The thing", "question": "What starts the thing?", "answer": "The route.", "explanation": "…"}',
      },
    }
  })

  await clock.set(NOW)

  return { clock, prompts, listed, read }
}

async function ask($: Engine, clock: { advance: (ms: number) => Promise<void> }) {
  await $.command.run({ command: 'quiz', args: '', ...TYPED })
  await clock.advance(5)
}

test('with a recent map, the generator is handed one of its stops and the stop\'s file', async ($, on) => {
  const { clock, prompts, read } = await host(on, { maps: { 'pr-12.md': { text: mapOf('The Foo route', 'app/Http/Foo.php'), age: 2 * DAY } } }, { walkthroughChance: 1 })

  await ask($, clock)

  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toContain('The Foo route')
  expect(prompts[0]).toContain('Where: app/Http/Foo.php:10')
  expect(prompts[0]).toContain('Why: It is where the thing starts.')
  expect(prompts[0]).toContain('File: app/Http/Foo.php')
  expect(read).toContain('/repo/app/Http/Foo.php')
})

test('the newest map is the one used', async ($, on) => {
  const { clock, prompts } = await host(
    on,
    {
      maps: {
        'pr-3.md': { text: mapOf('The older stop', 'app/Actions/PetitionCreateAction.php'), age: 9 * DAY },
        'pr-4.md': { text: mapOf('The newer stop', 'app/Http/Foo.php'), age: 2 * DAY },
      },
    },
    { walkthroughChance: 1 },
  )

  await ask($, clock)

  expect(prompts[0]).toContain('The newer stop')
  expect(prompts[0]).not.toContain('The older stop')
})

test('a stop whose file is not in this checkout still gets its question, from the stop alone', async ($, on) => {
  const { clock, prompts } = await host(on, { maps: { 'pr-12.md': { text: mapOf('A deleted thing', 'app/Gone.php'), age: DAY } } }, { walkthroughChance: 1 })

  await ask($, clock)

  expect(prompts[0]).toContain('A deleted thing')
  expect(prompts[0]).toContain('File: app/Gone.php')
})

test('a map older than 14 days is not used, and today\'s picker asks', async ($, on) => {
  const { clock, prompts } = await host(on, { maps: { 'pr-12.md': { text: mapOf('The stale stop', 'app/Http/Foo.php'), age: 15 * DAY } } }, { walkthroughChance: 1 })

  await ask($, clock)

  expect(prompts).toHaveLength(1)
  expect(prompts[0]).not.toContain('The stale stop')
  expect(prompts[0]).toMatch(/File: app\/(Actions\/PetitionCreateAction|Http\/Foo)\.php/)
})

test('without a walkthroughs folder, today\'s picker asks', async ($, on) => {
  const { clock, prompts, listed } = await host(on, { isFolderMissing: true }, { walkthroughChance: 1 })

  await ask($, clock)

  expect(listed).toEqual([FOLDER])
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).not.toContain('Walkthrough stop')
})

test('an unreadable map falls back to today\'s picker', async ($, on) => {
  const { clock, prompts } = await host(
    on,
    { maps: { 'pr-12.md': { text: mapOf('Hidden', 'app/Http/Foo.php'), age: DAY } }, isUnreadable: true },
    { walkthroughChance: 1 },
  )

  await ask($, clock)

  expect(prompts).toHaveLength(1)
  expect(prompts[0]).not.toContain('Walkthrough stop')
})

test('a map with no stops falls back to today\'s picker', async ($, on) => {
  const { clock, prompts } = await host(on, { maps: { 'pr-12.md': { text: '# Walkthrough: empty\n## Stops\n', age: DAY } } }, { walkthroughChance: 1 })

  await ask($, clock)

  expect(prompts).toHaveLength(1)
  expect(prompts[0]).not.toContain('Walkthrough stop')
})

test('with the chance at 0 the maps are not even looked at', async ($, on) => {
  const { clock, prompts, listed } = await host(on, { maps: { 'pr-12.md': { text: mapOf('The Foo route', 'app/Http/Foo.php'), age: DAY } } }, { walkthroughChance: 0 })

  await ask($, clock)

  expect(listed).toEqual([])
  expect(prompts[0]).not.toContain('The Foo route')
})

// The dice cannot be set from here, so count: 36 quizzes on their own, each in a session of its own, about 12 about the stop.
// Always or never would miss that range, and a fair roll misses it about once in two million runs.
const QUIZZES = 36
const aboutStop: boolean[] = []

for (let quiz = 1; quiz <= QUIZZES; quiz += 1) {
  test(`by default one quiz in three is about a stop (quiz ${quiz} of ${QUIZZES})`, async ($, on) => {
    const { clock, prompts } = await host(on, { maps: { 'pr-12.md': { text: mapOf('The Foo route', 'app/Http/Foo.php'), age: DAY } } })

    await ask($, clock)
    aboutStop.push(prompts[0]?.includes('The Foo route') === true)
  })
}

test('by default one quiz in three is about a stop', async () => {
  const about = aboutStop.filter(Boolean).length

  expect(WALKTHROUGH_CHANCE).toBe(1 / 3)
  expect(aboutStop).toHaveLength(QUIZZES)
  expect(about).toBeGreaterThanOrEqual(1)
  expect(about).toBeLessThanOrEqual(30)
})
