/**
 * Guards on Bash commands, as pure functions over the command text:
 *
 * - the root-checkout guard: a subagent must not switch, reset, stash or commit in the main checkout, the user's test
 *   checkout (`checkoutActionsOf`, `rootBlockOf`), nor approve a `Test run` list (`approvesTestRun`);
 * - the RAM guard: a worktree, a cargo `target/` or `TMPDIR` on a tmpfs mount is RAM, and a long `TMPDIR` breaks socket
 *   tests (`placementsOf`, `ramWarningOf`).
 *
 * The shell is read crudely: words, quotes, the usual separators, `cd` and `git -C`. What it cannot resolve (a variable,
 * a substitution, a directory nobody knows) is `null`, and a null directory is never blocked or warned about.
 */

/** A path longer than this as `TMPDIR` is reported: a Unix socket path holds 107 bytes, and tests add their own. */
export const TMPDIR_MAX_LENGTH = 40

const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash'])
const WRAPPERS = new Set(['sudo', 'command', 'env', 'time', 'nice', 'nohup', 'exec', 'builtin'])
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

/** The command without the bodies of its heredocs, which are text and not commands. */
function withoutHeredocs(command: string): string {
  const kept: string[] = []
  let closing: string | null = null

  for (const line of command.split('\n')) {
    if (closing !== null) {
      if (line.trim() === closing) {
        closing = null
      }

      continue
    }

    kept.push(line)
    closing = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/.exec(line)?.[2] ?? null
  }

  return kept.join('\n')
}

/**
 * The simple commands of a shell command, each as its words (quotes and backslashes removed). They split at `&&`, `||`,
 * `;`, `|`, `&`, newlines and parentheses (so `$(git checkout x)` is a command of its own, as it runs).
 */
export function segmentsOf(command: string): string[][] {
  const text = withoutHeredocs(command)
  const segments: string[][] = []
  let words: string[] = []
  let word = ''
  let inWord = false

  const endWord = (): void => {
    if (inWord) {
      words.push(word)
    }

    word = ''
    inWord = false
  }
  const endSegment = (): void => {
    endWord()

    if (words.length > 0) {
      segments.push(words)
    }

    words = []
  }

  for (let i = 0; i < text.length; i++) {
    const char = text[i] ?? ''

    if (char === "'") {
      const close = text.indexOf("'", i + 1)
      const end = close === -1 ? text.length : close

      word += text.slice(i + 1, end)
      inWord = true
      i = end
    } else if (char === '"') {
      inWord = true

      for (i++; i < text.length && text[i] !== '"'; i++) {
        word += text[i] === '\\' && i + 1 < text.length ? text[++i] : text[i]
      }
    } else if (char === '\\' && i + 1 < text.length) {
      word += text[++i]
      inWord = true
    } else if (char === '#' && !inWord) {
      const newline = text.indexOf('\n', i)

      i = newline === -1 ? text.length : newline - 1
    } else if (char === ' ' || char === '\t') {
      endWord()
    } else if (char === '\n' || char === ';' || char === '(' || char === ')' || char === '&' || char === '|') {
      endSegment()
    } else {
      word += char
      inWord = true
    }
  }

  endSegment()

  return segments
}

/** `/a/b/../c/./d` as `/a/c/d`. */
function normalize(path: string): string {
  const parts: string[] = []

  for (const part of path.split('/')) {
    if (part === '..') {
      parts.pop()
    } else if (part !== '' && part !== '.') {
      parts.push(part)
    }
  }

  return `/${parts.join('/')}`
}

/**
 * An absolute path for `path` as written in a command: `~` is `home`, a relative path is from `base`. Null when it
 * cannot be known (a variable, a substitution, no base or no home).
 */
export function resolvePath(path: string, base: string | null, home: string | undefined): string | null {
  if (path === '' || path.includes('$') || path.includes('`')) {
    return null
  }

  if (path === '~' || path.startsWith('~/')) {
    return home === undefined || home === '' ? null : normalize(`${home}/${path.slice(2)}`)
  }

  if (path.startsWith('/')) {
    return normalize(path)
  }

  return base === null ? null : normalize(`${base}/${path}`)
}

/** What a simple command is, once its environment prefix and wrappers are set aside. */
type Simple = { assignments: Record<string, string>; words: string[] }

function simpleOf(words: string[]): Simple {
  const assignments: Record<string, string> = {}
  let index = 0

  while (index < words.length) {
    const word = words[index] ?? ''

    if (ASSIGNMENT.test(word)) {
      assignments[word.slice(0, word.indexOf('='))] = word.slice(word.indexOf('=') + 1)
    } else if (!WRAPPERS.has(word)) {
      break
    }

    index++
  }

  return { assignments, words: words.slice(index) }
}

