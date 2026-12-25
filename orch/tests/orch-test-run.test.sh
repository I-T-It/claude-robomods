#!/usr/bin/env bash
# Tests of bin/orch-test-run. Every test has its own home folder, a repo with made-up commands and a fake database in which
# a filled set `shop` plays the user's own development data: after every single call it must be byte for byte the same.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

TEST_RUN="$ORCH_BIN/orch-test-run"

# make_tools: the made-up commands of the repo.
#   ./db has|new|save|load|drop <set> [<dump>]   a database: one folder per set under $SANDBOX/db
#   ./serve <set>                                an app: logs "window ready", appends to its data, notes what it uses
#   ./device launch|quit|id                      an app that is no process here, such as one on a device
#   ./box up|down|status                         a test service
#   kwin_wayland (on the PATH)                   a hidden display: runs the command it is given on it, and stays
# The app, the device and the service note the display they were called on in $SANDBOX/shown.
# A file in $SANDBOX/break makes one of them misbehave (see each).
make_tools() {
  mkdir -p "$SANDBOX/db/shop" "$SANDBOX/break" "$REPO/.claude"
  echo 'my own orders' >"$SANDBOX/db/shop/orders"
  echo 'my own customers' >"$SANDBOX/db/shop/customers"
  cat >"$REPO/db" <<'DB'
#!/usr/bin/env bash
echo "db $*" >>"$SANDBOX/calls"
set_dir="$SANDBOX/db/${2:?no set named}"
[[ -f "$SANDBOX/break/db-$1" ]] && { echo "the database says no to $1"; exit "$(<"$SANDBOX/break/db-$1")"; }
case "$1" in
  has) [[ -d "$set_dir" ]] ;;
  new) mkdir "$set_dir" ;;
  save) cat "$set_dir/orders" >"$3" ;;
  load)
    rm -f "$set_dir/orders"
    [[ -f "$SANDBOX/break/half-load" ]] && { echo 'half' >"$set_dir/orders"; echo 'connection lost'; exit 4; }
    cat "$3" >"$set_dir/orders" ;;
  drop) rm -r "$set_dir" ;;
esac
DB
  cat >"$REPO/serve" <<'SERVE'
#!/usr/bin/env bash
# serve <set> [<folder to write in>]
echo "$$" >>"$SANDBOX/pids"
[[ -f "$SANDBOX/break/no-start" ]] && { echo 'port taken'; exit 3; }
if [[ -f "$SANDBOX/break/no-stop" ]]; then trap '' TERM; else trap 'exit 0' TERM; fi
if [[ -f "$SANDBOX/break/child" ]]; then
  bash -c 'echo $$ >>"$SANDBOX/pids"; echo $$ >"$SANDBOX/child"; while :; do sleep 0.1; done' &
  disown
fi
echo "${1:-}" >"$SANDBOX/using"
echo "extra=${EXTRA:-}" >"$SANDBOX/extra"
echo "$DISPLAY ${WAYLAND_DISPLAY:-}" >"$SANDBOX/shown"
echo run >>"$SANDBOX/starts"
if [[ -n "${2:-}" ]]; then mkdir -p "$2"; exec 9>>"$2/notes"; echo 'a line by the app' >&9; fi
[[ -f "$SANDBOX/break/not-ready" ]] || echo 'window ready'
while [[ -f "$SANDBOX/break/busy" ]]; do sleep 0.3 & sleep 0.01; done
while :; do sleep 0.1; done
SERVE
  cat >"$REPO/device" <<'DEVICE'
#!/usr/bin/env bash
echo "device $*" >>"$SANDBOX/calls"
echo "$DISPLAY" >>"$SANDBOX/shown"
[[ -f "$SANDBOX/break/device-$1" ]] && exit "$(<"$SANDBOX/break/device-$1")"
case "$1" in
  launch)
    echo "app-$RANDOM$RANDOM" >"$SANDBOX/device-app"
    echo "$2" >"$SANDBOX/using"
    if [[ -f "$SANDBOX/break/stays" ]]; then echo "$$" >>"$SANDBOX/pids"; sleep 30; fi ;;
  quit) [[ -f "$SANDBOX/break/no-stop" ]] || rm -f "$SANDBOX/device-app" ;;
  id) [[ -f "$SANDBOX/device-app" ]] && cat "$SANDBOX/device-app" ;;
esac
DEVICE
  cat >"$REPO/box" <<'BOX'
#!/usr/bin/env bash
echo "box $*" >>"$SANDBOX/calls"
echo "$DISPLAY" >"$SANDBOX/shown"
[[ -f "$SANDBOX/break/box-$1" ]] && { echo "the box says no to $1"; exit "$(<"$SANDBOX/break/box-$1")"; }
case "$1" in
  up) touch "$SANDBOX/box-up" ;;
  down) rm -f "$SANDBOX/box-up" ;;
  status) [[ -f "$SANDBOX/box-up" ]] ;;
esac
BOX
  cat >"$SANDBOX/bin/kwin_wayland" <<'KWIN'
#!/usr/bin/env bash
echo "$$" >>"$SANDBOX/pids"
[[ -f "$SANDBOX/break/no-display" ]] && { echo 'no graphics here'; exit 1; }
echo "$$" >>"$SANDBOX/displays"
echo "$XDG_CONFIG_HOME $DBUS_SESSION_BUS_ADDRESS" >"$SANDBOX/display-env"
trap 'exit 0' TERM
[[ -f "$SANDBOX/break/mute-display" ]] || DISPLAY=:77 WAYLAND_DISPLAY=hidden-77 XAUTHORITY=/hidden/auth bash -c "${!#}"
while :; do sleep 0.1; done
KWIN
  chmod +x "$REPO"/{db,serve,device,box} "$SANDBOX/bin/kwin_wayland"
  git init -q "$REPO"
}

# how_to: writes the repo's how-to and approves it, as after the user's yes; the `Test run` list comes from stdin.
how_to() {
  write_how_to
  approve "$REPO/.claude/orch-project.md" >/dev/null 2>&1
}
approve() { env HOME="${TEST_HOME:?}" "$TEST_RUN" approve "$1" --repo "$REPO"; }
# write_how_to: only writes it, as a PR on the test checkout does.
write_how_to() {
  {
    printf '# Project\n\n## Something else\n### Test run\n- app: nonsense\n\n## Open for testing\nSome text.\n\n### Test run\n'
    cat
    printf '\n### Screens\n- home: the first one\n'
  } >"$REPO/.claude/orch-project.md"
}

PROCESS='- app: process
- start: `./serve "$ORCH_TEST_NAME"`
- ready: log "window ready"'
DEVICE='- app: commands
- start: `./device launch "$ORCH_TEST_NAME"`
- ready: `test -f "$SANDBOX/device-app"`
- stop: `./device quit`
- running: `./device id`'
DATA='- data: commands
- data exists: `./db has "$ORCH_TEST_NAME"`
- data new: `./db new "$ORCH_TEST_NAME"`
- data save: `./db save "$ORCH_TEST_NAME" "$ORCH_TEST_FOLDER/clean.dump"`
- data put back: `./db load "$ORCH_TEST_NAME" "$ORCH_TEST_FOLDER/clean.dump"`
- data remove: `./db drop "$ORCH_TEST_NAME"`
- data in use: `cat "$SANDBOX/using"`'
FILES='- app: process
- start: `./serve none "$ORCH_TEST_FOLDER/files/data"`
- ready: log "window ready"
- data: folder'
NO_DATA='- data: none'
BOX='- service mail up: `./box up`
- service mail down: `./box down`
- service mail status: `./box status`'

