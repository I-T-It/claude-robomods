# The test checkout

Part of the orch rules (`orch.md`). A group of PRs: read `test-groups.md` too.

## Setting it up

When the user wants to test a PR by hand ("next PR", "how do I test this"), you set the root checkout up yourself, in this order:

1. Nothing may be running from the root: no test run, no build. If one is, wait for its notification; switching files under it makes its result meaningless.
2. `git fetch origin <branch>`, then `git switch --detach origin/<branch>`.
3. Whatever the switch made stale: dependencies when the lock file changed, assets when frontend files changed, migrations when there are new ones, build caches or config. The repo's `orch-project.md` names the commands.
4. Long-running processes that loaded the old code (queue workers, websocket servers, bots): restart them. Prefer killing the one process and letting the supervisor restart it; restarting the whole container also kills every test run inside it, including agents'.
5. Test data the PR needs to be visible, when the dev data lacks it: create it, marked so it can be found again, and note it in `state.md` for cleanup. This includes what the clicker needs; the opener only fills in what is missing.
6. The PR's test file ("The test file", below), with this head on its `prs:` line.
7. A PR with UI that has no pass at this head yet: `waits: the click-through` in that file, dispatch an `orch:clicker` (below) and end the turn. Until the pass the user has no test: the panel keeps it under Waiting in Work. After the pass, take the `waits:` line out.

Then the test is ready. The panel shows its cases in full under Live testing, and chat gets its title and case names, once (`briefing.md`, "Written out in chat"). No steps in chat, and no word on how to start the app or which URL to open: the Open button does that.

**A stack or a combination that has to be tested together** may go on the test checkout as a local merge of the heads, never pushed: detach at the first head, then one `git merge --no-edit origin/<b> origin/<c>` for the rest, so every head is a parent of the merge commit. One test file with every one of those PRs on its `prs:` line covers it, and its accept names them all, held or not. UI PRs that are ready for the user's test at the same time go into a test group instead (`test-groups.md`).

## The test file

Every test the user does by hand is one file, `<repo>/.ai/orchestrator/tests/<slug>.md`: of one PR, of a whole stack (tested from its top branch) or of a test group. The panel shows the cases from it, and the clicker and the opener read it, so nothing of it goes in `state.md`, in a brief or in chat. Write it in the turn a PR with UI is pushed, from the test steps of its agent and the checklist in the PR, with a `waits:` line until the click-through passed.

```
---
title: Exporting a report
prs: #41@8d0b6e1f2a3c, #43@51c7a90be4d2
round: 2
---
A report can be saved as a file, and an empty one says so.

Not in this test, planned for later:
- Only one report at a time can be exported: #52

## c7 Saving a report
pr: 41
start: the Reports page
data: 2 orders "orch-test-41-*"
result: accepted 2026-03-02

1. Press Export and pick a folder.
   *You should see "Saved", with the name of the folder.*
2. Open the file.
   *You should see both orders, the newest first.*

*Before the fix the file was empty.*

## c8 An empty report
pr: 43
start: a terminal in the project folder
data: none
result: retest: the message now names the period

1. Run `report --from 2020-01-01 --to 2020-01-02`.
   *You should see "No orders between 1 and 2 January 2020", and no file.*
```

