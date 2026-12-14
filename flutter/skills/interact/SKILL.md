---
name: interact
description: MUST READ BEFORE the first device/emulator command of a session, whenever a Flutter app on an Android emulator or physical device is involved in ANY way — driving/tapping UI, live verification, launching or installing builds, hot reload, adb commands, emulator console (telnet) commands, GPS/location injection, virtual sensors, deep links, runtime permissions, screenshots, keyboard handling, or multi-emulator setups. If the task touches both "Flutter app" and "device", this skill applies; read it up front, not after something misbehaves. Prefer the `flutter-mcp-toolkit` CLI (per-call explicit VM-service target, multi-device capable, semantic-snapshot + ref-based interaction) over the `dart` MCP server's `flutter_driver`/`get_widget_tree` tools (single persistent connection, one device at a time). Never fall back to screenshot-plus-coordinate-tapping via adb except in the narrow, explicitly-documented cases below. Covers setup, gotchas, and known gaps for both approaches.
---

# flutter-interact

> **Read this whole file before the session's first adb / emulator / `flutter run` command — not just when "driving UI".** Its scope is everything between you and a Flutter app on a device: GPS and sensors, deep links, permissions, keyboards, hot reload, multi-emulator quirks. One session skipped it because the task felt like "GPS injection, not app driving" — and burned an hour rediscovering the multi-emulator geo-fix wedge that this file already solved (raw telnet, below). If a device is involved, this file is involved.

Drives a live Flutter app via its actual widget/semantic tree (taps by ref/finder, not by screen coordinate). Screenshots are fine for *observation* — confirming what happened, decoding a QR code, diagnosing a stuck state — never for picking tap coordinates, except the narrow documented exceptions below. If a genuine interaction gap is found, say so and ask the user how to proceed rather than silently falling back to `adb shell input tap`.

> **Keep this skill current.** Whenever you learn something specific about driving Flutter that isn't already written here — a tool quirk, a workaround, a command that only works one way, a failure mode that looked like a bug but wasn't — add it to the matching section before you finish. A concrete symptom-plus-fix you hit once will save the next session from rediscovering it the hard way. This file grew from exactly that habit; the "What's *not* a gap" and keyboard-dismiss notes below were each a wasted half hour before they were written down. Prefer editing an existing note over appending a near-duplicate.

Two tools are available in a project with the `mcp_toolkit` package installed and wired into `main.dart`/a debug entrypoint (check `pubspec.yaml` for `mcp_toolkit` and grep for `MCPToolkitBinding`/`bootstrapFlutter` before assuming either is set up):

