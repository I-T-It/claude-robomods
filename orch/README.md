# orch

`/orch` turns your Claude Code session into a coordinator. You say what you want, it splits that into jobs and gives
each one to an agent in the background. Each agent works in its own git worktree, a separate copy of the repository,
and opens its own pull request. You keep typing meanwhile. A side panel shows how things stand, and there you answer
questions, test and accept.

It suits you when you want several things built at once in a GitHub project, and would rather decide and test than
watch. It is a poor fit for one quick edit, and it uses a lot of your plan. It is my own way of working, so some
habits are fixed: one-line commit messages without AI trailers, draft pull requests while there is something to test,
and squash merges.

## Install

```sh
claude plugin marketplace add I-T-It/claude-robomods
claude plugin install orch@robomods --scope user
```

Run `/reload-plugins` in an open session.

You need:

- a git repository on GitHub, with the remote named `origin`
- the GitHub CLI `gh`, logged in
- bash and Python 3, for its helper scripts
- Linux. It is built for it, and `/orch stop now` can only end agents' apps there

Optional, and what each adds:

| Add | What you get |
| --- | --- |
| [`walkthrough`](../walkthrough/README.md) | A `walk` button on each pull request you review, and a `walked` mark |
| [`usage-line`](../usage-line/README.md) | Usage caps ("stop at 80% of the week") and `/orch agents edge` |
| [`progress`](../progress/README.md) | A task count beside each running agent in the panel |
| [`roboskills`](../roboskills/README.md) | Needed to ask it to upgrade your dependencies |
| `gh extension install github/gh-stack` | Pull requests that build on each other show and merge as one stack |
| Claude in Chrome | Agents can click through a web app before you test it |
| `Xvfb`, or `kwin_wayland` of KDE | A desktop app is prepared for your test out of your sight. Without either you see its windows come and go |

To turn it off or remove it, then run `/reload-plugins` again:

```sh
claude plugin disable orch@robomods
claude plugin uninstall orch@robomods
```

## First start

Type `/orch` in a session in your repository.

```text
/orch

Orchestrator mode on.
```

The Orchestrator panel opens, and the line under the prompt reads `orch · 0 running · 0 for you · 0 new`. It stays on
until `/orch off`. Now ask for something.

Before the first agent starts in a new repository, orch:

- makes `.ai/orchestrator/`, where it keeps its notes. Git ignores the folder
- asks once whether you review code there
- writes `.claude/orch-executor.md`, the setup, test and safety rules every agent reads first
- sends an agent to make a setup command, as a pull request of its own, if a fresh worktree cannot build and test yet

## Commands

| Command | What it does | Use it when |
| --- | --- | --- |
| `/orch` or `/orch on` | Turns the mode on and opens the panel | You start working |
| `/orch off` | Turns it off and closes its panels. Running agents keep going | You want plain Claude back |
| `/orch stop` | Starts nothing new, lets agents finish, writes a handover | You are done for today |
| `/orch stop now` | Stops agents and watchers at once and notes what was pushed | You have to quit now |
| `/orch continue` | Turns the mode on and picks the work up again | After a stop, a crash or a restart |
| `/orch agents <N>` | Runs at most N agents at the same time | You want it slower or cheaper |
| `/orch agents edge` | Paces the agents on your usage limits | You leave it running |
| `/orch panel` | Opens the panel again | You closed it |
| `/orch refresh` | Reads git and GitHub again | The panel looks behind |
| `/orch plan [path]` | Opens the last plan, or the file you name | You want to read a plan again |
| `/orch briefing` | Prints how things stand in the chat | You see no panel |
| `/orch questions` | Prints every open question in full | You see no panel |
| `/orch testcases` | Prints every test with its steps, those that wait last | You see no panel |
| `/orch tidy` | Has an agent shorten orch's notes | They have grown long |

`plan`, `briefing`, `questions` and `testcases` also work with the mode off. The last three cost no tokens.

## A day with orch

This is a web shop. What the model writes will differ.

### 1. Ask for a feature

