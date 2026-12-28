# Question files

Part of the orch rules (`orch.md`). Each question is one file in `<repo>/.ai/orchestrator/questions/`, named for its number and topic (`q57-deck-loading.md`). The panel shows each under For you as one short row, blocking ones first: its number, its `label` and Answer (`q57 Loading onto a playing deck`). Answer opens the Questions pane, with the full text and the options, where the user picks one, types, or both. `/orch questions` prints the full text too. The number stays the question's name, so no two files share one, those in `questions/answered/` and `archive/questions/` included. A question is only here and in the panel: chat names a blocking one once, in a few words, and never explains it (`briefing.md`, "Written out in chat").

## Format

```
---
label: Loading onto a playing deck
pr: 588
hint: Say what should happen to the song on air
blocking: true
---
A song that is already playing can be replaced by loading a new one. Today the old song keeps playing until the new one is ready.

- a) Keep playing until the new one is ready
- b) Refuse the load while the deck plays (recommended)
- c) Ask first (recommended)
```

- `label` is all the user sees of the question in the panel (the file name when missing), so it has to make sense by itself in a few words, about 45 characters: `Loading onto a playing deck`, not `Deck question` or `Follow-up on #588`. `pr`, `issue`, `hint` (what the free-text field says before the user types) and `blocking: true` (it holds up an agent or a wave) are optional. `approve` and `typed` make it an approval: read `briefing.md`, "Approvals", before you write one.
- The body is a short explanation in plain words, then one option per line as `- a) ...`. Write the explanation before the options; a line after an option goes on that option.
- The pane shows the text as written: a line break stays one (so write each paragraph on one line), a blank line starts a new paragraph, and a list stays one item per line, in the explanation and under an option. Put a sketch in a block: indented by four spaces after a blank line, or between ``` fences. A block keeps its spaces and is not wrapped; a line wider than the pane is cut, so keep a sketch within 60 columns.
- Mark the option you recommend with `(recommended)`; mark more than one when it is a design choice where the difference doesn't matter. No options means a question for the free-text field alone.

**Parts.** A question with parts that each need their own answer stays one file, with one numbered section per part. Each section is a question of its own in the panel, with its own options and answer: id `<file id>#<n>`, label `<label>: <section label>` (so keep both short), and the text above the first section as the explanation of every part. A file with parts can't be an approval. The frontmatter is the file's, for every part:

```
---
label: dev-inspect limits
pr: 616
---
PR #616 caps the debug-only dev-inspect server.

## 1. Reply when a cap is hit
- a) An error reply, then the connection closes (recommended)
- b) Close silently

## 2. Stop stage
- a) With the engine
- b) Last (recommended)
```

## Ideas

A question file may also offer something nobody asked for: a feature that would be nice to have, a case nobody thought of, a small extra that fits what is being built. The user wants these. They come from the `Idea:` lines in agents' reports, and from what you notice yourself.

- Only an idea a user of the product would notice, that fits its spec and earlier decisions, and that no issue, decision, `next.md` line or answered question covers yet. At most 2 per PR or plan; drop the weaker ones. No good idea is fine: never invent one to fill the space.
- It goes as a last part in the question file of its PR or plan, or in a file of its own when there is none. The heading or `label` starts with `Idea:`. Say in one or two sentences what the user gets, and roughly what it costs (small, or work for a ticket of its own).
- The options are `Yes, as a ticket`, `Yes, now` when it is small and belongs in the open PR, and `No`. Mark the one you honestly recommend, which may be `No`. An idea is never `blocking`.
- **Nothing of an idea is built, and no ticket is filed, before the user picks it**, also under `Agents: edge`: the rule to build the recommended option is not for ideas.
- `Yes` makes a ticket, or goes to the PR's agent. `No` goes in the decisions, so it isn't offered again.

## Answers

An answer comes in a `Briefing:` prompt, or with Send in the Questions pane, which sends the answers alone: `Questions: my answers to <n> open questions.` Either has one block per answered question: its file id (`<file id>#<n>` for a part) and label, then `Picked: <letter>) <option text>` and/or `Text: <free text>`. Only the questions named are answered; the others stay open. The picked option and the text together are the answer: the text changes or adds to the option. For each, in this turn:

1. Read its file, and write the answer into the issue it belongs to (or the decisions, by topic, when it has none), in words that make sense alone: what was asked and picked, not `q12: a`.
2. A question an agent waits on gets the answer by `SendMessage`.
3. Move the file to `questions/answered/`. A file with numbered sections moves once every part of it is answered; until then leave it as it is.
4. A follow-up question is a new file.