- **`flutter-mcp-toolkit` CLI** (installed at e.g. `~/.local/bin/flutter-mcp-toolkit`, check `which flutter-mcp-toolkit`) — **prefer this one.** Stateless per invocation: every command takes an explicit `--target`/`connection.uri` (the app's *VM Service* websocket URI, not a DTD URI), so there's no persistent single-connection lock and **multiple devices can be driven in the same session**, interleaved freely.
- **`mcp__dart__*` MCP tools** (`connect_dart_tooling_daemon` + `flutter_driver`/`get_widget_tree`/`hot_reload`/etc.) — use only if the CLI isn't installed. Persistent single connection: `connect_dart_tooling_daemon` refuses a second call while one is active, with no disconnect tool, so **only one device can be driven at a time**, ever, for the life of the session. See the dedicated section near the bottom for its specific setup and gotchas.

## `flutter-mcp-toolkit` CLI (preferred)

### Setup

1. Launch the app's normal debug entrypoint (`lib/main.dart`) — no special driver entrypoint needed. `mcp_toolkit`'s extensions (`tap_widget`, `enter_text`, `scroll`, etc.) register on any debug launch via `bootstrapFlutter()`/`initializeFlutterToolkit()`, confirmed empirically to work identically to a dedicated driver entrypoint (verified: `doctor`'s `mcp_toolkit_extensions`/`dynamic_registry_available` checks pass, and `tap_widget` produced a real, confirmed state change, on a plain `main.dart` launch with no `flutter_driver` involved at all). Use `--print-dtd` so both a DTD line and a **Dart VM Service** line get printed:
   ```
   flutter run -t lib/main.dart -d <device> --dart-define=... --print-dtd 2>&1 | tee /tmp/run-<device>.log
   grep "Dart VM Service" /tmp/run-<device>.log
   ```
2. Convert the printed `http://127.0.0.1:<port>/<token>=/` into a websocket URI: `ws://127.0.0.1:<port>/<token>=/ws`. This is the value every CLI call's `connection.uri` (or `--target` for `doctor`) takes. Keep a note of each device's URI — you'll be switching between them per-call.
3. Sanity check before driving: `flutter-mcp-toolkit doctor --json --target "<ws-uri>" --timeout-ms 5000`. Confirms VM reachability and that `mcp_toolkit`'s extensions are registered (`mcp_toolkit_extensions: pass`, `dynamic_registry_available: pass`). Run this once per device after launch, and again any time a command from that device behaves oddly.
4. Pre-grant OS runtime permissions via adb exactly as with the other approach (see below) — this is an OS-level concern independent of which driving tool you use.

### Interacting

- **`exec --name semantic_snapshot --args '{"connection":{"uri":"<ws-uri>"}}'`** — the primary "what's on screen" command. Returns compact JSON: stable `ref`s (`s_0`, `s_1`, …), a `type` (`button`/`text`/…), a human-readable `label`, `bounds`, and available `actions`. Much easier to work from than a raw widget tree — read the `label`s to find what you want, then act on its `ref`.
- **`exec --name tap_widget --args '{"connection":{"uri":"<ws-uri>"},"ref":"s_6"}'`** (adjust arg shape per `flutter-mcp-toolkit schema` if unsure) — taps by the ref from the last snapshot, not by text/type finder. Re-snapshot after any navigation — refs are per-snapshot, not stable across screens.
- Other available extensions (from `get_extension_rpcs`): `enter_text`, `scroll`, `swipe`, `drag`, `long_press`, `hover`, `wait_for`, `navigate`, `press_key`, `handle_dialog`, `inspect_widget_at_point`, `select_widget_at_point`, `get_view_details`, `get_app_errors`, `get_recent_logs`, `view_screenshots`. Run `flutter-mcp-toolkit exec --name get_extension_rpcs --args '{}'` (or `schema`) to see the exact current set and argument shapes rather than guessing.
- **Dialog taps: plain `tap_widget` by ref works on `showDialog()` content** (confirmed live: snapshotted an AlertDialog, tapped its confirm button by ref, action took effect) — the dialog-tap hang documented under the `mcp__dart__*` section is that bridge's gap, not this CLI's. `handle_dialog` also exists but `{"action":"confirm"}` came back `unsupported_action`; check its real arg shape via `schema` before relying on it, or just snapshot + tap the dialog's button ref.
- **Multi-device workflow:** since every call takes an explicit target, there is no "current device" to lose track of — just always pass the right `connection.uri`. Interleave freely: drive device A to a checkpoint, switch to device B's URI for the next call, check back on device A by re-targeting its URI again. This is what makes real simultaneous-feeling multi-device verification (e.g. a multiplayer lobby, checking device A sees a roster update after an action on device B) actually possible.
- **`get_app_errors`** and **`get_recent_logs`** are useful cross-checks when something looks wrong — cheaper than dropping to raw adb logcat.

### Still verify, don't assume

This CLI was discovered and validated properly in one session (not blindly trusted from docs alone) — `doctor` confirmed reachability and extension registration on 3 separate emulators in immediate succession with zero connection conflicts, and `semantic_snapshot` returned output that matched the real on-screen state exactly. But treat every *specific* command (`tap_widget`, `handle_dialog`, etc.) the same way: check its actual argument schema (`flutter-mcp-toolkit exec --name <cmd> --help` equivalent, or `schema`/`capabilities` commands) before assuming the shape, and confirm each action's effect with a follow-up snapshot rather than trusting a success response alone — the same "don't trust a response code, verify state" discipline that applies to the `mcp__dart__*` tools applies here too.

---

## `mcp__dart__*` MCP tools (fallback, single device only)

Use only if `flutter-mcp-toolkit` isn't installed (`which flutter-mcp-toolkit` comes back empty) or the project has no `mcp_toolkit` package wired in.

### Setup

1. **Launch with `--print-dtd`.** The Dart Tooling Daemon URI needed for `mcp__dart__connect_dart_tooling_daemon` is a *different* URI than the "Dart VM Service" line — both get printed, they look similar, and using the VM Service one fails with "expected to connect to a Dart Tooling Daemon service". Grep for the exact line:
   ```
   flutter run -t lib/main.dart -d <device> --dart-define=... --print-dtd 2>&1 | tee /tmp/run.log
   grep "Dart Tooling Daemon is available at" /tmp/run.log
   ```
   `mcp__dart__launch_app` also returns a `dtdUri` directly — but see the known-broken note below before relying on it.

2. **`mcp__dart__flutter_driver`'s `tap`/`enter_text`/`scroll`/`waitFor` need `enableFlutterDriverExtension()` called before `runApp`, which a normal `main.dart` doesn't do.** `mcp__dart__get_widget_tree` works fine against a normal launch (it's a widget-inspector service extension) — it's only the `flutter_driver` command family that needs the extension. If the project doesn't have a dedicated driver entrypoint (e.g. `lib/main_driver.dart` with `enableFlutterDriverExtension()`) and `flutter-mcp-toolkit`/`mcp_toolkit` isn't available either, `mcp__dart__flutter_driver` tap/enter_text/scroll simply won't work — `get_widget_tree` is all you get. Don't add a driver entrypoint speculatively: if `mcp_toolkit` is already wired into the project's `main.dart`, prefer the CLI above over building one.

3. **Connect:** `mcp__dart__connect_dart_tooling_daemon(uri: <the DTD line from step 1>)`.

4. **Pre-grant OS runtime permissions via adb before driving the app**, if the flow touches location/camera/notifications/etc.:
   ```
   adb -s <device> shell pm grant <package> android.permission.ACCESS_FINE_LOCATION
   adb -s <device> shell pm grant <package> android.permission.CAMERA
   ```
   The native OS permission dialog (the real system one, not an in-app rationale dialog) is a system UI element outside Flutter's widget tree entirely — no Flutter-level tool, including `flutter-mcp-toolkit`, can see or tap it. Pre-granting avoids it appearing at all. This is a real OS boundary, not a tooling gap — the one legitimate case for a coordinate-based adb tap, since no Flutter finder/ref could ever reach it.

### Interacting

- `mcp__dart__get_widget_tree(summaryOnly: true)` for screen state. Full dumps on nontrivial pages can exceed the tool's token limit; grep the saved file rather than reading it whole.
- Tap/enter_text/etc. via `mcp__dart__flutter_driver`, finder-based (`ByText`, `ByType`, `ByValueKey`, `ByTooltipMessage`, nested `Ancestor`/`Descendant`).
- **After any command that times out, check actual state (screenshot or widget tree) before retrying.** A client-side timeout does not mean the action didn't happen server-side — it may have dispatched successfully. Blindly retrying can double-fire it (e.g. pushing a route twice, stacking duplicate dialogs).
- **`enter_text` requires the target field to already have focus.** It types into the active IME connection, not by reaching into an arbitrary `TextField`'s controller. Tap the field first, then `enter_text`.
- **Ambiguous finders hang rather than erroring cleanly** (e.g. `ByType: FilledButton` matching buttons across stacked routes still mounted underneath — `go_router`/`Navigator` push semantics keep prior routes alive). Sanity-check uniqueness before trusting a finder.
- **A widget nested inside a scrollable that itself handles pan/drag gestures (an interactive map, etc.) can swallow the scroll gesture meant for the ancestor `Scrollable`.** `scrollIntoView` hangs; a raw `scroll` on the scrollable itself reports success but visibly doesn't move (verify with a screenshot). Fix: target `scroll`'s finder at a widget outside the interactive region.

### Known gap: taps inside a `showDialog()` overlay hang

Consistently hangs via this bridge even with a verified-unique target and a confirmed-responsive app (`get_health` returns `ok`). Root cause not identified. `flutter-mcp-toolkit`'s `handle_dialog` (above) is the better fix if available; otherwise the **user-approved narrow fallback**: take a `flutter_driver` `screenshot`, compute the target's coordinates proportionally from native resolution (`adb shell wm size`), `adb shell input tap X Y`, confirm with another screenshot. Scoped to this one confirmed gap plus genuine native-OS dialogs — not a default to reach for elsewhere.

### Hard limit: one DTD connection per session, no switching

`connect_dart_tooling_daemon` refuses a second call once connected, no disconnect tool exists. Confirmed dead ends: no `flutter run` flag (checked on 3.41.9) to share an existing DTD across processes; `list_running_apps` only tracks `launch_app`-started apps and no interaction tool takes a pid/app selector anyway; reconnecting to a genuinely different device's DTD URI is refused outright. This is *the* reason to prefer the CLI above when it's available.

### `mcp__dart__launch_app` may be broken in a sandboxed/containerized environment

Observed: `launch_app` invoked `flutter run` via a stale absolute path that returned "No such file or directory" from the MCP server's process, even though that exact path was verified correct and executable via a normal shell. The MCP server's process environment can differ from the shell tool's. Not fixable from within a session — fall back to raw `flutter run --print-dtd`.

---

## General techniques (apply regardless of which driving tool is in use)

### Never rebuild the APK to see a UI change: `flutter run` + signals

`flutter build apk` → `adb install` → `am start` is 60-90s per change, and it drops the app back on its first screen so every deep screen has to be re-driven with taps. Hot reload is ~1s and leaves the app exactly where it is. Over one session of design iteration that is the difference between minutes and hours.

Typing `r` into the process needs a TTY, which a backgrounded run doesn't have. **Use `--pid-file` and signals instead** — this is the documented mechanism and it works from any shell:

```bash
flutter run --pid-file=/tmp/flutter.pid --dart-define=... > /tmp/run.log 2>&1 &

kill -SIGUSR1 $(cat /tmp/flutter.pid)   # hot reload  (keeps app state)
kill -SIGUSR2 $(cat /tmp/flutter.pid)   # hot restart (resets app state)
```

Confirm it landed by tailing the log — `Reloaded 5 of 3063 libraries in 822ms`. A silent no-op means the signal missed.

**Hot reload covers**: widget trees, styles, theme values, layout, copy, most `build()` logic.

**Rebuild anyway for**: native/platform code, `pubspec.yaml` (deps *and* assets/fonts), Android resources (`res/raw`, manifest, notification channels — a channel is created once and survives reinstalls), anything read only at process start, and generated code you haven't re-run (`dart run slang`, `build_runner`) — regenerate first, then reload.

**`initState`/`main()` changes don't re-run on reload.** Hot restart (SIGUSR2) does re-run them, at the cost of app state. If a change seems not to have applied, that asymmetry is the usual reason — not a broken reload.

### Extracting non-visible app data (e.g. a QR payload string) for cross-device tests

Some data a test needs isn't rendered as text anywhere. Add a temporary `print()` at the point the value is already computed in the widget's `build()`, hot-reload (preserves app state, unlike hot restart — `mcp__dart__hot_reload`, or trigger via the running `flutter run` process's `r` key if driving via the CLI), read the printed value from the run log, then **immediately revert the print and hot-reload again**. Verify with `git diff` that the source is back to clean.

### Firing deep links via adb

`adb shell am start -a android.intent.action.VIEW -d '<uri>'` — an unescaped `&` in the URI gets interpreted by the remote device shell as a background-job separator, silently truncating the URI at the first `&`. Escape every `&` as `\&`, wrap the whole `-d` value in single quotes:
```
adb shell am start -a android.intent.action.VIEW -d 'myapp://join?v=1\&t=TOKEN\&k=KEY'
```
Confirm the full URI arrived intact via the app's own log — the `adb` command reports "delivered" either way, truncated or not.

**Bigger gotcha for HTTPS App Links (`https://host/path?...#fragment`): you often can't drive them via `adb` at all.** With `flutter_deeplinking_enabled=true`, Flutter's Android deep-link channel hands go_router the route **path-only** — the scheme, host, *and* URL fragment are stripped before your router ever sees them. Two consequences, both confirmed live across cold start, warm `onNewIntent`, explicit `-c BROWSABLE`/`DEFAULT` categories, and even `pm set-app-links --package <pkg> 2 all` (domain verification forced to "approved"): (1) any redirect keyed on `uri.host`/scheme never matches, so the link silently falls through to a default route (looked like "always lands on home"); (2) anything the app reads from the `#fragment` — e.g. an E2EE key deliberately put there so it never hits a server — is simply gone. A join/payload flow that parses the key from `uri.fragment` therefore **cannot be exercised by `adb am start`** on an emulator. Don't burn an hour re-trying intent variants (it doesn't work); add a temporary **debug-only force-nav button** on an always-reachable screen instead:
```dart
if (kDebugMode) TextButton(
  onPressed: () => context.go('/join', extra: QrPayload.parse('https://host/join?v=1&t=TOKEN#k=KEY')),
  child: const Text('DEBUG JOIN'))
```
Hardcode the payload (grab it from the host device's log per the "Extracting non-visible app data" note), rebuild, tap it on each joiner. Revert before commit and `git diff` clean.

### `adb shell input tap` coordinates are the display resolution, not the rendered-image scale

Tap/swipe coordinates are in the device's actual pixel resolution (`adb shell wm size`, e.g. `1080x1920`), which is exactly the pixel size of the `screencap` PNG. Read your target's coordinates **straight from the PNG** — `python3 -c "from PIL import Image; ..."` to locate a UI element, or proportionally from `wm size` — never by eyeballing the image as your viewer scales it. Getting this wrong is subtle: a tap ~120px too low landed on the gesture-nav pill (logcat showed a launcher event, not the button), and repeated "the button isn't responding" was actually every tap missing. When a small control (a camera shutter, a stepper ±) won't respond, first re-derive its coordinate from the PNG.

### Emulator virtual sensors (compass heading, accelerometer) via `adb emu sensor`

`adb -s emulator-<port> emu sensor status` lists them (magnetic-field / orientation / acceleration are enabled by default on standard AVDs; a `heading` alias is disabled). Set a compass heading with `emu sensor set orientation <azimuth> <pitch> <roll>` (azimuth = compass degrees) and/or `emu sensor set magnetic-field <x> <y> <z>`. This is how you'd drive a `flutter_compass` needle. **But** it's only observable once the feature that consumes the heading is actually live — see the GPS-staleness trap below, which can block that entirely.

### `emu geo fix` is a *one-shot* fix — it goes stale, which can block location-gated features

Beyond the multi-emulator reach problem (below): a single `geo fix` sets one location, but the app reports it once and then the server-side `last_location` **goes stale** (there's no continuous stream from a one-shot fix). Re-firing `geo fix` every few seconds still may not make each fix reach the app's location stream. Two live consequences observed: the app throws its own "not receiving your location" stale warning, and — critically — any server tick that skips stale players (`continue when is_stale(p)`, e.g. a periodic location tick) **never fires for anyone**, so that whole feature can't be observed on-emulator no matter how long you wait. If a periodic, location-gated event (a pulse, a proximity nudge) refuses to trigger in a live emulator game, suspect location staleness before suspecting the app. Sustained fresh GPS needs a streaming source (`geo nmea` replay / a route), not repeated one-shot `geo fix`.

### Verifying stateless/static screens without a backend: a throwaway gallery entrypoint

For screens that are pure `StatelessWidget`/`StatefulWidget` with no bloc/DI in `build()`, don't stand up a whole backend game to see them. Write a throwaway `lib/main_gallery.dart` whose `main()` runs a tiny app with a scene picker and a **light/dark toggle**, feeding each widget fake data (embed a small base64 PNG for any `Image.memory`), then `flutter run -t lib/main_gallery.dart`. Hot-reload as you edit. This is how you catch theme-specific bugs (dark-on-dark, white-on-white) cheaply in *both* themes — the class of bug a single-theme screenshot hides. Delete the file before commit.

### Injecting GPS location on a multi-emulator setup: use raw telnet, not `adb -s <serial> emu geo fix`

`adb -s emulator-<port> emu geo fix <lng> <lat>` returns `OK` regardless of target, but on a host running several concurrent emulator instances it can silently fail to reach any instance except the first-launched one — confirmed empirically across an entire multi-hour session: repeated `adb -s emulator-5556 emu geo fix ...` / `adb -s emulator-5558 emu geo fix ...` never once produced a location update reaching the app or server (`dumpsys location`'s fused provider stayed frozen, the backend's last-seen location column stayed null), on multiple different AVDs occupying those ports, across cold boots, `-wipe-data`, and full AVD recreation — while the same commands aimed at whichever instance grabbed the first port always worked. None of those interventions were the actual fix.

**The fix**: bypass the `adb emu` wrapper and talk to the emulator's console port directly via telnet, using the port number embedded in the device serial (`emulator-5556` → port `5556`):
```bash
TOKEN=$(cat ~/.emulator_console_auth_token)
(echo "auth $TOKEN"; echo "geo fix <lng> <lat>"; sleep 1; echo "quit") | timeout 5 nc localhost <port>
```
This reached a previously-always-broken second/third instance reliably on two consecutive distinct-coordinate injections (confirmed via the backend's last-seen location column going fresh within seconds, and the app's "not receiving your location" warning clearing) — something `adb -s <serial> emu geo fix` never did for that same instance across dozens of prior attempts in the same session. Use this raw-telnet form as the default whenever more than one emulator is running; reserve `adb -s <serial> emu geo fix` for single-emulator sessions where the ambiguity can't arise.

### geolocator "location service is disabled" while the OS says enabled: broken GMS fused location

On some emulator instances (observed on cloned/aged AVDs; `artd` logcat spam about GMS dex checksums is a tell), `geolocator`'s `getPositionStream` errors immediately with `The location service on the device is disabled` **while `settings get secure location_mode` is 3, `dumpsys location` says `Location Setting: true`, and injected GPS fixes visibly land in the gps/fused providers**. Cause: geolocator's default Android path asks GMS `SettingsClient.checkLocationSettings` (which wants network location / "Google Location Accuracy" consent for a HIGH_ACCURACY request — per-AVD GMS app data, survives `am force-stop com.google.android.gms`), while `Geolocator.isLocationServiceEnabled()` asks LocationManager — so a pre-flight service check passes and the stream still dies. Confirmed empirically: `AndroidSettings(forceLocationManager: true)` on the same devices receives positions instantly. For emulator test runs, prefer an AVD where the stream is known to work, or force the LocationManager path in a debug-only override. App-side, note the same split hits real phones with Location Accuracy off — treat a passing service check as no guarantee the stream will start.

### A 30s-window event: arm the capture *before* the trigger

Anything that shows for a fixed window (a 30s overlay, say) cannot be screenshotted reactively — DB-poll latency plus screencap time eats the window. Arm a watcher first: poll the column that schedules it (e.g. `next_event_at`) every 2s, and the moment it advances, burst-screenshot every ~8s. Client-side receipt is cheaper to prove with a temporary `print()` in the event handler (hot reload in/out) than with screenshots.

### Dismissing the soft keyboard: `keyevent 111` (ESC), never a bare `keyevent 4` (BACK)

`adb shell input keyevent 4` (BACK) is overloaded: with the IME open it closes the keyboard, but with the IME **already closed** it pops the navigation stack. A "press BACK twice to be sure the keyboard's gone" habit therefore closes the keyboard on the first press and *navigates the app backwards* on the second — losing the screen you were on. Confirmed live: a two-BACK keyboard-dismiss walked a host-setup screen all the way back to home, twice, before the cause was spotted.

Use `keyevent 111` (ESC) to dismiss the IME — it closes the keyboard and does nothing when there's no keyboard, so it's idempotent and safe to repeat. Confirm the IME is actually down before the next tap with `adb shell dumpsys input_method | grep -o 'mInputShown=[a-z]*'` (`false` = gone).

This is a specific instance of the general reason the CLI/MCP drivers are preferred over `adb input`: coordinate taps and global keyevents have no idea what widget they're hitting, so a button hidden behind the keyboard, or a BACK that means two different things, silently does the wrong thing. When a flow involves a text field, reach for the semantic drivers first.

## What's *not* a gap (don't misdiagnose these as tool failures)

- Off-screen widget "not found" → almost always a scroll problem, not a missing widget.
- A `tap`/`tap_widget` that "succeeds" but nothing visibly changed → check whether a field needed focus first, or whether the target actually matched what you meant (ambiguity, or a stale ref from a previous snapshot).
- The screen looking unchanged after a `scroll` that reported success → the gesture was very likely swallowed by a nested interactive widget; verify with a screenshot/snapshot, don't trust the response code alone.
- The app jumping to a previous screen "on its own" mid-flow → a `keyevent 4` (BACK) fired to close a keyboard that was already closed. See the keyboard-dismiss note above; use `keyevent 111`.
