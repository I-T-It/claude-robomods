#!/usr/bin/env bash
# Tests of bin/orch-pace with synthetic usage files and samples (ORCH_PACE_USAGE, ORCH_PACE_SAMPLES, ORCH_PACE_NOW).
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

PACE="$ORCH_BIN/orch-pace"
NOW=2026-12-14T12:00:00Z

# make_week [name=value ...]: $SANDBOX/samples.jsonl and usage.json as an orchestrator left them, one sample every
# 20 minutes up to $NOW, agents going 1,2,3,4,3,2,1 two samples at a time (none in the first quiet hours, which tells
# the baseline from the burn per agent). The 7-day window burns
# baseline + per_agent * agents %/h (recent in the last 3 hours), starts at start percent and resets in reset hours.
# The 5-hour window burns ratio5 times that (recent5 in the last hour, for a user active only briefly) and began at
# 09:50, so the samples before it carry its previous reset (and an unrelated percent).
# Defaults: hours=24 quiet=0 baseline=0.05 per_agent=0.2 recent=<baseline> recent5=<recent> start=5 reset=150 ratio5=4.
# Prints the agents that fit the 7-day window at the recent baseline and the 98% target.
make_week() {
  python3 -I - "$SANDBOX" "$@" <<'PY'
import datetime, json, math, sys
sandbox = sys.argv[1]
option = {'hours': 24, 'quiet': 0, 'baseline': 0.05, 'per_agent': 0.2, 'start': 5, 'reset': 150, 'ratio5': 4}
option.update({name: float(value) for name, value in (arg.split('=') for arg in sys.argv[2:])})
option.setdefault('recent', option['baseline'])
option.setdefault('recent5', option['recent'])
utc = datetime.timezone.utc
now = datetime.datetime(2026, 12, 14, 12, 0, tzinfo=utc)
iso = lambda moment: moment.strftime('%Y-%m-%dT%H:%M:%S.000Z')
resets7 = now + datetime.timedelta(hours=option['reset'])
began5 = datetime.datetime(2026, 12, 14, 9, 50, tzinfo=utc)
percent7, percent5 = option['start'], 2.0
rows = []
for i in range(int(option['hours'] * 3) + 1):
    moment = now - datetime.timedelta(hours=option['hours']) + datetime.timedelta(minutes=20 * i)
    agents = 0 if i < option['quiet'] * 3 else [1, 2, 3, 4, 3, 2, 1][(i // 2) % 7]
    after_reset = moment >= began5
    five = {'percent': math.floor(percent5) if after_reset else 80,
            'resetsAt': iso(began5 + datetime.timedelta(hours=5) if after_reset else began5)}
    rows.append({'at': iso(moment), 'updatedAt': iso(moment), 'fiveHour': five,
                 'sevenDay': {'percent': math.floor(percent7), 'resetsAt': iso(resets7)}, 'agents': agents})
    baseline7 = option['recent'] if moment >= now - datetime.timedelta(hours=3) else option['baseline']
    baseline5 = option['recent5'] if moment >= now - datetime.timedelta(hours=1) else option['baseline']
    percent7 += (baseline7 + option['per_agent'] * agents) / 3
    if after_reset:
        percent5 += option['ratio5'] * (baseline5 + option['per_agent'] * agents) / 3
with open(sandbox + '/samples.jsonl', 'w') as samples:
    samples.write(''.join(json.dumps(row) + '\n' for row in rows))
last = rows[-1]
with open(sandbox + '/usage.json', 'w') as usage:
    json.dump({key: last[key] for key in ('updatedAt', 'fiveHour', 'sevenDay')}, usage)
print(math.floor((98 - last['sevenDay']['percent']) / option['reset'] / option['per_agent'] - option['recent'] / option['per_agent']))
PY
}

# pace [args]: orch-pace on the sandbox files at $NOW, or at $PACE_NOW.
pace() {
  run_in "$SANDBOX" env ORCH_PACE_NOW="${PACE_NOW:-$NOW}" ORCH_PACE_USAGE="$SANDBOX/usage.json" \
    ORCH_PACE_SAMPLES="$SANDBOX/samples.jsonl" "$PACE" "$@"
}

# usage_file <updatedAt> <7-day percent> <5-hour percent>: a usage.json for $NOW, 7-day resetting in 6d 6h.
usage_file() {
  cat >"$SANDBOX/usage.json" <<EOF
{"updatedAt": "$1", "sevenDay": {"percent": $2, "resetsAt": "2026-12-20T18:00:00.000Z"},
 "fiveHour": {"percent": $3, "resetsAt": "2026-12-14T14:50:00.000Z"}}
EOF
}

# anchor_file <hours before NOW> <percent> [<hours from NOW to the 7-day reset, default 150>]: the anchor of the 7-day
# window of make_week, as an earlier run left it.
anchor_file() {
  local resets_at at
  resets_at="$(date -u -d "$NOW + ${3:-150} hours" '+%Y-%m-%dT%H:%M:%S.000Z')"
  at="$(date -u -d "$NOW - $1 hours" '+%Y-%m-%dT%H:%M:%SZ')"
  printf '{"resetsAt": "%s", "at": "%s", "percent": %s}\n' "$resets_at" "$at" "$2" >"$SANDBOX/pace-anchor.json"
}

fits_the_agents_the_burn_leaves_room_for() {
  local want
  want="$(make_week)"
  pace --agents 1
  assert_status 0 'one agent fits'
  assert_out '1 agent: fit' 'the verdict for the count'
  assert_out '5-hour: 0.' 'a fit line for the 5-hour window'
  local fit_line
  fit_line="$(grep '^7-day: [0-9.]*%/h baseline' <<<"$OUT")"
  [[ -n "$fit_line" ]] || { fail 'no fit line for the 7-day window'; return; }
  local per_agent="${fit_line#*baseline + }"
  per_agent="${per_agent%%%*}"
  awk -v got="$per_agent" 'BEGIN { exit !(got > 0.15 && got < 0.25) }' || fail "7-day burn per agent $per_agent, wanted about 0.2"
  local limit="${fit_line##*up to }"
  limit="${limit%% fit*}"
  [[ "$limit" =~ ^[0-9]+$ ]] || { fail "the 7-day fit line has no count of agents that fit: $fit_line"; return; }
  ((limit >= want - 1 && limit <= want + 1)) || fail "7-day: up to $limit agents fit, the data leaves room for $want"
  assert_out "agents that fit: up to " 'the count that fits'
}

does_not_fit_more_agents_than_the_burn_leaves_room_for() {
  make_week >/dev/null
  pace --agents 8
  assert_status 1 'eight agents do not fit'
  assert_out '8 agents: DO NOT FIT' 'the verdict for the count'
  assert_out 'dispatch: up to ' 'the dispatch line'
}

keeps_the_even_rate_lines() {
  make_week >/dev/null
  pace --agents 1
  grep -Eq '^5-hour: [0-9]+% used, [0-9.]+% of the window gone, (AHEAD of pace|on pace)$' <<<"$OUT" || fail 'the 5-hour even-rate line changed'
  grep -Eq '^7-day: [0-9]+% used, [0-9.]+% of the window gone, (AHEAD of pace|on pace)$' <<<"$OUT" || fail 'the 7-day even-rate line changed'
  assert_out 'dispatch: up to ' 'the dispatch line'
}

drops_samples_before_the_last_reset() {
  make_week >/dev/null
  pace --agents 1
  # the 5-hour window began at 09:50: the 7 samples from 10:00 to 12:00 count, the earlier ones belong to the old window
  assert_out '(7 samples, 2.0 h' 'only the samples since the 5-hour reset'
}

records_one_sample_and_skips_a_repeat() {
  usage_file 2026-12-14T11:55:00.000Z 20 7
  pace --agents 3
  [[ "$(wc -l <"$SANDBOX/samples.jsonl")" == 1 ]] || fail 'one sample after the first run'
  grep -q '"agents": 3' "$SANDBOX/samples.jsonl" || fail 'the sample lacks the agent count'
  grep -q '"updatedAt": "2026-12-14T11:55:00.000Z"' "$SANDBOX/samples.jsonl" || fail 'the sample lacks updatedAt'
  pace --agents 4
  [[ "$(wc -l <"$SANDBOX/samples.jsonl")" == 1 ]] || fail 'a second run on the same usage.json added a sample'
  usage_file 2026-12-14T11:58:00.000Z 20 7
  pace --agents 4
  [[ "$(wc -l <"$SANDBOX/samples.jsonl")" == 2 ]] || fail 'a refreshed usage.json did not add a sample'
}

without_agents_nothing_is_recorded() {
  usage_file 2026-12-14T11:55:00.000Z 5 2
  pace
  [[ ! -e "$SANDBOX/samples.jsonl" ]] || fail 'a run without --agents wrote a sample'
  [[ ! -e "$SANDBOX/pace-anchor.json" ]] || fail 'a run without --agents wrote an anchor'
  assert_out 'agents that fit: up to 1 (5-hour, 7-day not projected yet)' 'no data yet: one agent, under the line'
  assert_no_out 'DO NOT FIT' 'no verdict without a count'
}

too_little_data_runs_one_agent_under_the_line() {
  usage_file 2026-12-14T11:55:00.000Z 20 7
  pace --agents 3
  assert_status 1 'ahead of the even rate, with no fit'
  assert_out '7-day: no fit yet (1 samples' 'the 7-day window has no fit yet'
  assert_out 'dispatch: up to 1 agent' 'under the line with no fit: one agent'
  assert_out '7-day: 20% used, 10.7% of the window gone, AHEAD of pace' 'the even-rate line'
}

too_little_data_over_the_line_pauses() {
  usage_file 2026-12-14T11:55:00.000Z 20 7
  pace --agents 0
  usage_file 2026-12-14T11:58:00.000Z 24 7
  pace --agents 0
  assert_status 0 'no agent running fits a pause'
  assert_out 'dispatch: pause (7-day: 24% used, 4.0 points over the 20.0% line)' 'over the line with no fit'
  assert_out 'resume at ' 'when to come back'
}

a_start_above_the_even_line_anchors_at_this_moment() {
  make_week >/dev/null
  pace --agents 1
  assert_out '7-day: 17% used, 10.7% of the window gone, AHEAD of pace' 'an overspent start'
  assert_out '7-day line: 17.0% now, rising 0.54%/h from 17% at 2026-12-14T12:00Z to 98% at the reset' 'the line starts at the usage'
  assert_out '; 17% used, on or under the line' 'at the anchor the usage is on the line'
  grep -q '"at": "2026-12-14T12:00:00Z", "percent": 17' "$SANDBOX/pace-anchor.json" || fail 'the anchor file lacks the moment and the percent'
  PACE_NOW=2026-12-14T13:00:00Z pace --agents 1
  assert_out 'rising 0.54%/h from 17% at 2026-12-14T12:00Z' 'a later run keeps the anchor'
}

a_start_under_the_even_line_anchors_at_the_window_start() {
  usage_file 2026-12-14T11:55:00.000Z 5 2
  pace --agents 1
  assert_out '7-day line: 10.5% now, rising 0.58%/h from 0% at 2026-12-13T18:00Z to 98% at the reset; 5% used, on or under the line' \
    'the line runs from the window start'
  grep -q '"at": "2026-12-13T18:00:00Z", "percent": 0' "$SANDBOX/pace-anchor.json" || fail 'the anchor file lacks the window start'
}

a_new_window_resets_the_anchor() {
  make_week >/dev/null
  anchor_file 30 12 -20
  pace --agents 1
  assert_out 'rising 0.54%/h from 17% at 2026-12-14T12:00Z' 'the anchor of the old window is not used'
  grep -q '"resetsAt": "2026-12-20T18:00:00.000Z"' "$SANDBOX/pace-anchor.json" || fail 'the anchor file still holds the old window'
  anchor_file 30 12
  pace --agents 1
  assert_out 'from 12% at 2026-12-13T06:00Z' 'the anchor of this window stays'
}

a_run_without_agents_reads_the_anchor_but_writes_none() {
  make_week >/dev/null
  anchor_file 6 12
  pace
  assert_out 'from 12% at 2026-12-14T06:00Z' 'the stored anchor'
  usage_file 2026-12-14T11:55:00.000Z 5 2
  rm "$SANDBOX/pace-anchor.json"
  pace
  [[ ! -e "$SANDBOX/pace-anchor.json" ]] || fail 'a run without --agents wrote an anchor'
}

a_reset_that_has_passed_is_not_judged() {
  make_week >/dev/null
  PACE_NOW=2026-12-14T16:00:00Z pace --agents 1
  assert_out '5-hour: the reset time has passed' 'the 5-hour window reset since usage.json was written'
  assert_out '7-day: 0.' 'the 7-day window is still judged'
}

# dispatch_count: the K of the output's `dispatch: up to K agents` line.
dispatch_count() { sed -n 's/^dispatch: up to \([0-9]*\) agents\{0,1\}$/\1/p' <<<"$OUT"; }

# fit_limit <window>: the agents that fit one window, from its fit line.
fit_limit() { sed -n "s/^$1: .*up to \([0-9]*\) fit.*/\1/p" <<<"$OUT"; }

# end_percent <window>: the percent a window ends at with the --agents count, from its fit line.
end_percent() { sed -n "s/^$1: .* end at \([0-9]*\)% with.*/\1/p" <<<"$OUT"; }

# line_pause <recent baseline> [agents]: a 7-day window over its line, the other sessions burning <recent baseline> %/h.
line_pause() {
  make_week hours=24 quiet=12 baseline=0.6 per_agent=0.6 reset=40 recent="$1" >/dev/null
  anchor_file 2 28 40
  TZ=Europe/Amsterdam pace --agents "${2:-1}"
}

over_the_line_pauses_dispatching() {
  line_pause 0.5
  assert_status 1 'one agent does not fit over the line'
  assert_out '1 agent: DO NOT FIT' 'the verdict'
  assert_out '7-day line: 31.3% now, rising 1.67%/h from 28% at 2026-12-14T10:00Z' 'the line'
  assert_out '; 34% used, over the line by 2.7 points, 1 allowed' 'the usage is over it'
  assert_out 'none fit (over the line)' 'the fit line'
  assert_out 'dispatch: pause (7-day: 34% used, 2.7 points over the 31.3% line)' 'the dispatch line names the window and the line'
  assert_out 'baseline of the last 3 h' 'the baseline is the recent one'
  line_pause 0.5 0
  assert_status 0 'no agent running fits a pause'
  assert_out 'dispatch: pause' 'nothing new with no agent running either'
}

a_pause_ends_when_the_line_has_caught_up() {
  line_pause 0.5
  local resume
  resume="$(sed -n 's/^resume at \([0-9T:Z-]*\) (.*/\1/p' <<<"$OUT")"
  [[ "$resume" =~ ^2026-12-14T[0-9]{2}:[0-9]{2}Z$ ]] || { fail "no resume time in the output: '$resume'"; return; }
  # the line gains 1.67 - 0.51 %/h on the usage and has 2.7 - 1 points to make up
  local waited gone
  waited="$(awk 'BEGIN { print (2.67 - 1) / (1.67 - 0.51) }')"
  gone="$(awk -v then="$(date -u -d "$resume" +%s)" -v now="$(date -u -d "$NOW" +%s)" 'BEGIN { print (then - now) / 3600 }')"
  awk -v got="$gone" -v want="$waited" 'BEGIN { exit !(got > want - 0.25 && got < want + 0.25) }' ||
    fail "resume at $resume is $gone h away, the figures give $waited h"
  local local_time cron
  local_time="$(TZ=Europe/Amsterdam date -d "$resume" '+%Y-%m-%d %H:%M')"
  cron="$(TZ=Europe/Amsterdam date -d "$resume" '+%-M %-H %-d %-m')"
  assert_out "resume at $resume ($local_time local, cron $cron *)" 'UTC and local time and the one-shot cron fields'
}

a_pause_waits_at_most_the_longest_wait() {
  # the other sessions burn 2 %/h, more than the line rises: it never catches up, so look again after 6 h
  line_pause 2
  assert_out 'resume at 2026-12-14T18:01Z' 'the baseline is read again after 6 h'
}

under_the_line_runs_at_least_one_agent() {
  make_week recent=0.5 >/dev/null
  pace --agents 0
  assert_status 0 'no agent'
  assert_out 'up to 1 fit (line)' 'the line leaves room for one'
  assert_out 'dispatch: up to 1 agent' 'one agent, even with the burn of one over the line'
  assert_no_out 'pause' 'no pause under the line'
}

idle_others_let_the_line_outrun_the_usage() {
  make_week recent=0 >/dev/null
  pace --agents 1
  local count
  count="$(dispatch_count)"
  [[ "$count" =~ ^[0-9]+$ ]] && ((count >= 2)) || fail "the other sessions idle: dispatch line says '$count' agents, wanted 2 or more"
  assert_out 'baseline of the last 3 h' 'the baseline is the recent one'
}

one_agent_under_the_line_goes_on_while_the_5_hour_window_is_behind() {
  # the 5-hour cap leaves no room for an agent (it would end at 87%), but it would reach it only just before the reset
  make_week recent=1 reset=10 ratio5=18 >/dev/null
  pace --agents 1
  assert_status 0 'one agent fits while catching up'
  assert_out 'up to 0 fit (85% cap, other sessions active)' 'the 5-hour cap leaves none'
  assert_out 'agents that fit: up to 0' 'the cap allows none'
  assert_out 'dispatch: 1 agent (catching up)' 'one agent goes on'
  assert_no_out 'pause' 'no pause'
  assert_no_out 'resume at' 'no resume time without a pause'
  pace --agents 2
  assert_status 1 'two agents do not fit while catching up'
  assert_out '2 agents: DO NOT FIT' 'the verdict'
}

a_pause_from_the_5_hour_window_resumes_before_its_reset() {
  # late in the week, but the user burns 12 %/h of the 5-hour window and one agent adds 15: one agent would reach
  # the 85% cap 1.2 h before the reset at 14:50
  make_week recent=1 reset=10 ratio5=25 >/dev/null
  pace --agents 1
  assert_status 1 'one agent does not fit'
  assert_out 'dispatch: pause (5-hour: 1 agent would reach 85% ' 'the 5-hour window and its cap'
  assert_no_out 'dispatch: pause (7-day' 'the week is fine'
  local resume
  resume="$(sed -n 's/^resume at \([0-9T:Z-]*\) (.*/\1/p' <<<"$OUT")"
  [[ "$resume" > 2026-12-14T12:00Z && "$resume" < 2026-12-14T13:50Z ]] ||
    fail "resume at '$resume', wanted after $NOW and an hour before the reset at 14:50"
}

idle_baseline_frees_agents() {
  make_week hours=24 quiet=12 baseline=0.6 per_agent=0.6 reset=40 recent=0 >/dev/null
  pace --agents 1
  assert_status 0 'one agent fits while the other sessions are idle'
  local count
  count="$(dispatch_count)"
  [[ "$count" =~ ^[0-9]+$ ]] && ((count >= 2)) || fail "idle now: dispatch line says '$count' agents, wanted 2 or more"
  assert_out 'baseline of the last 3 h' 'the baseline is the recent one'
}

five_hour_guard_keeps_a_cap_while_the_user_is_active() {
  # late week, so the 7-day window leaves room for dozens: the 5-hour window sets the count
  make_week recent=1 reset=10 >/dev/null
  pace --agents 1
  assert_out '(85% cap, other sessions active)' 'the 5-hour cap while the other sessions burn'
  local limit
  limit="$(fit_limit 5-hour)"
  [[ "$limit" =~ ^[0-9]+$ ]] && ((limit >= 1)) || { fail "5-hour: up to '$limit' fit, wanted at least 1"; return; }
  (($(fit_limit 7-day) > limit)) || fail "7-day: up to $(fit_limit 7-day) fit, no more than the 5-hour window's $limit"
  pace --agents "$limit"
  assert_status 0 'the most that fit'
  (($(end_percent 5-hour) <= 85)) || fail "5-hour: $limit agents end at $(end_percent 5-hour)%, over the 85% cap"
  pace --agents $((limit + 1))
  assert_status 1 'one more does not fit'
  (($(end_percent 5-hour) > 85)) || fail "5-hour: $((limit + 1)) agents end at $(end_percent 5-hour)%, under the 85% cap"
  assert_out "dispatch: up to $limit agent" 'the dispatch line follows the 5-hour window'
}

five_hour_guard_lets_an_idle_user_reach_100() {
  make_week recent=0 reset=10 >/dev/null
  pace --agents 1
  assert_out '(100% cap, other sessions idle)' 'the 5-hour cap while the other sessions are idle'
  local limit
  limit="$(fit_limit 5-hour)"
  [[ "$limit" =~ ^[0-9]+$ ]] && ((limit >= 1)) || { fail "5-hour: up to '$limit' fit, wanted at least 1"; return; }
  pace --agents "$limit"
  (($(end_percent 5-hour) <= 100)) || fail "5-hour: $limit agents end at $(end_percent 5-hour)%, over 100%"
  pace --agents $((limit + 1))
  (($(end_percent 5-hour) > 100)) || fail "5-hour: $((limit + 1)) agents end at $(end_percent 5-hour)%, under 100%"
}

late_in_the_week_allows_more() {
  make_week recent=0 >/dev/null
  pace --agents 1
  local early
  early="$(dispatch_count)"
  make_week recent=0 reset=20 >/dev/null
  pace --agents 1
  local late
  late="$(dispatch_count)"
  [[ "$early" =~ ^[0-9]+$ && "$late" =~ ^[0-9]+$ ]] || { fail "no dispatch counts: early '$early', late '$late'"; return; }
  ((late >= early + 5)) || fail "7-day: $late agents fit 20 h before the reset, $early fit 150 h before it"
}

usage_errors() {
  usage_file 2026-12-14T11:55:00.000Z 20 7
  pace --agents -1
  assert_status 2 'a negative count'
  pace --agents many
  assert_status 2 'a count that is no number'
  pace --help
  assert_status 0 '--help'
  assert_out 'orch-pace [--agents N]' 'usage text'
}

no_usage_file_says_so_in_one_line() {
  pace --agents 2
  assert_status 0 'with no usage.json nothing is held back'
  assert_out "dispatch: unknown (no usage.json at $SANDBOX/usage.json" 'the line names what is missing'
  assert_no_out 'Traceback' 'no traceback'
  [[ "$(wc -l <<<"$OUT")" == 1 ]] || fail 'more than one line'
  [[ ! -e "$SANDBOX/samples.jsonl" && ! -e "$SANDBOX/pace-anchor.json" ]] || fail 'a run with no usage.json wrote a sample or an anchor'
}

# config_dir_run [<CLAUDE_CONFIG_DIR>]: its own files, with the test hooks unset and a home with nothing in it
# (an empty CLAUDE_CONFIG_DIR is none).
config_dir_run() {
  mkdir -p "$SANDBOX/home"
  run_in "$SANDBOX" env -u ORCH_PACE_USAGE -u ORCH_PACE_SAMPLES -u CLAUDE_CONFIG_DIR HOME="$SANDBOX/home" \
    ${1+CLAUDE_CONFIG_DIR="$1"} ORCH_PACE_NOW="$NOW" "$PACE" --agents 1
}

its_files_follow_the_config_dir() {
  make_week >/dev/null
  mkdir -p "$SANDBOX/config/plugins/data/usage-line"
  cp "$SANDBOX/usage.json" "$SANDBOX/config/plugins/data/usage-line/usage.json"
  config_dir_run "$SANDBOX/config"
  assert_status 0 'one agent fits'
  assert_out 'dispatch: up to ' 'usage.json is read from under CLAUDE_CONFIG_DIR'
  [[ -s "$SANDBOX/config/plugins/data/orch/pace-samples.jsonl" ]] || fail 'the sample is not under CLAUDE_CONFIG_DIR'
  [[ -s "$SANDBOX/config/plugins/data/orch/pace-anchor.json" ]] || fail 'the anchor is not under CLAUDE_CONFIG_DIR'
  [[ ! -e "$SANDBOX/home/.claude" ]] || fail 'it wrote under the home as well'
}

its_files_are_under_the_home_without_a_config_dir() {
  make_week >/dev/null
  mkdir -p "$SANDBOX/home/.claude/plugins/data/usage-line"
  cp "$SANDBOX/usage.json" "$SANDBOX/home/.claude/plugins/data/usage-line/usage.json"
  config_dir_run
  assert_out 'dispatch: up to ' 'usage.json is read from under ~/.claude'
  [[ -s "$SANDBOX/home/.claude/plugins/data/orch/pace-samples.jsonl" ]] || fail 'the sample is not under ~/.claude'
  rm -r "$SANDBOX/home/.claude/plugins/data/orch"
  config_dir_run ''
  assert_out 'dispatch: up to ' 'an empty CLAUDE_CONFIG_DIR is none'
  [[ -s "$SANDBOX/home/.claude/plugins/data/orch/pace-samples.jsonl" ]] || fail 'the sample is not under ~/.claude for an empty CLAUDE_CONFIG_DIR'
}

# A usage.json that has not been rewritten since 09:55 (it only is when a figure changes): 2 h 5 min old at $NOW. The 7-day
# anchor is 20% at 02:00, so the line rises 0.4875 %/h: 22.9% at 09:55, 24.9% at $NOW.
a_stale_usage_file_is_judged_on_the_line_of_now() {
  anchor_file 10 20
  usage_file 2026-12-14T09:55:00.000Z 25 7
  pace
  assert_status 0 'nothing to fit'
  assert_out '7-day line: 24.9% now' 'the line is measured now, not at usage.json'"'"'s time'
  assert_out 'on or under the line' 'the usage has been caught up by the line'
  assert_out 'dispatch: up to 1 agent' 'no pause'
  assert_no_out 'resume at' 'no resume time'
  PACE_NOW=2026-12-14T12:04:00Z pace
  assert_out 'dispatch: up to 1 agent' 'no pause four minutes later either'
}

a_pause_on_a_stale_usage_file_resumes_when_the_line_catches_up() {
  anchor_file 10 20
  usage_file 2026-12-14T09:55:00.000Z 26 7
  pace
  assert_out 'dispatch: pause (7-day: 26% used, 1.1 points over the 24.9% line)' 'over the line of now'
  assert_out 'resume at 2026-12-14T12:16Z' 'the line gains 0.125 points in 15 minutes'
  PACE_NOW=2026-12-14T12:04:00Z pace
  assert_out 'resume at 2026-12-14T12:16Z' 'a later run says the same'
  PACE_NOW=2026-12-14T12:16:00Z pace
  assert_out 'dispatch: up to 1 agent' 'the pause is over at the time it named'
  assert_no_out 'resume at' 'and says no more of it'
}

test_case 'fits the agents the burn leaves room for' fits_the_agents_the_burn_leaves_room_for
test_case 'does not fit more agents than the burn leaves room for' does_not_fit_more_agents_than_the_burn_leaves_room_for
test_case 'keeps the even-rate lines' keeps_the_even_rate_lines
test_case 'drops samples before the last reset' drops_samples_before_the_last_reset
test_case 'records one sample and skips a repeat of the same usage.json' records_one_sample_and_skips_a_repeat
test_case 'without --agents nothing is recorded' without_agents_nothing_is_recorded
test_case 'too little data runs one agent under the line' too_little_data_runs_one_agent_under_the_line
test_case 'too little data over the line pauses' too_little_data_over_the_line_pauses
test_case 'a start above the even line anchors at this moment' a_start_above_the_even_line_anchors_at_this_moment
test_case 'a start under the even line anchors at the window start' a_start_under_the_even_line_anchors_at_the_window_start
test_case 'a new window resets the anchor' a_new_window_resets_the_anchor
test_case 'a run without --agents reads the anchor but writes none' a_run_without_agents_reads_the_anchor_but_writes_none
test_case 'a reset that has passed is not judged' a_reset_that_has_passed_is_not_judged
test_case 'over the line pauses dispatching' over_the_line_pauses_dispatching
test_case 'a pause ends when the line has caught up' a_pause_ends_when_the_line_has_caught_up
test_case 'a pause waits at most the longest wait' a_pause_waits_at_most_the_longest_wait
test_case 'under the line runs at least one agent' under_the_line_runs_at_least_one_agent
test_case 'idle other sessions let the line outrun the usage' idle_others_let_the_line_outrun_the_usage
test_case 'an idle baseline frees agents' idle_baseline_frees_agents
test_case 'one agent goes on while the 5-hour cap leaves no room' one_agent_under_the_line_goes_on_while_the_5_hour_window_is_behind
test_case 'a pause from the 5-hour window resumes before its reset' a_pause_from_the_5_hour_window_resumes_before_its_reset
test_case 'the 5-hour window keeps its 85% cap while the user is active' five_hour_guard_keeps_a_cap_while_the_user_is_active
test_case 'the 5-hour window may reach 100% while the user is idle' five_hour_guard_lets_an_idle_user_reach_100
test_case 'late in the week allows more agents' late_in_the_week_allows_more
test_case 'usage errors exit 2' usage_errors
test_case 'no usage.json: one line, nothing held back' no_usage_file_says_so_in_one_line
test_case 'its files are under CLAUDE_CONFIG_DIR' its_files_follow_the_config_dir
test_case 'its files are under ~/.claude without CLAUDE_CONFIG_DIR' its_files_are_under_the_home_without_a_config_dir
test_case 'a stale usage.json is judged on the line of now' a_stale_usage_file_is_judged_on_the_line_of_now
test_case 'a pause on a stale usage.json resumes when the line catches up' a_pause_on_a_stale_usage_file_resumes_when_the_line_catches_up
finish