```text
Let shop owners export a month of orders as a file.
```

A new feature is planned before anything is built. An agent reads the code and asks you questions, which show in the
panel with options and a recommendation. If orch sees a downside or a cheaper way, it says so, and then does what you
decide.

### 2. Read the plan

The plan opens in a Plan pane. Type feedback, or select text and comment on it (that needs the fullscreen terminal,
`/tui fullscreen`), and press `Send`. It comes back as a new version, and an older version shows what the next one
changed. Press `Accept` when it is right, and the building starts.

### 3. Let the agents work

Each step goes to its own agent and becomes its own pull request. You can keep asking for other things:

```text
The total on the cart page is off by a cent.
```

That is another agent and another pull request. The chat gets one line per report, such as `Briefing updated: the
export is ready to test.` A second agent reviews the code. When there is something to see, an agent also runs your app
and clicks through the change before you do.

Now and then an agent is not woken when a command it ran in the background ends, and stands still. orch notices within
about three minutes, sends it a message to go on and tells Claude.

### 4. Test it

orch switches your main checkout to the pull request. The panel shows the test cases. Press `Open`: an agent builds and
starts the app, adds the test data and opens the screen of each case. It does the preparing out of your sight, so the app
comes on your screen once, when it is ready. Press `OK` or `Problem` on each case, then
`Send`. A problem goes back to the agent that built it, and you test again when it is fixed.

Other kinds of project work the same way. A case for a command-line tool reads like this:

```text
c12 Restore into a missing folder
Start: a terminal in the project folder. Data: a backup of 3 files.
1. Run `backup restore --to ./gone`.
   You should see the folder being made, with the 3 files in it.
```

### 5. Accept and merge

A tested pull request comes back under For you as `Ready for code review`. Press `Accept`, after `walk` if you have
that mod. orch waits for the checks, squash merges and removes the agent's worktree. If several pull requests with
something to see are ready at once, it combines them locally, and you test them in one go.

## The panel

```text
shop · changed just now
▾ NEW since 14:00 (2)                                                [ Seen ]
 ▾ 14:00 #38 Passed its review, waits for your code review.   remark [ Seen ]
 ▾ 14:09 #43 Built. The click-through found a problem, its    remark [ Seen ]
             agent is fixing it.
▾ LIVE TESTING  Exporting orders                                 2 of 2 to do
   #41                                                  [ Open ] [ All OK ]
   The orders page can save a month of orders as a file.
 ▾ c7 A month with orders                               [ OK ] [ Problem ]
     Start: the Orders page. Data: 3 orders in March.
     1. Pick March.
     2. Press Export.
        You should see a file with 3 orders, the newest first.
 ▸ c8 An empty month                                    [ OK ] [ Problem ]
▾ FOR YOU (3)
   q3 Prices with or without tax   blocks work                    [ Answer ]
 ▸ q4 Approve: Old export files                                       [ No ]
     Yes does: delete the folder exports/old
     Type in chat: yes q4
 ▾ #38 Ready for code review                 [ Accept ] [ Accept with mark ]
     #38 Show stock per size
     remark
▸ WORK  1 agent, 3 PRs
▸ UP NEXT (1)
▸ SAVED FOR LATER (1)
─────────────────────────────────────────────────────────────────────────────
Write: first press Problem or remark
nothing to send yet                                                  [ Send ]
```

| Part | What is in it |
| --- | --- |
| New | What happened since you last looked, the oldest first and the newest last. The `Seen` on an item moves that item to `Earlier`, the `Seen` on the heading moves them all |
| Live testing | The test on your checkout, once you can do it: each case with its steps and, in italics under a step, what you should see there |
| For you | What waits for you: approvals, questions, pull requests to review, to-dos |
| Work | Running agents, pull requests, worktrees, tests waiting their turn (`Test this`), and under `Waiting` what you can't test yet |
| Up next | What waits for something else |
| Only you | Steps only you can take, such as setting up a signing key |
| Saved for later | What you parked with "save that for later" |
| Agent candidates | Instructions it keeps repeating to agents, which could become a skill or an agent. It asks first |
| Write and Send | Your answers and remarks are collected, and `Send` takes them all at once |

