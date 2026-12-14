import { describe, expect, test } from 'claude-code/testing'

import { hunkIndex, isHiddenPath, parseDiff } from './diff'
import { DIFF } from './fixtures'

describe('diff', () => {
  test('a multi-file diff gives each file and hunk with the right numbers', async () => {
    const { files, hunks } = parseDiff(DIFF)

    expect(files.map(file => [file.path, file.status, file.hunkIds, file.additions, file.deletions])).toEqual([
      ['app/Http/Foo.php', 'modified', ['H1', 'H2'], 4, 2],
      ['routes/web.php', 'added', ['H3'], 2, 0],
      ['old.txt', 'deleted', ['H4'], 0, 1],
      ['moved.txt', 'renamed', ['H5'], 1, 0],
      ['logo.png', 'binary', [], 0, 0],
      ['two words.txt', 'added', ['H6'], 1, 0],
      ['package-lock.json', 'modified', ['H7'], 1, 1],
      ['gen/api.ts', 'modified', ['H8'], 1, 1],
    ])
    expect(files[3]?.oldPath).toBe('one.txt')
    expect(hunks.H1).toEqual({
      id: 'H1',
      path: 'app/Http/Foo.php',
      oldStart: 10,
      oldLines: 3,
      newStart: 10,
      newLines: 4,
      text: '@@ -10,3 +10,4 @@ final class Foo\n a\n-b\n+B\n+c\n d',
    })
    expect(hunks.H2).toMatchObject({ oldStart: 40, oldLines: 1, newStart: 41, newLines: 2 })
    expect(hunks.H4).toMatchObject({ oldStart: 1, oldLines: 1, newStart: 0, newLines: 0 })
    expect(hunks.H5?.text).toBe('@@ -1,2 +1,3 @@\n a\n b\n+c\n\\ No newline at end of file')
  })

  test('lockfiles, build output, minified, vendored, snapshot, generated and binary files are hidden', async () => {
    const { files } = parseDiff(DIFF)

    expect(files.filter(file => file.isHidden).map(file => file.path)).toEqual(['logo.png', 'package-lock.json', 'gen/api.ts'])

    for (const path of ['yarn.lock', 'composer.lock', 'pnpm-lock.yaml', 'dist/app.js', 'web/build/x.css', 'vendor/a/b.php', 'node_modules/x/i.js', 'public/app.min.js', 'x.min.css', 'src/__snapshots__/a.snap', 'a.test.ts.snap']) {
      expect(isHiddenPath(path)).toBe(true)
    }

    for (const path of ['app/Http/Foo.php', 'src/builder.ts', 'docs/minimal.md', 'lock.ts']) {
      expect(isHiddenPath(path)).toBe(false)
    }
  })

  test('an empty diff gives no files', async () => {
    expect(parseDiff('')).toEqual({ files: [], hunks: {} })
    expect(parseDiff('\n')).toEqual({ files: [], hunks: {} })
  })

  test('the hunk index lists visible hunks, and switches to one line per file above the limit', async () => {
    const { files, hunks } = parseDiff(DIFF)
    const index = hunkIndex(files, hunks)

    expect(index).toContain('H1 app/Http/Foo.php +10..13 (+2 -1) b')
    expect(index).toContain('H3 routes/web.php +1..2 (+2 -0) <?php')
    expect(index).toContain('H4 old.txt +0..0 (+0 -1) gone')
    expect(index).not.toContain('package-lock')
    expect(index).not.toContain('gen/api.ts')
    expect(index).not.toContain('logo.png')

    const perFile = hunkIndex(files, hunks, 3)

    expect(perFile).toContain('F1 app/Http/Foo.php (+4 -2, 2 hunks)')
    expect(perFile).toContain('F2 routes/web.php (+2 -0, 1 hunk)')
    expect(perFile).not.toContain('H1')
    expect(perFile).not.toContain('package-lock')
  })
})
