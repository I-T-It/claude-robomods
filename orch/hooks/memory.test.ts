import { describe, expect, test } from 'claude-code/testing'

import { lateContextOf, memoryStartOf, migrationsContextOf, newerContextOf, tidiedToast, tidyContextOf, uncopiedContextOf } from './memory'

const ROOT = '/home/me/.claude/mods/orch'

describe('what orch-memory start answers', () => {
  test('no output is nothing to say', () => {
    expect(memoryStartOf({ exitCode: 0, stdout: '', stderr: '' })).toEqual({ kind: 'nothing' })
  })

  test('open migrations come with the copy, in their order', () => {
    const stdout = 'copy /repo/.ai/orchestrator/archive/before-0001-one\nopen /mods/orch/migrations/0001-one.md\nopen /mods/orch/migrations/0002-two.md\n'

    expect(memoryStartOf({ exitCode: 0, stdout, stderr: '' })).toEqual({
      kind: 'open',
      copy: '/repo/.ai/orchestrator/archive/before-0001-one',
      migrations: ['/mods/orch/migrations/0001-one.md', '/mods/orch/migrations/0002-two.md'],
    })
  })

  test('a name this mod does not have', () => {
    expect(memoryStartOf({ exitCode: 0, stdout: 'newer 0099-later\nnewer 0100-more\n', stderr: '' })).toEqual({ kind: 'newer', names: ['0099-later', '0100-more'] })
  })

  test('a copy that failed names no migration', () => {
    expect(memoryStartOf({ exitCode: 1, stdout: 'problem the copy could not be made: disk full\n', stderr: '' })).toEqual({
      kind: 'uncopied',
      why: 'the copy could not be made: disk full',
    })
  })

  test('what the tidy moved', () => {
    expect(memoryStartOf({ exitCode: 0, stdout: 'moved 3 log entries of 2026-02 to archive/log-2026-02.md\n', stderr: '' })).toEqual({
      kind: 'tidied',
      moved: ['3 log entries of 2026-02 to archive/log-2026-02.md'],
    })
  })

  test('a check that failed says why: no python3, or a crash', () => {
    expect(memoryStartOf({ exitCode: 1, stdout: '', stderr: 'not supported here: python3\nmore' })).toEqual({ kind: 'failed', why: 'not supported here: python3' })
    expect(memoryStartOf({ exitCode: 1, stdout: '', stderr: '' })).toEqual({ kind: 'failed', why: 'no reason given' })
  })

  test('no answer in time is no proof that the files are in order', () => {
    expect(memoryStartOf(null)).toEqual({ kind: 'late' })
  })

  test('other output is ignored', () => {
    expect(memoryStartOf({ exitCode: 0, stdout: '[{"number":30}]\n', stderr: '' })).toEqual({ kind: 'nothing' })
  })
})

describe('what the model is told', () => {
  test('the open migrations with their paths, the copy and the rules to read, before anything else', () => {
    const text = migrationsContextOf(ROOT, { copy: '/repo/copy', migrations: ['/m/0001-one.md', '/m/0002-two.md'] })

    expect(text).toContain('/m/0001-one.md, /m/0002-two.md')
    expect(text).toContain('/repo/copy')
    expect(text).toContain(`${ROOT}/rules/upkeep.md`)
    expect(text).toContain('Before the sweep')
  })

  test('without a copy: no migration, and nothing written in the folder', () => {
    const text = uncopiedContextOf(ROOT, 'the copy could not be made: disk full')

    expect(text).toContain('disk full')
    expect(text).toContain('Change nothing in .ai/orchestrator/')
  })

  test('a newer mod: change nothing, and tell the user to update', () => {
    const text = newerContextOf(['0099-later'])

    expect(text).toContain('0099-later')
    expect(text).toContain('Change nothing in .ai/orchestrator/')
    expect(text).toContain('claude plugin')
  })

  test('a check that took too long: run it yourself, before you read the files', () => {
    const text = lateContextOf(ROOT, '/repo')

    expect(text).toContain(`${ROOT}/bin/orch-memory start /repo`)
    expect(text).toContain('Before the sweep')
  })

  test('/orch tidy names its steps', () => {
    expect(tidyContextOf(ROOT)).toContain(`"/orch tidy", in ${ROOT}/rules/upkeep.md`)
  })
})

test('the toast says the first thing that was moved, and how many more', () => {
  expect(tidiedToast(['a to b'])).toBe('orch tidied its files: a to b')
  expect(tidiedToast(['a to b', 'c to d', 'e to f'])).toBe('orch tidied its files: a to b, and 2 more (log.md has them)')
})
