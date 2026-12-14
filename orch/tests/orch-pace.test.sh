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
  assert_out 'agents that fit: unknown' 'no data yet'
  assert_no_out 'DO NOT FIT' 'no verdict without a count'
}

too_little_data_keeps_the_even_rate_check() {
  usage_file 2026-12-14T11:55:00.000Z 20 7
  pace --agents 3
  assert_status 1 'ahead of the even rate with no fit'
  assert_out '7-day: no fit yet (1 samples' 'the 7-day window has no fit yet'
  assert_out 'dispatch: up to 1 agent' 'ahead of the even rate with no fit: one agent'
  assert_out '7-day: 20% used, 10.7% of the window gone, AHEAD of pace' 'the even-rate line'
  usage_file 2026-12-14T11:58:00.000Z 5 2
  pace --agents 3
  assert_status 0 'on pace with no fit'
  assert_out 'dispatch: unknown' 'the dispatch line'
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

busy_baseline_pauses_dispatching() {
  # the same day as idle_baseline_frees_agents, but the other sessions burn 2 %/h in the last 3 hours: even one agent
  # would run the week out 17 h before its reset, more than the 12 h margin
  make_week hours=24 quiet=12 baseline=0.6 per_agent=0.6 reset=40 recent=2 >/dev/null
  pace --agents 1
  assert_status 1 'one agent does not fit while the other sessions are busy'
  assert_out '1 agent: DO NOT FIT' 'the verdict'
  assert_out 'dispatch: pause (7-day: 1 agent would reach 100% ' 'the dispatch line names the window and the ceiling'
  assert_out ' h before the reset, over the 12 h margin)' 'the dispatch line names the margin'
  assert_out 'baseline of the last 3 h' 'the baseline is the recent one'
  pace --agents 0
  assert_status 0 'no agent running fits a pause'
  assert_out 'dispatch: pause' 'nothing new with no agent running either'
}

one_agent_that_does_not_run_out_early_goes_on_while_behind() {
  # the target leaves no room for an agent (it would end at 106%), but it would reach 100% only 3 h before the reset
  make_week hours=24 quiet=12 baseline=0.6 per_agent=0.6 reset=40 recent=1 >/dev/null
  pace --agents 1
  assert_status 0 'one agent fits while catching up'
  assert_out 'up to 0 fit (98% target)' 'the target leaves none'
  assert_out 'agents that fit: up to 0' 'the target allows none'
  assert_out 'dispatch: 1 agent (catching up)' 'one agent goes on'
  assert_no_out 'pause' 'no pause'
  assert_no_out 'resume at' 'no resume time without a pause'
  assert_no_out 'dispatch: up to' 'no scaling up while behind'
  pace --agents 0
  assert_status 0 'no agent running fits one more'
  assert_out 'dispatch: 1 agent (catching up)' 'one agent starts'
  pace --agents 2
  assert_status 1 'two agents do not fit while catching up'
  assert_out '2 agents: DO NOT FIT' 'the verdict'
}

a_pause_comes_back_when_one_agent_would_no_longer_run_the_week_out() {
  make_week hours=24 quiet=12 baseline=0.6 per_agent=0.6 reset=40 recent=2 >/dev/null
  TZ=Europe/Amsterdam pace --agents 0
  local resume
  resume="$(sed -n 's/^resume at \([0-9T:Z-]*\) (.*/\1/p' <<<"$OUT")"
  [[ "$resume" =~ ^2026-12-1[45]T[0-9]{2}:[0-9]{2}Z$ ]] || { fail "no resume time in the output: '$resume'"; return; }
  # the wait that the fit line's figures give: the week's room less what the margin hours of one agent burn, at the
  # rate the agent adds to the other sessions'
  local fit_line used left
  fit_line="$(grep '^7-day: [0-9.]*%/h baseline' <<<"$OUT")"
  used="$(sed -n 's/^7-day: \([0-9]*\)% used.*/\1/p' <<<"$OUT")"
  left="$(sed -n 's/.* \([0-9.]*\) h left.*/\1/p' <<<"$fit_line")"
  local baseline="${fit_line#7-day: }" per_agent
  baseline="${baseline%%%/h baseline*}"
  per_agent="${fit_line#*baseline + }"
  per_agent="${per_agent%%%*}"
  local waited
  waited="$(awk -v used="$used" -v left="$left" -v baseline="$baseline" -v per_agent="$per_agent" \
    'BEGIN { print ((left - 12) * (baseline + per_agent) - (100 - used)) / per_agent }')"
  local gone
  gone="$(awk -v then="$(date -u -d "$resume" +%s)" -v now="$(date -u -d "$NOW" +%s)" 'BEGIN { print (then - now) / 3600 }')"
  awk -v got="$gone" -v want="$waited" 'BEGIN { exit !(got > want - 1 && got < want + 1) }' ||
    fail "resume at $resume is $gone h away, the figures give $waited h"
  local local_time cron
  local_time="$(TZ=Europe/Amsterdam date -d "$resume" '+%Y-%m-%d %H:%M')"
  cron="$(TZ=Europe/Amsterdam date -d "$resume" '+%-M %-H %-d %-m')"
  assert_out "resume at $resume ($local_time local, cron $cron *)" 'UTC and local time and the one-shot cron fields'
}

a_pause_from_the_5_hour_window_resumes_before_its_reset() {
  # late in the week, but the user burns 12 %/h of the 5-hour window and one agent adds 15: one agent would reach
  # the 85% cap 1.2 h before the reset at 14:50
  make_week recent=1 reset=10 ratio5=25 >/dev/null
  pace --agents 1
  assert_status 1 'one agent does not fit'
  assert_out 'dispatch: pause (5-hour: 1 agent would reach 85% ' 'the 5-hour window and its cap'
  assert_no_out '7-day: 1 agent would reach' 'the week is fine'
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

test_case 'fits the agents the burn leaves room for' fits_the_agents_the_burn_leaves_room_for
test_case 'does not fit more agents than the burn leaves room for' does_not_fit_more_agents_than_the_burn_leaves_room_for
test_case 'keeps the even-rate lines' keeps_the_even_rate_lines
test_case 'drops samples before the last reset' drops_samples_before_the_last_reset
test_case 'records one sample and skips a repeat of the same usage.json' records_one_sample_and_skips_a_repeat
test_case 'without --agents nothing is recorded' without_agents_nothing_is_recorded
test_case 'too little data keeps the even-rate check' too_little_data_keeps_the_even_rate_check
test_case 'a reset that has passed is not judged' a_reset_that_has_passed_is_not_judged
test_case 'a busy baseline pauses dispatching' busy_baseline_pauses_dispatching
test_case 'one agent that does not run the week out early goes on while behind' one_agent_that_does_not_run_out_early_goes_on_while_behind
test_case 'a pause ends when one agent would no longer run the week out' a_pause_comes_back_when_one_agent_would_no_longer_run_the_week_out
test_case 'a pause from the 5-hour window resumes before its reset' a_pause_from_the_5_hour_window_resumes_before_its_reset
test_case 'an idle baseline frees agents' idle_baseline_frees_agents
test_case 'the 5-hour window keeps its 85% cap while the user is active' five_hour_guard_keeps_a_cap_while_the_user_is_active
test_case 'the 5-hour window may reach 100% while the user is idle' five_hour_guard_lets_an_idle_user_reach_100
test_case 'late in the week allows more agents' late_in_the_week_allows_more
test_case 'usage errors exit 2' usage_errors
finish
