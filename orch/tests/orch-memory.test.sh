#!/usr/bin/env bash
# Tests of bin/orch-memory: the open migrations at a start, the copies, the list, and the automatic tidy. Made-up projects and
# migrations, a fake gh. "Now" is a fixed day (ORCH_MEMORY_NOW), as the age of a moved file cannot be set.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

MEMORY="$ORCH_BIN/orch-memory"
export ORCH_MEMORY_NOW=2026-03-10T12:00

# project: a repo at $ROOT with an empty orchestrator folder $O, and three made-up migrations in $M.
project() {
  ROOT="$SANDBOX/repo" O="$SANDBOX/repo/.ai/orchestrator" M="$SANDBOX/migrations"
  mkdir -p "$O" "$M"
  git init -q -b main "$ROOT"
  local name
  for name in 0001-one 0002-two 0010-ten; do echo "# $name" >"$M/$name.md"; done
  echo '# how to run one' >"$M/README.md"
  export ORCH_MEMORY_MIGRATIONS="$M"
}
all_done() { printf '%s 2026-01-01\n' 0001-one 0002-two 0010-ten >"$O/migrations"; }
memory() { run_in "$ROOT" "$MEMORY" "$@"; }
put() { mkdir -p "$(dirname "$O/$1")" && cat >"$O/$1"; }

assert_file() { # <file> <text> <what>
  grep -qF -- "$2" "$1" 2>/dev/null || fail "$3: $1 lacks '$2'"
}
assert_no_file() { ! grep -qF -- "$2" "$1" 2>/dev/null || fail "$3: $1 has '$2'"; }
assert_exists() { [[ -e "$1" ]] || fail "$2: $1 is not there"; }
assert_gone() { [[ ! -e "$1" ]] || fail "$2: $1 is there"; }
# snapshot: every file of the project's folder with its checksum, to see that nothing changed.
snapshot() { (cd "$O" && find . -type f -exec cksum {} + | sort -k3); }

# --- what is open ---

no_folder() {
  project
  rmdir "$O"
  memory start "$ROOT"
  assert_status 0 'no folder'
  [[ -z "$OUT" ]] || fail 'no folder: it should say nothing'
  assert_gone "$O" 'no folder'
}

nothing_open() {
  project
  all_done
  echo '# State' >"$O/state.md"
  local before
  before="$(snapshot)"
  memory start "$ROOT"
  assert_status 0 'nothing open'
  [[ -z "$OUT" ]] || fail 'nothing open: it should say nothing'
  [[ "$(snapshot)" == "$before" ]] || fail 'nothing open: the folder changed'
  assert_gone "$O/archive" 'nothing open'
}

