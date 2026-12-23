# progress

A side pane with the task lists of your session and every subagent: what is done, what is running and what comes
next. It is for people who run longer jobs or several agents and want to follow them without reading the transcript.

## Install

```sh
claude plugin marketplace add I-T-It/claude-robomods
claude plugin install progress@robomods --scope user
```

Run `/reload-plugins` in an open session.

It needs nothing else.

To turn it off or remove it, then run `/reload-plugins` again:

```sh
claude plugin disable progress@robomods
claude plugin uninstall progress@robomods
```

## Commands

| Command | What it does |
| --- | --- |
| `/progress` | Closes the pane when it is showing, and opens it otherwise |

There are no skills. The mod does this by itself:

| What | Detail |
| --- | --- |
| Opens the pane | When a session starts. In a window too narrow for it, it stays hidden until you type `/progress` |
| Reads task lists | From `TodoWrite`, `TaskCreate`, `TaskUpdate` and its own tool |
| Adds a tool | `mcp__progress__tasks`, in every session, so one without the built-in task tools can keep a list too |
| Asks Claude to keep a list | A short rule in the system prompt, for work of 3 or more steps |
| Asks each subagent too | One line at the end of its prompt. Forks, workflow agents and `orch:` agents do not get it |
| Marks finished subagents | It checks every 3 seconds |

## What you see

### A session with two subagents

The main session comes first, then the subagents that are running, then the ones that are done:

```text
● main 1/4
  ✓ Read the current parser
  ▸ Writing the new parser
  ○ Run the tests
  ○ Update the docs

● general-purpose: Find the slow query 0/2
  ▸ Reading the query log
  ○ Time each query

✓ Explore: List the callers 3/3
```

`✓` is done, `▸` is running and `○` is still to do. The number is tasks done out of all tasks. A subagent that has not
written a list yet shows `no task list`.

### A long list

Only the last two finished tasks and the next three are shown. Running tasks are always shown.

```text
● main 5/11
    +3 done
  ✓ Move the settings screen
  ✓ Move the login screen
  ▸ Moving the search screen
  ○ Move the profile screen
  ○ Move the help screen
  ○ Remove the old router
    +2 more
```

### Closing it

```text
/progress

Progress pane closed.
```

Before anything has written a list, the pane says:

```text
No tasks yet. They show up here once an agent writes a task list.
```

## Settings, data and cost

There are no settings, and nothing is written to disk. The lists live only as long as the session.

It makes no model calls of its own. The tool, the rule in the system prompt and the line for subagents add a few
hundred tokens to requests, and Claude spends some more each time it updates a list.

## Known limits

- The pane only shows what agents write down. An agent that keeps no list shows as `no task list`, and leaves the pane
  when it is done.
- The list can lag behind the work when an agent forgets to update it.
- Long task names are cut at the width of the pane.