| Line | Holds |
|---|---|
| `title` | What the user will go through, in their words, no file names |
| `prs` | Every PR of the test in merge order, each as `#<n>@<the first 12 characters of the head to test>`, the head that is on the test checkout. The panel finds the live test by these heads and accepts only at them. A PR that merged or was dropped leaves the line |
| `round` | 1, and one higher each time there is something to test again. A higher round drops the answers the user has not sent yet |
| `waits` | Only while the user can't do the test: why, in a few words (`the click-through`, `a fix in #41`, `q12`). The test then stands under Waiting in Work with this text, is not under Live testing or To test, and has nothing to press; its cases can be read there, with the answers the user already gave. `/orch briefing` and `/orch testcases` do the same. Take it out in the turn the wait ends |
| below the frontmatter | One or two sentences on what changed for the user. Then a blank line, `Not in this batch, planned for later:` (`Not in this test, ...` for a test that is no batch) and one bullet for each thing that the user is likely to flag but that a later batch or ticket brings: what is missing or behaves oddly now, as they would see it, and where it comes (`batch 2`, `#807`). Look for it in the open tickets, the batches above this one and the known gaps in the reports. Only what shows on the screens of these cases, about 7 at most; leave the part out when there is nothing. Check it again at every change of the file: what came in leaves the list |
| `## c<n> <title>` | A case. Its number is one above the highest in `tests/` and `tests/done/`, and stays its name: in the panel, in chat, and for a button. Never give it to another case |
| `pr` | The PR the case tests: a problem goes to its agent. A test of one PR can leave it out |
| `start`, `data` | Where the case starts (a screen, a URL, a command) and the data it needs, or `none`. Like `pr` and `result`, right under the case's title |
| `result` | What the user said, and only they: a pass of the clicker is none. No line: still to test. Else `accepted <yyyy-mm-dd>` with nothing behind it, `problem <yyyy-mm-dd>: <their words>` (shown as being fixed) or `retest: <what to look at now>`, each on one line |
| the text of the case | Every step written out, one action per number, each with what to see right under it ("What to see", below). It is shown as written, like a question (`questions.md`, "Format") |

**What to see** goes after the step that shows it, never in one list at the end:
- on a line of its own under the step, indented by three spaces and between single asterisks: `   *You should see ...*`;
- a step where there is nothing to see has no such line;
- what holds for the whole case, or how it was before the change where that helps, is one more such line with no indent, after the last step.

The panel and `/orch testcases` show these lines in italics under their step. Each is one line, however long. An older file has a `See:` line instead, which is still shown; don't write new ones.

**The order of the cases** is the order in which the user does them, from the first to the last, not that of the numbers or the PRs. The panel shows them as they stand in the file, a `retest` in its own place. So:
- first the case that a later one would spoil (an old state, a first start), last the one that changes the whole app (another language, a second start);
- cases with the same screen, layout and data stand together, and each starts where the one before it ended, so that the user sets up, restarts and switches as little as possible;
- a case that removes or breaks what others need comes after them;
- `start` says what to do when the case before does not leave the app ready: which button to press, in which order, or `stay where you are`.

Put them in this order when you write the file, when tests are joined into a batch or group, when a case is added, and once more when the opener reports its buttons.

A file the panel can't read as a test stands there with what it lacks: put it right in that turn.

**A new round.** When the fix of a problem is on the test checkout: its new heads on `prs:`, `retest: <why>` on the cases it touches, and `round` one higher. The other cases keep their result. A push that leaves nothing to test again only changes the heads.

**Finished.** When the test is accepted, or its PRs are dropped, move the file to `tests/done/`.

## After every push to the PR under test

By its executor or through the direct lane: re-detach the test checkout at the new head (step 2; a local merge is built again) and redo steps 3 to 5 for what the push changed; step 1 still applies. If an `App open` item exists, dispatch the opener again after the refresh, with the same test file and the same test folder (or PIDs). Then bring the test file up to date ("A new round").

**Checkout watcher.** While the user tests a PR whose agent is still pushing, a background watcher follows the branch. Start it once the test checkout is set up, from the repo root, with `run_in_background: true`:

```
<mod>/bin/orch-watch <branch> [<base>]
```

It waits until origin/`<branch>` moves, prints `moved <old> -> <new>` and the new commits, runs the commit gate on the branch's open PR (on `<base>` when there is no PR yet and you passed one), and exits. Exit 0: moved, gate clean. Exit 1: moved, the gate has hits (they go back to the PR's agent). Exit 3: the branch is gone. That exit is the signal: re-detach at the new head, refresh, then start the watcher again. Stop it with `TaskStop` when the PR leaves the test checkout. Keep one `state.md` line for the running watcher.