only_a_state_file() {
  project
  printf '# State\n- working on the importer\n' >"$O/state.md"
  memory start "$ROOT"
  assert_status 0 'only a state.md'
  [[ "$OUT" == "copy $O/archive/before-0001-one
open $M/0001-one.md
open $M/0002-two.md
open $M/0010-ten.md" ]] || fail 'only a state.md: the copy and the three open ones in order, and nothing else'
  cmp -s "$O/state.md" "$O/archive/before-0001-one/state.md" || fail 'the copy is not the same'
}

only_the_new_ones() {
  project
  printf -- '- `0001-one` 2026-01-01\n0010-ten 2026-01-02\n' >"$O/migrations"
  echo x >"$O/state.md"
  memory start "$ROOT"
  assert_out "copy $O/archive/before-0002-two" 'one open in the middle'
  assert_out "open $M/0002-two.md" 'one open in the middle'
  assert_no_out '0001-one' 'one open in the middle'
  assert_no_out '0010-ten' 'one open in the middle'
}

every_kind_of_file_is_copied() {
  project
  printf 'notes\n' >"$O/some loose notes.txt"
  mkdir -p "$O/old stuff/deep" "$O/archive"
  printf '\000\377binary' >"$O/old stuff/deep/data.bin"
  echo kept >"$O/archive/own.md"
  echo '*' >"$O/.gitignore"
  ln -s 'some loose notes.txt' "$O/link"
  mkfifo "$O/pipe"
  memory start "$ROOT"
  assert_status 0 'loose files'
  local copy="$O/archive/before-0001-one"
  cmp -s "$O/some loose notes.txt" "$copy/some loose notes.txt" || fail 'the loose notes are not in the copy'
  cmp -s "$O/old stuff/deep/data.bin" "$copy/old stuff/deep/data.bin" || fail 'the binary file is not in the copy'
  [[ -L "$copy/link" ]] || fail 'the link is not in the copy'
  assert_exists "$copy/.gitignore" 'hidden files'
  assert_gone "$copy/archive" 'the archive is not copied into itself'
  assert_exists "$O/archive/own.md" 'what was in archive/'
}

large_files_are_named() {
  project
  echo x >"$O/state.md"
  mkdir "$O/dumps"
  dd if=/dev/zero of="$O/dumps/big.db" bs=1048576 count=21 2>/dev/null
  memory start "$ROOT"
  assert_status 0 'a large file'
  assert_gone "$O/archive/before-0001-one/dumps/big.db" 'a large file'
  assert_file "$O/archive/before-0001-one/NOT-COPIED.txt" 'dumps/big.db' 'a large file'
  assert_exists "$O/dumps/big.db" 'a large file'
  memory start "$ROOT"
  assert_gone "$O/archive/before-0001-one-2" 'a large file makes no second copy'
}

second_start_keeps_the_first_copy() {
  project
  echo first >"$O/state.md"
  memory start "$ROOT"
  memory start "$ROOT"
  assert_gone "$O/archive/before-0001-one-2" 'nothing changed since'
  echo second >"$O/state.md"
  memory start "$ROOT"
  assert_out "copy $O/archive/before-0001-one" 'the first copy is the one to check against'
  assert_file "$O/archive/before-0001-one/state.md" first 'the first copy'
  assert_file "$O/archive/before-0001-one-2/state.md" second 'the second copy'
}

a_copy_that_broke_off() {
  project
  echo whole >"$O/state.md"
  mkdir -p "$O/archive/.copying"
  echo half >"$O/archive/.copying/state.md"
  memory start "$ROOT"
  assert_file "$O/archive/before-0001-one/state.md" whole 'after a copy that broke off'
  assert_gone "$O/archive/.copying" 'after a copy that broke off'
}

copy_that_fails() {
  project
  echo x >"$O/state.md"
  echo secret >"$O/locked.md"
  chmod 000 "$O/locked.md"
  if [[ -r "$O/locked.md" ]]; then return 0; fi # root reads everything
  memory start "$ROOT"
  chmod 600 "$O/locked.md"
  assert_status 1 'a file it cannot read'
  assert_out 'locked.md' 'a file it cannot read'
  assert_no_out 'open ' 'no migration without a copy'
  assert_gone "$O/archive/before-0001-one" 'a copy that failed'
}

unknown_name() {
  project
  printf '0001-one 2026-01-01\n0099-from-later 2026-03-01\n' >"$O/migrations"
  printf '## Done (2026-03-01)\n- x\n' >"$O/state.md"
  local before
  before="$(snapshot)"
  memory start "$ROOT"
  assert_status 0 'a newer mod'
  [[ "$OUT" == 'newer 0099-from-later' ]] || fail 'a newer mod: only the name it does not know'
  memory tidy "$ROOT"
  assert_status 1 'tidy, with a newer mod'
  memory begin 0002-two "$ROOT"
  assert_status 1 'begin, with a newer mod'
  [[ "$(snapshot)" == "$before" ]] || fail 'a newer mod: the folder changed'
}

odd_lists() {
  project
  echo x >"$O/state.md"
  printf 'Our own database migrations: 2026-01-01 done\n' >"$O/migrations"
  memory start "$ROOT"
  assert_out "open $M/0001-one.md" 'a file of that name with other text'
  assert_no_out newer 'a date is no name'
  rm "$O/migrations"
  mkdir "$O/migrations"
  echo keep >"$O/migrations/own.sql"
  memory start "$ROOT"
  assert_out "open $M/0001-one.md" 'a folder of that name'
  memory done 0001-one "$ROOT"
  assert_status 1 'a folder of that name'
  assert_exists "$O/migrations/own.sql" 'a folder of that name'
}

empty_folder() {
  project
  echo '*' >"$O/.gitignore"
  memory start "$ROOT"
  assert_status 0 'an empty folder'
  [[ -z "$OUT" ]] || fail 'an empty folder has nothing to move over'
  assert_gone "$O/archive" 'an empty folder'
}

# --- begin and done ---

begin_runs_the_script_once_asked() {
  project
  echo text >"$O/state.md"
  printf 'echo "moved by the script" >>"$1/state.md"\n' >"$M/0001-one.sh"
  memory start "$ROOT"
  assert_no_file "$O/state.md" 'moved by the script' 'start only copies'
  memory begin 0001-one "$ROOT"
  assert_status 0 begin
  assert_out "copy $O/archive/before-0001-one" begin
  assert_out "read $M/0001-one.md" begin
  assert_file "$O/state.md" 'moved by the script' begin
  assert_no_file "$O/archive/before-0001-one/state.md" 'moved by the script' 'the copy is from before the script'
}

begin_says_when_the_script_fails() {
  project
  echo text >"$O/state.md"
  printf 'echo "no such heading" >&2\nexit 3\n' >"$M/0001-one.sh"
  memory begin 0001-one "$ROOT"
  assert_status 1 'a script that fails'
  assert_out 'no such heading' 'a script that fails'
  assert_no_out "read $M" 'a script that fails'
}

in_order() {
  project
  echo text >"$O/state.md"
  memory begin 0002-two "$ROOT"
  assert_status 1 'begin the second first'
  assert_out 0001-one 'begin the second first'
  memory done 0002-two "$ROOT"
  assert_status 1 'the second done first'
  assert_gone "$O/migrations" 'the second done first'
  memory done 0001-one "$ROOT"
  assert_status 0 done
  assert_file "$O/migrations" '0001-one 2026-03-10' done
  memory done 0001-one "$ROOT"
  assert_status 0 'done twice'
  [[ "$(grep -c 0001-one "$O/migrations")" == 1 ]] || fail 'done twice: one line'
  memory begin 0001-one "$ROOT"
  assert_status 1 'begin one that is done'
  memory begin 0003-none "$ROOT"
  assert_status 1 'a name that is none'
  memory begin 0002-two "$ROOT"
  assert_status 0 'the next one'
  assert_exists "$O/archive/before-0002-two/state.md" 'each migration has its own copy'
}

broke_off_halfway() {
  project
  echo original >"$O/state.md"
  memory start "$ROOT"
  memory begin 0001-one "$ROOT"
  memory done 0001-one "$ROOT"
  memory begin 0002-two "$ROOT"
  echo 'half done' >"$O/state.md"
  memory start "$ROOT"
  assert_no_out 'open '"$M/0001-one.md" 'broke off: the first is done'
  assert_out "open $M/0002-two.md" 'broke off: the second is open again'
  assert_file "$O/archive/before-0002-two/state.md" original 'broke off: the original stays'
  assert_file "$O/archive/before-0002-two-2/state.md" 'half done' 'broke off: and what it left'
}

list_without_a_last_newline() {
  project
  echo x >"$O/state.md"
  printf '0001-one 2026-01-01' >"$O/migrations"
  memory done 0002-two "$ROOT"
  [[ "$(cat "$O/migrations")" == '0001-one 2026-01-01
0002-two 2026-03-10' ]] || fail 'each name on its own line'
}

# --- a new folder ---

new_folder() {
  project
  rmdir "$O"
  memory new "$ROOT"
  assert_status 0 new
  [[ "$(cat "$O/.gitignore")" == '*' ]] || fail 'new: the folder ignores itself'
  assert_exists "$O/tests" new
  assert_exists "$O/questions" new
  assert_exists "$O/index.md" new
  assert_exists "$O/state.md" new
  [[ "$(cut -d' ' -f1 "$O/migrations" | tr '\n' ' ')" == '0001-one 0002-two 0010-ten ' ]] || fail 'new: every migration is done'
  echo mine >"$O/state.md"
  memory start "$ROOT"
  [[ -z "$OUT" ]] || fail 'new: nothing is open after it'
  memory new "$ROOT"
  assert_status 1 'new, with files in it'
  assert_file "$O/state.md" mine 'new, with files in it'
}

# --- the automatic tidy: state.md ---

OPEN_PRS='# State
Agents: 3

## Open PRs
(their agents are gone)
- #12 the importer: draft, agent-a12
  - reviewed at 1234567
- **#13** the export: ready
- #14 the menu (#90): draft, base #12
- [#15](https://example.com/pull/15) search: merged, the follow-up is in #16
- #16 search again
- #17 sorting: `continue: when it has merged, tell the user`
- #18 filters: worktree .claude/worktrees/agent-a18
- #19 undo: other/repo#77 needs it, in src/undo
- #21 themes: ../wt/themes
- #99 a number nobody knows
- GitHub stacks: #12, #14
| #20 | a table row |

## Hold
- #12: waits
'

pr_states() { # <n> <state>...: the PRs the fake gh lists
  local rows=''
  while (($#)); do
    rows+="{\"number\":$1,\"state\":\"$2\"},"
    shift 2
  done
  answer list.all "[${rows%,}]"
}

an_old_number_in_a_long_list() {
  project
  all_done
  printf '## Open PRs\n- #501: the menu, after #3\n- #502: the queue, for #700\n- #503: a table\n' >"$O/state.md"
  # gh is asked for 500 PRs. #3 can be a PR that is not among them; #700 is newer than all of them, so it is none.
  answer list.all "[$(seq 100 599 | sed 's/.*/{"number":&,"state":"MERGED"}/' | paste -sd,)]"
  memory tidy "$ROOT"
  assert_out 'moved #502, #503 (merged or closed)' 'a long list'
  assert_file "$O/state.md" '#501' 'a number it can not know'
}

merged_prs_leave_open_prs() {
  project
  all_done
  printf '%s' "$OPEN_PRS" >"$O/state.md"
  mkdir -p "$ROOT/.claude/worktrees/agent-a18" "$ROOT/src/undo" "$SANDBOX/wt/themes"
  echo 'gitdir: x' >"$SANDBOX/wt/themes/.git"
  pr_states 12 MERGED 13 CLOSED 14 MERGED 15 MERGED 16 OPEN 17 MERGED 18 MERGED 19 MERGED 20 MERGED 21 MERGED
  memory start "$ROOT"
  assert_status 0 'open PRs'
  assert_out 'moved #12, #13, #14, #19, #20' 'open PRs'
  local gone
  for gone in 'the importer' 'reviewed at 1234567' 'the export' 'the menu' 'undo' 'a table row'; do
    assert_no_file "$O/state.md" "$gone" 'a finished PR leaves'
    assert_file "$O/archive/state-2026-03.md" "$gone" 'a finished PR goes to the archive'
  done
  local stays
  for stays in 'their agents are gone' 'search: merged' 'search again' 'sorting' 'filters' 'themes' 'nobody knows' 'GitHub stacks' 'Agents: 3' '- #12: waits'; do
    assert_file "$O/state.md" "$stays" 'what is not proved finished stays'
  done
  assert_file "$O/log.md" '2026-03-10' 'the log says what it did'
}

without_gh() {
  project
  all_done
  printf '%s' "$OPEN_PRS" >"$O/state.md"
  printf '#!/bin/sh\necho "not logged in" >&2\nexit 1\n' >"$SANDBOX/bin/gh"
  local before
  before="$(snapshot)"
  memory tidy "$ROOT"
  assert_status 0 'no gh'
  [[ "$(snapshot)" == "$before" ]] || fail 'no gh: nothing is known of the PRs, so nothing changes'
}

one_question_for_the_prs() {
  project
  all_done
  printf '%s' "$OPEN_PRS" >"$O/state.md"
  pr_states 12 OPEN
  memory tidy "$ROOT"
  [[ "$(grep -c . "$FAKE_GH/calls.log")" == 1 ]] || fail 'gh is asked once'
  printf '## Open PRs\n\n## Hold\n' >"$O/state.md"
  : >"$FAKE_GH/calls.log"
  memory tidy "$ROOT"
  [[ ! -s "$FAKE_GH/calls.log" ]] || fail 'gh is asked nothing without PRs'
}

done_of_earlier_days() {
  project
  all_done
  put state.md <<'MD'
# State
## In flight
- a job
## Done (2026-03-10)
- today
## Done (2026-03-09)
- yesterday
  - more of it
## Done (2026-02-27 and 2026-03-10)
- over two dates
## Done (9 March)
- a date it cannot read
## Done (2026-03-01)
- not yet: [ ] tell the user
### Done with the design (2026-03-02)
- its last heading
## Up next
- the export
MD
  memory start "$ROOT"
  assert_out 'moved' done
  assert_no_file "$O/state.md" yesterday 'Done of yesterday'
  assert_no_file "$O/state.md" 'more of it' 'Done of yesterday'
  assert_file "$O/archive/state-2026-03.md" '## Done (2026-03-09)' 'Done of yesterday'
  assert_file "$O/archive/state-2026-03.md" '  - more of it' 'Done of yesterday'
  local stays
  for stays in 'a job' '- today' 'over two dates' 'a date it cannot read' 'tell the user' 'its last heading' 'the export'; do
    assert_file "$O/state.md" "$stays" 'Done'
  done
}

done_with_a_part_below_it() {
  project
  all_done
  printf '# Done (2026-03-01)\n- x\n## In flight\n- a job\n' >"$O/state.md"
  local before
  before="$(<"$O/state.md")"
  memory tidy "$ROOT"
  [[ "$(<"$O/state.md")" == "$before" ]] || fail 'a Done with a deeper heading below it stays: what is part of it is not sure'
}

headings_in_a_code_block() {
  project
  all_done
  printf '## Notes\n```\n## Done (2026-03-01)\n- an example\n```\n- after\n' >"$O/state.md"
  local before
  before="$(<"$O/state.md")"
  memory tidy "$ROOT"
  [[ "$(<"$O/state.md")" == "$before" ]] || fail 'a heading in a code block is none'
}

# --- log.md ---

log_by_month() {
  project
  all_done
  put log.md <<'MD'
# Log

- 2025-12-31: old year
- 2026-02-27: a dispatch
  2026-03-01 is when it should be done
  - 2026-03-02: a nested line
- 2026-03-01: this month
## 2026-02-28 (after a compaction)
- a line without a date
## Loose ends
- not dated, so it stays
**2026-01-05** in bold
- 2026-03-09: yesterday
MD
  memory start "$ROOT"
  assert_out 'moved 2 log entries of 2026-02 to archive/log-2026-02.md' log
  assert_out 'moved 1 log entry of 2025-12 to archive/log-2025-12.md' log
  assert_file "$O/archive/log-2025-12.md" 'old year' log
  assert_file "$O/archive/log-2026-01.md" 'in bold' log
  local moved
  for moved in 'a dispatch' 'is when it should be done' 'a nested line' 'after a compaction' 'a line without a date'; do
    assert_file "$O/archive/log-2026-02.md" "$moved" log
    assert_no_file "$O/log.md" "$moved" log
  done
  local stays
  for stays in '# Log' 'this month' 'Loose ends' 'not dated, so it stays' yesterday; do assert_file "$O/log.md" "$stays" log; done
  memory start "$ROOT"
  [[ -z "$OUT" ]] || fail 'a second start has nothing to do'
}

log_that_broke_off() {
  project
  all_done
  printf -- '- 2026-02-01: old\n- 2026-03-01: new\n' >"$O/log.md"
  mkdir "$O/archive"
  # The archive was written, and log.md was not yet.
  printf '# Log of 2026-02\n\n- 2026-02-01: old\n' >"$O/archive/log-2026-02.md"
  memory tidy "$ROOT"
  [[ "$(grep -c old "$O/archive/log-2026-02.md")" == 1 ]] || fail 'an entry that is there already is not added again'
  assert_no_file "$O/log.md" old 'log.md after it'
}

log_keeps_its_bytes() {
  project
  all_done
  printf -- '- 2026-02-01: caf\351\r\n- 2026-03-01: r\303\251sum\303\251\r\nno newline' >"$O/log.md"
  memory tidy "$ROOT"
  [[ "$(head -c 21 "$O/log.md" | od -An -tx1 | tr -d ' \n')" == "$(printf -- '- 2026-03-01: r\303\251sum\303' | od -An -tx1 | tr -d ' \n')" ]] || fail 'other bytes than UTF-8 and line ends stay'
  grep -q "$(printf 'caf\351')" "$O/archive/log-2026-02.md" 2>/dev/null || LC_ALL=C grep -q "$(printf 'caf\351')" "$O/archive/log-2026-02.md" || fail 'the archive has the bytes as they were'
}

linked_file_stays_a_link() {
  project
  all_done
  mkdir "$SANDBOX/elsewhere"
  printf -- '- 2026-02-01: old\n- 2026-03-01: new\n' >"$SANDBOX/elsewhere/log.md"
  ln -s "$SANDBOX/elsewhere/log.md" "$O/log.md"
  memory tidy "$ROOT"
  # Never written outside the project's folder.
  assert_file "$SANDBOX/elsewhere/log.md" old 'a file that is a link to another place'
  [[ -L "$O/log.md" ]] || fail 'the link stays a link'
}

# --- questions and plans ---

old_questions_and_plans() {
  project
  all_done
  echo q1 | put questions/answered/q1-old.md
  echo open | put questions/q2-open.md
  echo plan | put plans/done/import.md
  echo v1 | put plans/done/versions/import.v1.md
  echo accepted | put plans/export.md
  echo 'accepted 2026-01-01' | put plans/export.accepted
  echo other | put archive/questions/q1-old.md
  memory tidy "$ROOT"
  [[ -z "$OUT" ]] || fail 'nothing is 30 days old yet'
  ORCH_MEMORY_NOW="$(date -d '+31 days' +%Y-%m-%dT%H:%M 2>/dev/null || date -v+31d +%Y-%m-%dT%H:%M)" memory tidy "$ROOT"
  assert_out 'moved 1 answered question to archive/questions/' 'after 30 days'
  assert_out 'moved 2 files of finished plans to archive/plans/' 'after 30 days'
  assert_file "$O/archive/questions/q1-old.md" other 'one of that name is there: it stays'
  assert_file "$O/archive/questions/q1-old-2.md" q1 'one of that name is there: the new one gets a number'
  assert_file "$O/archive/plans/import.md" plan 'a finished plan'
  assert_file "$O/archive/plans/versions/import.v1.md" v1 'its versions'
  assert_exists "$O/questions/q2-open.md" 'an open question stays'
  assert_exists "$O/plans/export.md" 'a plan that is not in done/ stays'
}

not_with_open_migrations() {
  project
  printf -- '- 2026-02-01: old\n' >"$O/log.md"
  memory tidy "$ROOT"
  assert_status 1 'tidy with open migrations'
  assert_out 0001-one 'tidy with open migrations'
  assert_file "$O/log.md" old 'tidy with open migrations'
}

# --- the copy for /orch tidy, and what is missing after it ---

copy_for_a_tidy() {
  project
  all_done
  echo s | put state.md
  echo l | put log.md
  echo d | put decisions/api.md
  echo p | put plans/a.md
  memory copy "$ROOT"
  assert_status 0 copy
  assert_out "copy $O/archive/2026-03-10" copy
  assert_exists "$O/archive/2026-03-10/state.md" copy
  assert_exists "$O/archive/2026-03-10/decisions/api.md" copy
  assert_gone "$O/archive/2026-03-10/log.md" 'the log is only moved, never rewritten'
  assert_gone "$O/archive/2026-03-10/plans" 'plans are only moved'
  echo s2 | put state.md
  memory copy "$ROOT"
  assert_out "copy $O/archive/2026-03-10-2" 'a second tidy that day'
  assert_file "$O/archive/2026-03-10/state.md" s 'a second tidy that day'
}

what_is_missing() {
  project
  put state.md <<'MD'
## In flight
- the importer: an agent works on it
- Rewrite the export so that it streams
short
- moved to another file
MD
  printf '\001\002' >"$O/data.bin"
  echo gone >"$O/old.txt"
  printf '\003' >"$O/lost.bin"
  memory start "$ROOT"
  printf '## Up next\n* the importer:   an agent works on it\n' >"$O/state.md"
  echo 'note: moved to another file, see #3' >"$O/notes.md"
  mkdir "$O/archive/older"
  mv "$O/data.bin" "$O/archive/older/renamed.bin"
  rm "$O/lost.bin" "$O/old.txt"
  memory missing "$O/archive/before-0001-one" "$ROOT"
  assert_status 0 missing
  assert_out 'state.md:3: - Rewrite the export so that it streams' missing
  assert_out 'state.md:4: short' missing
  assert_out 'old.txt:1: gone' missing
  assert_out 'lost.bin: the whole file' missing
  assert_no_out 'the importer' 'a line that moved'
  assert_no_out 'moved to another file' 'a line within another'
  assert_no_out data.bin 'a file that moved'
  assert_no_out '## In flight' 'headings do not count'
}

usage_errors() {
  project
  memory
  assert_status 2 'no command'
  memory start
  assert_status 2 'no root'
  memory start relative/path
  assert_status 2 'a root that is no full path'
  memory begin 0001-one
  assert_status 2 'no root'
  memory nonsense "$ROOT"
  assert_status 2 'a command that is none'
}

test_case 'no folder: nothing to do' no_folder
test_case 'nothing open: no output, no change' nothing_open
test_case 'only a state.md: a copy, and every migration in order' only_a_state_file
test_case 'only the migrations that are not in the list' only_the_new_ones
test_case 'files it does not know are in the copy too' every_kind_of_file_is_copied
test_case 'a file over 20 MB is named, not copied' large_files_are_named
test_case 'a second start keeps the first copy' second_start_keeps_the_first_copy
test_case 'a copy that broke off is made again' a_copy_that_broke_off
test_case 'a copy that fails: no migration is handed over' copy_that_fails
test_case 'a name the mod does not have: nothing changes' unknown_name
test_case 'a file or folder "migrations" that is no list' odd_lists
test_case 'an empty folder has nothing to move over' empty_folder
test_case 'begin runs the script part, after the copy' begin_runs_the_script_once_asked
test_case 'begin stops when the script part fails' begin_says_when_the_script_fails
test_case 'migrations run in order, and are listed once' in_order
test_case 'a migration that broke off is open again, with both copies' broke_off_halfway
test_case 'a list without a last newline' list_without_a_last_newline
test_case 'a new folder has every migration done' new_folder
test_case 'lines of merged and closed PRs leave Open PRs' merged_prs_leave_open_prs
test_case 'without gh no PR is judged' without_gh
test_case 'gh is asked once, and only about PRs that are named' one_question_for_the_prs
test_case 'a number older than the PRs that are listed is not taken for an issue' an_old_number_in_a_long_list
test_case 'Done of earlier days leaves state.md' done_of_earlier_days
test_case 'a Done with a deeper heading below it stays' done_with_a_part_below_it
test_case 'a heading in a code block is none' headings_in_a_code_block
test_case 'log entries of earlier months go to a file per month' log_by_month
test_case 'a log move that broke off adds nothing twice' log_that_broke_off
test_case 'the log keeps its bytes' log_keeps_its_bytes
test_case 'a file that is a link to another place is left alone' linked_file_stays_a_link
test_case 'answered questions and finished plans of 30 days move' old_questions_and_plans
test_case 'no tidy while migrations are open' not_with_open_migrations
test_case 'the copy a tidy starts with' copy_for_a_tidy
test_case 'missing names each line and file that is nowhere any more' what_is_missing
test_case 'usage errors' usage_errors
finish
