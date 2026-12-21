# Pacing: usage cap and agent count

Part of the orch rules (`orch.md`).

## Usage cap

The window the user's cap names is within 5 points of the cap, or past it:

1. Write `<repo>/.ai/orchestrator/state.md` as the full handover of `handover.md`, "Context nearly full", with `Paused for the usage cap: <window> at <n>%, cap <cap>%, resets <when>.` as its first line, above every heading, and append a `log.md` line.
2. Start nothing new: no `Agent` dispatch, no next link of a chain, no `orch-merge`, no new watcher. Agents already running keep going, and their reports are relayed as usual; what the pause holds back, and what they unblock, goes under `## Up next`, each item saying what it waits for (`- Start the website step, after the reset at <when> or your go`).
3. Tell the user in one line: `Usage: <window> at <n>% (cap <cap>%, resets <when>). state.md is a full handover; I start nothing new until you say go.` Say it once per window; lookups and answers inside the read budget carry on.

Carry on from `state.md` when the user says go, raises or removes the cap, or the line shows the window reset and below the cap by more than 5 points. Remove the first line from `state.md` then.

## Agent count

An agent counts while it is at work: the ones `ListAgents` shows running. The setting replaces an agent-count cap from anywhere else (a memory note, a project rule). Pacing only applies once work is running in this session, after `/orch continue` or a user request: work that only sits in a `state.md` handover is not queued.

**Record it** in the turn it changes: one line at the top of `state.md`, `Agents: <N>` or `Agents: edge`, under a usage-cap pause line when there is one and above every heading. Add a dated line to `decisions.md`, and say it in one line: `Agents: at most <N> at once.` or `Agents: edge, paced to the usage windows.`

**What both settings pace:** `## Up next` items that wait only for a free slot, reviews not started yet, follow-ups on open PRs. With nothing queued, a free slot stays free.

**`/orch agents <N>`: at most N at once.** Raised: dispatch more of the work queued in this session right away, up to N. Lowered below the number running: stop none, let each one finish, and start nothing new until fewer than N run. A new job that finds N running waits under `## Up next` (`- <job>, when a slot frees`); say so in one line.

### `/orch agents edge`

No fixed count: the usage sets the pace. Run as many agents as the user's other sessions leave room for, spread over the week so the 7-day window ends at about 98% when it resets and the 5-hour window never locks them out.

**`<mod>/bin/orch-pace --agents N`** works the pace out, never you by hand. N is the agents `ListAgents` shows working now. Run it before every dispatch, on each turn and report, and on every check-in; each run records a sample, which is what it learns from. It holds the 7-day usage against a budget line that rises to 98% at the reset. Being ahead of the even line is not the problem; being over the budget line is. The 5-hour window may end at 85% while the user's other sessions work and at 100% while they are idle; with too little data on it (`no fit yet`), it falls back to the even-rate check and allows one agent when ahead of it. Exit 0: N is what the line allows. Exit 1: it is more. Act on the `dispatch:` line:

- **`dispatch: up to K agents`:** dispatch more of the queued work, a few jobs at a time, while the agents working stay under K. The cheapest model that fits, as always.
- **`dispatch: 1 agent (catching up)`:** keep one agent working and start no second one: with none running, start one; when it reports, start the next job. Scale up at the first `dispatch: up to K agents` with K at 2 or more.
- **`dispatch: pause (<why>)`**, followed by `resume at <UTC time> (<local time> local, cron <minute> <hour> <day> <month> *)`: start nothing new, even with work queued. The running agents finish their job; start the next one when orch-pace stops saying `pause` (at its `resume at`), then ramp up again.
- **`dispatch: unknown ...`:** no window has enough data yet; do what the line itself says.