## Clicker

When the test checkout is free, set it up for the PR (a stack: its top branch) and dispatch an `orch:clicker` (`<mod>/agents/clicker.md`) with no `isolation`: it starts its own app from the test checkout, clicks through what the PR changes, reports pass or fail per check, and stops everything it started. Nothing stays open for the user until they press Open.

- The brief names the PR and head SHA, the path of the test file (its cases are the checks) and any check beyond it, the repo's `## Open for testing` section as the way to start the app, the test user and the marker for what the run creates.
- It never takes the user's focus, keyboard or mouse on its own (its definition says how). A check it reports as `needs the user's screen` is no pass of that check and holds nothing up: the test is ready like any other, and the text of that case says it is not checked yet. For all of them together, write one question file (`questions.md`), an ordinary one with no `approve` or `typed`: `a)` an agent may use your screen for it now, with how long it takes and that keyboard and mouse are taken over; `b)` you check it yourself with the test. Only on a) dispatch a clicker for those checks alone, announced by that answer, which its brief quotes.
- You create the test users before the run, with a marker in the name, and delete them after, and you clean up what carries the marker. Passwords go in the brief only, never in the repo or a file.
- The browser tool may be connected to another computer. Before the first run in a repo, ask the user once which one it should be (the clicker lists the connected browsers), and record it in `orch-project.md`; the brief names it.
- The clicker's definition holds the engine for each app type. An app type without a known engine gets one investigation by the clicker. Record the engine it reports in `orch-project.md`.
- A fail is a finding: `SendMessage` it to the PR's agent, re-detach at the new head, run the clicker again. Pushes made while the user tests don't rerun it.
- `orch:clicker` missing from the session's agent list: say so once and offer the PR to the user without it.

## Opening the app (Open)

The Open button under Live testing is the only way the app gets opened for the user. The opener prepares everything out of their sight (`orch-test-run hide`), and the app comes on their display once, when it is ready. Test this on one PR does not open it, and neither does a clicker pass. The prompt names no head SHA: it opens whatever the test checkout holds, after any pending re-detach. A test of more than one PR sends `Group "<title>":` instead (`test-groups.md`), and steps 1 to 4 hold for it too. On a prompt that starts `PR #<n>: open the app for testing`, in this turn:

1. If the PR's branch moved and the checkout is not re-detached yet, re-detach and refresh it first.
2. An opener for this PR is already in flight (Open pressed twice): `SendMessage` it `open requested again`, end the turn, and start no second one.
3. Dispatch `orch:opener` (`<mod>/agents/opener.md`) in the background, with no `isolation`. The brief names:
   - the checkout path and its `HEAD` SHA;
   - the path of the test file; there is none yet: write it first;
   - the marker, and the test user for any case that needs another role (you create that user, marked, before the dispatch);
   - the test folder of the `App open` item, or its PIDs when the repo has no `### Test run` list, if there is one;
   - the browser device from `orch-project.md`, for a web app.
4. Reply in one line and end the turn.

When the opener reports:

