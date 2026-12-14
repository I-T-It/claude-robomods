import { describe, expect, test } from 'claude-code/testing'

import { checkoutActionsOf, isRamFs, placementsOf, ramWarningOf, resolvePath, rootBlockOf, segmentsOf, TMPDIR_MAX_LENGTH } from './guards'

describe('segments', () => {
  test('a command splits at &&, ||, ;, |, &, newlines and subshell parentheses, and keeps quoted text whole', () => {
    expect(segmentsOf('git status && git log; echo a | cat\necho b')).toEqual([['git', 'status'], ['git', 'log'], ['echo', 'a'], ['cat'], ['echo', 'b']])
    expect(segmentsOf('git commit -m "feat: a && b; c"')).toEqual([['git', 'commit', '-m', 'feat: a && b; c']])
    expect(segmentsOf("echo 'a | b' x\\ y")).toEqual([['echo', 'a | b', 'x y']])
    expect(segmentsOf('echo $(git checkout x)')).toEqual([['echo', '$'], ['git', 'checkout', 'x']])
  })

  test('heredoc bodies and comments are not commands', () => {
    expect(segmentsOf("cat <<'EOF' > f\ngit checkout x\nEOF\ngit status")).toEqual([['cat', '<<EOF', '>', 'f'], ['git', 'status']])
    expect(segmentsOf('git status # git checkout x')).toEqual([['git', 'status']])
  })
})

describe('paths', () => {
  test('relative paths resolve against a base, ~ against home, and anything with a variable or a substitution does not resolve', () => {
    expect(resolvePath('/repo/.claude/worktrees/a', '/x', '/home/u')).toBe('/repo/.claude/worktrees/a')
    expect(resolvePath('../b/./c', '/repo/a', '/home/u')).toBe('/repo/b/c')
    expect(resolvePath('~/w', '/x', '/home/u')).toBe('/home/u/w')
    expect(resolvePath('w', null, '/home/u')).toBeNull()
    expect(resolvePath('$WT', '/x', '/home/u')).toBeNull()
    expect(resolvePath('`pwd`/x', '/x', '/home/u')).toBeNull()
    expect(resolvePath('~/w', '/x', undefined)).toBeNull()
  })
})

describe('commands that change the checkout', () => {
  const actions = (command: string, base: string | null = '/repo') => checkoutActionsOf(command, base, '/home/u')

  test('checkout, switch, restore, stash, commit, reset --hard, merge, rebase, cherry-pick, pull, revert and gh pr checkout are found, with the directory they run in', () => {
    for (const [command, action] of [
      ['git checkout pr54', 'git checkout'],
      ['git switch -c x', 'git switch'],
      ['git restore file', 'git restore'],
      ['git stash', 'git stash'],
      ['git stash pop', 'git stash'],
      ['git commit -m x', 'git commit'],
      ['git commit --amend --no-edit', 'git commit'],
      ['git reset --hard origin/main', 'git reset --hard'],
      ['git merge main', 'git merge'],
      ['git rebase main', 'git rebase'],
      ['git cherry-pick abc', 'git cherry-pick'],
      ['git pull --ff-only', 'git pull'],
      ['git revert HEAD', 'git revert'],
      ['gh pr checkout 54', 'gh pr checkout'],
    ] as const) {
      expect(actions(command), command).toEqual([{ action, dir: '/repo' }])
    }
  })

  test('reads and the safe resets are left alone', () => {
    for (const command of ['git status', 'git log --oneline', 'git diff', 'git show HEAD', 'git fetch origin', 'git stash list', 'git stash show', 'git reset --soft HEAD~1', 'git reset HEAD file', 'git branch', 'git worktree add --detach /repo/.claude/worktrees/x origin/y', 'git push origin HEAD:x', 'gh pr view 54', 'gh pr list', 'git add -A', 'echo git checkout x', 'git log --grep="git checkout"']) {
      expect(actions(command), command).toEqual([])
    }
  })

  test('global options, environment prefixes and wrappers come before the subcommand', () => {
    expect(actions('git -c user.name=x --no-pager commit -m x')).toEqual([{ action: 'git commit', dir: '/repo' }])
    expect(actions('GIT_AUTHOR_NAME=x git commit -m x')).toEqual([{ action: 'git commit', dir: '/repo' }])
    expect(actions('sudo git checkout x')).toEqual([{ action: 'git checkout', dir: '/repo' }])
    expect(actions('command git checkout x')).toEqual([{ action: 'git checkout', dir: '/repo' }])
    expect(actions('bash -c "git add -A && git commit -m x"')).toEqual([{ action: 'git commit', dir: '/repo' }])
    expect(actions('echo x | git commit -F -')).toEqual([{ action: 'git commit', dir: '/repo' }])
  })

  test('git -C and cd change the directory, relative ones from where the command ran; a variable leaves it unknown', () => {
    expect(actions('git -C /repo/.claude/worktrees/a commit -m x')).toEqual([{ action: 'git commit', dir: '/repo/.claude/worktrees/a' }])
    expect(actions('cd /repo/.claude/worktrees/a && git commit -m x')).toEqual([{ action: 'git commit', dir: '/repo/.claude/worktrees/a' }])
    expect(actions('cd app && git switch x', '/repo')).toEqual([{ action: 'git switch', dir: '/repo/app' }])
    expect(actions('git -C .. checkout x', '/repo/app')).toEqual([{ action: 'git checkout', dir: '/repo' }])
    expect(actions('git -C "$WT" commit -m x')).toEqual([{ action: 'git commit', dir: null }])
    expect(actions('cd "$WT" && git commit -m x')).toEqual([{ action: 'git commit', dir: null }])
    expect(actions('git commit -m x', null)).toEqual([{ action: 'git commit', dir: null }])
    expect(actions('git commit -m x; cd /elsewhere; git commit -m y')).toEqual([{ action: 'git commit', dir: '/repo' }, { action: 'git commit', dir: '/elsewhere' }])
  })

  test('a command with several changes lists each', () => {
    expect(actions('git stash && git checkout main && git pull').map(found => found.action)).toEqual(['git stash', 'git checkout', 'git pull'])
  })
})

