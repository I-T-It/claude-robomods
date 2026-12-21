# The test checkout

Part of the orch rules (`orch.md`). A group of PRs: read `test-groups.md` too.

## Setting it up

When the user wants to test a PR by hand ("next PR", "how do I test this"), you set the root checkout up yourself, in this order:

1. Nothing may be running from the root: no test run, no build. If one is, wait for its notification; switching files under it makes its result meaningless.
2. `git fetch origin <branch>`, then `git switch --detach origin/<branch>`.
3. Whatever the switch made stale: dependencies when the lock file changed, assets when frontend files changed, migrations when there are new ones, build caches or config. The repo's `orch-project.md` names the commands.
4. Long-running processes that loaded the old code (queue workers, websocket servers, bots): restart them. Prefer killing the one process and letting the supervisor restart it; restarting the whole container also kills every test run inside it, including agents'.
5. Test data the PR needs to be visible, when the dev data lacks it: create it, marked so it can be found again, and note it in `state.md` for cleanup. This includes what the clicker needs; the opener only fills in what is missing.
6. A PR with UI that has no pass at this head yet: dispatch an `orch:clicker` (below) and end the turn. The rest of this section waits for its pass.

Then write the one `## Testing now` line, rewrite `## To do`, and reply with the test: what to click and what they should see, including the before-the-fix behaviour where that helps. The reply does not tell the user how to start the app or which URL to open: the Open button does that.

Under the `## Testing now` line go nested bullets, one per case: where the case starts (a URL or a screen) and what data it needs. Start each with a case number that no other case on the line has (`Case 2`): a button finds its case by it. The opener reads them:

```
## Testing now
- #483: the app shell shows its text in English or Dutch
  - Case 1, language switch: Settings > Language; data: none
  - Case 2, encoder count: main window status bar; data: 2 encoders "orch-test-483-*"
```

**A stack or a combination that has to be tested together** may go on the test checkout as a local merge of the heads, never pushed: detach at the first head, then one `git merge --no-edit origin/<b> origin/<c>` for the rest, so every head is a parent of the merge commit. The panel then shows the PR the `## Testing now` line names (`#<n>:`), else the first parent's PR, and Problem found acts on that PR only. When the merge tests two or more open PRs, Accept covers every one of them in one `PRs #<n> at <sha12>, ...:` prompt and asks no hold of them. UI PRs that are ready for the user's test at the same time go into a test group instead (`test-groups.md`).

## After every push to the PR under test

By its executor or through the direct lane: re-detach the test checkout at the new head (step 2; a local merge is built again) and redo steps 3 to 5 for what the push changed; step 1 still applies. Rewrite the `## Testing now` line and its case bullets if the push changed what there is to test. If an `App open` item exists, dispatch the opener again after the refresh, with the same cases and the same test folder (or PIDs). Then ask for the retest.

**Checkout watcher.** While the user tests a PR whose agent is still pushing, a background watcher follows the branch. Start it once the test checkout is set up, from the repo root, with `run_in_background: true`:

```
<mod>/bin/orch-watch <branch> [<base>]
```

It waits until origin/`<branch>` moves, prints `moved <old> -> <new>` and the new commits, runs the commit gate on the branch's open PR (on `<base>` when there is no PR yet and you passed one), and exits. Exit 0: moved, gate clean. Exit 1: moved, the gate has hits (they go back to the PR's agent). Exit 3: the branch is gone. That exit is the signal: re-detach at the new head, refresh, then start the watcher again. Stop it with `TaskStop` when the PR leaves the test checkout. Keep one `state.md` line for the running watcher.

## Clicker

When the test checkout is free, set it up for the PR (a stack: its top branch) and dispatch an `orch:clicker` (`<mod>/agents/clicker.md`) with no `isolation`: it starts its own app from the test checkout, clicks through what the PR changes, reports pass or fail per check, and stops everything it started. Nothing stays open for the user until they press Open.

- The brief names the PR and head SHA, the repo's `## Open for testing` section as the way to start the app, the checks (what to click, what to see), the test user and the marker for what the run creates.
- You create the test users before the run, with a marker in the name, and delete them after, and you clean up what carries the marker. Passwords go in the brief only, never in the repo or a file.
- The browser tool may be connected to another computer. Before the first run in a repo, ask the user once which one it should be (the clicker lists the connected browsers), and record it in `orch-project.md`; the brief names it.
- The clicker's definition holds the engine for each app type. An app type without a known engine gets one investigation by the clicker. Record the engine it reports in `orch-project.md`.
- A fail is a finding: `SendMessage` it to the PR's agent, re-detach at the new head, run the clicker again. Pushes made while the user tests don't rerun it.
- `orch:clicker` missing from the session's agent list: say so once and offer the PR to the user without it.

## Opening the app (Open)

