import { describe, expect, test } from 'claude-code/testing'
import type { EngineInterface } from 'claude-code'

import { BASE, DAY, tourOf, walkOf } from './fixtures'
import { deltaSection, mapPathOf, mapText, writeMap } from './map'

const WALK = walkOf(tourOf(), {
  flags: [{ stopId: 'S1', text: 'missing auth' }],
  qa: { S1: [{ q: 'Where is it called?', a: 'From routes/web.php:2.\nAnd nowhere else.' }] },
})
const TOUR = tourOf()

const FULL = [
  '# Walkthrough: Foo route',
  'Target: #12 · base aaaaaaa · head bbbbbbb · 2026-10-15',
  '## Summary',
  'Adds the /foo route.',
  '## Map',
  '- `routes/web.php`: routes',
  '## Stops',
  '### 1. The route',
  'Where: routes/web.php:2, app/Http/Foo.php:10',
  'Why: Where a request enters.',
  'See routes/web.php:2.',
  '### 2. Also changed',
  'Where: app/Http/Foo.php:10, app/Http/Foo.php:41',
  'Why: Changes the tour did not cover.',
  '## Flags',
  '- The route (routes/web.php:2): missing auth',
  '## Questions',
  '- Q: Where is it called? (stop 1, The route)',
  '  A: From routes/web.php:2.',
  '  And nowhere else.',
  '',
].join('\n')

const MAP = '/repo/.ai/walkthroughs/pr-12.md'
const IGNORE = '/repo/.ai/walkthroughs/.gitignore'

/** The plugin's `$` as far as the map writer reaches it: a file system in memory. */
function disk(files: Record<string, string>): EngineInterface {
  return {
    fs: {
      exists: async (path: string) => path in files,
      read: async (path: string) => {
        if (!(path in files)) {
          throw new Error('ENOENT')
        }

        return files[path] ?? ''
      },
      write: async (path: string, text: string) => {
        files[path] = text
      },
    },
  } as unknown as EngineInterface
}

describe('map', () => {
  test('the map file has the stable format pop-quiz reads', async () => {
    expect(mapText(TOUR, WALK, DAY)).toBe(FULL)
    expect(mapPathOf(TOUR, DAY)).toBe(MAP)
  })

  test('a delta walk appends a dated section and keeps the earlier stops', async () => {
    const files: Record<string, string> = { [MAP]: FULL, [IGNORE]: '*\n' }
    const delta = tourOf({ deltaFrom: BASE, base: BASE, head: 'c'.repeat(40), summary: 'Adds a guard.' })
    const walk = walkOf(delta)

    expect(deltaSection(delta, walk, DAY)).toContain('## Walk 2026-10-15 (delta aaaaaaa..ccccccc)')

    await writeMap(disk(files), delta, walk, DAY)

    const text = files[MAP] ?? ''

    expect(text.startsWith(FULL)).toBe(true)
    expect(text).toContain('## Walk 2026-10-15 (delta aaaaaaa..ccccccc)\nAdds a guard.\n### 1. The route\nWhere: routes/web.php:2')
    expect(text.match(/^### 1\. /gm)).toHaveLength(2)
  })

  test('a full walk of the same target writes the file anew', async () => {
    const files: Record<string, string> = { [MAP]: 'old', [IGNORE]: '*\n' }

    expect(await writeMap(disk(files), TOUR, WALK, DAY)).toBe(MAP)
    expect(files[MAP]).toBe(FULL)
  })

  test('a .gitignore holding * is written when the folder has none', async () => {
    const files: Record<string, string> = {}

    await writeMap(disk(files), TOUR, WALK, DAY)

    expect(files[IGNORE]).toBe('*\n')
    expect(files[MAP]).toBe(FULL)
  })

  test('a .gitignore already there is left alone', async () => {
    const files: Record<string, string> = { [IGNORE]: '# mine\n*.md\n' }

    await writeMap(disk(files), TOUR, WALK, DAY)

    expect(files[IGNORE]).toBe('# mine\n*.md\n')
  })

  test('a wip map is dated, and its head is the working tree', async () => {
    const tour = tourOf({ target: { kind: 'wip' }, label: 'wip', head: 'worktree' })

    expect(mapPathOf(tour, DAY)).toBe('/repo/.ai/walkthroughs/wip-2026-10-15.md')
    expect(mapText(tour, walkOf(tour), DAY)).toContain('Target: wip · base aaaaaaa · head worktree · 2026-10-15')
  })
})
