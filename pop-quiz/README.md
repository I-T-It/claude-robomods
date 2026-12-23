# pop-quiz

Now and then, when Claude has finished answering, it asks you a question about your own codebase and coaches you to
the right answer. It is for people who let Claude write much of the code and still want to know how the system fits
together.

## Install

```sh
claude plugin marketplace add I-T-It/claude-robomods
claude plugin install pop-quiz@robomods --scope user
```

Run `/reload-plugins` in an open session.

You need to be in a git repository, because the files to ask about come from `git ls-files`. You do not need another
mod. If you also use `walkthrough`, some questions are about changes it recently walked you through.

To stop the questions that pop up by themselves, type `/quiz off`. To turn the mod off or remove it, then run
`/reload-plugins` again:

```sh
claude plugin disable pop-quiz@robomods
claude plugin uninstall pop-quiz@robomods
```

## Commands

| Command | What it does |
| --- | --- |
| `/quiz` | Asks a question now. If one is still open, brings it back |
| `/quiz off` | No more questions by themselves, in any repository. `/quiz` still works |
| `/quiz on` | Questions pop up again |
| `/quiz stats` | Your score in this repository |

A question opens in a side pane with these buttons:

| Button | What it does |
| --- | --- |
| Give up | Shows the answer and how that part works. The question comes back later |
| Later | Closes the pane. The question stays open for `/quiz` |
| Not important | Drops the question for good in this repository. It does not count as answered |
| Close | Closes the pane after an answer |

By itself it does this: when a turn of the main conversation ends with an answer, at least 40 minutes have passed
since it last asked by itself in this repository, and no question is still open, there is a 35 percent chance of a
new one. If Claude is working again by the time the question is ready, it waits until Claude is done.

## What you see

The questions and feedback are written by the model, so yours will differ. These show the layout.

### A question, a miss and a second try

You type `/quiz`. Claude Code prints `Pop quiz!` and the pane opens:

```text
❓ What happens when a payment fails?
Payment failures · in src/orders

Your answer   Type your answer and press Enter
[Give up]  [Later]  [Not important]
```

You answer, it is wrong, and you get a nudge instead of the answer:

```text
You: it retries right away
╭──────────────────────────────────────────────────────────╮
│ The order is kept, but nothing retries it here. Think    │
│ about who is told that it failed.                        │
╰──────────────────────────────────────────────────────────╯
Try again   Type your answer and press Enter
```

When you get it:

```text
✓ Correct after 2 tries!
[Close]
```

### Giving up

```text
╭──────────────────────────────────────────────────────────╮
│ Answer: the order is marked failed and the customer      │
│ gets a mail.                                             │
│                                                          │
│ Then a few sentences on how this part of the system      │
│ works.                                                   │
╰──────────────────────────────────────────────────────────╯
It will come back in a later quiz.
[Close]  [Not important]
```

A question you did not get right on the first try comes back now and then, marked `↺ one you missed before`.

### Your score

```text
/quiz stats

12 answered · 58% right on the first try · streak 3 · 4 to review
```

## Which files it asks about

Tracked files ending in `.php`, `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.vue`, `.py`, `.go`, `.rb`, `.java`, `.kt`,
`.cs`, `.rs` or `.swift`, of at least 600 characters. Two times in three it picks one that changed in the last 30
days. It skips tests, specs, migrations, minified files, type declarations and folders such as `vendor`,
`node_modules`, `dist`, `build` and `public`.

One new question in three is about a stop from the newest walkthrough map in `.ai/walkthroughs/`, if there is one
from the last 14 days.

## Settings, data and cost

It keeps everything in its own store file under `~/.claude/plugins/store/`: whether quizzes are on, and per
repository your score, the last 30 missed questions and every question you marked "Not important".

There is no command for how often it asks. You can add `"chance"` (0 to 1, normally 0.35) or `"walkthroughChance"`
(0 to 1, normally a third) to the store file.

It makes its own Sonnet calls, which count against your plan or your API bill. One call writes a question, with up
to about 5,000 input tokens. If the model comes back with a question you marked "Not important", it tries up to two
more times. Each answer you send is one more call, with the file in it again. A question's prompt holds the file (up to
12,000 characters), the names of the files next to it and the start of the project's `CLAUDE.md`, `AGENTS.md` or
`README.md`.

## Known limits

- Files in other languages, such as Svelte, Dart, C or C++, are not picked. A walkthrough stop is the one way to get a
  question about them.
- You cannot answer from the phone app. It shows the question and says to use a terminal or the desktop app.
- The score counts finished questions only: answered right, or given up.
- If a question cannot be written, `/quiz` says so in the pane. One that was going to pop up by itself is dropped
  silently.