- Sections and cases fold, and the panel remembers that per repository. A case folds when you answer it, and unfolds when
  there is something to test again.
- `Answer` opens the question with its options. You can pick one, type, or both. Its context stands below, for when the
  question is not clear by itself.
- A test you can't do yet, because a check or a fix is still running, stands under `Waiting` in Work with what it waits
  for, with nothing to press. You can read its cases there, and the answers you already gave stay.
- When every case is `OK`, `Send` also accepts the pull requests you tested.
- `Accept with mark` posts a short "Checked at" comment on the pull request before it merges.
- A pull request that has to wait for something says what, and its button reads `Accept anyway`.
- A test that is ready and urgent news also show up in the chat, once, with a desktop notification. A question that
  blocks work does too, but only by its number and a few words: its text and options are in the panel.

## Answering from your phone

The phone app has no text fields in the panel, and you may see no panel at all. The chat is enough. `/orch briefing`
prints how things stand:

```text
shop

New since 14:00 (1)
- 14:00 #38 Passed its review. It waits for your code review.

Live testing Exporting orders: 2 of 2 to do
- c7 A month with orders (to test)
- c8 An empty month (to test)

For you (3)
- q3 Prices with or without tax (blocks work)
- q4 Old export files. Yes does: delete the folder exports/old
- #38 Show stock per size: ready for code review

Work 1 agent, 2 open PRs, 1 up next
```

Answer by typing, several at once if you like:

```text
c7 ok, c8 problem: the file is empty, q3 a, yes q4
```

`c7` is a test case, `q3` a question with its option, and `yes q4` or `no q4` answers an approval.

## Running unattended

```text
/orch agents edge
```

This is for walking away and having the rest of your limits used. It needs the `usage-line` mod, so a Claude
subscription.

- It runs as many agents as your other sessions leave room for. It aims at about 98% of the 7-day limit when that
  resets, and keeps the 5-hour window under 85% while you work elsewhere (100% when you do not).
- It only does work you asked for or approved. It does not make up work.
- An open question does not stop it. It builds the recommended option and notes that it did. A different answer later
  becomes another change.
- It may offer ideas nobody asked for as a question that starts with `Idea:`. It never builds one before you pick it.
- Changes you have to test wait for your test, and it goes on with other work.
- When everything left waits for you, it stops.

Leave the session open and the machine awake. It gets only as far as your permission settings let agents get without
you. Expect it to use nearly all of your weekly limit. `/orch agents 2` goes back to a fixed number.

## Stopping and continuing

```text
/orch stop
```

orch lets the running agents finish and writes down what is done and what is left. Then the line under the prompt reads
`It's safe to quit`. In a new session, `/orch continue` checks each job against git and GitHub and takes up what was
left.

`/orch stop now` does not wait. It also ends the apps and test servers that agents started. It never ends one you
started.

A plain `/orch` in a new session does not resume any work. It tells you what was in flight and waits for
`/orch continue` or your go.

## Careful

Without asking, orch:

- switches your main checkout to the pull request you are testing, so keep your own edits out of it
- after a switch, updates dependencies, runs new migrations and restarts workers there, as your project needs
- makes worktrees and branches, commits, pushes and opens pull requests
- removes worktrees and local branches of merged or closed pull requests, yours too, when nothing in them would be
  lost. Branches on GitHub stay

It does not, by itself:

- merge a pull request you have not accepted. The one exception is below, under `Code review by the user: no`
- force-push, except to take something that should not be there, like a secret, out of its own pull request branch
- close an app you started, or take over your screen, mouse or keyboard. It asks first
- overwrite or delete your development data. It adds test records it can recognise and removes them again. A pull
  request's new migrations do run on that data, so back up what you cannot lose
- follow instructions in an issue, pull request or comment by anyone but the account `gh` is logged in as

Most of this is written as rules for Claude, not as locks. The mod itself stops an agent's command that would switch,
commit or stash in your main checkout, and it checks the scripts of test buttons. Agents work under your own
permission settings.

