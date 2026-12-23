# walkthrough

`/walkthrough` takes you through a code change stop by stop, from the entry point down to the details, with the real
code next to a sentence or two about it. It ends in approve, merge or whatever should happen next. It is for people
who let Claude or others write code and want to keep knowing it.

## Install

```sh
claude plugin marketplace add I-T-It/claude-robomods
claude plugin install walkthrough@robomods --scope user
```

Run `/reload-plugins` in an open session.

You need:

- a git repository
- for pull requests, the GitHub CLI `gh`, logged in, and the GitHub remote named `origin`

You do not need another mod. An IDE is optional. With `orch` turned on, the answers at the end go to orch instead.

To turn it off or remove it, then run `/reload-plugins` again:

```sh
claude plugin disable walkthrough@robomods
claude plugin uninstall walkthrough@robomods
```

## Commands

| Command | What it does |
| --- | --- |
| `/walkthrough` | Shows the open walk again. Without one, walks the current branch, uncommitted work included. With orch on, walks the pull request checked out in the main checkout |
| `/walkthrough 5`, `#5` or the PR's URL | Walks a pull request |
| `/walkthrough <branch>` | Walks the commits the branch has on top of the default branch |
| `/walkthrough a..b` or `a...b` | Walks a range. With three dots, from where the two split |
| `/walkthrough <sha>` | Walks one commit |
| `/walkthrough wip` | Walks your uncommitted changes, new files included |
| `/walkthrough session` | Walks the files Claude edited in this session |
| `/walkthrough <target> - <notes>` | The same, with your wishes for the tour, such as `keep it short` |
| `/walkthrough audience <text>` | Saves who tours in this repository are written for |
| `/walkthrough audience` | Shows that text |
| `/walkthrough audience off` | Clears it |
| `/walkthrough comment on` | Approve and Merge also post on GitHub, in this repository |
| `/walkthrough comment off` | They do not (the starting setting) |
| `/walkthrough comment status` | Shows the setting |

The first word is the target. Everything after it is notes, with or without the `-`. The same notes reopen the tour
they made. Other notes write a new one.

### Keys in the pane

| Key | What it does |
| --- | --- |
| `n`, `p` | Next and previous stop |
| `a` | Ask a question about this stop |
| `f` | Flag a problem at this stop |
| `o` | Open the code of this stop |
| `i` | Show the whole tour in your IDE, as a markdown file |
| `m` | Back to the overview |
| `y`, `s` | Before the first test stop: walk the tests, or skip them |
| `c` | At the end of a PR: turn the GitHub comment on or off |

Everything also has a button. Ask and flag need a text field, so they do not work in the phone app.

By itself the mod only notes the commit a session starts on and which files Claude edits, for `session`. When a tour
is ready and an IDE is connected, it opens the tour there too. With Claude Code's `/ide`, that document moves along
to each stop as you walk.

## What you see

The tour is written by the model, so yours will differ. These show the layout.

### Starting

```text
/walkthrough 42 - keep it short

Walkthrough of #42: writing the tour, following your notes.
```

The pane says `Writing the tour (opus)…`. When it is done you get the overview:

```text
Walkthrough #42 · a1b2c3d..e4f5a6b
Queue a retry after a failed payment
A failed charge is no longer dropped. It goes on a queue and is tried again.

Map
  src/orders/charge.ts: records the failure
  src/orders/retry.ts: decides when to try again
3 stops · 3 files changed
Not shown: 1 generated, lock or binary file (package-lock.json)
[Start]  [Open in IDE]  [Close]
```

### A stop

```text
Walkthrough #42 · a1b2c3d..e4f5a6b
Stop 1/3 · chargeOrder() · entry
p: Prev  n: Next  a: Ask  f: Flag  o: Open  i: IDE  m: Map
Charges the order and records the outcome.

1. First it loads the order and the amount that is still open.
src/orders/charge.ts:12-14
    (lines 12 to 14 of the file, with line numbers)

2. New: a failed charge is put on the retry queue.
src/orders/charge.ts:15-19
    (those lines as a diff)

Look closer
  • An expired card is queued again and again.
```

`Look closer` lists what the guide suspects could be wrong. It is not checked, so treat it as a question to yourself.

Changed lines that no step shows appear below the steps, under `Other changes at this stop`, so they are not lost.

### The end of a pull request

```text
End of the walk · Queue a retry after a failed payment
3 of 3 stops seen
Not shown: 1 generated, lock or binary file (package-lock.json)
p: Back  m: Map
What should happen now?   Tell orch or this session what to do next
c: [ ] Post "Personal code check" comment on GitHub
[Merge]  [Approve]  [Close]
```

`Approve` records on your computer that you approved this commit. `Merge` does that and then squash-merges with
`gh pr merge`, only if the head is still the commit you walked. With orch on, orch does the merge. A draft has no
`Merge` button. The next walk of this pull request shows only what came after your approval, with a `Full walk` button
for the whole change.

If you flagged something, `Merge` and `Approve` are replaced by `Send flags`, until you clear the flags. Sending
gives your session a prompt like this:

```text
Fix these from my walkthrough of #42:
- src/orders/charge.ts:15, chargeOrder(): an expired card is retried forever
```

Text you type in `What should happen now?` becomes a prompt too. A range, branch, commit, `wip` or `session` ends
with that field and `Done`.

## Careful

- `Merge` merges at once, with no second question. It is the default button on the end screen, so check where the
  focus is before you press Enter.
- With `comment on`, `Approve` and `Merge` post `✅ Personal code check: approved (<sha>)` on your own pull request. On
  someone else's they submit an approving review in your name.

## Settings, data and cost

Both settings are per repository. The GitHub comment is off until you turn it on. The audience is empty until you set
it, and tours are then written for a developer who knows the language. Notes typed with the command win over it. A
tour that is already written keeps the audience it was written with.

| Where | What |
| --- | --- |
| `.ai/walkthroughs/` in the repository | A map of each walk you finished, and the tour files your IDE shows. Git ignores the folder |
| `.git/walkthrough-audience.md` | The audience |
| `~/.claude/plugins/store/` | The last 20 tours, your place and questions in them, what you approved, the comment setting |

Cost: one Opus agent writes each tour, and each question you ask is one Sonnet call. Both count against your plan or
your API bill. Opening the same target at the same commit, with the same notes, uses the stored tour and runs no agent.

## Known limits

- Writing a tour takes a while. After 10 minutes you get `Retry` and `Plain walk`. A plain walk has one stop per file
  and no explanations.
- Lock files, generated and minified files, snapshots, binaries and `dist`, `build`, `vendor` and `node_modules`
  folders are listed but not shown.
- The default branch is the one `origin/HEAD` points at, or `main` when that is not set.
- `session` covers files changed with Claude's edit tools in the main conversation. Changes by subagents or by shell
  commands are not in it.
- Notes need a target in front: `/walkthrough wip - keep it short`.
- The map is written when you end a walk, not when you close it halfway.
- To open code, the mod uses a connected IDE (`/ide`, or an IDE's MCP server with `open_file_in_editor`). Without
  one, `i` tries `code`, `cursor`, `windsurf`, `codium`, `zed` and the JetBrains commands. `o` does the same in a
  terminal. In the desktop app, claude.ai and the phone app it shows the lines in the pane.
- For a pull request whose branch is not checked out anywhere, `o` gives a link to GitHub.
