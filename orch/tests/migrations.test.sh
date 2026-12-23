#!/usr/bin/env bash
# Tests of migrations/: the list itself, and the parts a script does. The folders are made up, of more than one kind of project.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

MEMORY="$ORCH_BIN/orch-memory"
MIGRATIONS="$(cd "$ORCH_BIN/../migrations" && pwd -P)"
export ORCH_MEMORY_NOW=2026-03-10T12:00

project() {
  ROOT="$SANDBOX/repo" O="$SANDBOX/repo/.ai/orchestrator"
  mkdir -p "$O"
  git init -q -b main "$ROOT"
}
put() { mkdir -p "$(dirname "$O/$1")" && cat >"$O/$1"; }
memory() { run_in "$ROOT" "$MEMORY" "$@"; }
assert_text() { # <file> <wanted text> <what>
  [[ "$(cat "$1" 2>/dev/null)" == "$2" ]] || fail "$3: $1 is
$(sed 's/^/    /' "$1" 2>/dev/null)"
}

every_migration_is_whole() {
  local path name count=0
  for path in "$MIGRATIONS"/[0-9]*.md; do
    name="$(basename "$path" .md)" count=$((count + 1))
    [[ "$name" == "$(printf '%04d' "$count")"-* ]] || fail "$name: the numbers run on without a gap"
    [[ "$(head -1 "$path")" == "# ${name%%-*}: "* ]] || fail "$name: starts with its number and a title"
    local part
    for part in '## What changed, and why' '## What to do' '## Check' '## Say in your summary'; do
      grep -qxF "$part" "$path" || fail "$name: lacks '$part'"
    done
  done
  for path in "$MIGRATIONS"/*.sh; do
    [[ -f "${path%.sh}.md" ]] || fail "$path has no prompt beside it"
  done
}

STATE='Agents: 3

# State

## In flight
- a job

## Up next
- the export, after #12 merges
  - with its detail

- the menu
### Later
- a search page

## Saved for later
- dark mode

## Only you
- buy a domain'

split_state() {
  project
  put state.md <<<"$STATE"
  bash "$MIGRATIONS/0003-split-files.sh" "$O" || fail 'the script failed'
  assert_text "$O/state.md" 'Agents: 3

# State

## In flight
- a job

## Only you
- buy a domain' 'state.md after the split'
  assert_text "$O/next.md" '# Next

## Up next
- the export, after #12 merges
  - with its detail

- the menu
### Later
- a search page

## Saved for later
- dark mode' 'next.md after the split'
}

split_twice() {
  project
  put state.md <<<"$STATE"
  bash "$MIGRATIONS/0003-split-files.sh" "$O"
  local state next
  state="$(cat "$O/state.md")" next="$(cat "$O/next.md")"
  bash "$MIGRATIONS/0003-split-files.sh" "$O"
  assert_text "$O/state.md" "$state" 'a second run'
  assert_text "$O/next.md" "$next" 'a second run'
  # It broke off after next.md was written and before state.md was.
  put state.md <<<"$STATE"
  bash "$MIGRATIONS/0003-split-files.sh" "$O"
  assert_text "$O/state.md" "$state" 'a run that broke off'
  assert_text "$O/next.md" "$next" 'a run that broke off'
}

split_adds_to_a_next_file() {
  project
  put next.md <<<'my own list of names'
  put state.md <<<'## Saved for later
- dark mode'
  bash "$MIGRATIONS/0003-split-files.sh" "$O"
  assert_text "$O/next.md" 'my own list of names

## Saved for later
- dark mode' 'a next.md that was there'
}

split_leaves_other_parts() {
  project
  # A first heading above all others, a part with a name of its own, and a code block.
  put state.md <<'MD'
# Up next
- one
## In flight
- a job
## What is up next week
- not a list of the panel
```
## Saved for later
- an example
```
MD
  bash "$MIGRATIONS/0003-split-files.sh" "$O"
  assert_text "$O/next.md" '# Next

# Up next
- one' 'only the part itself'
  assert_text "$O/state.md" '## In flight
- a job
## What is up next week
- not a list of the panel
```
## Saved for later
- an example
```' 'the rest stays'
}

split_with_an_open_code_block() {
  project
  put state.md <<'MD'
## Up next
- the output of ``` is odd
```
- the menu
## In flight
- a job
MD
  bash "$MIGRATIONS/0003-split-files.sh" "$O"
  assert_text "$O/state.md" '## In flight
- a job' 'a code block that is never closed takes nothing along'
}

split_with_nothing_to_split() {
  project
  put state.md <<<'## In flight
- a job'
  bash "$MIGRATIONS/0003-split-files.sh" "$O" || fail 'the script failed'
  [[ ! -e "$O/next.md" ]] || fail 'no next.md without a part to move'
  rm "$O/state.md"
  bash "$MIGRATIONS/0003-split-files.sh" "$O" || fail 'the script failed without a state.md'
}

# The folders 0001 has to deal with: whatever is in them, the start names all migrations and has every file in the copy, and with
# the leftovers moved to archive/older/ nothing is missing.
older_folder() { # <kind>
  project
  cp -R "$(dirname "${BASH_SOURCE[0]}")/fixtures/migrations/$1/." "$O/"
  local before copy
  before="$(cd "$O" && find . -type f | sort)"
  memory start "$ROOT"
  assert_status 0 "$1"
  assert_out "open $MIGRATIONS/0001-baseline.md" "$1"
  copy="$O/archive/before-0001-baseline"
  [[ "$(cd "$copy" && find . -type f | sort)" == "$before" ]] || fail "$1: not every file is in the copy"
  memory begin 0001-baseline "$ROOT"
  assert_status 0 "$1"
  mkdir "$O/archive/older"
  find "$O" -mindepth 1 -maxdepth 1 ! -name archive ! -name migrations -exec mv {} "$O/archive/older/" \;
  memory missing "$copy" "$ROOT"
  [[ -z "$OUT" ]] || fail "$1: something is missing"
}
only_a_state() { older_folder only-a-state; }
loose_notes() { older_folder loose-notes; }
unknown_names() { older_folder unknown-names; }

test_case 'every migration has its number, its parts and a prompt' every_migration_is_whole
test_case '0003 moves Up next and Saved for later to next.md' split_state
test_case '0003 a second time, or after it broke off, does no harm' split_twice
test_case '0003 adds to a next.md that is there' split_adds_to_a_next_file
test_case '0003 leaves the parts it does not know' split_leaves_other_parts
test_case '0003 with a code block that is never closed' split_with_an_open_code_block
test_case '0003 with nothing to move' split_with_nothing_to_split
test_case '0001 on a folder with only a state.md' only_a_state
test_case '0001 on a folder with loose notes' loose_notes
test_case '0001 on a folder with names it does not know' unknown_names
finish