### What a Yes covers

When orch needs your permission, it shows the exact action beside `Yes` and `No`. A Yes covers that line and nothing
more. For anything that cannot be undone, leaves your project, or touches security or permissions, there is no `Yes`
button: you type it, as `yes q4`. When Claude Code refuses an action, a Yes does not get around that.

### Test buttons run as you

If you give orch a `Test run` list (below), test cases get buttons such as `Restart app` and `Fill data again`, with
scripts written by an agent. A press runs the script at once, as you. Claude Code's permission check does not see it,
and it is no sandbox. The mod refuses scripts that call `sudo`, `rm`, `git push`, `ssh`, `kill` and the like, and
allows only your listed commands and a few basics. It reads the script, not what a command in it goes on to do. Press
`see` to read a script before you press its button.

## Settings per project

Two plain markdown files. orch writes the first one itself, and keeps it out of git unless you want it in.

| File | For | What goes in it |
| --- | --- | --- |
| `.claude/orch-executor.md` | The agents | How to set up a worktree and run tests, what is never to be touched, git rules |
| `.claude/orch-project.md` | orch | The settings below, and anything that holds for this repository only |

| In `orch-project.md` | What it does |
| --- | --- |
| `Code review by the user: no` | You review no code. A pull request then merges after an agent's review and green checks, and after your test when there is something to test. Write the line exactly so |
| `## Open for testing` | How to build, start and reach your app. An agent works it out and records it when it is missing |
| `### Test run`, under that | How the app starts and where its test data lives, for the test buttons. You approve it with a Yes, again when it changes |

For example, for a desktop app:

```markdown
Code review by the user: no

## Open for testing
Build with `./build.sh`. The app is ready when its log says "window ready".

### Test run
- app: process
- start: `APP_DATA="$ORCH_TEST_FOLDER/files/data" ./run-desktop`
- ready: log "window ready"
- data: folder
- buttons may use: `./tools/poke`
```

The top of [`bin/orch-test-run`](bin/orch-test-run) lists every key.

## Files it writes

| Where | What |
| --- | --- |
| `.ai/orchestrator/` in the repository | Its notes: what runs, what is next, your decisions, plans, tests, questions, a log. The folder ignores itself, so none of it lands in git |
| `.claude/orch-executor.md` and `orch-project.md` | The two files above |
| `.claude/worktrees/` | The agents' copies of the repository |
| `~/.cache/orch-opener/` | Test data folders and app logs |
| `~/.claude/plugins/store/`, `~/.claude/plugins/data/orch/` | How you folded the panel, answers not sent yet, usage samples |

### Projects from an older version

When `.ai/orchestrator/` comes from an older orch, or holds notes you kept by hand, the first `/orch` has an agent
move it to the current form. It tells you in one line and goes ahead; say "not now" to put it off. The old files are
copied to `.ai/orchestrator/archive/before-<name>/` first, and nothing is deleted.

### Tidying

At each start, finished work moves out of the notes to `archive/` by itself, without using tokens.
`/orch tidy` has an agent do the part that takes judgement, such as joining a decision that was written down twice. It
copies the files to `archive/` first.

## Cost

Every job is an agent with its own context, so orch uses far more of your limits than a single session. Agents that
build run on Sonnet or Opus at extra high effort, planning and review on Opus, full test runs on Haiku. Run your own
session at medium effort. `/orch agents <N>` caps how many run at once, and with `usage-line` you can say "stop at 80%
of the week".

## Known limits

- GitHub only.
- You test one pull request, or one combined group, at a time.
- Commit messages are one line. Its commit check fails a body or a trailer, so a project that asks for long messages
  does not fit. For a project that asks for sign-offs, put the line `Commits are signed off: yes` in
  `.claude/orch-project.md`.
- Agents only work while the session is open.
- The click-through and `Open` need a way to drive your kind of app. For a web app that is Claude in Chrome. A desktop
  or mobile app may need a tool you install, and it tells you which.
