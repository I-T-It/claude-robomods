# usage-line

A row of gauges under the prompt: how full the context is, how much of your 5-hour and 7-day limits you have used,
and what the session has cost in euros. Claude gets the limit figures too, so you can ask it to stop at a cap. It is
for people on a Claude subscription who keep an eye on their limits.

## Install

```sh
claude plugin marketplace add I-T-It/claude-robomods
claude plugin install usage-line@robomods --scope user
```

Run `/reload-plugins` in an open session.

You do not need a token or another mod. Claude Code only reports the 5-hour and 7-day limits on a subscription, so
without one you get the context gauge and the session total, and no limit figures. The gauges are drawn in the
terminal.

To turn it off or remove it, then run `/reload-plugins` again:

```sh
claude plugin disable usage-line@robomods
claude plugin uninstall usage-line@robomods
```

## Commands

There are no commands and no skills. It does this by itself:

| When | What happens |
| --- | --- |
| A session starts | Draws the gauges and fetches the dollar to euro rate |
| Every 30 seconds, and when Claude Code measures usage | Updates the gauges |
| You send a prompt | Claude gets a `Usage:` line with both limits |
| Claude or a subagent has run a tool | It gets the line again, but only if a limit moved into another 5-point step since it was last told. A subagent also gets it after its first tool |
| A turn of the main conversation ends | Adds its tokens to the session total |
| A limit figure changes | Rewrites `usage.json` |

## What you see

### The gauges

In a terminal about 120 columns wide:

```text
ctx ━━━╸──── 42% 84.0k/200.0k   5h ━─┃───── 12% ↓ ↻ 3h 40m   7d ━━━━┃─── 63% ~ ↻ 2d 21h   Σ 1.3M tkn · €3.68
```

- `ctx` is how full the context window is.
- `5h` and `7d` are how much of each limit you have used. The `┃` tick is how much of the window's time has passed.
- The gauges and figures go from teal through green, yellow and red to violet as they fill.
- The arrow compares those two. `↓` is under half the pace of the clock, `~` is about on pace (up to 1.1 times) and
  `↑` is faster. A yellow `↑` turns red from 1.5 times.
- `↻` is the time until that limit resets.
- `Σ` is the tokens used in this session and the session's cost.

Before the first reply there is nothing to measure yet:

```text
ctx ──────── –
```

### A cap for Claude

You type:

```text
Work through the list. Save and stop at 80% weekly.
```

Claude gets this line together with your prompt:

```text
Usage: 7-day 63% (resets in 2d 21h), 5-hour 12% (resets in 3h 40m)
```

It gets a fresh one as the figures climb, so it can see when 80% is reached. The mod only reports. Stopping is up to
Claude.

### A file for your scripts

`~/.claude/plugins/data/usage-line/usage.json`, or the same path under `$CLAUDE_CONFIG_DIR` when that is set:

```json
{
  "updatedAt": "2026-10-22T12:00:00.000Z",
  "sevenDay": {
    "percent": 63,
    "resetsAt": "2026-10-25T09:00:00.000Z"
  },
  "fiveHour": {
    "percent": 12,
    "resetsAt": "2026-10-22T15:40:00.000Z"
  }
}
```

A limit with no reading is `null`. The file is only rewritten when a figure changes.

## Settings, data and cost

There are no settings.

The mod keeps the exchange rate and the token totals of your last 50 sessions in its own store file under
`~/.claude/plugins/store/`. It also writes `usage.json`, described above. If you want that file gone after removing
the mod, delete `~/.claude/plugins/data/usage-line/`.

It makes no model calls. The `Usage:` line adds a few dozen tokens to Claude's context each time.

It asks `https://open.er-api.com/v6/latest/USD` for the exchange rate and keeps the answer for a day. If that fails
it uses the last rate it had, or 0.92.

## Known limits

- The cost is in euros only. It is Claude Code's own cost figure, converted.
- The token total counts the main conversation, not subagents. It includes cache reads and writes, so it grows much
  faster than what you type.
- A new session has no limit figures until the first reply, so your first prompt carries no `Usage:` line.
- Under 100 columns the bars are left out and only the figures show. From 140 columns the bars are wider.
- A terminal with 16 colours gets fixed colour bands instead of a smooth blend.
- If you have your own status line command, it stays, below the gauges.