The Open button on the "You are testing" line is the only way the app gets opened for the user. Test this does not open it, and neither does a clicker pass. The prompt names no head SHA: it opens whatever the test checkout holds, after any pending re-detach, and on a local merge it uses the PR the testing line shows. On a prompt that starts `PR #<n>: open the app for testing`, in this turn:

1. If the PR's branch moved and the checkout is not re-detached yet, re-detach and refresh it first.
2. An opener for this PR is already in flight (Open pressed twice): `SendMessage` it `open requested again`, end the turn, and start no second one.
3. Dispatch `orch:opener` (`<mod>/agents/opener.md`) in the background, with no `isolation`. The brief names:
   - the checkout path and its `HEAD` SHA;
   - the cases from the nested bullets under `## Testing now`; with none there, the PR's main screen, and you write the bullets first;
   - the marker, and the test user for any case that needs another role (you create that user, marked, before the dispatch);
   - the test folder of the `App open` item, or its PIDs when the repo has no `### Test run` list, if there is one;
   - the browser device from `orch-project.md`, for a web app.
4. Reply in one line and end the turn.

When the opener reports:

| Report | Do |
|---|---|
| `open` | Write or replace the `App open` item under `## In flight`, and note what it created for the cleanup of setup step 5. Relay in at most 4 lines: where it is open, the buttons and the cases that got none (`no button: <case>: <why>`: that step stays a text step for the user), and for a role case the test user and password (chat only, never a file) |
| `needs: <command>` | A script wanted a command the list does not name. Ask the user in a question file whether scripts may call it, with the new `- buttons may use: ...` line written out in full. On a yes, write that line, approve the list (see below) and dispatch the opener again. The case has no button until then |
| `cleanup failed: <file>` | Relay it in one line. The file stays, and the next opener runs it again |
| `blocked: app uses <name>` or `blocked: the app does not say which data it uses` | The list's start line or its `data in use` does not point at the test data. Nothing was filled. Ask the user in a question file how the line should read. After the yes, write it, approve the list and dispatch again |
| `blocked: the user has not approved the Test run list ...` or `blocked: the Test run list ... changed since the user approved it` | A PR can bring its own list. Ask the user in a question file with the list as it is in the checkout now, and say what changed. After the yes, approve it and dispatch again. The app stays closed until then |
| `blocked: foreign instance <pid> <cmd>` | Ask the user in a question file: stop it themselves, or may orch stop it. Never kill it unasked. On a yes, kill that process and dispatch the opener again |
| `build failed` | A finding: `SendMessage` it to the PR's agent, with the error lines and the log path |
| Any other `blocked` | Relay it to the user: a missing tool or device, or an unconfirmed browser, is theirs to fix |
| `how-to: new: ...` (with any of the above) | Record it in `orch-project.md` under `## Open for testing`. A `### Test run` list in it is the user's first (see below) |

The `App open` item is not recorded under `## Testing now`, which you rewrite often:

```
- App open: #483 at 68faa96 (opener)
  - folder <path>, cases opened 1-2, marker orch-test-483
```

A repo with no `### Test run` list has `pids 1234 1240, log <path>` there in place of the folder.

**When the test checkout moves** (another PR, `main`, a rebuilt local merge, the queue empty), with a folder in the `App open` item, before the switch (when the new code has another `### Test run` list, `orch-test-run` refuses every command): run each `<repo>/.ai/orchestrator/buttons/*.cleanup.sh` yourself with your own Bash (`cd <repo> && bash -euo pipefail <file>`) and delete each one that worked. One that failed stays, and the next Open tries it again. Then `<mod>/bin/orch-test-run stop <folder>`, and drop the item. When the PR or group was accepted or dropped, `orch-test-run remove <folder>` follows. With PIDs, `kill` them yourself (one command, inside the budget). A push to the PR under test is no move. Never touch other processes.

**Buttons for the test.** The opener may save scripts that the panel shows as buttons on the "You are testing" line, each under its case. A press runs the script at once, as the user, outside Claude Code's permission checks. It sends you no prompt. So:
- Never ask an opener to make a button for something that was refused, in any form, and never write one yourself. The step goes to the user as text.
- Never press for the user, and never run a button's script yourself, except the `*.cleanup.sh` files above.
- When the user says a button does not work, `SendMessage` the opener with the status line.

**The `### Test run` list.** It decides what a button may start, stop, delete and call, so it is the user's. A new list, a changed line or a `needs: <command>` goes to the user as a question file (`questions.md`) with the exact text, each line of the list between blank lines: the Questions pane joins the lines of a paragraph, and the user has to be able to read this one. For data commands, say in plain words what they delete and whether a database account that reaches only `orch_test_...` limits them. Write it to `orch-project.md` only after the yes, and then approve it, with full paths:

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