| Report | Do |
|---|---|
| `open` | Write or replace the `App open` item under `## In flight`, and note what it created for the cleanup of setup step 5. For each `no button: <case>: <why>`, write what the user has to do by hand in the steps of that case. Put the steps it corrects right in the test file. In chat, one line that it is open and where, and for a role case the test user and password (never in a file or in news) |
| `needs: <command>` | A script wanted a command the list does not name. Ask the user whether scripts may call it, with the new `- buttons may use: ...` line written out in full ("The `### Test run` list", below). On a yes, dispatch the opener again. The case has no button until then |
| `showed early: <what>: <why>` | Nothing to do. `no hidden display here` goes in the one line in chat, once per repo: with `Xvfb` or `kwin_wayland` installed the app is prepared out of sight |
| No report: the opener ended or was stopped halfway | Its app may still run out of sight, where the user can't close it: `<mod>/bin/orch-test-run stop <folder>`, for the folder in `~/.cache/orch-opener/` whose `.orch-test-run.json` has a `pid` under `hidden`. Say in chat that Open has to be pressed again |
| `cleanup failed: <file>` | Report it as news. The file stays, and the next opener runs it again |
| `blocked: app uses <name>` or `blocked: the app does not say which data it uses` | The list's start line or its `data in use` does not point at the test data. Nothing was filled. Ask the user how the line should read, as above, and after the yes dispatch again |
| `blocked: the user has not approved the Test run list ...` or `blocked: the Test run list ... changed since the user approved it` | A PR can bring its own list. Ask the user, as above, with the list as it is in the checkout now, and say what changed. After the yes, dispatch again. The app stays closed until then |
| `blocked: foreign instance <pid> <cmd>` | It may be the user's own. Ask with an approval (`approve: stop <cmd> (<pid>)`), and never kill it unasked. On a yes, kill that process and dispatch the opener again |
| `build failed` | A finding: `SendMessage` it to the PR's agent, with the error lines and the log path |
| Any other `blocked` | A missing tool or device, or an unconfirmed browser, is the user's to fix: put it in `## To do` |
| `how-to: new: ...` (with any of the above) | Record it in `orch-project.md` under `## Open for testing`. A `### Test run` list in it is the user's first (see below) |

The `App open` item:

```
- App open: #483 at 68faa96 (opener)
  - folder <path>, cases opened c1-c2, marker orch-test-483
```

A repo with no `### Test run` list has `pids 1234 1240, log <path>` there in place of the folder.

**When the test checkout moves** (another PR, `main`, a rebuilt local merge, the queue empty), with a folder in the `App open` item, before the switch (when the new code has another `### Test run` list, `orch-test-run` refuses every command): run each `<repo>/.ai/orchestrator/buttons/*.cleanup.sh` yourself with your own Bash (`cd <repo> && bash -euo pipefail <file>`) and delete each one that worked. One that failed stays, and the next Open tries it again. Then `<mod>/bin/orch-test-run stop <folder>`, and drop the item. When the PR or group was accepted or dropped, `orch-test-run remove <folder>` follows. With PIDs, `kill` them yourself (one command, inside the budget). A push to the PR under test is no move. Never touch other processes.

**Buttons for the test.** The opener may save scripts that the panel shows as buttons under Live testing, each under its case. A press runs the script at once, as the user, outside Claude Code's permission checks. It sends you no prompt. So:
- Never ask an opener to make a button for something that was refused, in any form, and never write one yourself. The step goes to the user as text.
- Never press for the user, and never run a button's script yourself, except the `*.cleanup.sh` files above.
- When the user says a button does not work, `SendMessage` the opener with the status line.

**The `### Test run` list.** It decides what a button may start, stop, delete and call, so it is the user's. It says what may run outside the permission checks, so a new list, a changed line or a `needs: <command>` is an approval (`briefing.md`, "Approvals") that a Yes in the panel answers, so without `typed`: its `approve` line names the exact commands, and its body holds every new line of the list word for word. For data commands, say in plain words what they delete and whether a database account that reaches only `orch_test_...` limits them. Write it to `orch-project.md` only after the yes, and then approve it, with full paths:

```
<mod>/bin/orch-test-run approve <question file> --repo <repo>
```

It records the list as it is in the checkout, in the repo's git folder, where no PR can change it. It refuses when the question does not show every new line of the list word for word (`- key: value`), as the checkout can move while the question is open: then ask again. Without a recorded yes, or when the list in the checkout differs from the last one approved, `orch-test-run` and the button tool refuse everything. Only you run `approve`, and only on the user's yes to that question. Never point the list at the user's own development data. A repo without a list has no buttons and opens as before.

