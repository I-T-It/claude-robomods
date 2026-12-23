# Question files

Part of the orch rules (`orch.md`). Each question is one file in `<repo>/.ai/orchestrator/questions/`, named for its number and topic (`q57-deck-loading.md`). The panel shows each by its `label` alone, numbered, blocking ones first; a click opens the Questions pane, where the user picks an option, types, or both, and sends.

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

- `label` is the short text shown collapsed (the file name when missing). `pr`, `issue`, `hint` (what the free-text field says before the user types) and `blocking: true` (it holds up an agent or a wave) are optional.
- The body is a short explanation in plain words, then one option per line as `- a) ...`. Write the explanation before the options; a line after an option goes on that option.
- The pane shows the text as written: a line break stays one (so write each paragraph on one line), a blank line starts a new paragraph, and a list stays one item per line, in the explanation and under an option. Put a sketch in a block: indented by four spaces after a blank line, or between ``` fences. A block keeps its spaces and is not wrapped; a line wider than the pane is cut, so keep a sketch within 60 columns.
- Mark the option you recommend with `(recommended)`; mark more than one when it is a design choice where the difference doesn't matter. No options means a question for the free-text field alone.

**Parts.** A question with parts that each need their own answer stays one file, with one numbered section per part. Each section is a question of its own in the panel, with its own options and answer: id `<file id>#<n>`, label `<label>: <section label>`, and the text above the first section as the explanation of every part. The frontmatter is the file's, for every part:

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

## Answers

Send sends one prompt: `Questions: my answers to <n> open questions.` and one block per answered question: its file id (`<file id>#<n>` for a part) and label, then `Picked: <letter>) <option text>` and/or `Text: <free text>`. Only the questions named are answered; the others stay open. The picked option and the text together are the answer: the text changes or adds to the option. For each, in this turn:

1. Read its file, and write the answer into the issue it belongs to (or `decisions.md` when it has none).
2. A question an agent waits on gets the answer by `SendMessage`.
3. Move the file to `questions/answered/`. A file with numbered sections moves once every part of it is answered; until then leave it as it is.
4. Rewrite `## To do`. A follow-up question is a new file.