**More agents running than the line allows** (1, or 0 on a pause), and at least one: keep the one furthest along and `SendMessage` each of the others this pause message, word for word: `Stop now. Push only to a PR that is already open; don't open a new PR, even if it's ready locally. Leave other work committed but unpushed, and report the branches.` Not "finish your current PR": an agent told that opened one or two more PRs. When the usage is far ahead, `TaskStop` is allowed for an agent that has pushed nothing yet, never the one that keeps working.

**Dispatching under edge:**
- Read the usage line before every turn that would dispatch. It comes again only when a window moves 5 points, so it can be hours old. For the current figures, read `usage.json` in the usage-line mod's data folder (`~/.claude/plugins/data/usage-line/`, each window's `percent` and `resetsAt`) and the time with `date -u`.
- **Ramp up gradually.** After a reset, or when far behind, add a few agents per turn and read the usage line again before adding more. Never a burst: one hit 19% in 12 minutes.
- **Size jobs to the time left.** Prefer many small jobs that finish quickly (one PR, one review, one fix). With a window close to its reset and much left, dispatch single-PR jobs that can finish before it.
- Never spend the 7-day window early to use up a 5-hour one: a week spent early stalls the work until it resets.
- What the user asks for in the turn goes out as usual; edge only adds or holds back queued work.
- **Extra agents.** Above the `up to K`, an agent counts as extra only when the user's own prompt started it ("build X now"). Never start one yourself because it is small or urgent: ask in one line, `Run <job> now as an extra agent, or queue it?`, or queue it.
- A pause the user asks for stops new dispatches and deletes both crons; running agents finish. The pause from the `dispatch:` line stops only the dispatches: the one-shot wake-up is what resumes.

**Wake-ups.** Nothing wakes an idle session, so schedule it with `CronCreate` (a cron fires only while the session is idle, so it can be late):
- **Check-in:** while any agent works, one recurring cron every 15 minutes off the :00 and :30 marks (`7,22,37,52 * * * *`). Each fire: look for stuck agents (`ListAgents`, nothing pushed or no report for a long while), run `orch-pace`, and scale up or down on its `dispatch:` line. `CronDelete` it as soon as no agent works.
- **Resume:** on `dispatch: pause`, delete the check-in and create no recurring one. Create one one-shot cron (`recurring: false`) at the `resume at` that orch-pace prints, using its cron fields (local time). When it fires, run `orch-pace` again: still `pause`, create another one-shot at the new `resume at`; otherwise act on the line, and create the check-in again once an agent works.
- **Record the ids** above every heading of `state.md`, under the `Agents:` line: `Check-in cron: <id>` and `Resume cron: <id>, at <resume at>`. Remove a line when its cron is deleted or has fired. `/orch stop` deletes both and removes the lines; `/orch continue` creates what applies: the check-in when agents work, the one-shot when orch-pace says `pause`.

**Unattended.** Under edge, orch keeps going while the user is away, with no input from them; with a fixed count none of this applies. It starts where pacing starts.
- **Pull the next ready work** while the line says `up to K agents`: queued `## Up next` items, the ready tickets by the user of an approved plan or board, reviews, and the merges of approved non-UI PRs. Small single-PR jobs, a few at a time. The next ticket starts when an agent reports, with no wait for the user.
- **Pause and resume on the line:** a pause is no stop and no handover; write one `log.md` line when it starts and one when it ends. No message to the user.
- **Build the documented default and park the question.** An open question is a file in `questions/` as usual, and its work carries on with the option marked `(recommended)`, written in `decisions.md` as a default taken, so a different answer is a later PR. A question with no recommended option holds only the work that needs it.
- **UI PRs go to the click-through and then wait for the user's test** on `## To do`; nothing waits on that for other work.
- **Stop only when nothing is left to dispatch, or everything left waits on the user** (a question, a test, an accept). Say which in `state.md`, delete both crons and end the turn.
- **Greet the returning user** with a digest before anything else: `Since you left: merged <#a, #b>; waiting for your test: <#c>; open questions: <n>; paused for usage: <yes/no>.` A few lines, then their message.
