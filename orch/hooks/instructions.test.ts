import { describe, expect, test } from 'claude-code/testing'

import { importsOf, instructionPathsOf, isInstructionBlock, normalizeText } from './instructions'

describe('instruction paths', () => {
  test('the user file, then each directory from the working directory up, then the repo root', async () => {
    const paths = instructionPathsOf('/home/me/proj/sub', '/home/me/proj', '/home/me', undefined)

    expect(paths[0]).toBe('/home/me/.claude/CLAUDE.md')
    expect(paths).toContain('/home/me/proj/sub/CLAUDE.md')
    expect(paths).toContain('/home/me/proj/CLAUDE.local.md')
    expect(paths).toContain('/home/me/proj/.claude/CLAUDE.md')
    expect(paths).toContain('/home/me/CLAUDE.md')
    expect(paths).toContain('/CLAUDE.md')
    expect(paths).toContain('/home/me/proj/AGENTS.md')
    expect(new Set(paths).size).toBe(paths.length)
  })

  test('CLAUDE_CONFIG_DIR replaces ~/.claude, and no home leaves the user file out', async () => {
    expect(instructionPathsOf('/r', null, '/home/me', '/cfg')[0]).toBe('/cfg/CLAUDE.md')
    expect(instructionPathsOf('/r', null, undefined, undefined)[0]).toBe('/r/CLAUDE.md')
  })

  test('a worktree and the repo root are both searched', async () => {
    const paths = instructionPathsOf('/repo/.claude/worktrees/a1', '/repo', undefined, undefined)

    expect(paths).toContain('/repo/.claude/worktrees/a1/CLAUDE.md')
    expect(paths).toContain('/repo/CLAUDE.md')
  })
})

describe('imports', () => {
  test('relative, absolute and home paths are followed; code, addresses, a bare name and a parenthesised path are not', async () => {
    const text = [
      'See @docs/rules.md and @./local.md, also @/etc/shared.md and @~/notes/me.md.',
      'Mail me@example.com, or use `@not/this.md` or',
      '```',
      '@nor/this.md',
      '```',
      '@plain and (@wrapped/in.md).',
    ].join('\n')

    expect(importsOf(text, '/repo/CLAUDE.md', '/home/me')).toEqual([
      '/repo/docs/rules.md',
      '/repo/local.md',
      '/etc/shared.md',
      '/home/me/notes/me.md',
    ])
  })

  test('~ without a home is dropped', async () => {
    expect(importsOf('@~/a.md', '/repo/CLAUDE.md', undefined)).toEqual([])
  })
})

describe('instruction block', () => {
  const FILE = normalizeText('# Notes\n\nNever   restart the shared CONTAINER.\nTell the orchestrator instead.\n\nSecond paragraph here.')

  test('whole text in the file, whatever its case and whitespace', async () => {
    expect(isInstructionBlock('never restart the shared container.\ntell the orchestrator   instead.', [FILE])).toBe(true)
  })

  test('every line in the file, though the block puts them in another order', async () => {
    expect(isInstructionBlock('Second paragraph here.\nNever restart the shared container.', [FILE])).toBe(true)
  })

  test('a line the file does not have makes it the orchestrator\'s own', async () => {
    expect(isInstructionBlock('Never restart the shared container.\nAlso drop the cache.', [FILE])).toBe(false)
    expect(isInstructionBlock('', [FILE])).toBe(false)
    expect(isInstructionBlock('Never restart the shared container.', [])).toBe(false)
  })
})