/** `git`'s global options, which come before the subcommand; `-C` and `-c` take a value. */
function gitOf(words: string[]): { dirs: string[]; subcommand: string | undefined; args: string[] } {
  const dirs: string[] = []
  let index = 1

  for (; index < words.length; index++) {
    const word = words[index] ?? ''

    if (word === '-C') {
      dirs.push(words[++index] ?? '')
    } else if (word === '-c' || word === '--git-dir' || word === '--work-tree' || word === '--namespace') {
      index++
    } else if (!word.startsWith('-')) {
      break
    }
  }

  return { dirs, subcommand: words[index], args: words.slice(index + 1) }
}

/** The directory after `git -C a -C b`: each relative to the one before. Null when one cannot be resolved. */
function afterDirs(dirs: string[], base: string | null, home: string | undefined): string | null {
  let dir = base

  for (const next of dirs) {
    dir = resolvePath(next, dir, home)
  }

  return dir
}

/**
 * Every simple command of `command` with the directory it runs in, following `cd`, `pushd` and `git -C`. `base` is
 * where the command starts (null: unknown). A `bash -c '...'` string is read as commands too.
 */
function walk(command: string, base: string | null, home: string | undefined, visit: (simple: Simple, dir: string | null) => void): void {
  let dir = base

  for (const words of segmentsOf(command)) {
    const simple = simpleOf(words)
    const name = simple.words[0]

    if (name === 'cd' || name === 'pushd') {
      dir = simple.words[1] === undefined ? resolvePath('~', null, home) : resolvePath(simple.words[1], dir, home)
    } else if (name !== undefined && SHELLS.has(name) && simple.words.some(word => /^-[a-z]*c$/.test(word))) {
      const script = simple.words[simple.words.findIndex(word => /^-[a-z]*c$/.test(word)) + 1]

      if (script !== undefined) {
        walk(script, dir, home, visit)
      }
    }

    visit(simple, dir)
  }
}

/** What a command changes in a checkout, and the directory it does it in (null: unknown). */
export type CheckoutAction = { action: string; dir: string | null }

/** The git subcommands that move HEAD, the index or the files of the checkout they run in (`reset` only with `--hard`). */
const CHECKOUT_SUBCOMMANDS = new Set(['checkout', 'switch', 'restore', 'commit', 'merge', 'rebase', 'cherry-pick', 'pull', 'revert'])

/**
 * The commands in `command` that change the checkout they run in: `git checkout`, `switch`, `restore`, `stash` (but not
 * `stash list` or `show`), `commit`, `reset --hard`, `merge`, `rebase`, `cherry-pick`, `pull`, `revert`, and
 * `gh pr checkout`.
 */
export function checkoutActionsOf(command: string, base: string | null, home: string | undefined): CheckoutAction[] {
  const found: CheckoutAction[] = []

  walk(command, base, home, (simple, dir) => {
    const [name, second, third] = simple.words

    if (name === 'gh' && second === 'pr' && third === 'checkout') {
      found.push({ action: 'gh pr checkout', dir })

      return
    }

    if (name !== 'git') {
      return
    }

    const git = gitOf(simple.words)
    const where = git.dirs.length === 0 ? dir : afterDirs(git.dirs, dir, home)
    const sub = git.subcommand

    if (sub === undefined) {
      return
    }

    const isChange =
      CHECKOUT_SUBCOMMANDS.has(sub) ||
      (sub === 'stash' && !['list', 'show'].includes(git.args[0] ?? '')) ||
      (sub === 'reset' && git.args.includes('--hard'))

    if (isChange) {
      found.push({ action: sub === 'reset' ? 'git reset --hard' : `git ${sub}`, dir: where })
    }
  })

  return found
}

/** Whether the command records the user's yes to a `Test run` list (`orch-test-run approve`), however the script is called. */
export const approvesTestRun = (command: string): boolean =>
  segmentsOf(command).some(words => words.some((word, index) => /(^|\/)orch-test-run$/.test(word) && words[index + 1] === 'approve'))

/** What the model reads when a subagent would approve a `Test run` list. */
export const APPROVE_BLOCK =
  'orch: blocked. Only the user approves a `### Test run` list, and you cannot ask the user. Report what orch-test-run said; the orchestrator asks, and records the yes.'

/** What the model reads when a subagent's command would change the main checkout. */
export function rootBlockOf(command: string, root: string): string {
  const shown = command.trim().split('\n')[0]?.slice(0, 120) ?? ''

  return (
    `orch: blocked. \`${shown}\` would change the main checkout (${root}), the user's test checkout, and you are a subagent: ` +
    `it never switches, checks out, resets, stashes, commits or pulls. Work in a detached worktree instead: ` +
    `\`git worktree add --detach ${root}/.claude/worktrees/<name> <ref>\` (never under /tmp), then run every git command there ` +
    `as \`git -C ${root}/.claude/worktrees/<name> ...\`. If you already work in a worktree of your own, give git its absolute path ` +
    `with \`git -C <that path> ...\`.`
  )
}