own_data() { (cd "$SANDBOX/db/shop" && stat -c '%n %a %y' . ./* && cat ./*); }

# run <args...>: orch-test-run in this test's own home. Sets OUT, STATUS and LAST (the line the user sees on the button).
run() {
  run_in / env HOME="${TEST_HOME:?}" ORCH_TEST_RUN_STOP_SECONDS="${STOP_SECONDS:-5}" \
    ORCH_TEST_RUN_READY_SECONDS="${READY_SECONDS:-10}" "$TEST_RUN" "$@"
  LAST="$(tail -n 1 <<<"$OUT")"
  [[ "$(own_data)" == "$OWN_DATA" ]] || fail "the development data changed after: $*"
}
# ok <args...>: run, and it must succeed.
ok() {
  run "$@"
  assert_status 0 "$*"
}
# refused <text in the last line> <args...>: run, and it must fail with that last line.
refused() {
  local want="$1"
  shift
  run "$@"
  assert_status 1 "$*"
  [[ "$LAST" == *"$want"* ]] || fail "$*: the last line lacks '$want'"
}

# made <list>: writes and approves the list, and makes the test folder.
made() {
  how_to <<<"$1"
  ok new cart --repo "$REPO"
}

put_break() { echo "${2:-1}" >"$SANDBOX/break/$1"; }
mend() { rm -f "$SANDBOX/break/$1"; }
assert_same() { [[ "$1" == "$2" ]] || fail "$3: '$1', wanted '$2'"; }
assert_there() { [[ -e "$1" || -L "$1" ]] || fail "$2: $1 is gone"; }
assert_gone() { [[ ! -e "$1" && ! -L "$1" ]] || fail "$2: $1 is there"; }
assert_no_call() { ! grep -qF -- "$1" "$SANDBOX/calls" || fail "$2: '$1' was called"; }
app_pid() { tail -n 1 "$SANDBOX/pids"; }
alive() {
  local state
  state="$(grep '^State:' "/proc/$1/status" 2>/dev/null)" && [[ "$state" != *Z* ]]
}
dead() { ! alive "$1"; }
# wait_for <command...>: until it succeeds, for 5 seconds at most.
wait_for() {
  local tries=0
  until "$@"; do
    ((tries++ < 100)) || { fail "waited too long for: $*"; return 1; }
    sleep 0.05
  done
}
starts() { wc -l <"$SANDBOX/starts"; }

# test_run <name> <function>: a test_case with a home, the tools and a clean-up of every fake app it left running.
test_run() {
  TEST_BODY="$2"
  test_case "$1" in_own_home
}
in_own_home() {
  SANDBOX="$(cd "$SANDBOX" && pwd -P)"
  TEST_HOME="$SANDBOX/home" REPO="$SANDBOX/repo" STOP_SECONDS="" READY_SECONDS=""
  BASE="$TEST_HOME/.cache/orch-opener" F="$TEST_HOME/.cache/orch-opener/cart" SET="$SANDBOX/db/orch_test_cart"
  mkdir -p "$TEST_HOME" "$REPO"
  : >"$SANDBOX/calls"
  : >"$SANDBOX/starts"
  : >"$SANDBOX/pids"
  : >"$SANDBOX/displays"
  export DISPLAY=:1
  unset WAYLAND_DISPLAY XAUTHORITY
  make_tools
  OWN_DATA="$(own_data)"
  "$TEST_BODY"
  local pid
  while read -r pid; do
    # Only what this sandbox started: the system gives a number out again.
    grep -qzxF "SANDBOX=$SANDBOX" "/proc/$pid/environ" 2>/dev/null && kill -9 "$pid"
  done <"$SANDBOX/pids"
  wait 2>/dev/null
  chmod -R u+rwX "$SANDBOX" 2>/dev/null
}

# --- reading the list -------------------------------------------------------------------------------------------------

# bad_list <text in the last line> <what>: the list on stdin is refused, with nothing made.
bad_list() {
  how_to
  refused "$1" new cart --repo "$REPO"
  assert_gone "$F" "$2"
  assert_same "$(<"$SANDBOX/calls")" '' "$2: no command may run"
}

list_is_shown() {
  how_to <<<"$PROCESS
$DATA
$BOX
- buttons may use: \`./tools/poke\`, \`./tools/send one\`"
  ok new cart --repo "$REPO"
  ok show "$F"
  assert_out 'start: `./serve "$ORCH_TEST_NAME"`' 'show'
  assert_out 'ready: log "window ready"' 'show'
  assert_out 'data put back: `./db load' 'show'
  assert_out 'service mail down: `./box down`' 'show'
  assert_out 'buttons may use: `./tools/poke`, `./tools/send one`' 'show'
  assert_same "$(head -n 2 <<<"$OUT")" "folder: $F
repo: $REPO" 'show'
}

list_unknown_key() {
  bad_list 'how-to line 14: `colour` is not a key' 'unknown key' <<<"$PROCESS
- colour: \`red\`"
}

list_missing_commands() {
  local key
  for key in start ready stop running; do
    bad_list "how-to line 11: \`app: commands\` also needs \`$key\`" "no $key" <<<"$(grep -v -- "^- $key:" <<<"$DEVICE")"
  done
  for key in start ready; do
    bad_list "how-to line 11: \`app: process\` also needs \`$key\`" "no $key" <<<"$(grep -v -- "^- $key:" <<<"$PROCESS")"
  done
  for key in exists new save 'put back' remove; do
    bad_list "how-to line 14: \`data: commands\` also needs \`data $key\`" "no data $key" \
      <<<"$(grep -v -- "^- data $key:" <<<"$PROCESS
$DATA")"
  done
  for key in up down status; do
    bad_list "also needs \`service mail $key\`" "no service mail $key" <<<"$(grep -v -- "^- service mail $key:" <<<"- app: none
- data: none
$BOX")"
  done
  bad_list '`app` is missing' 'no app' <<<'- data: none'
  bad_list '`data` is missing' 'no data' <<<'- app: none'
}

list_data_command_without_the_name() {
  local key line
  for key in exists new save 'put back' remove; do
    line="$((13 + $(grep -n -- "^- data $key:" <<<"$DATA" | cut -d: -f1)))"
    bad_list "how-to line $line: \`data $key\` lacks \$ORCH_TEST_NAME" "data $key names shop" \
      <<<"$(sed "/^- data $key:/s/\"\$ORCH_TEST_NAME\"/shop/" <<<"$PROCESS
$DATA")"
  done
  bad_list 'lacks $ORCH_TEST_NAME' 'a longer name' <<<"$(sed '/data remove/s/ORCH_TEST_NAME/ORCH_TEST_NAMES/' <<<"$PROCESS
$DATA")"
  bad_list 'lacks $ORCH_TEST_NAME' 'only in a comment' <<<"$PROCESS
$(grep -v 'data remove' <<<"$DATA")
- data remove: \`./db drop shop # \$ORCH_TEST_NAME\`"
}

list_folder_data_the_app_does_not_get() {
  bad_list 'how-to line 12: `start` lacks $ORCH_TEST_FOLDER/files' 'start without the folder' <<<"$PROCESS
- data: folder"
  bad_list 'how-to line 12: `start` lacks $ORCH_TEST_FOLDER/files' 'start with another folder in it' \
    <<<"${FILES/\/files\//\/other\/}"
}

list_not_plain_items() {
  bad_list 'how-to line 14: one `key: value` per line' 'a wrapped command' <<<'- app: process
- ready: log "x"
- start: `./serve none "$ORCH_TEST_FOLDER/files"`
  --wide
- data: folder'
  bad_list 'how-to line 12: `start` takes one command in backticks' 'a command without backticks' <<<'- app: process
- start: ./serve'
  bad_list 'how-to line 12: `start` takes one command in backticks' 'two commands' <<<'- app: process
- start: `./serve` and `./other`'
  bad_list 'how-to line 13: `start` is there twice' 'a key twice' <<<"- app: process
- start: \`./serve\`
- start: \`./other\`"
  bad_list 'how-to line 11: `app` is one of process, commands, shared, none' 'another kind of app' <<<'- app: magic'
  bad_list 'how-to line 12: one `key: value` per line' 'a list in a code block' <<<'
```
- app: none
- data: none
```'
  bad_list 'how-to line 11: one `key: value` per line' 'a commented-out list' <<<'<!--
- app: none
- data: none
-->'
  bad_list 'how-to line 13: `stop` is not for `app: none`' 'a command that would never run' <<<'- app: none
- data: none
- stop: `./device quit`'
  bad_list 'how-to line 13: `data in use` is not for `data: folder`' 'a data command for a folder' <<<"- app: none
- data: folder
- data in use: \`cat \"\$SANDBOX/using\"\`"
  bad_list 'how-to line 13: `ready` takes one command in backticks' 'a log where there is none' \
    <<<"$(sed 's/^- ready:.*/- ready: log "x"/' <<<"$DEVICE")
- data: none"
}

list_not_there() {
  refused 'orch-project.md' new cart --repo "$REPO"
  printf '## Open for testing\nText.\n```\n### Test run\n- app: none\n- data: none\n```\n' >"$REPO/.claude/orch-project.md"
  refused 'no `### Test run` list' new cart --repo "$REPO"
  printf '<!--\n## Open for testing\n### Test run\n- app: none\n- data: none\n-->\n' >"$REPO/.claude/orch-project.md"
  refused 'no `### Test run` list' new cart --repo "$REPO"
  printf '## Open for testing\n### Test run\n- app: none\n### Test run\n- data: none\n' >"$REPO/.claude/orch-project.md"
  refused 'more than one `### Test run` list' new cart --repo "$REPO"
  assert_gone "$F" 'no list'
}

test_run 'the list is read from its own section and shown word for word' list_is_shown
test_run 'an unknown key refuses the list' list_unknown_key
test_run 'a missing command refuses the list' list_missing_commands
test_run 'a data command without the test name refuses the list' list_data_command_without_the_name
test_run 'folder data the app is not pointed at refuses the list' list_folder_data_the_app_does_not_get
test_run 'anything but plain items refuses the list' list_not_plain_items
test_run 'no list, or two of them' list_not_there

# --- the test folder and the test data --------------------------------------------------------------------------------

new_makes_and_finds_again() {
  how_to <<<"$PROCESS
$DATA"
  ok new cart --repo "$REPO"
  assert_out "folder: $F" 'new'
  assert_out 'test data: orch_test_cart' 'new'
  assert_there "$SET" 'new'
  assert_same "$(<"$F/.orch-test-folder")" "$F" 'the marker'
  echo 'a line by the opener' >"$SET/orders"
  ok new cart --repo "$REPO"
  assert_out 'found again' 'new twice'
  assert_same "$(<"$SET/orders")" 'a line by the opener' 'new twice'
  how_to <<<"$FILES"
  ok new files --repo "$REPO"
  assert_there "$BASE/files/files" 'new with folder data'
  assert_out "test data: $BASE/files/files" 'new with folder data'
}

new_leaves_data_orch_did_not_make() {
  how_to <<<"$PROCESS
$DATA"
  mkdir "$SET" && echo 'somebody else' >"$SET/orders"
  refused 'orch_test_cart is already there and orch did not make it' new cart --repo "$REPO"
  refused 'orch did not make it' new cart --repo "$REPO"
  assert_no_call 'db new' 'data of another'
  ok remove "$F"
  assert_same "$(<"$SET/orders")" 'somebody else' 'data of another after remove'
  assert_no_call 'db drop' 'data of another'
}

# After a `new` that stopped, the folder is there. The app would say it is on orch_test_cart, and be right.
data_orch_did_not_make_stays_as_it_is() {
  how_to <<<"$PROCESS
$DATA"
  mkdir "$SET" && echo 'somebody else' >"$SET/orders"
  refused 'orch did not make it' new cart --repo "$REPO"
  echo orch_test_cart >"$SANDBOX/using"
  local command
  for command in start restart save refill; do
    refused 'orch did not make orch_test_cart' "$command" "$F"
  done
  assert_same "$(<"$SANDBOX/starts")" '' 'data of another'
  how_to <<<"- app: shared
$DATA"
  refused 'orch did not make it' new cart --repo "$REPO"
  for command in start save refill; do
    refused 'orch did not make orch_test_cart' "$command" "$F"
  done
  assert_no_call 'db save' 'data of another'
  assert_no_call 'db load' 'data of another'
  assert_same "$(<"$SET/orders")" 'somebody else' 'data of another'
}

new_when_in_doubt() {
  how_to <<<"$PROCESS
$DATA"
  put_break db-has 2
  refused '`data exists` gave no yes or no (exit 2)' new cart --repo "$REPO"
  assert_no_call 'db new' 'no answer'
  put_break db-has 1
  refused 'does not see orch_test_cart right after' new cart --repo "$REPO"
  mend db-has
  refused 'orch did not make it' new cart --repo "$REPO"
  rm -r "$SET"
  put_break db-new 6
  refused '`data new` failed (exit 6): the database says no to new' new cart --repo "$REPO"
  mend db-new
  ok new cart --repo "$REPO"
}

new_bad_names() {
  how_to <<<"$PROCESS
$DATA"
  local name
  for name in '' . .. ../cart a/b Cart a-b 'a b' "$(printf 'a%.0s' {1..41})" "$F"; do
    refused 'a name is 1 to 40 of a-z, 0-9 and _' new "$name" --repo "$REPO"
  done
  refused 'write out the full path' new cart --repo repo
  refused 'write out the full path' new cart --repo "$REPO/../repo"
  assert_gone "$BASE" 'a bad name'
}

new_keeps_off_other_folders() {
  how_to <<<"$PROCESS
$DATA"
  mkdir -p "$F" && echo keep >"$F/mine"
  refused 'not made by orch' new cart --repo "$REPO"
  refused 'not made by orch' remove "$F"
  assert_there "$F/mine" 'a folder of another'
  assert_same "$(<"$SANDBOX/calls")" '' 'a folder of another'
  rm -r "$F"
  ok new cart --repo "$REPO"
  cp -r "$REPO" "$SANDBOX/repo2"
  refused "belongs to $REPO" new cart --repo "$SANDBOX/repo2"
}

folder_paths() {
  how_to <<<"$PROCESS
$DATA"
  ok new cart --repo "$REPO"
  : >"$SANDBOX/calls"
  mkdir -p "$BASE/deep/cart" "$SANDBOX/elsewhere/cart" "$BASE/nomark" "$BASE/wrong"
  printf '%s\n' "$SANDBOX/elsewhere/cart" >"$SANDBOX/elsewhere/cart/.orch-test-folder"
  printf '%s\n' "$BASE/deep/cart" >"$BASE/deep/cart/.orch-test-folder"
  printf '%s\n' "$F" >"$BASE/wrong/.orch-test-folder"
  ln -s "$F" "$BASE/link"
  local path command
  for command in start hide stop restart save refill empty show remove; do
    for path in cart ./cart "$BASE/../orch-opener/cart" "$BASE//cart" "$F/" "$BASE/deep/cart" "$SANDBOX/elsewhere/cart" \
      "$BASE" / ''; do
      refused 'not a test folder' "$command" "$path"
    done
    refused 'is a link' "$command" "$BASE/link"
    refused 'not made by orch' "$command" "$BASE/nomark"
    refused 'not made by orch' "$command" "$BASE/wrong"
    refused 'no such test folder' "$command" "$BASE/never"
  done
  refused 'not a test folder' service up "$SANDBOX/elsewhere/cart" mail
  assert_same "$(<"$SANDBOX/calls")" '' 'a wrong folder'
  assert_there "$SANDBOX/elsewhere/cart/.orch-test-folder" 'a wrong folder'
  assert_there "$SET" 'a wrong folder'
}

folder_link_on_the_way() {
  how_to <<<"$PROCESS
$DATA"
  ok new cart --repo "$REPO"
  mv "$TEST_HOME/.cache" "$SANDBOX/moved"
  ln -s "$SANDBOX/moved" "$TEST_HOME/.cache"
  refused "$TEST_HOME/.cache is a link" remove "$F"
  refused "$TEST_HOME/.cache is a link" new other --repo "$REPO"
  assert_there "$SANDBOX/moved/orch-opener/cart/.orch-test-folder" 'a link on the way'
  rm "$TEST_HOME/.cache" && mv "$SANDBOX/moved" "$TEST_HOME/.cache"
  rm "$F/.orch-test-folder"
  printf '%s\n' "$F" >"$SANDBOX/marker"
  ln -s "$SANDBOX/marker" "$F/.orch-test-folder"
  refused 'not made by orch' remove "$F"
}

folder_own_entry_is_a_link() {
  how_to <<<"$FILES"
  ok new cart --repo "$REPO"
  mkdir "$SANDBOX/mine" && echo keep >"$SANDBOX/mine/file" && chmod 500 "$SANDBOX/mine"
  rmdir "$F/files"
  ln -s "$SANDBOX/mine" "$F/files"
  local command
  for command in start save refill remove; do
    refused "$F/files is a link" "$command" "$F"
  done
  assert_same "$(stat -c %a "$SANDBOX/mine")" 500 'the target of a link'
  assert_there "$SANDBOX/mine/file" 'the target of a link'
}

list_changed() {
  how_to <<<"$PROCESS
$DATA
$BOX"
  ok new cart --repo "$REPO"
  : >"$SANDBOX/calls"
  how_to <<<"${PROCESS/\"window ready\"/\"window open\"}
$DATA
$BOX"
  local command
  for command in start hide stop restart save refill empty show remove 'service up' 'service down'; do
    # shellcheck disable=SC2086
    run $command "$F" $([[ "$command" == service* ]] && echo mail)
    assert_status 1 "$command with a changed list"
    assert_same "$LAST" 'the how-to changed, press Open' "$command with a changed list"
  done
  assert_same "$(<"$SANDBOX/calls")" '' 'a changed list'
  assert_same "$(<"$SANDBOX/starts")" '' 'a changed list'
  ok new cart --repo "$REPO"
  ok show "$F"
  assert_out 'window open' 'the new list'
  rm "$REPO/.claude/orch-project.md"
  refused 'orch-project.md' stop "$F"
}

list_changed_where_the_data_lives() {
  how_to <<<"$PROCESS
$DATA"
  ok new cart --repo "$REPO"
  how_to <<<"$PROCESS
${DATA/.\/db has/.\/db has }"
  refused 'orch did not make it' new cart --repo "$REPO"
  assert_out 'made with other commands' 'data made with other commands'
  ok remove "$F"
  assert_there "$SET" 'data made with other commands'
}

remove_takes_only_its_own() {
  how_to <<<"$PROCESS
$DATA"
  ok new cart --repo "$REPO"
  ok new other --repo "$REPO"
  echo outside >"$SANDBOX/target"
  echo linked >"$SANDBOX/hard" && chmod 440 "$SANDBOX/hard"
  mkdir -p "$SANDBOX/dir" "$F/files/locked/deep" && echo keep >"$SANDBOX/dir/file" && chmod 500 "$SANDBOX/dir"
  ln -s "$SANDBOX/target" "$F/files/link"
  ln -s "$SANDBOX/dir" "$F/files/dirlink"
  ln "$SANDBOX/hard" "$F/files/locked/deep/hard"
  chmod 000 "$F/files/locked/deep" && chmod 500 "$F/files/locked"
  ok remove "$F"
  assert_gone "$F" 'remove'
  assert_gone "$SET" 'remove'
  assert_there "$BASE/other/.orch-test-folder" 'another test'
  assert_there "$SANDBOX/db/orch_test_other" 'another test'
  assert_same "$(<"$SANDBOX/target")" outside 'the target of a link'
  assert_same "$(<"$SANDBOX/dir/file")" keep 'the target of a link'
  assert_same "$(stat -c %a "$SANDBOX/dir")" 500 'the rights of the target of a link'
  assert_same "$(stat -c '%a %h' "$SANDBOX/hard")" '440 1' 'the rights of a hard-linked file'
}

remove_that_fails_can_be_repeated() {
  how_to <<<"$PROCESS
$DATA"
  ok new cart --repo "$REPO"
  put_break db-drop 5
  refused '`data remove` failed (exit 5): the database says no to drop' remove "$F"
  assert_there "$F/.orch-test-folder" 'a failed data remove'
  put_break db-drop 0
  refused 'orch_test_cart is still there' remove "$F"
  mend db-drop
  put_break db-has 3
  refused '`data exists` gave no yes or no (exit 3)' remove "$F"
  assert_there "$SET" 'no answer'
  mend db-has
  ok remove "$F"
  assert_gone "$F" 'remove'
}

# --- the list the user approved -----------------------------------------------------------------------------------------

# not_approved <text in the last line> <what>: every command refuses the list that is there now, and nothing runs.
not_approved() {
  : >"$SANDBOX/calls"
  local command starts_before
  starts_before="$(starts)"
  refused "$1" new cart --repo "$REPO"
  for command in start hide stop restart save refill empty show remove 'service up' 'service down'; do
    # shellcheck disable=SC2086
    refused "$1" $command "$F" $([[ "$command" == service* ]] && echo mail)
  done
  assert_same "$(<"$SANDBOX/calls")" '' "$2"
  assert_same "$(starts)" "$starts_before" "$2"
}

list_needs_a_yes() {
  write_how_to <<<"$PROCESS
$DATA
$BOX"
  refused "the user has not approved the \`Test run\` list of $REPO" new cart --repo "$REPO"
  assert_gone "$BASE" 'no yes'
  assert_same "$(<"$SANDBOX/calls")" '' 'no yes'
  printf 'May the buttons use this list?\n\n```\n### Test run\n%s\n```\n\n- a) Yes\n- b) No\n' "$PROCESS
$DATA
$BOX" >"$SANDBOX/question.md"
  ok approve "$SANDBOX/question.md" --repo "$REPO"
  assert_out 'data remove: `./db drop "$ORCH_TEST_NAME"`' 'approve shows what it recorded'
  assert_same "$(<"$SANDBOX/calls")" '' 'approve runs nothing'
  assert_gone "$BASE" 'approve'
  ok new cart --repo "$REPO"
  # The record is in the git folder: no commit can hold it, and git does not see it.
  assert_there "$REPO/.git/orch-test-run.approved.json" 'the record'
  assert_same "$(git -C "$REPO" status --porcelain | grep approved)" '' 'the record'
  rm "$REPO/.git/orch-test-run.approved.json"
  not_approved 'the user has not approved' 'the record is gone'
  echo '{ half' >"$REPO/.git/orch-test-run.approved.json"
  not_approved 'the user has not approved' 'a broken record'
}

list_that_differs() {
  made "$PROCESS
$DATA
$BOX"
  ok start "$F"
  write_how_to <<<"$PROCESS
${DATA/db drop/db drop --all}
$BOX"
  not_approved "the \`Test run\` list of $REPO changed since the user approved it" 'another list'
  alive "$(app_pid)" || fail 'another list ended the app'
  # The checkout moves back to the approved list.
  write_how_to <<<"$PROCESS
$DATA
$BOX"
  ok stop "$F"
  # Only the last yes counts.
  how_to <<<"$PROCESS
$NO_DATA"
  write_how_to <<<"$PROCESS
$DATA
$BOX"
  not_approved 'changed since the user approved it' 'the list before the last yes'
}

approve_only_what_was_shown() {
  write_how_to <<<"$PROCESS
$DATA"
  printf '%s\n' "$PROCESS
$(grep -v 'data remove' <<<"$DATA")" '- data remove: `./db drop "$ORCH_TEST_NAME" --soft`' >"$SANDBOX/question.md"
  refused 'the question does not show this line of the list: data remove: `./db drop "$ORCH_TEST_NAME"`' approve "$SANDBOX/question.md" --repo "$REPO"
  refused 'the user has not approved' new cart --repo "$REPO"
  how_to <<<"$PROCESS
$DATA"
  # Later the question may show only what is new.
  write_how_to <<<"$PROCESS
$DATA
- buttons may use: \`./tools/poke\`"
  echo 'May a button call `./tools/poke`?' >"$SANDBOX/question.md"
  refused 'the question does not show this line of the list: buttons may use: `./tools/poke`' approve "$SANDBOX/question.md" --repo "$REPO"
  refused 'changed since' new cart --repo "$REPO"
  printf 'May a button call it?\n\n  * buttons may use : `./tools/poke`\n' >"$SANDBOX/question.md"
  ok approve "$SANDBOX/question.md" --repo "$REPO"
  ok new cart --repo "$REPO"
  refused 'cannot read' approve "$SANDBOX/none.md" --repo "$REPO"
  refused 'write out the full path of the repo' approve "$SANDBOX/question.md" --repo repo
  write_how_to <<<'- app: none'
  refused '`data` is missing' approve "$REPO/.claude/orch-project.md" --repo "$REPO"
  write_how_to <<<"$PROCESS
$DATA
- buttons may use: \`./tools/poke\`"
  ok new cart --repo "$REPO"
}

approve_per_repo() {
  how_to <<<"$FILES"
  git -C "$REPO" add -A
  git -C "$REPO" -c user.name=t -c user.email=t@example.com commit -q -m x
  git -C "$REPO" worktree add -q "$SANDBOX/linked"
  ok new linked --repo "$SANDBOX/linked"
  assert_out 'test data: ' 'a worktree of the repo'
  mkdir "$SANDBOX/other" && cp -r "$REPO/.claude" "$SANDBOX/other"
  refused "$SANDBOX/other is no git repo" new other --repo "$SANDBOX/other"
  git init -q "$SANDBOX/other"
  refused 'the user has not approved' new other --repo "$SANDBOX/other"
  # A repo is known by its real path, as git gives it.
  ln -s "$REPO" "$SANDBOX/shortcut"
  ok new cart --repo "$SANDBOX/shortcut"
  ok show "$F"
  assert_out "repo: $REPO" 'a repo by a link'
  ok new cart --repo "$REPO"
}

test_run 'without a yes from the user nothing runs' list_needs_a_yes
test_run 'a list that differs from the approved one stops every command' list_that_differs
test_run 'approve records only a list the question showed' approve_only_what_was_shown
test_run 'a yes is for one repo, with its worktrees' approve_per_repo
test_run 'new makes the folder and the data, and finds them again' new_makes_and_finds_again
test_run 'new stops when the test data is there and orch did not make it' new_leaves_data_orch_did_not_make
test_run 'test data orch did not make is not used, saved or put back' data_orch_did_not_make_stays_as_it_is
test_run 'new does nothing when a command gives no clear answer' new_when_in_doubt
test_run 'new takes only plain names and full paths' new_bad_names
test_run 'new keeps off a folder of another' new_keeps_off_other_folders
test_run 'only a full path right under the base, with its own marker' folder_paths
test_run 'a link on the way, or as the marker' folder_link_on_the_way
test_run 'files/ that is a link is not used' folder_own_entry_is_a_link
test_run 'a changed list stops every command but new' list_changed
test_run 'data made with other commands is no longer its own' list_changed_where_the_data_lives
test_run 'remove follows no link and keeps the rights of files' remove_takes_only_its_own
test_run 'remove that fails keeps the record' remove_that_fails_can_be_repeated

# --- starting and stopping --------------------------------------------------------------------------------------------

process_start_and_stop() {
  made "$PROCESS
$DATA"
  ok start "$F"
  local pid
  pid="$(app_pid)"
  alive "$pid" || fail 'the app does not run after start'
  assert_same "$(<"$SANDBOX/using")" orch_test_cart 'start'
  refused 'already runs' start "$F"
  assert_same "$(starts)" 1 'a second start'
  ok stop "$F"
  ! alive "$pid" || fail 'the app still runs after stop'
  ok stop "$F"
  assert_out 'nothing was running' 'stop twice'
  ok restart "$F"
  ok restart "$F"
  assert_same "$(starts)" 3 'restart'
  alive "$(app_pid)" || fail 'the app does not run after restart'
  ok remove "$F"
  ! alive "$(app_pid)" || fail 'the app still runs after remove'
}

process_ready_command() {
  made "${PROCESS/log \"window ready\"/\`grep -q orch_test_cart \"\$SANDBOX/using\"\`}
$DATA"
  ok start "$F"
  ok stop "$F"
  # Another app answers the question while ours is gone.
  put_break no-start
  refused 'the app ended before it was ready: port taken' start "$F"
}

start_with_a_setting() {
  made "$PROCESS
$DATA"
  ok start "$F" --with EXTRA=one --with OTHER=two
  assert_same "$(<"$SANDBOX/extra")" 'extra=one' 'start --with'
  ok restart "$F" --with 'EXTRA=two words'
  assert_same "$(<"$SANDBOX/extra")" 'extra=two words' 'restart --with'
  ok restart "$F"
  assert_same "$(<"$SANDBOX/extra")" 'extra=' 'restart forgets it'
  local setting
  for setting in ORCH_TEST_NAME=shop ORCH_TEST_FOLDER=/ 'A B=1' EXTRA =x; do
    run restart "$F" --with "$setting"
    assert_status 2 "--with $setting"
  done
  assert_same "$(starts)" 3 'a bad --with'
}

process_that_fails_to_start() {
  made "$PROCESS
$DATA"
  put_break no-start
  refused 'the app ended before it was ready: port taken' start "$F"
  mend no-start
  put_break not-ready
  READY_SECONDS=1 refused 'the app was not ready within 1 s' start "$F"
  ! alive "$(app_pid)" || fail 'an app that never got ready still runs'
  mend not-ready
  ok start "$F"
}

process_that_will_not_stop() {
  made "$PROCESS
$DATA"
  put_break no-stop
  ok start "$F"
  local pid
  pid="$(app_pid)"
  STOP_SECONDS=1 refused 'the app did not stop within 1 s' stop "$F"
  alive "$pid" || fail 'stop killed the app the hard way'
  STOP_SECONDS=1 refused 'the app did not stop within 1 s' restart "$F"
  STOP_SECONDS=1 refused 'the app did not stop within 1 s' remove "$F"
  assert_there "$SET" 'an app that will not stop'
  assert_same "$(starts)" 1 'an app that will not stop'
  kill -9 "$pid"
  ok stop "$F"
}

# The app was killed, and what was left of it ends while orch looks at it. The lists of processes are made up.
process_that_ends_meanwhile() {
  OUT="$(python3 -I - "$TEST_RUN" 2>&1 <<'PY'
import importlib.machinery, importlib.util, sys
sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader('orch_test_run', sys.argv[1])
script = importlib.util.module_from_spec(importlib.util.spec_from_loader('orch_test_run', loader))
loader.exec_module(script)
test = script.TestRun('/none')
test.record = {'app': {'pid': 5, 'start': '1'}}
left = {99999999: (5, 5, '2')}
for lists in ([left, {}], [left, left]):
    script.processes = lambda: lists.pop(0)
    try:
        print('left:', test.app_processes())
    except script.Stop as why:
        print(why)
PY
)"
  assert_same "$OUT" 'left: []
process 99999999 may be left from the app, but orch cannot be sure: close it yourself' 'a process that ends meanwhile, and one that stays'
}

process_child_left_over() {
  made "$PROCESS
$DATA"
  put_break child
  ok start "$F"
  local child
  child="$(<"$SANDBOX/child")"
  alive "$child" || fail 'setup: the child does not run'
  ok stop "$F"
  ! alive "$child" || fail 'a child still runs after stop'
  ok start "$F"
  child="$(<"$SANDBOX/child")"
  kill -9 "$(grep -vx "$child" "$SANDBOX/pids" | tail -n 1)"
  sleep 0.2
  alive "$child" || fail 'setup: the child went with the app'
  refused 'already runs' start "$F"
  ok stop "$F"
  ! alive "$child" || fail 'a child the app left over still runs after stop'
}

# set_app <pid> <start>: what the record says about the app, as if it was started like that.
set_app() {
  python3 -I - "$F/.orch-test-run.json" "$1" "$2" <<'PY'
import json, sys
path, pid, start = sys.argv[1:]
record = json.load(open(path))
record['app'] = {'pid': int(pid), 'start': start}
json.dump(record, open(path, 'w'))
PY
}

process_number_reused() {
  made "$PROCESS
$DATA"
  ok start "$F"
  ok stop "$F"
  setsid bash -c 'echo $$ >>"$SANDBOX/pids"; echo $$ >"$SANDBOX/other"; while :; do sleep 0.1; done' &
  disown
  wait_for test -s "$SANDBOX/other"
  local other
  other="$(<"$SANDBOX/other")"
  set_app "$other" 1
  ok stop "$F"
  assert_out 'nothing was running' 'a reused number'
  alive "$other" || fail 'stop ended a process that is not the app'
  # A reused number whose process is gone too, with a child left in its group that orch did not start.
  setsid bash -c 'echo $$ >"$SANDBOX/leader"; bash -c "echo \$\$ >>\"\$SANDBOX/pids\"; echo \$\$ >\"\$SANDBOX/orphan\"; while :; do sleep 0.1; done" & sleep 0.3' &
  wait_for test -s "$SANDBOX/orphan"
  wait_for dead "$(<"$SANDBOX/leader")"
  set_app "$(<"$SANDBOX/leader")" 1
  refused 'may be left from the app' stop "$F"
  alive "$(<"$SANDBOX/orphan")" || fail 'stop ended a child that is not of the app'
}

# noted <key>: what the record says, by which the panel tells whether a switch is still on.
noted() { python3 -Ic 'import json, sys; print(json.dumps(json.load(open(sys.argv[1]))[sys.argv[2]]))' "$F/.orch-test-run.json" "$1"; }

# another_run <why>: the record names another run than the last time.
another_run() {
  local now
  now="$(noted app)"
  [[ "$now" != null && "$now" != "$RUN" ]] || fail "$1: the run is noted as '$now', it was '$RUN'"
  RUN="$now"
}

runs_are_told_apart() {
  local list filled RUN=null
  # An app that is no process here can have the same id in every run.
  for list in "$PROCESS" "$(sed 's/^- running: .*/- running: `.\/device id >\/dev\/null \&\& echo shop-app`/' <<<"$DEVICE")"; do
    made "$list
$DATA"
    echo clean >"$SANDBOX/db/orch_test_cart/orders"
    ok start "$F"
    another_run start
    ok save "$F"
    assert_same "$(noted app)" "$RUN" 'a save starts nothing'
    ok restart "$F"
    another_run restart
    filled="$(noted filled)"
    ok refill "$F"
    another_run refill
    [[ "$(noted filled)" != "$filled" ]] || fail 'a refill is not noted'
    filled="$(noted filled)"
    ok restart "$F"
    another_run 'restart after a refill'
    assert_same "$(noted filled)" "$filled" 'a restart fills nothing'
    # Closed by the user, not by orch.
    if [[ "$list" == "$PROCESS" ]]; then kill "$(app_pid)" && wait_for dead "$(app_pid)"; else rm "$SANDBOX/device-app"; fi
    ok start "$F"
    another_run 'start after the user closed it'
    ok stop "$F"
    assert_same "$(noted app)" null stop
    ok remove "$F"
  done
}

device_start_and_stop() {
  made "$DEVICE
$DATA"
  ok start "$F"
  refused 'already runs' start "$F"
  ok restart "$F"
  ok stop "$F"
  assert_gone "$SANDBOX/device-app" 'stop'
  : >"$SANDBOX/calls"
  ok stop "$F"
  assert_out 'nothing was running' 'stop twice'
  assert_no_call 'device quit' 'stop twice'
}

device_with_an_app_of_another() {
  made "$DEVICE
$DATA"
  echo my-own-app >"$SANDBOX/device-app"
  local command
  for command in start stop restart remove; do
    refused 'an app orch did not start is running, left alone: my-own-app' "$command" "$F"
  done
  rm "$SANDBOX/device-app"
  ok start "$F"
  echo my-own-app >"$SANDBOX/device-app"
  : >"$SANDBOX/calls"
  for command in start stop restart remove; do
    refused 'an app orch did not start is running, left alone: my-own-app' "$command" "$F"
  done
  assert_no_call 'device quit' 'an app of another'
  assert_no_call 'device launch' 'an app of another'
  assert_there "$SET" 'an app of another'
}

device_when_in_doubt() {
  made "$DEVICE
$DATA"
  ok start "$F"
  : >"$SANDBOX/calls"
  put_break device-id 7
  local command
  for command in start stop restart remove; do
    refused '`running` gave no clear answer (exit 7)' "$command" "$F"
  done
  assert_no_call 'device quit' 'no answer'
  mend device-id
  put_break no-stop
  STOP_SECONDS=1 refused 'the app did not stop within 1 s' stop "$F"
  mend no-stop
  put_break device-quit 9
  refused '`stop` failed (exit 9)' stop "$F"
  mend device-quit
  ok stop "$F"
  put_break device-launch 3
  refused '`start` failed (exit 3)' start "$F"
}

device_never_seen_running() {
  made "${DEVICE/\`test -f \"\$SANDBOX\/device-app\"\`/\`true\`}
$DATA"
  put_break device-launch 0
  READY_SECONDS=1 refused 'the app was not ready within 1 s' start "$F"
}

shared_and_none() {
  local kind
  for kind in shared none; do
    made "- app: $kind
- data: shared"
    ok start "$F"
    assert_out 'nothing to start' "$kind"
    ok stop "$F"
    refused "\`app: $kind\` is never started or stopped" restart "$F"
    refused "\`app: $kind\` is never started or stopped" start "$F" --with EXTRA=1
    ok remove "$F"
  done
}

app_on_other_data() {
  made "$PROCESS
${DATA/cat \"\$SANDBOX\/using\"/.\/which}"
  printf '#!/usr/bin/env bash\necho orch_test_cart\n' >"$REPO/which" && chmod +x "$REPO/which"
  ok start "$F"
  ok stop "$F"
  printf '#!/usr/bin/env bash\necho shop\n' >"$REPO/which"
  refused 'blocked: app uses shop' start "$F"
  ! alive "$(app_pid)" || fail 'an app on other data still runs'
  printf '#!/usr/bin/env bash\n' >"$REPO/which"
  refused 'blocked: the app does not say which data it uses' restart "$F"
  printf '#!/usr/bin/env bash\necho orch_test_cart; exit 1\n' >"$REPO/which"
  refused 'blocked: the app does not say which data it uses' start "$F"
  printf '#!/usr/bin/env bash\necho orch_test_cart2\n' >"$REPO/which"
  refused 'blocked: app uses orch_test_cart2' start "$F"
  ! alive "$(app_pid)" || fail 'an app on other data still runs'
}

shared_app_on_other_data() {
  made "- app: shared
$DATA"
  echo shop >"$SANDBOX/using"
  refused 'blocked: app uses shop' start "$F"
  echo orch_test_cart >"$SANDBOX/using"
  ok start "$F"
}

one_at_a_time() {
  made "$PROCESS
$DATA"
  put_break not-ready
  READY_SECONDS=3 run start "$F" &
  local first=$!
  wait_for test -s "$SANDBOX/starts"
  refused 'still busy' refill "$F"
  refused 'still busy' new cart --repo "$REPO"
  wait "$first"
}

missing_parts() {
  made "$PROCESS
$DATA"
  mkdir "$SANDBOX/few"
  ln -s "$(command -v python3)" "$(command -v git)" "$SANDBOX/few"
  PATH="$SANDBOX/few" run_bare stop "$F"
  assert_status 0 'stop needs no shell'
  PATH="$SANDBOX/few" run_bare start "$F"
  assert_same "$LAST" 'not supported here: bash' 'no bash'
  assert_status 1 'no bash'
}
# run_bare <args...>: run with nothing on PATH but what the caller put there.
run_bare() {
  OUT="$(HOME="$TEST_HOME" "$TEST_RUN" "$@" 2>&1)"
  STATUS=$?
  LAST="${OUT##*$'\n'}"
}

test_run 'every start of the app is noted as another run' runs_are_told_apart
test_run 'process: start, stop, restart' process_start_and_stop
test_run 'process: ready as a command, and only with our app alive' process_ready_command
test_run '--with sets a variable for one start, never the test name' start_with_a_setting
test_run 'process: a start that fails leaves no app' process_that_fails_to_start
test_run 'process: no hard kill' process_that_will_not_stop
test_run 'process: what ends while orch looks is not in doubt' process_that_ends_meanwhile
test_run 'process: a child left over is stopped too' process_child_left_over
test_run 'process: a reused number is left alone' process_number_reused
test_run 'commands: start, stop, restart' device_start_and_stop
test_run 'commands: an app orch did not start is left alone' device_with_an_app_of_another
test_run 'commands: no clear answer stops everything' device_when_in_doubt
test_run 'commands: an app that never shows up' device_never_seen_running
test_run 'shared and none: never started or stopped' shared_and_none
test_run 'an app on other data is blocked and stopped' app_on_other_data
test_run 'a shared app on other data is blocked' shared_app_on_other_data
test_run 'one command at a time' one_at_a_time
test_run 'a missing part is named' missing_parts

# --- saving and putting back ------------------------------------------------------------------------------------------

# filled: a folder with an app and some data, saved as the clean set. The app is stopped.
filled() {
  made "$FILES"
  ok start "$F"
  ok stop "$F"
  echo clean >"$F/files/data/orders"
  mkdir "$F/files/data/pictures" && echo cat >"$F/files/data/pictures/cat"
  ok save "$F"
}
# a fake database with a saved clean set; the app runs.
filled_set() {
  made "${1:-$PROCESS}
$DATA"
  ok start "$F"
  echo clean >"$SET/orders"
  ok save "$F"
}

folder_save_and_refill() {
  filled
  ok start "$F"
  local round
  for round in open closed; do
    [[ "$round" == closed ]] && ok stop "$F"
    echo mess >"$F/files/data/orders"
    rm -rf "$F/files/data/pictures"
    echo more >"$F/files/data/extra"
    ok refill "$F"
    assert_same "$(<"$F/files/data/orders")" clean "refill with the app $round"
    assert_same "$(<"$F/files/data/pictures/cat")" cat "refill with the app $round"
    assert_gone "$F/files/data/extra" "refill with the app $round"
    alive "$(app_pid)" || fail "the app does not run after a refill with the app $round"
  done
  assert_same "$(starts)" 4 'refill'
  assert_same "$(ls -A "$F")" "$(printf '%s\n' .orch-test-folder .orch-test-run.json clean files logs)" 'nothing left beside'
  ok stop "$F"
  echo second >"$F/files/data/orders"
  ok save "$F"
  echo mess >"$F/files/data/orders"
  ok refill "$F"
  assert_same "$(<"$F/files/data/orders")" second 'a second clean set'
}

folder_save_needs_rest() {
  made "$FILES"
  ok start "$F"
  refused 'stop the app first' save "$F"
  ok stop "$F"
  refused 'there is no clean set yet' refill "$F"
  ok stop "$F"
  rm -r "$F/files/data"
  refused 'nothing to save' save "$F"
  mkdir "$F/files/data" && echo x >"$F/files/data/orders"
  bash -c 'echo $$ >>"$SANDBOX/pids"; exec 8<"$1"; while :; do sleep 0.1; done' - "$F/files/data/orders" &
  disown
  wait_for holds "$!" "$F/files/data/orders"
  refused 'is still in use by bash' save "$F"
  assert_gone "$F/clean" 'a save that was refused'
}
holds() { ls -l "/proc/$1/fd" 2>/dev/null | grep -qF -- "$2"; }

folder_held_open() {
  filled
  ok start "$F"
  local pid
  pid="$(app_pid)"
  echo mess >"$F/files/data/orders"
  (cd "$F/files/data" && exec bash -c 'echo $$ >>"$SANDBOX/pids"; echo $$ >"$SANDBOX/holder"; while :; do sleep 0.1; done') &
  disown
  wait_for test -s "$SANDBOX/holder"
  refused "is still in use by bash ($(<"$SANDBOX/holder"))" refill "$F"
  alive "$pid" || fail 'the app was stopped for a refill that could not go on'
  assert_same "$(<"$F/files/data/orders")" mess 'files in use'
  ok stop "$F"
  refused 'is still in use by bash' remove "$F"
  assert_there "$F/files/data/orders" 'files in use'
  kill -9 "$(<"$SANDBOX/holder")"
  wait_for dead "$(<"$SANDBOX/holder")"
  sleep 0.3 # its last sleep sits in that folder too
  ok refill "$F"
}

# Each of them has the files of the app open, and is gone a moment later.
folder_app_with_short_processes() {
  put_break busy
  made "$FILES"
  ok start "$F"
  ok stop "$F"
  ok save "$F"
  ok start "$F"
  local time
  for time in {1..4}; do ok refill "$F"; done
}

folder_app_will_not_stop() {
  filled
  put_break no-stop
  ok start "$F"
  echo mess >"$F/files/data/orders"
  STOP_SECONDS=1 refused 'the app did not stop within 1 s' refill "$F"
  assert_same "$(<"$F/files/data/orders")" mess 'an app that will not stop'
  assert_same "$(starts)" 2 'an app that will not stop'
}

folder_copy_breaks() {
  filled
  echo mess >"$F/files/data/orders"
  chmod 000 "$F/clean/data/pictures/cat"
  refused 'the copy failed' refill "$F"
  assert_same "$(<"$F/files/data/orders")" mess 'a broken copy'
  assert_there "$F/files/data/pictures/cat" 'a broken copy'
  assert_gone "$F/.files.new" 'a broken copy'
  assert_same "$(starts)" 1 'a broken copy starts no app'
  chmod 600 "$F/clean/data/pictures/cat"
  chmod 000 "$F/files/data/orders"
  refused 'the copy failed' save "$F"
  assert_same "$(<"$F/clean/data/orders")" clean 'a broken save'
  ok refill "$F"
  assert_same "$(<"$F/files/data/orders")" clean 'refill after broken copies'
}

folder_ended_halfway() {
  filled
  # Ended between the two renames: the old data is aside, the new data not yet in place.
  mv "$F/files" "$F/.files.old" && mkdir "$F/.files.new" && echo half >"$F/.files.new/half"
  ok start "$F"
  assert_same "$(<"$F/files/data/orders")" clean 'the old data is back'
  assert_gone "$F/.files.new" 'ended halfway'
  ok stop "$F"
  mv "$F/clean" "$F/.clean.old"
  echo mess >"$F/files/data/orders"
  ok refill "$F"
  assert_same "$(<"$F/files/data/orders")" clean 'the clean set is back'
}

folder_odd_files() {
  filled
  echo outside >"$SANDBOX/hard" && chmod 440 "$SANDBOX/hard"
  mkdir "$SANDBOX/dir" && echo keep >"$SANDBOX/dir/file" && chmod 500 "$SANDBOX/dir"
  ln "$SANDBOX/hard" "$F/files/data/hard"
  ln -s "$SANDBOX/dir" "$F/files/data/dirlink"
  mkfifo "$F/files/data/pipe"
  ok save "$F"
  mkdir "$F/files/data/locked" && echo x >"$F/files/data/locked/x" && chmod 000 "$F/files/data/locked"
  ok refill "$F"
  ok stop "$F"
  assert_same "$(stat -c '%a %h' "$SANDBOX/hard")" '440 1' 'a hard-linked file outside'
  assert_same "$(stat -c %a "$SANDBOX/dir")" 500 'the target of a link'
  assert_same "$(<"$SANDBOX/dir/file")" keep 'the target of a link'
  assert_same "$(readlink "$F/files/data/dirlink")" "$SANDBOX/dir" 'a link is copied as a link'
  assert_same "$(<"$F/files/data/hard")" outside 'a hard link is copied as a file'
  assert_gone "$F/files/data/locked" 'a locked folder is cleared away'
}

folder_first_start() {
  filled
  local round before
  for round in open closed; do
    [[ "$round" == closed ]] || ok start "$F"
    before="$(app_pid)"
    ok empty "$F" --with EXTRA=first
    assert_same "$(ls -A "$F/files/data")" notes "a first start with the app $round has only what the app made"
    assert_same "$(<"$SANDBOX/extra")" 'extra=first' "a first start with the app $round"
    dead "$before" || fail "a second app runs next to the first ($round)"
    alive "$(app_pid)" || fail "the app does not run after a first start with the app $round"
    ok refill "$F"
    assert_same "$(<"$F/files/data/orders")" clean "refill after a first start with the app $round"
    assert_same "$(<"$F/files/data/pictures/cat")" cat "refill after a first start with the app $round"
    ok stop "$F"
  done
  assert_same "$(ls -A "$F")" "$(printf '%s\n' .orch-test-folder .orch-test-run.json clean files logs)" 'nothing left beside'
  # Without an app there is only the data to empty.
  made '- app: none
- data: folder'
  echo clean >"$F/files/input"
  ok save "$F"
  refused '`app: none` is never started or stopped' empty "$F" --with EXTRA=1
  assert_there "$F/files/input" 'a first start that was refused'
  before="$(noted filled)"
  ok empty "$F"
  assert_same "$(ls -A "$F/files")" '' 'no app'
  [[ "$(noted filled)" != "$before" ]] || fail 'that the data was emptied is not noted'
  before="$(noted filled)"
  ok refill "$F"
  [[ "$(noted filled)" != "$before" ]] || fail 'that the data was put back is not noted'
  assert_same "$(<"$F/files/input")" clean 'no app'
}

folder_first_start_refused() {
  made "$FILES"
  ok start "$F"
  refused 'there is no clean set yet' empty "$F"
  alive "$(app_pid)" || fail 'the app was stopped for a first start that could not go on'
  ok stop "$F"
  echo mine >"$F/files/data/orders"
  refused 'there is no clean set yet' empty "$F"
  ok save "$F"
  put_break no-stop
  ok start "$F"
  STOP_SECONDS=1 refused 'the app did not stop within 1 s' empty "$F"
  assert_same "$(<"$F/files/data/orders")" mine 'an app that will not stop'
  assert_same "$(starts)" 2 'an app that will not stop'
}

first_start_only_with_folder_data() {
  filled_set
  : >"$SANDBOX/calls"
  refused '`empty` is only for `data: folder`' empty "$F"
  assert_same "$(<"$SANDBOX/calls")" '' 'data commands'
  assert_same "$(<"$SET/orders")" clean 'data commands'
  alive "$(app_pid)" || fail 'the app was stopped for a first start that could not go on'
  ok stop "$F"
  how_to <<<"$PROCESS
- data: shared"
  ok new cart --repo "$REPO"
  refused 'this is your own development data' empty "$F"
  how_to <<<"$PROCESS
$NO_DATA"
  ok new cart --repo "$REPO"
  refused '`data: none`' empty "$F"
  assert_same "$(starts)" 1 'nothing started'
}

commands_save_and_refill() {
  local kind
  for kind in "$PROCESS" "$DEVICE"; do
    filled_set "$kind"
    echo mess >"$SET/orders"
    ok refill "$F"
    assert_same "$(<"$SET/orders")" clean 'refill with the app open'
    ok stop "$F"
    echo mess >"$SET/orders"
    ok refill "$F"
    assert_same "$(<"$SET/orders")" clean 'refill with the app closed'
    refused 'already runs' start "$F"
    ok remove "$F"
    assert_gone "$SET" 'remove'
  done
}

commands_put_back_breaks() {
  filled_set
  echo mess >"$SET/orders"
  put_break half-load
  refused '`data put back` failed (exit 4): connection lost' refill "$F"
  assert_same "$(starts)" 1 'a failed put-back starts no app'
  dead "$(app_pid)" || fail 'the app runs on half the data'
  assert_same "$(<"$F/clean.dump")" clean 'the clean set'
  refused '`data put back` failed' refill "$F"
  mend half-load
  ok refill "$F"
  assert_same "$(<"$SET/orders")" clean 'pressing again'
  assert_same "$(<"$F/clean.dump")" clean 'the clean set'
}

commands_save_breaks() {
  filled_set
  put_break db-save 2
  refused '`data save` failed (exit 2)' save "$F"
  mend db-save
  refused 'there is no clean set yet' refill "$F"
  alive "$(app_pid)" || fail 'the app was stopped for a refill that could not go on'
}

commands_save_only_on_test_data() {
  made "$PROCESS
$DATA"
  refused 'start the app first' save "$F"
  ok start "$F"
  echo clean >"$SET/orders"
  : >"$SANDBOX/calls"
  local answer
  for answer in shop '' orch_test_cart2; do
    echo "$answer" >"$SANDBOX/using"
    refused 'blocked: ' save "$F"
  done
  assert_no_call 'db save' 'an app on other data'
  echo orch_test_cart >"$SANDBOX/using"
  ok save "$F"
  echo mess >"$SET/orders"
  for answer in shop '' orch_test_cart2; do
    echo "$answer" >"$SANDBOX/using"
    refused 'blocked: ' refill "$F"
  done
  rm "$SANDBOX/using"
  refused 'blocked: the app does not say which data it uses' refill "$F"
  assert_no_call 'db load' 'an app on other data'
  assert_same "$(<"$SET/orders")" mess 'an app on other data'
  alive "$(app_pid)" || fail 'a blocked refill stops the app only after it knows'
}

commands_blocked_start_blocks_the_rest() {
  filled_set
  ok stop "$F"
  printf '#!/usr/bin/env bash\necho "$$" >>"$SANDBOX/pids"\necho shop >"$SANDBOX/using"\necho "window ready"\nwhile :; do sleep 0.1; done\n' >"$REPO/serve"
  refused 'blocked: app uses shop' start "$F"
  : >"$SANDBOX/calls"
  refused 'blocked: app uses shop' save "$F"
  refused 'blocked: app uses shop' refill "$F"
  assert_same "$(<"$SANDBOX/calls")" '' 'after a blocked start'
}

commands_app_of_another_blocks_refill() {
  filled_set "$DEVICE"
  echo mess >"$SET/orders"
  echo my-own-app >"$SANDBOX/device-app"
  : >"$SANDBOX/calls"
  refused 'an app orch did not start is running' refill "$F"
  refused 'an app orch did not start is running' save "$F"
  assert_no_call 'db load' 'an app of another'
  assert_no_call 'db save' 'an app of another'
  assert_same "$(<"$SET/orders")" mess 'an app of another'
}

shared_data_is_only_added_to() {
  local list
  for list in "$PROCESS
- data: shared" "$PROCESS
$(grep -v 'data in use' <<<"$DATA")"; do
    made "$list"
    ok start "$F"
    refused 'this is your own development data' save "$F"
    refused 'this is your own development data' refill "$F"
    ok remove "$F"
    assert_same "$(<"$SANDBOX/calls")" '' 'shared data'
    assert_gone "$SET" 'shared data'
  done
  made "$PROCESS
$NO_DATA"
  refused '`data: none`' save "$F"
  refused '`data: none`' refill "$F"
}

shared_app_with_test_data() {
  made "- app: shared
$DATA"
  echo orch_test_cart >"$SANDBOX/using"
  echo clean >"$SET/orders"
  ok save "$F"
  echo mess >"$SET/orders"
  ok refill "$F"
  assert_same "$(<"$SET/orders")" clean 'a shared app'
  echo mess >"$SET/orders"
  echo shop >"$SANDBOX/using"
  refused 'blocked: app uses shop' refill "$F"
  refused 'blocked: app uses shop' save "$F"
  assert_same "$(<"$SET/orders")" mess 'a shared app on other data'
}

no_app_with_folder_data() {
  made '- app: none
- data: folder'
  echo clean >"$F/files/input"
  ok save "$F"
  echo mess >"$F/files/input"
  ok refill "$F"
  assert_same "$(<"$F/files/input")" clean 'no app'
  # Without /proc the open files come from another part of the system, and without that part the command says so.
  export ORCH_TEST_RUN_NO_PROC=1
  mkdir "$SANDBOX/few"
  ln -s "$(command -v python3)" "$(command -v git)" "$SANDBOX/few"
  PATH="$SANDBOX/few" run_bare refill "$F"
  assert_status 1 'a missing part'
  assert_same "$LAST" 'not supported here: lsof' 'a missing part'
  assert_same "$(<"$F/files/input")" clean 'a missing part'
  if command -v lsof >/dev/null; then
    ok refill "$F"
    bash -c 'echo $$ >>"$SANDBOX/pids"; exec 8<"$1"; while :; do sleep 0.1; done' - "$F/files/input" &
  disown
    wait_for holds "$!" "$F/files/input"
    refused "is still in use by bash ($!)" refill "$F"
  fi
  unset ORCH_TEST_RUN_NO_PROC
}

without_proc() {
  export ORCH_TEST_RUN_NO_PROC=1
  mkdir "$SANDBOX/few"
  ln -s "$(command -v python3)" "$(command -v git)" "$(command -v bash)" "$SANDBOX/few"
  made "$PROCESS
$NO_DATA"
  PATH="$SANDBOX/few" run_bare start "$F"
  assert_same "$LAST" 'not supported here: ps' 'a missing part'
  assert_same "$(<"$SANDBOX/starts")" '' 'a missing part leaves no app behind'
  if command -v ps >/dev/null; then
    ok start "$F"
    refused 'already runs' start "$F"
    ok stop "$F"
    dead "$(app_pid)" || fail 'the app still runs after stop'
    set_app "$$" 'another time'
    ok stop "$F"
    assert_out 'nothing was running' 'a reused number'
  fi
  unset ORCH_TEST_RUN_NO_PROC
}

test_run 'folder: save and refill, with the app open and closed' folder_save_and_refill
test_run 'folder: save needs a stopped app and data' folder_save_needs_rest
test_run 'folder: files in use are named and left alone' folder_held_open
test_run 'folder: an app that keeps starting short processes' folder_app_with_short_processes
test_run 'folder: an app that will not stop keeps its data' folder_app_will_not_stop
test_run 'folder: a broken copy leaves the data as it was' folder_copy_breaks
test_run 'folder: a swap that ended halfway is finished' folder_ended_halfway
test_run 'folder: links, pipes and locked folders' folder_odd_files
test_run 'folder: a first start on no data, and the clean set back after it' folder_first_start
test_run 'folder: no first start without a clean set, or next to an app that stays' folder_first_start_refused
test_run 'a first start needs folder data' first_start_only_with_folder_data
test_run 'commands: save and refill, with the app open and closed' commands_save_and_refill
test_run 'commands: a broken put-back starts no app and can be repeated' commands_put_back_breaks
test_run 'commands: a broken save is no clean set' commands_save_breaks
test_run 'commands: nothing is saved or put back on other data' commands_save_only_on_test_data
test_run 'commands: a blocked start blocks save and refill' commands_blocked_start_blocks_the_rest
test_run 'commands: an app of another blocks save and refill' commands_app_of_another_blocks_refill
test_run 'shared data is never saved or put back' shared_data_is_only_added_to
test_run 'a shared app with its own test data keeps running' shared_app_with_test_data
test_run 'no app, with data in the folder' no_app_with_folder_data
test_run 'a system without /proc' without_proc

# An app that commands start and stop, but that does live here and keeps a file of the test folder open.
commands_app_with_folder_data() {
  cat >"$REPO/ctl" <<'CTL'
#!/usr/bin/env bash
case "$1" in
  launch) setsid ./serve none "$2" >/dev/null 2>&1 & while [[ ! -f "$SANDBOX/using" ]]; do sleep 0.05; done ;;
  quit) kill "$(tail -n 1 "$SANDBOX/pids")" ;;
  id) pid="$(tail -n 1 "$SANDBOX/pids")"; [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null && echo "$pid" || true ;;
esac
CTL
  chmod +x "$REPO/ctl"
  made '- app: commands
- start: `./ctl launch "$ORCH_TEST_FOLDER/files/data"`
- ready: `test -f "$ORCH_TEST_FOLDER/files/data/notes"`
- stop: `./ctl quit`
- running: `./ctl id`
- data: folder'
  ok start "$F"
  ok stop "$F"
  echo clean >"$F/files/data/orders"
  ok save "$F"
  ok start "$F"
  wait_for holds "$(app_pid)" "$F/files/data/notes"
  echo mess >"$F/files/data/orders"
  ok refill "$F"
  assert_same "$(<"$F/files/data/orders")" clean 'refill'
  ok remove "$F"
  dead "$(app_pid)" || fail 'the app still runs after remove'
}

# --- test services ----------------------------------------------------------------------------------------------------

service_up_and_down() {
  made "- app: none
$NO_DATA
$BOX"
  ok service up "$F" mail
  assert_there "$SANDBOX/box-up" 'up'
  ok service up "$F" mail
  assert_same "$(grep -c 'box up' "$SANDBOX/calls")" 1 'up twice'
  refused 'service `mail` is still up' remove "$F"
  assert_there "$F/.orch-test-folder" 'remove with a service up'
  ok service down "$F" mail
  assert_gone "$SANDBOX/box-up" 'down'
  ok service down "$F" mail
  assert_same "$(grep -c 'box down' "$SANDBOX/calls")" 1 'down twice'
  refused 'the how-to has no service `post`' service up "$F" post
  refused 'the how-to has no service `post`' service down "$F" post
  ok remove "$F"
}

service_that_was_up_before() {
  made "- app: none
$NO_DATA
$BOX"
  touch "$SANDBOX/box-up"
  ok service down "$F" mail
  assert_there "$SANDBOX/box-up" 'down without up'
  ok service up "$F" mail
  assert_out 'was already up' 'up before'
  ok service down "$F" mail
  assert_out 'left up' 'up before'
  assert_there "$SANDBOX/box-up" 'up before'
  assert_no_call 'box up' 'up before'
  assert_no_call 'box down' 'up before'
  ok service up "$F" mail
  ok remove "$F"
  assert_there "$SANDBOX/box-up" 'remove with a service that was up before'
}

service_when_in_doubt() {
  made "- app: none
$NO_DATA
$BOX"
  put_break box-status 3
  refused '`service mail status` gave no yes or no (exit 3)' service up "$F" mail
  assert_no_call 'box up' 'no answer'
  mend box-status
  put_break box-up 4
  refused '`service mail up` failed (exit 4): the box says no to up' service up "$F" mail
  # What a failed up left half started is still cleared by down.
  ok service down "$F" mail
  assert_same "$(grep -c 'box down' "$SANDBOX/calls")" 1 'down after a failed up'
  mend box-up
  ok service up "$F" mail
  put_break box-down 0
  STOP_SECONDS=1 refused 'service `mail` is still up after `service mail down`' service down "$F" mail
  mend box-down
  ok service down "$F" mail
  assert_gone "$SANDBOX/box-up" 'down after a failed down'
  ok service up "$F" mail
  rm "$SANDBOX/box-up"
  ok service up "$F" mail
  assert_there "$SANDBOX/box-up" 'up after it went down by itself'
  ok service down "$F" mail
  put_break box-up 0
  READY_SECONDS=1 refused 'service `mail` was not up within 1 s' service up "$F" mail
}

# A service that stays in the background must not keep the caller waiting on its output.
service_in_the_background() {
  made '- app: none
- data: none
- service mail up: `./mailbox & touch "$SANDBOX/box-up"`
- service mail down: `./box down`
- service mail status: `./box status`'
  printf '#!/usr/bin/env bash\necho "$$" >>"$SANDBOX/pids"\nfor i in {1..300}; do echo mail; sleep 0.1; done\n' >"$REPO/mailbox"
  chmod +x "$REPO/mailbox"
  local started=$SECONDS
  ok service up "$F" mail
  ((SECONDS - started < 5)) || fail 'service up waited for the service to end'
  alive "$(app_pid)" || fail 'the service went with the command'
}

test_run 'commands: an app that lives here, with data in the folder' commands_app_with_folder_data
test_run 'service: up and down' service_up_and_down
test_run 'service: one that was up before is left up' service_that_was_up_before
test_run 'service: no clear answer, a failed up, a failed down' service_when_in_doubt
test_run 'service: one in the background' service_in_the_background

# --- what else can go wrong -------------------------------------------------------------------------------------------

list_changed_while_something_runs() {
  made "$PROCESS
$DATA
$BOX"
  ok start "$F"
  ok service up "$F" mail
  how_to <<<"$DEVICE
$DATA
$BOX"
  refused 'the app still runs and the how-to now runs it another way' new cart --repo "$REPO"
  how_to <<<"$PROCESS
$DATA
- buttons may use: \`./poke\`"
  ok new cart --repo "$REPO"
  assert_out 'service `mail` is no longer in the how-to: left up' 'a service that left the list'
  alive "$(app_pid)" || fail 'a changed list ended the app'
  refused 'there is no clean set yet' refill "$F"
  ok stop "$F"
  dead "$(app_pid)" || fail 'the app still runs after stop'
  how_to <<<"$DEVICE
$DATA"
  ok new cart --repo "$REPO"
  ok start "$F"
  ok remove "$F"
  assert_gone "$F" 'remove'
}

commands_start_that_stays() {
  made "$DEVICE
$DATA"
  put_break stays
  local started=$SECONDS
  READY_SECONDS=1 refused '`start` did not end within 1 s' start "$F"
  ((SECONDS - started < 10)) || fail 'start waited for a command that stays'
  assert_gone "$SANDBOX/device-app" 'the app it did start is stopped'
}

last_line_stands_alone() {
  made "$PROCESS
$DATA"
  printf '#!/usr/bin/env bash\n[[ "$1" == has ]] && exit 0\nprintf "no line end"; exit 3\n' >"$REPO/db"
  run remove "$F"
  assert_same "$LAST" '`data remove` failed (exit 3): no line end' 'the last line'
}

no_app_with_data_commands() {
  made "- app: none
$DATA"
  echo shop >"$SANDBOX/using"
  refused 'blocked: app uses shop' start "$F"
  echo clean >"$SET/orders"
  refused 'blocked: app uses shop' save "$F"
  echo orch_test_cart >"$SANDBOX/using"
  ok save "$F"
  echo mess >"$SET/orders"
  echo shop >"$SANDBOX/using"
  refused 'blocked: app uses shop' refill "$F"
  assert_same "$(<"$SET/orders")" mess 'other data'
  echo orch_test_cart >"$SANDBOX/using"
  ok refill "$F"
  assert_same "$(<"$SET/orders")" clean 'refill'
}

wrong_use() {
  local args
  for args in '' fly start 'new cart' 'service sideways x y' 'save' 'show a b'; do
    # shellcheck disable=SC2086
    run $args
    assert_status 2 "'$args'"
    assert_same "$(wc -l <<<"$OUT")" 1 "'$args': one line"
  done
  run -h
  assert_status 0 'help'
  assert_out 'refill <folder>' 'help'
  assert_gone "$BASE" 'wrong use'
}

from_a_folder_with_a_bad_pin() {
  how_to <<<"$PROCESS
$NO_DATA"
  mkdir "$SANDBOX/pinned"
  touch "$SANDBOX/pinned/pin"
  printf '#!/bin/sh\n[ -e pin ] && { echo "that version is not installed"; exit 1; }\nexec %q "$@"\n' "$(command -v python3)" \
    >"$SANDBOX/bin/python3"
  chmod +x "$SANDBOX/bin/python3"
  run_in "$SANDBOX/pinned" env HOME="$TEST_HOME" "$TEST_RUN" new cart --repo "$REPO"
  assert_status 0 'a shim that reads the folder'
}

# A folder mounted inside the test folder, here the development data of the app: it is not orch's to delete. Mounting takes
# rights a test does not have, so the list of mounts is made up.
mount_inside() {
  how_to <<<"$FILES"
  ok new cart --repo "$REPO"
  mkdir -p "$F/files/my data" && echo keep >"$F/files/my data/file" && chmod 500 "$F/files/my data"
  OUT="$(python3 -I - "$TEST_RUN" "$F/files" "$F/files/my data" 2>&1 <<'PY'
import importlib.machinery, importlib.util, io, sys
sys.dont_write_bytecode = True
loader = importlib.machinery.SourceFileLoader('orch_test_run', sys.argv[1])
script = importlib.util.module_from_spec(importlib.util.spec_from_loader('orch_test_run', loader))
loader.exec_module(script)
mount = sys.argv[3].replace(' ', '\\040')
script.open = lambda path, *args, **kinds: io.StringIO(f'22 1 8:1 / / rw - disk\n23 22 8:1 /home/me {mount} rw - disk\n')
script.delete(sys.argv[2])
PY
)"
  assert_out "$F/files/my data is a disk of its own: not deleted" 'a mount inside'
  assert_there "$F/files/my data/file" 'a mount inside'
  assert_same "$(stat -c %a "$F/files/my data")" 500 'a mount inside'
}

test_run 'a mount inside the test folder stops remove' mount_inside
test_run 'a list that changes while something runs' list_changed_while_something_runs
test_run 'commands: a start that does not come back' commands_start_that_stays
test_run 'the last line is the reason alone' last_line_stands_alone
test_run 'no app, with data commands' no_app_with_data_commands
test_run 'wrong use: one line and exit 2' wrong_use
test_run 'a pinned version in the folder it starts in' from_a_folder_with_a_bad_pin

# --- the try of a button's script ---------------------------------------------------------------------------------------

# button <file>: the script on stdin becomes a file of the repo's buttons. Sets BUTTON to its path.
button() {
  BUTTON="$REPO/.ai/orchestrator/buttons/$1"
  mkdir -p "$(dirname "$BUTTON")"
  cat >"$BUTTON"
}

try_like_a_press() {
  button poke.sh <<<'pwd; echo "a line"; echo "an error" >&2'
  ok try "$BUTTON"
  assert_same "$OUT" "$REPO
a line
an error" 'try'
  button poke.off.sh <<<'echo before; false; echo after'
  refused 'the script failed (exit 1)' try "$BUTTON"
  assert_out 'before' 'a failed line'
  assert_no_out 'after' 'a failed line'
  button poke.cleanup.sh <<<'false | true'
  refused 'the script failed (exit 1)' try "$BUTTON"
  made "$FILES"
  button restart.sh <<<"'$TEST_RUN' restart '$F'"
  ok try "$BUTTON"
  alive "$(app_pid)" || fail 'the app a try started is gone'
}

try_that_leaves_something() {
  button up.sh <<<'sleep 60 & echo "$!" >"$SANDBOX/left"; echo started'
  refused 'left a process running that keeps its output open' try "$BUTTON"
  assert_out 'started' 'what it printed'
  wait_for dead "$(<"$SANDBOX/left")"
  # With an output of its own it is not in the way of a press.
  button up.sh <<<'sleep 60 >/dev/null 2>&1 & echo "$!" | tee -a "$SANDBOX/pids"'
  ok try "$BUTTON"
  alive "$(app_pid)" || fail 'what a press would leave alone is gone'
}

try_of_another_file() {
  mkdir -p "$REPO/tools"
  echo 'echo ran' >"$REPO/tools/poke.sh"
  local path
  for path in "$REPO/tools/poke.sh" "$REPO/.ai/orchestrator/buttons/../../../tools/poke.sh" .ai/orchestrator/buttons/poke.sh; do
    refused 'not the script of a button' try "$path"
    assert_no_out 'ran' "$path"
  done
}

test_run 'a try runs the script as a press does' try_like_a_press
test_run 'a try of a script that leaves a process running' try_that_leaves_something
test_run 'a try of a file that is no button' try_of_another_file

# --- out of the user's sight --------------------------------------------------------------------------------------------

# The display of the fake kwin_wayland is :77, the user's is :1.
display_pid() { tail -n 1 "$SANDBOX/displays"; }
displays() { wc -l <"$SANDBOX/displays"; }
hidden_of() { python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["hidden"])' "$F/.orch-test-run.json"; }
# test_button <file>: a button of this test, with the first line the button tool gives every script.
test_button() { button "$1" <<<"export ORCH_TEST_NAME=orch_test_cart ORCH_TEST_FOLDER=$F
$(cat)"; }
# press <file>: runs the text of a button as the panel does.
press() {
  run_in "$REPO" env HOME="$TEST_HOME" ORCH_TEST_NAME=orch_test_cart ORCH_TEST_FOLDER="$F" \
    bash -euo pipefail -c "$(tail -n +2 "$REPO/.ai/orchestrator/buttons/$1")"
}
on_the_users_display() { # <what>
  assert_same "$(<"$SANDBOX/shown")" ':1 ' "$1: the display of the app"
  alive "$(app_pid)" || fail "$1: the app does not run"
  [[ ! -s "$SANDBOX/displays" ]] || dead "$(display_pid)" || fail "$1: the hidden display is still there"
}
out_of_sight() { # <what>
  [[ "$(<"$SANDBOX/shown")" == ':77 '* ]] || fail "$1: the app is on display $(<"$SANDBOX/shown")"
  alive "$(app_pid)" || fail "$1: the app does not run"
  alive "$(display_pid)" || fail "$1: the hidden display is gone"
}
filled_out_of_sight() {
  made "$FILES"
  ok hide "$F"
  echo clean >"$F/files/data/orders"
  ok stop "$F"
  ok save "$F"
}
# few_tools: a PATH in $SANDBOX/few with what the fakes need, and no program that makes a display.
few_tools() {
  local tool
  mkdir "$SANDBOX/few"
  for tool in python3 git bash cat grep mkdir sleep; do ln -s "$(command -v "$tool")" "$SANDBOX/few"; done
}

hide_then_show() {
  made "$PROCESS
$DATA"
  ok hide "$F"
  out_of_sight 'hide'
  assert_out 'the app runs out of sight: DISPLAY=:77 ' 'hide says where'
  assert_same "$(<"$SANDBOX/using")" orch_test_cart 'hide'
  # Not with the settings of the user's desktop, which it would write to, and not on their session bus.
  assert_same "$(<"$SANDBOX/display-env")" "$F/logs disabled:" 'the hidden display'
  local first
  first="$(app_pid)"
  refused 'the app already runs' hide "$F"
  ok start "$F"
  dead "$first" || fail 'the hidden app still runs next to the one of the user'
  on_the_users_display 'start'
  assert_same "$(hidden_of)" None 'the record after start'
  refused 'the app already runs' start "$F"
  refused 'the app already runs' hide "$F"
  alive "$(app_pid)" || fail 'hide ended the app of the user'
  assert_same "$(displays) $(starts)" '1 2' 'one display, two starts'
}

hide_ends_with_the_app() {
  made "$PROCESS
$DATA"
  ok hide "$F" --with EXTRA=one
  assert_same "$(<"$SANDBOX/extra")" 'extra=one' 'hide --with'
  ok stop "$F"
  dead "$(app_pid)" || fail 'the app still runs after stop'
  dead "$(display_pid)" || fail 'the hidden display is still there after stop'
  ok hide "$F"
  out_of_sight 'hide again'
  # The app closed by itself.
  kill "$(app_pid)"
  wait_for dead "$(app_pid)"
  ok stop "$F"
  dead "$(display_pid)" || fail 'the hidden display is still there after the app closed'
  ok hide "$F"
  ok remove "$F"
  dead "$(app_pid)" || fail 'the app still runs after remove'
  dead "$(display_pid)" || fail 'the hidden display is still there after remove'
}

hide_an_app_that_does_not_start() {
  made "$PROCESS
$DATA"
  put_break no-start
  refused 'the app ended before it was ready: port taken' hide "$F"
  dead "$(display_pid)" || fail 'a failed start leaves the hidden display'
  mend no-start
  ok start "$F"
  on_the_users_display 'start after a failed hide'
}

tries_stay_out_of_sight() {
  filled_out_of_sight
  ok hide "$F"
  local command
  for command in restart refill empty; do
    test_button "$command.sh" <<<"'$TEST_RUN' $command '$F'"
    ok try "$BUTTON"
    out_of_sight "a try of $command"
  done
  test_button close.sh <<<"'$TEST_RUN' stop '$F'"
  ok try "$BUTTON"
  dead "$(app_pid)" || fail 'a try of stop'
  alive "$(display_pid)" || fail 'a try of stop ended the display of the next try'
  test_button close.off.sh <<<"'$TEST_RUN' start '$F'"
  ok try "$BUTTON"
  out_of_sight 'a try of start'
  # Before the save there was one display, and all the tries share another.
  assert_same "$(displays)" 2 'the displays'
  # So is a command of the list that a script calls itself.
  test_button poke.sh <<<'echo "poked on $DISPLAY, $XAUTHORITY"'
  ok try "$BUTTON"
  assert_out 'poked on :77, /hidden/auth' 'a command in a try'
}

# The opener stopped the app to save, and tries a button before it started it again.
tries_with_the_app_closed() {
  filled_out_of_sight
  test_button restart.sh <<<"'$TEST_RUN' restart '$F'"
  ok try "$BUTTON"
  out_of_sight 'a try with the app closed'
  ok start "$F"
  ok try "$BUTTON"
  on_the_users_display 'a try once the app is open for the user'
}

# The opener ended halfway: the app is still out of sight, or closed.
press_is_never_out_of_sight() {
  filled_out_of_sight
  local command
  for command in restart refill empty start; do
    test_button "$command.sh" <<<"'$TEST_RUN' $command '$F'"
    ok hide "$F"
    press "$command.sh"
    assert_status 0 "a press of $command"
    on_the_users_display "a press of $command"
    ok stop "$F"
    ok hide "$F"
    ok stop "$F"
    press "$command.sh"
    assert_status 0 "a press of $command, with the app closed"
    on_the_users_display "a press of $command, with the app closed"
    ok stop "$F"
  done
}

no_hidden_display() {
  made "$PROCESS
$DATA"
  put_break no-display
  refused 'no hidden display here: kwin_wayland did not come up: no graphics here' hide "$F"
  mend no-display
  put_break mute-display
  READY_SECONDS=1 refused 'no hidden display here: kwin_wayland did not come up' hide "$F"
  dead "$(display_pid)" || fail 'a display that never says it is there still runs'
  few_tools
  PATH="$SANDBOX/few" run_bare hide "$F"
  assert_status 1 'no program for it'
  assert_same "$LAST" 'no hidden display here: that takes kwin_wayland or Xvfb' 'no program for it'
  assert_same "$(starts)" 0 'without a hidden display nothing starts'
  # The rest works as if there were no hide.
  ok start "$F"
  test_button restart.sh <<<"'$TEST_RUN' restart '$F'"
  ok try "$BUTTON"
  on_the_users_display 'a try without a hidden display'
}

hidden_by_xvfb() {
  made "$PROCESS
$DATA"
  few_tools
  cat >"$SANDBOX/few/Xvfb" <<'XVFB'
#!/usr/bin/env bash
echo "$$" >>"$SANDBOX/pids"
echo "$$" >>"$SANDBOX/displays"
trap 'exit 0' TERM
[[ "$1" == -displayfd ]] && echo 78 >&"$2"
while :; do sleep 0.1; done
XVFB
  chmod +x "$SANDBOX/few/Xvfb"
  export WAYLAND_DISPLAY=wayland-0
  PATH="$SANDBOX/few" run_bare hide "$F"
  assert_status 0 'Xvfb'
  # With none named, an app would take the first Wayland display there is: that of the user.
  assert_same "$(<"$SANDBOX/shown")" ':78 none' 'Xvfb'
  unset WAYLAND_DISPLAY
  ok start "$F"
  on_the_users_display 'start after Xvfb'
}

hidden_like_the_users_session() {
  made "$PROCESS
$DATA"
  ok hide "$F"
  assert_same "$(<"$SANDBOX/shown")" ':77 none' 'an X11 session'
  ok stop "$F"
  export WAYLAND_DISPLAY=wayland-0
  ok hide "$F"
  [[ "$(<"$SANDBOX/shown")" == ':77 hidden-77' ]] || fail "a Wayland session: $(<"$SANDBOX/shown")"
}

# Its commands act on the app, so they are on the same display. A service can outlive the hidden display.
hidden_app_that_is_no_process() {
  made "$DEVICE
$DATA
$BOX"
  ok hide "$F"
  assert_same "$(tail -n 1 "$SANDBOX/shown")" ':77' 'the app'
  : >"$SANDBOX/shown"
  ok stop "$F"
  assert_same "$(sort -u "$SANDBOX/shown")" ':77' 'stopping it'
  ok hide "$F"
  ok service up "$F" mail
  assert_same "$(<"$SANDBOX/shown")" ':1' 'a service'
  ok service down "$F" mail
  ok start "$F"
  assert_same "$(tail -n 1 "$SANDBOX/shown")" ':1' 'start'
  dead "$(display_pid)" || fail 'the hidden display is still there'
}

# An earlier hide was ended before its display was up, so there is no way to it.
hidden_display_half_up() {
  made "$PROCESS
$DATA"
  ok hide "$F"
  kill "$(app_pid)"
  wait_for dead "$(app_pid)"
  local first
  first="$(display_pid)"
  python3 -I -c 'import json, sys
record = json.load(open(sys.argv[1]))
del record["hidden"]["variables"]
json.dump(record, open(sys.argv[1], "w"))' "$F/.orch-test-run.json"
  ok hide "$F"
  dead "$first" || fail 'the display that nothing leads to is still there'
  out_of_sight 'hide after a half one'
}

nothing_to_hide() {
  local app
  for app in shared none; do
    made "- app: $app
$NO_DATA"
    ok hide "$F"
    assert_out "nothing to start: \`app: $app\`" "app: $app"
    assert_same "$(displays)" 0 "app: $app"
    ok remove "$F"
  done
}

# A test folder that was made before there was a `hide`.
older_record() {
  made "$PROCESS
$DATA"
  ok start "$F"
  sed -i '/"hidden"/d' "$F/.orch-test-run.json"
  test_button restart.sh <<<"'$TEST_RUN' restart '$F'"
  ok try "$BUTTON"
  ok restart "$F"
  on_the_users_display 'an older record'
  ok stop "$F"
  ok hide "$F"
  out_of_sight 'an older record'
}

test_run 'hide starts the app on a display of its own, start opens it for the user' hide_then_show
test_run 'the hidden display ends with the app' hide_ends_with_the_app
test_run 'hide: an app that does not start leaves nothing' hide_an_app_that_does_not_start
test_run 'a try of a button stays out of sight' tries_stay_out_of_sight
test_run 'a try stays out of sight with the app closed, not once it is open' tries_with_the_app_closed
test_run 'a press always opens the app for the user' press_is_never_out_of_sight
test_run 'without a hidden display hide starts nothing, the rest works' no_hidden_display
test_run 'a hidden display by Xvfb' hidden_by_xvfb
test_run 'the hidden display is of the kind the user has' hidden_like_the_users_session
test_run 'commands: the app is hidden with all its commands, a service is not' hidden_app_that_is_no_process
test_run 'a hidden display that did not get up all the way is replaced' hidden_display_half_up
test_run 'an app that is never started has nothing to hide' nothing_to_hide
test_run 'a test folder from before hide' older_record

finish