describe('the block message', () => {
  test('names the command, the checkout, and the worktree to use instead', () => {
    const message = rootBlockOf('git checkout pr54', '/repo')

    expect(message).toContain('git checkout pr54')
    expect(message).toContain('/repo')
    expect(message).toContain('/repo/.claude/worktrees/')
    expect(message).toContain('git worktree add --detach')
    expect(message).toContain('git -C')
  })
})

describe('worktrees, build directories and TMPDIR', () => {
  const placements = (command: string, cwd: string | null = '/home/u/repo') => placementsOf(command, cwd, '/home/u')

  test('git worktree add names the path, whatever the options', () => {
    expect(placements('git worktree add /tmp/wt origin/x')).toEqual([{ what: 'worktree', path: '/tmp/wt' }])
    expect(placements('git worktree add -b feat/x /tmp/wt main')).toEqual([{ what: 'worktree', path: '/tmp/wt' }])
    expect(placements('git worktree add --detach --lock --reason keep /tmp/wt HEAD')).toEqual([{ what: 'worktree', path: '/tmp/wt' }])
    expect(placements('git -C /home/u/repo worktree add ../wt main')).toEqual([{ what: 'worktree', path: '/home/u/wt' }])
    expect(placements('git worktree add .claude/worktrees/x main')).toEqual([{ what: 'worktree', path: '/home/u/repo/.claude/worktrees/x' }])
    expect(placements('git worktree list')).toEqual([])
    expect(placements('git worktree add "$WT" main')).toEqual([])
  })

  test('a cargo build puts target/ in the directory it runs in, or where --target-dir, CARGO_TARGET_DIR or --manifest-path say', () => {
    expect(placements('cargo test --workspace', '/tmp/wt')).toEqual([{ what: 'target dir', path: '/tmp/wt/target' }])
    expect(placements('cd /tmp/wt && cargo clippy --all-targets')).toEqual([{ what: 'target dir', path: '/tmp/wt/target' }])
    expect(placements('CARGO_TARGET_DIR=/tmp/t cargo build')).toEqual([{ what: 'target dir', path: '/tmp/t' }])
    expect(placements('export CARGO_TARGET_DIR=/tmp/t; cargo build')).toEqual([{ what: 'target dir', path: '/tmp/t' }])
    expect(placements('cargo test --target-dir /tmp/t')).toEqual([{ what: 'target dir', path: '/tmp/t' }])
    expect(placements('cargo test --target-dir=/tmp/t')).toEqual([{ what: 'target dir', path: '/tmp/t' }])
    expect(placements('cargo build --manifest-path /tmp/wt/Cargo.toml')).toEqual([{ what: 'target dir', path: '/tmp/wt/target' }])
    expect(placements('cargo fmt --all')).toEqual([])
    expect(placements('cargo --version')).toEqual([])
    expect(placements('cargo build', null)).toEqual([])
  })

  test('TMPDIR set in the command is a temp dir, and a long one is reported with its length', () => {
    expect(placements('TMPDIR=/tmp/x cargo test')).toContainEqual({ what: 'TMPDIR', path: '/tmp/x' })
    expect(placements('export TMPDIR=~/.cache/t')).toEqual([{ what: 'TMPDIR', path: '/home/u/.cache/t' }])
    expect(placements('TMPDIR=$HOME/t cargo test')).toEqual([{ what: 'target dir', path: '/home/u/repo/target' }])

    const long = `/home/u/${'very-long-directory-name/'.repeat(4)}t`

    expect(long.length).toBeGreaterThan(TMPDIR_MAX_LENGTH)
    expect(placements(`TMPDIR=${long} true`)).toEqual([{ what: 'TMPDIR', path: long }])
  })
})

describe('the RAM warning', () => {
  const ram = (path: string) => (path.startsWith('/tmp') ? 'tmpfs' : 'ext2/ext3')

  test('tmpfs and ramfs are RAM', () => {
    expect([isRamFs('tmpfs'), isRamFs('ramfs'), isRamFs('ext2/ext3'), isRamFs(null)]).toEqual([true, true, false, false])
  })

  test('a worktree, target dir or TMPDIR on RAM is named, with where to put it instead', () => {
    const warning = ramWarningOf([{ what: 'worktree', path: '/tmp/wt' }, { what: 'target dir', path: '/home/u/r/target' }, { what: 'TMPDIR', path: '/tmp/x' }], ram)

    expect(warning).toContain('/tmp/wt')
    expect(warning).toContain('/tmp/x')
    expect(warning).not.toContain('/home/u/r/target')
    expect(warning).toContain('tmpfs')
    expect(warning).toContain('RAM')
    expect(warning).toContain('TMPDIR')
  })

  test('nothing on RAM, and a long TMPDIR anywhere', () => {
    expect(ramWarningOf([{ what: 'worktree', path: '/home/u/wt' }, { what: 'TMPDIR', path: '/home/u/.cache/t' }], ram)).toBeNull()
    expect(ramWarningOf([], ram)).toBeNull()

    const long = `/home/u/${'very-long-directory-name/'.repeat(4)}t`

    expect(ramWarningOf([{ what: 'TMPDIR', path: long }], ram)).toContain(`${long.length} characters`)
  })
})
