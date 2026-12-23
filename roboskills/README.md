# roboskills

Two skills for jobs you want to hand over completely. `shutdown-when-done` powers your machine off once the work is
finished. `upgrade-dependencies` brings a project's dependencies up to date, major versions included, and opens one
pull request. It is for people who let Claude run long jobs.

## Install

```sh
claude plugin marketplace add I-T-It/claude-robomods
claude plugin install roboskills@robomods --scope user
```

Run `/reload-plugins` in an open session.

What each skill needs:

| Skill | Needs |
| --- | --- |
| `shutdown-when-done` | A machine where you can use `sudo`, and a second terminal. The command is written for Linux with systemd |
| `upgrade-dependencies` | A git repository with a remote named `origin`, `gh` logged in, and the package managers and tests of your project. It looks up migration guides with the context7 MCP server if you have it |

To turn it off or remove it, then run `/reload-plugins` again:

```sh
claude plugin disable roboskills@robomods
claude plugin uninstall roboskills@robomods
```

## Skills

| Skill | What it does |
| --- | --- |
| `/roboskills:shutdown-when-done` | Arranges for the machine to power off when the current work is done |
| `/roboskills:upgrade-dependencies` | Upgrades all dependencies of the repository and opens a pull request |

You can add words after either one, such as which work to wait for or which packages you care about. Claude also
loads a skill by itself when you ask for the job in plain words, such as "shut down when you're done". There are no
other commands and no hooks.

## What to expect

### Powering off

```text
I'm heading out, shut down when you're done with the tests.
```

Claude cannot run `sudo`. It creates an empty file called `.shutdown` in your home folder and gives you one command to
paste into another terminal:

```sh
sudo sh -c 'f=/home/you/.shutdown; [ -e "$f" ] || { echo "no $f, refusing"; exit 1; }; while [ -e "$f" ]; do sleep 5; done; echo "shutting down"; systemctl poweroff'
```

The command waits as long as the file exists. When the work is done, Claude removes the file and says so in its last
line. The waiting terminal prints this and the machine powers off:

```text
shutting down
```

If you paste the command when the file is not there, nothing happens:

```text
no /home/you/.shutdown, refusing
```

Claude is told to remove the file only when every agent has reported, its worktrees are removed, what must survive is
saved and nothing is waiting for your decision.

To cancel, press Ctrl-C in the waiting terminal. Do not delete the file: that is what turns the machine off. Save your
work in other programs before you leave, because the power off does not ask.

### Upgrading dependencies

```text
/roboskills:upgrade-dependencies
```

Claude makes a branch, `chore/upgrade-dependencies`, and first checks that the project is green. Then it commits in
this order, with subjects like these:

```text
chore(deps): upgrade <manager> deps within constraints
chore(deps): bump CI action pins within majors
chore(deps): upgrade <pkg> to vN
refactor(<scope>): ...
```

All patch and minor upgrades go in one commit per package manager. Each major upgrade gets its own commit, with the
code changes it needs, one major version at a time where it can. Deprecated calls are fixed in `refactor` commits.

At the end it pushes the branch and opens one pull request. The description says what was upgraded, which majors were
left alone and why, and which new features it found. You decide whether to use those.

## Settings, data and cost

There are no settings and nothing is stored, apart from the `.shutdown` file.

The two skill descriptions add about 270 tokens to every session. Using `shutdown-when-done` adds about 1,300 tokens
and `upgrade-dependencies` about 12,000, before the work itself. An upgrade reads changelogs and runs your tests, so
it can use a lot. These figures are Claude Code's estimates (`claude plugin details roboskills@robomods`).

## Known limits

- `upgrade-dependencies` switches your checkout to the new branch. At the end it pushes and opens the pull request
  without stopping to ask.
- It stops when the project is not green before the upgrade.
- A major upgrade is only left out when a version conflict cannot be solved. Changes to your own code are never a
  reason to skip one, so expect them.
- Its helper `orch-relock` and its notes on splitting the work over several agents belong to the `orch` mod. Without
  `orch`, Claude redoes lock files with your package manager's own commands.
- On a machine without systemd, Claude should give you `shutdown -h now` or your system's own command in place of
  `systemctl poweroff`.
