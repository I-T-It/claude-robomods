# Question files

Part of the orch rules (`orch.md`). Each question is one file in `<repo>/.ai/orchestrator/questions/`, named for its number and topic (`q57-export-done.md`). The panel shows each under For you as one short row, blocking ones first: its number, the question and Answer (`q57 How is the user told that an export is done?`). Answer opens the Questions pane, with the question, its options and below them the context, where the user picks one, types, or both. `/orch questions` prints all of it too. The number stays the question's name, so no two files share one, those in `questions/answered/` and `archive/questions/` included. A question is only here and in the panel: chat names a blocking one once, in a few words, and never explains it (`briefing.md`, "Written out in chat").

## Format

```
---
label: How is the user told that an export is done?
pr: 588
hint: Say what the message should mention
blocking: true
---
An export takes minutes, and today it ends without a word. E-mail needs a mail server, which not every install has.

- a) A message on the screen (recommended)
- b) An e-mail
- c) A badge on the Export button (recommended)
```

- The `label` is the whole question, and in a file with parts each heading is: short, in plain words, ending in a question mark, clear without the text, about 90 characters at most. `How is the user told that an export is done?`, not `Export message` or `Follow-up on #588`. It is the panel's row (the file name when missing) and stands above the options. `pr`, `issue`, `hint` (what the free-text field says before the user types) and `blocking: true` (it holds up an agent or a wave) are optional. `approve` and `typed` make it an approval: read `briefing.md`, "Approvals", before you write one.
- The body is the context, then one option per line as `- a) ...`. Write the context before the options; a line after an option goes on that option. The options answer the question literally and don't repeat it.
- The context is for a user who doesn't understand the question: what happens now, and why it matters. The pane shows it below the options and the buttons, under `Context`. It never repeats the question and never says that nothing waits for it, and the same sentence never stands in several parts. Leave it out when the question says it all.
- The pane shows the text as written: a line break stays one (so write each paragraph on one line), a blank line starts a new paragraph, and a list stays one item per line, in the context and under an option. Put a sketch in a block: indented by four spaces after a blank line, or between ``` fences. A block keeps its spaces and is not wrapped; a line wider than the pane is cut, so keep a sketch within 60 columns.
- Mark the option you recommend with `(recommended)`; mark more than one when it is a design choice where the difference doesn't matter. No options means a question for the free-text field alone.

**Parts.** A question with parts that each need their own answer stays one file, with one numbered section per part. Each section is a question of its own in the panel, with its own options and answer: id `<file id>#<n>`, and its heading is its question. The file's `label` is then only the topic, a few words that stand small at the top of the pane. A part's context is the text under its heading, then the text above the first section, which every part gets. A file with parts can't be an approval. The frontmatter is the file's, for every part:

```
---
label: Export limits
pr: 616
---
## 1. Is the user told when an export is too large?
- a) Yes, with the limit in the message (recommended)
- b) No, it just stops

## 2. Is an export that runs for an hour stopped?
Large ones take about 20 minutes today.

- a) Yes (recommended)
- b) No, it runs until it is done
```

## Ideas

A question file may also offer something nobody asked for: a feature that would be nice to have, a case nobody thought of, a small extra that fits what is being built. The user wants these. They come from the `Idea:` lines in agents' reports, and from what you notice yourself.

- Only an idea a user of the product would notice, that fits its spec and earlier decisions, and that no issue, decision, `next.md` line or answered question covers yet. At most 2 per PR or plan; drop the weaker ones. No good idea is fine: never invent one to fill the space.
- It goes as a last part in the question file of its PR or plan, or in a file of its own when there is none. The heading or `label` starts with `Idea:` and asks it (`Idea: warn before an export replaces a file?`). Its context says in one or two sentences what the user gets, and roughly what it costs (small, or work for a ticket of its own).
- The options are `Yes, as a ticket`, `Yes, now` when it is small and belongs in the open PR, and `No`. Mark the one you honestly recommend, which may be `No`. An idea is never `blocking`.
- **Nothing of an idea is built, and no ticket is filed, before the user picks it**, also under `Agents: edge`: the rule to build the recommended option is not for ideas.
- `Yes` makes a ticket, or goes to the PR's agent. `No` goes in the decisions, so it isn't offered again.

## Answers

An answer comes in a `Briefing:` prompt, or with Send in the Questions pane, which sends the answers alone: `Questions: my answers to <n> open questions.` Either has one block per answered question: its file id (`<file id>#<n>` for a part) and its question, then `Picked: <letter>) <option text>` and/or `Text: <free text>`. Only the questions named are answered; the others stay open. The picked option and the text together are the answer: the text changes or adds to the option. For each, in this turn:

1. Read its file, and write the answer into the issue it belongs to (or the decisions, by topic, when it has none), in words that make sense alone: what was asked and picked, not `q12: a`.
2. A question an agent waits on gets the answer by `SendMessage`.
3. Move the file to `questions/answered/`. A file with numbered sections moves once every part of it is answered; until then leave it as it is.
4. A follow-up question is a new file.
