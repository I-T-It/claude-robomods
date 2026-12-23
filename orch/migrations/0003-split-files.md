# 0003: what comes next, decisions and notes in files of their own

## What changed, and why

`state.md` and `decisions.md` are read again and again, whole, while most turns need a few lines of them. Now:

- `next.md` has `## Up next` and `## Saved for later`. The panel reads them there.
- `decisions/<topic>.md` has the decisions about one topic, and `index.md` a line per topic, so a reader opens only the one they need. `decisions.md` keeps the ones without a topic of their own.
- `notes.md` has facts about work that is still to come, under a heading per ticket, PR or topic.

The rest of `state.md`, and `log.md`, stay one file. This migration only moves: joining doubles and taking out what is replaced is for `/orch tidy`.

## The old form

`## Up next` (or the older `## Next (...)`) or `## Saved for later` in `state.md`, a long `decisions.md`, or notes under a heading of their own in `state.md`. When none of these is there, go to the checks.

## What to do

1. **`next.md`** is made already, by the script that `begin` ran. Look at what it moved. Text that is no item of the two lists goes back to where it belongs: a job that runs to `## In flight` in `state.md`, a note to step 3. A part `## Next (...)` it left alone: move that under `## Up next` in `next.md`, with what it waited for in each item.
2. **`decisions/<topic>.md`**, only when `decisions.md` is over 8 KB. A smaller one stays as it is.
   - Print it with line numbers (`grep -n ''`) and read it whole. One decision is its line and the lines that hang under it; a dated heading and what stands below it can hold several.
   - Choose 5 to 12 topics from what is there, named for what a job is about, not for a date or a ticket. A topic has about 2 KB of decisions or more. What fits no topic, and any smaller group, stays in `decisions.md`.
   - Write a list, `<first line>-<last line> <topic>`, that has every line once, and let a script move the lines by it, in their old order. Don't retype them. A decision that was under a dated heading takes that date along, at the start of its line, when it has none itself.
   - Each file starts with `# Decisions: <topic>`. A decision that touches two topics goes to the one a job would open first, and the other gets a line `See <file>: <what>`.
   - `index.md` gets one line per file, with what it covers in the words a brief would use: ``- `decisions/printing.md`: labels, the queue, paper sizes``.
3. **`notes.md`**: from `state.md` and `decisions.md`, what is neither active work nor a choice, but a fact someone needs for a ticket, PR or topic that is still to come. Under `## <#number or topic>`. When the notes of the project's own already have a file that says what it is for, leave them there.
4. **`index.md`** gets a line for `next.md`, and for `notes.md` when there is one.
5. **The repo's own rules** (`.claude/orch-*.md`) are the project's. Change nothing in them. Name in your summary each line that sends someone to `decisions.md`, or to `## Up next` or `## Saved for later` in `state.md`.

## Check

- `<mod>/bin/orch-memory missing <copy> <root>` prints nothing, but for lines that got a date in front or whose words you had to change: look each one up.
- `grep -niE '^#+ *(up[ -]?next|next|saved for later)' state.md` finds nothing.
- Every file in `decisions/` has a line in `index.md`, and every file named in `index.md` is there.
- `wc -c <copy>/decisions.md decisions.md decisions/*.md`: the new files together are not smaller than the old one.

## Say in your summary

In at most 6 lines: how many items are in `next.md`, the topics with their sizes, what stayed in `decisions.md`, what went to `notes.md`, and the lines of the repo's rules that no longer fit.