/** Where a command puts something on disk: a worktree, a cargo target dir, a temp dir. */
export type Placement = { what: 'worktree' | 'target dir' | 'TMPDIR'; path: string }

/** The cargo subcommands that build into a target dir. */
const CARGO_BUILDS = new Set(['build', 'b', 'check', 'c', 'clippy', 'test', 't', 'run', 'r', 'bench', 'doc', 'd', 'rustc', 'nextest', 'llvm-cov', 'tauri'])
/** The options of `git worktree add` that take a value. */
const WORKTREE_VALUE_OPTIONS = new Set(['-b', '-B', '--reason'])

/**
 * The worktrees (`git worktree add <path>`), cargo target dirs and `TMPDIR`s the command sets up, with their absolute
 * paths. `cwd` is where the command runs (null: unknown, so a relative path is left out). A `TMPDIR` or
 * `CARGO_TARGET_DIR` set on its own or with `export` counts for the commands after it.
 */
export function placementsOf(command: string, cwd: string | null, home: string | undefined): Placement[] {
  const found: Placement[] = []
  const persisted: Record<string, string> = {}
  const add = (what: Placement['what'], path: string | null): void => {
    if (path !== null && !found.some(other => other.what === what && other.path === path)) {
      found.push({ what, path })
    }
  }

  let dir = cwd

  for (const words of segmentsOf(command)) {
    const exported = words[0] === 'export' ? words.slice(1) : null
    const simple = simpleOf(exported ?? words)
    const isOnlyAssignments = simple.words.length === 0 || exported !== null

    const env = { ...persisted, ...simple.assignments }

    if (simple.assignments.TMPDIR !== undefined) {
      add('TMPDIR', resolvePath(simple.assignments.TMPDIR, dir, home))
    }

    if (isOnlyAssignments) {
      Object.assign(persisted, simple.assignments)

      continue
    }

    const [name, second] = simple.words

    if (name === 'cd' || name === 'pushd') {
      dir = second === undefined ? resolvePath('~', null, home) : resolvePath(second, dir, home)
    } else if (name === 'git') {
      const git = gitOf(simple.words)

      if (git.subcommand === 'worktree' && git.args[0] === 'add') {
        const args = git.args.slice(1)
        let path: string | undefined

        for (let i = 0; i < args.length; i++) {
          const arg = args[i] ?? ''

          if (WORKTREE_VALUE_OPTIONS.has(arg)) {
            i++
          } else if (!arg.startsWith('-')) {
            path = arg

            break
          }
        }

        if (path !== undefined) {
          add('worktree', resolvePath(path, afterDirs(git.dirs, dir, home), home))
        }
      }
    } else if (name === 'cargo' && second !== undefined && CARGO_BUILDS.has(second)) {
      const args = simple.words.slice(2)
      const option = (flag: string): string | undefined => {
        const at = args.findIndex(arg => arg === flag || arg.startsWith(`${flag}=`))

        return at === -1 ? undefined : args[at]?.startsWith(`${flag}=`) ? args[at]?.slice(flag.length + 1) : args[at + 1]
      }
      const targetDir = option('--target-dir') ?? env.CARGO_TARGET_DIR
      const manifest = option('--manifest-path')

      if (targetDir !== undefined) {
        add('target dir', resolvePath(targetDir, dir, home))
      } else {
        const projectDir = manifest === undefined ? dir : resolvePath(manifest, dir, home)?.replace(/\/[^/]*$/, '') ?? null

        add('target dir', projectDir === null ? null : normalize(`${projectDir}/target`))
      }
    }
  }

  return found
}

/** Whether a filesystem type (`stat -f -c %T`) is RAM. */
export function isRamFs(fsType: string | null): boolean {
  return fsType === 'tmpfs' || fsType === 'ramfs'
}

/**
 * What to tell the agent about the placements: the ones on RAM, and a `TMPDIR` that is too long. `fsTypeOf` says
 * which filesystem holds a path. Null when there is nothing to say.
 */
export function ramWarningOf(placements: Placement[], fsTypeOf: (path: string) => string | null): string | null {
  const lines: string[] = []

  for (const { what, path } of placements) {
    const fsType = fsTypeOf(path)

    if (isRamFs(fsType)) {
      lines.push(`the ${what} ${path} is on ${fsType}, which is RAM`)
    }

    if (what === 'TMPDIR' && path.length > TMPDIR_MAX_LENGTH) {
      lines.push(`TMPDIR ${path} is ${path.length} characters; a long one breaks socket tests (path too long)`)
    }
  }

  return lines.length === 0
    ? null
    : `orch warning: ${lines.join('; ')}. RAM counts against the machine's memory, and one test build filled /tmp. ` +
        `Put worktrees under <repo>/.claude/worktrees/, keep target/ there, and keep TMPDIR short and on disk (for example ~/.cache/t).`
}
