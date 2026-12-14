/**
 * The instruction files (CLAUDE.md and its kin) that apply to a working directory. A brief block that is
 * their text is the project's own instructions, which every agent loads anyway, so the candidate detector
 * never counts it ([candidates.ts]). Pure helpers: the caller reads the files.
 */

/** How deep an `@import` chain is followed, and how many files are read in all. */
export const MAX_IMPORT_DEPTH = 5
export const MAX_INSTRUCTION_FILES = 40

/** The instruction files kept in a directory (the repo's, a parent's or a worktree's). */
const FILES_IN_DIR = ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md', 'AGENTS.md']

function ancestorsOf(dir: string): string[] {
  const parts = dir.replace(/\/+$/, '').split('/')
  const dirs: string[] = []

  for (let length = parts.length; length >= 1; length--) {
    dirs.push(parts.slice(0, length).join('/') || '/')
  }

  return dirs
}

/**
 * Where an instruction file may be for `cwd`: the user's own CLAUDE.md (`$CLAUDE_CONFIG_DIR`, else `~/.claude`), then
 * each directory from the working directory and the repo root up to `/`, with CLAUDE.md, CLAUDE.local.md,
 * .claude/CLAUDE.md and AGENTS.md in each. A path that does not exist is the caller's to skip.
 */
export function instructionPathsOf(cwd: string, repoRoot: string | null, home: string | undefined, configDir: string | undefined): string[] {
  const userDir = configDir !== undefined && configDir !== '' ? configDir : home === undefined || home === '' ? undefined : `${home}/.claude`
  const dirs = [...ancestorsOf(cwd), ...(repoRoot === null ? [] : ancestorsOf(repoRoot))]
  const paths = [
    ...(userDir === undefined ? [] : [`${userDir}/CLAUDE.md`]),
    ...dirs.flatMap(dir => FILES_IN_DIR.map(file => `${dir === '/' ? '' : dir}/${file}`)),
  ]

  return [...new Set(paths)]
}

/** The files `text` imports with `@path` (relative to `file`, absolute, or `~/…`), in order of appearance. */
export function importsOf(text: string, file: string, home: string | undefined): string[] {
  const dir = file.split('/').slice(0, -1).join('/') || '/'
  const found: string[] = []

  // Code fences and spans are examples, not imports.
  const prose = text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ')

  for (const match of prose.matchAll(/(?:^|\s)@([~./\w][^\s]*)/g)) {
    const path = (match[1] ?? '').replace(/[.,;:!?)\]]+$/, '')

    if (!/[/.]/.test(path)) {
      continue
    }

    if (path.startsWith('~/')) {
      if (home !== undefined && home !== '') {
        found.push(`${home}${path.slice(1)}`)
      }
    } else {
      found.push(path.startsWith('/') ? path : `${dir === '/' ? '' : dir}/${path.replace(/^\.\//, '')}`)
    }
  }

  return found
}

/** The form texts are compared in: lower case, whitespace collapsed. */
export function normalizeText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim()
}

/**
 * Whether `block` is text of one of `files` (each already normalized): the block as a whole is in a file, or
 * every one of its lines is. The second reads a block that a brief re-wrapped or cut apart.
 */
export function isInstructionBlock(block: string, files: readonly string[]): boolean {
  const whole = normalizeText(block)

  if (whole === '' || files.length === 0) {
    return false
  }

  if (files.some(file => file.includes(whole))) {
    return true
  }

  const lines = block.split('\n').map(normalizeText).filter(line => line !== '')

  return lines.length > 0 && files.some(file => lines.every(line => file.includes(line)))
}