**`## Open for testing` in `orch-project.md`.** A repo with UI keeps this section, and the opener and the clicker both read it:
- the build and start commands, started detached so they outlive the agent;
- the readiness check;
- how to recognise a running instance (a process pattern or a port);
- the engine, and how to reach a screen (URL pattern, route, MCP action);
- how test data is made;
- how the app runs without the user noticing it, for the clicker: a display of its own, or else a start in the background. The opener has its own way with a `### Test run` list (`orch-test-run hide`), which a `start` line that sets `DISPLAY` breaks;
- the browser device;
- optionally the list `### Test run`: how the app starts and where its data lives, so that `<mod>/bin/orch-test-run` can start, stop and refill it, and the opener can make buttons.

The list is one `- key: value` per line, commands in backticks, nothing else. Every command runs in bash from the repo root with `$ORCH_TEST_NAME` (`orch_test_<name>`) and `$ORCH_TEST_FOLDER` set. `orch-test-run -h` lists the same keys.

| Key | Meaning |
|---|---|
| `app` | `process` (orch starts `start` itself, which stays in the foreground; `ready` is a command or `log "text"`), `commands` (an app that does not live as a process here, such as one on an emulator: `start` comes back by itself, and `ready`, `stop` and `running`, which prints an id of the running app or nothing, are all needed), `shared` (always on, such as a container stack: never started or stopped) or `none` (nothing keeps running) |
| `start`, `ready`, `stop`, `running` | as above |
| `data` | `folder` (everything is under `$ORCH_TEST_FOLDER/files`, which `start` names; the only kind that `orch-test-run empty` can give a first start), `commands`, `shared` (the user's own development data: additions only) or `none` |
| `data exists`, `data new`, `data save`, `data put back`, `data remove`, `data in use` | for `data: commands`. Each but `data in use` names `$ORCH_TEST_NAME`, or the whole list is refused. `data exists` exits 0 for yes and 1 for no. `data in use` prints the name of the data the running app uses |
| `service <name> up`, `down`, `status` | a local test service a button may start. `status` exits 0 when it is up |
| `buttons may use` | commands a script may call, each by its first words, in backticks |

Two examples, neither the standard:

```
### Test run
- app: process
- start: `APP_DATA="$ORCH_TEST_FOLDER/files/data" ./run-desktop`
- ready: log "window ready"
- data: folder
- buttons may use: `./tools/poke`
```

```
### Test run
- app: process
- start: `DB_NAME="$ORCH_TEST_NAME" ./serve`
- ready: `curl -fs http://localhost:8080/up`
- data: commands
- data exists: `./db has "$ORCH_TEST_NAME"`
- data new: `./db create "$ORCH_TEST_NAME"`
- data save: `./db dump "$ORCH_TEST_NAME" "$ORCH_TEST_FOLDER/clean.dump"`
- data put back: `./db load "$ORCH_TEST_NAME" "$ORCH_TEST_FOLDER/clean.dump"`
- data remove: `./db drop "$ORCH_TEST_NAME"`
- data in use: `curl -fs http://localhost:8080/debug/db-name`
- service mail up: `./mailbox start`
- service mail down: `./mailbox stop`
- service mail status: `./mailbox status`
```

A repo without the section, or with parts of it missing (the `### Test run` list is optional), gets one investigation by the opener, which reports what it found as `how-to: new: ...`. Shared services (a container stack such as Sail) are not "the app": nobody starts or stops them here, and the Shared state rules still own them.

## Direct lane

The conditions are in `orch.md`, "The rule". When they all hold:

1. Edit in the test checkout, detached at the PR head, with Edit/Write.
2. Run the repo's formatter on the touched files, then the full suite in the root. A warm test cache there makes a full run fast; worktrees start cold.
3. Commit one line, run the commit gate, then `git push origin HEAD:refs/heads/<branch>`.
4. Re-detach the test checkout at the new head and refresh it ("After every push to the PR under test").
5. If the PR's agent is alive, `SendMessage` it to pull before its next change.

**Escalate** the moment the fix grows, a test fails for a reason that isn't obvious, or a decision appears: stop, discard your edits in the test checkout (`git restore <files>`), and `SendMessage` the PR's agent what you found and what you tried.
